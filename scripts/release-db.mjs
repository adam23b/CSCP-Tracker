/**
 * The last step of every Vercel build (see vercel.json): brings the live database
 * up to date just before a production deployment goes live, by running the files
 * in supabase/ that have not run yet.
 *
 * It is all one transaction, so either everything is applied or nothing is. If it
 * fails, the build fails and the version already live stays up.
 *
 * Only production builds touch the database. Previews check the files and stop.
 * What has run is kept in release.schema_files, which the site itself cannot see.
 */
import { readdirSync, readFileSync } from "node:fs";

import pg from "pg";

import { connectionFrom, controlsTransaction, needsApproval, orderedFiles } from "./release-checks.mjs";

const folder = new URL("../supabase/", import.meta.url);
const say = (text) => console.log(`[database] ${text}`);

/**
 * schema.sql to schema_v10.sql were run by hand, before there was a record. The
 * first release looks for what each one made, and records it as done. One that was
 * missed is run then: all but schema.sql are written to be safe to run again.
 */
const BY_HAND = {
  "schema.sql": ["settings", "modules_progress", "sessions", "cards"],
  "schema_v2.sql": ["cards.image_path", "notes"],
  "schema_v3.sql": ["cards.topic", "cards.exam_priority"],
  "schema_v4.sql": ["cards.functional_area"],
  "schema_v5.sql": ["share_deck()"],
  "schema_v6.sql": ["quiz_scores"],
  "schema_v7.sql": ["cards.context"],
  "schema_v8.sql": ["notes.functional_area", "notes.session"],
  "schema_v9.sql": ["notes.deleted_at"],
  "schema_v10.sql": ["ai_usage", "use_ai_call()"],
};

function filesOnDisk() {
  return orderedFiles(readdirSync(folder)).map((name) => {
    const sql = readFileSync(new URL(name, folder), "utf8");
    if (controlsTransaction(sql)) throw new Error(`${name} has its own begin or commit. Take it out: the release is already one transaction.`);
    return { name, sql };
  });
}

/** Tables, "table.column"s and "function()"s in the public schema. */
async function existing(client) {
  const { rows } = await client.query(`
    select table_name::text as name from information_schema.tables where table_schema = 'public'
    union select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'
    union select proname || '()' from pg_proc where pronamespace = 'public'::regnamespace`);
  return new Set(rows.map((r) => r.name));
}

/** Tables anyone with the site's public key could read or change. */
async function openTables(client) {
  const { rows } = await client.query(`
    select relname::text as name from pg_class
     where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity order by 1`);
  return rows.map((r) => r.name);
}

async function release(connection) {
  const files = filesOnDisk();
  const client = new pg.Client({
    ...connection,
    // Supabase's public certificate: the password goes to Supabase and nowhere else.
    ssl: { ca: readFileSync(new URL("supabase-ca.crt", import.meta.url), "utf8") },
    connectionTimeoutMillis: 30_000,
  });
  client.on("error", (error) => say(`connection lost: ${error.message}`));
  try {
    await client.connect();
    await client.query("begin");
    // Give up rather than hold the live site behind a lock.
    await client.query("set local lock_timeout = '15s'");
    // Two deployments at once take turns.
    await client.query("select pg_advisory_xact_lock(hashtext('cscp:release-db'))");
    await client.query("create schema if not exists release");
    await client.query("create table if not exists release.schema_files (name text primary key, ran_at timestamptz not null default now())");

    const { rows } = await client.query("select name from release.schema_files");
    const done = new Set(rows.map((r) => r.name));
    const record = async (name) => {
      await client.query("insert into release.schema_files (name) values ($1)", [name]);
      done.add(name);
    };

    let empty = false;
    if (done.size === 0) {
      const there = await existing(client);
      empty = ![...there].some((name) => !name.endsWith("()"));
      if (!empty) {
        for (const [name, made] of Object.entries(BY_HAND)) {
          const missing = made.filter((item) => !there.has(item));
          if (missing.length === 0) await record(name);
          else if (name === "schema.sql") throw new Error(`This is not the CSCP database: ${missing.join(", ")} not found.`);
          else say(`${name} was never run (no ${missing.join(", ")}), so it will be now.`);
        }
        say(`recorded ${done.size} files already run by hand.`);
      }
    }

    const pending = files.filter((file) => !done.has(file.name));
    for (const { name, sql } of pending) {
      // A new, empty database has nothing to lose.
      const risky = empty ? [] : needsApproval(sql);
      if (risky.length) {
        throw new Error(
          `${name} can lose data or protection (${risky.join(", ")}). Once the owner has agreed and there is a backup, add a line to it saying so:\n-- approved: what it does, and why that is safe`,
        );
      }
    }

    const openBefore = await openTables(client);
    for (const { name, sql } of pending) {
      say(`running ${name}`);
      await client.query(sql);
      await record(name);
    }
    const open = await openTables(client);
    const opened = open.filter((name) => !openBefore.includes(name));
    if (opened.length) throw new Error(`No row-level security on: ${opened.join(", ")}.`);

    await client.query("commit");
    say(`up to date: ${pending.length === 0 ? "nothing new to run" : `${pending.length} run`}.`);
    if (open.length) say(`WARNING: these tables have no row-level security: ${open.join(", ")}`);
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

try {
  const target = process.env.VERCEL_ENV;
  if (!target) throw new Error("VERCEL_ENV is not set, so this could be a live build. This script is for Vercel.");
  if (target !== "production") {
    say(`${target} build: ${filesOnDisk().length} files checked, database not touched.`);
  } else {
    await release(connectionFrom(process.env.MIGRATION_DATABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL));
  }
} catch (error) {
  const inner = Array.isArray(error?.errors) ? error.errors.map((e) => e?.message ?? String(e)) : [];
  const detail = [error?.message, error?.code, ...inner].filter(Boolean).join(" | ");
  console.error(`[database] STOPPED, nothing was changed. ${detail || "The database could not be reached."}`);
  process.exitCode = 1;
}

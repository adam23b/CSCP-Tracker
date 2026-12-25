import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { connectionFrom, controlsTransaction, needsApproval, orderedFiles } from "../scripts/release-checks.mjs";

describe("schema files", () => {
  it("run in number order, not alphabetical order", () => {
    expect(orderedFiles(["schema_v10.sql", "schema_v2.sql", "schema.sql", "notes.txt"])).toEqual(["schema.sql", "schema_v2.sql", "schema_v10.sql"]);
    expect(() => orderedFiles(["schema.sql", "add_exams.sql"])).toThrow("add_exams.sql");
  });

  it("in this repository are all safe to run by themselves", () => {
    const folder = new URL("../supabase/", import.meta.url);
    for (const name of orderedFiles(readdirSync(folder))) {
      const sql = readFileSync(new URL(name, folder), "utf8");
      expect(needsApproval(sql), name).toEqual([]);
      expect(controlsTransaction(sql), name).toBe(false);
    }
  });
});

describe("what needs the owner's approval", () => {
  it.each([
    "create table public.a (id int, updated_at date);",
    "alter table public.a add column if not exists type text;",
    'drop policy if exists "own a" on public.a;',
    "-- drop table public.a is for later",
    "create or replace function f() returns void language plpgsql as $$ begin delete from public.a; end; $$;",
  ])("not: %s", (sql) => expect(needsApproval(sql)).toEqual([]));

  it.each([
    "drop table public.a;",
    "alter table public.a drop column b;",
    "truncate public.a;",
    "delete from public.a;",
    "update public.a set b = 1;",
    "alter table public.a alter column b type int;",
    "alter table public.a rename to b;",
    "alter table public.a disable row level security;",
    "do $$ begin delete from public.a; end; $$;",
    "create function f() returns void language sql as $$ select 1 $$; delete from public.a;",
  ])("%s", (sql) => {
    expect(needsApproval(sql)).toHaveLength(1);
    expect(needsApproval(`-- approved: nothing uses it\n${sql}`)).toEqual([]);
    expect(needsApproval(`-- approved:\n${sql}`)).toHaveLength(1);
  });

  it("spots a file that commits for itself", () => {
    expect(controlsTransaction("begin;\nselect 1;\ncommit;")).toBe(true);
    expect(controlsTransaction("do $$ begin perform 1; end; $$;")).toBe(false);
  });
});

describe("the connection string", () => {
  const site = "https://abcdefgh.supabase.co";
  const good = "postgresql://postgres.abcdefgh:s3cretWord@aws-0-us-east-1.pooler.supabase.com:5432/postgres";

  it("is read when it is right", () => {
    expect(connectionFrom(good, site)).toEqual({
      host: "aws-0-us-east-1.pooler.supabase.com", port: 5432, user: "postgres.abcdefgh", password: "s3cretWord", database: "postgres",
    });
  });

  it.each([
    [undefined, "not set"],
    [good.replace("s3cretWord", "[YOUR-PASSWORD]"), "YOUR-PASSWORD"],
    ["postgresql://postgres:s3cretWord@db.abcdefgh.supabase.co:5432/postgres", "Session pooler"],
    [good.replace("abcdefgh", "otherone"), "different Supabase project"],
    ["s3cretWord", "cannot be read"],
    [good.replace("s3cretWord", "s3cretWord%"), "cannot be read"],
  ])("is refused, without showing the password: %#", (url, why) => {
    let message = "";
    try { connectionFrom(url, site); } catch (error) { message = error.message; }
    expect(message).toContain(why);
    expect(message).not.toContain("s3cretWord");
  });
});

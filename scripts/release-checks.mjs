/** The checks scripts/release-db.mjs makes before it touches the database. */

/** `schema.sql` first, then schema_v2.sql, schema_v3.sql ... by number. */
export function orderedFiles(names) {
  const number = (name) => Number(name.match(/^schema_v(\d+)\.sql$/)?.[1] ?? 1);
  const sql = names.filter((name) => name.endsWith(".sql"));
  const odd = sql.filter((name) => !/^schema(_v\d+)?\.sql$/.test(name));
  if (odd.length) throw new Error(`Not named schema_vN.sql, so it would never run: ${odd.join(", ")}`);
  return sql.sort((a, b) => number(a) - number(b));
}

const RISKY = [
  [/\bdrop\s+(table|schema|column|type|view|materialized\s+view|database)\b/i, "drops something"],
  [/\btruncate\b/i, "empties a table"],
  [/\bdelete\s+from\b/i, "deletes rows"],
  [/\bupdate\s+(only\s+)?["\w.]+\s+(as\s+)?(["\w]+\s+)?set\b/i, "rewrites rows"],
  [/\balter\s+(column\s+)?["\w]+\s+(set\s+data\s+)?type\b/i, "changes a column's type"],
  [/\brename\b/i, "renames something the live site may still be using"],
  [/\bdisable\s+row\s+level\s+security\b/i, "turns off row-level security"],
];

const withoutComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, " ");

/** Why a file needs the owner's yes first; empty when it does not, or has it. */
export function needsApproval(sql) {
  if (/^[ \t]*--[ \t]*approved:[ \t]*\S/im.test(sql)) return [];
  // What is inside a function runs later, when the app calls it, not now.
  const code = withoutComments(sql).replace(/\bcreate\s+(or\s+replace\s+)?function\b[\s\S]*?\bas\s+(\$\w*\$)[\s\S]*?\2/gi, " ");
  return RISKY.filter(([pattern]) => pattern.test(code)).map(([, why]) => why);
}

/** A file that commits for itself could be left half applied. */
export function controlsTransaction(sql) {
  return /(^|;)\s*(begin|start\s+transaction|commit|rollback)(\s+(work|transaction))?\s*;/i.test(withoutComments(sql));
}

/**
 * Where to connect, from the connection string Supabase gives. Refuses the
 * mistakes that are easy to make, without repeating the string: it holds the password.
 */
export function connectionFrom(url, siteUrl) {
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set for Production in Vercel.");
  if (/\[?YOUR-PASSWORD\]?/i.test(url)) throw new Error("MIGRATION_DATABASE_URL still says YOUR-PASSWORD: put the real password there.");
  let parts;
  try {
    const { hostname, port, username, password, pathname } = new URL(url.trim());
    parts = {
      host: hostname,
      port: Number(port || 5432),
      user: decodeURIComponent(username),
      password: decodeURIComponent(password),
      database: pathname.slice(1) || "postgres",
    };
  } catch {
    parts = {};
  }
  if (!parts.host || !parts.user || !parts.password) {
    throw new Error("MIGRATION_DATABASE_URL cannot be read. A password with symbols in it can cause this: use one with only letters and numbers.");
  }
  if (/^db\..+\.supabase\.co$/.test(parts.host)) {
    throw new Error("MIGRATION_DATABASE_URL is the direct connection, which Vercel cannot reach. Use the Session pooler one.");
  }
  const site = siteUrl?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\b/)?.[1];
  const project = parts.user.split(".")[1];
  if (site && project !== site) {
    throw new Error("MIGRATION_DATABASE_URL is for a different Supabase project from the one this site uses.");
  }
  return parts;
}

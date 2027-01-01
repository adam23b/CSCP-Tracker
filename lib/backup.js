// A backup is one file holding every row the user owns and every picture their
// cards and notes use. Restoring puts back cards and notes that are gone; it
// never changes ones that are still there.
import { supabase } from "./supabaseClient";
import { dayStr } from "./constants";
import { downloadImage, uploadImage } from "./storage";

const PAGE = 1000; // Supabase returns at most this many rows at a time
const TABLES = {
  settings: ["user_id"],
  modules_progress: ["module_id"],
  sessions: ["id"],
  cards: ["id"],
  notes: ["id"],
  quiz_scores: ["module_id", "functional_area"],
};

// Every row, however many. filter narrows the query.
export async function fetchAll(table, userId, { columns = "*", filter = (q) => q, client = supabase } = {}) {
  const rows = [];
  for (;;) {
    let query = filter(client.from(table).select(columns, { count: "exact" }).eq("user_id", userId));
    for (const column of TABLES[table]) query = query.order(column);
    const { data, error, count } = await query.range(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (rows.length >= count) return rows;
    if (!data.length) throw new Error(`Only ${rows.length} of ${count} rows of ${table} could be read.`);
  }
}

const toDataUrl = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type || "image/png"};base64,${btoa(s)}`;
};

export const picturesIn = ({ cards, notes }) => [
  ...new Set([...cards.map((c) => c.image_path), ...notes.flatMap((n) => n.image_paths || [])].filter(Boolean)),
];

async function inBatches(items, size, work) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

// Returns { blob, name, cards, notes, pictures, missing }. Throws when any row
// could not be read, or when the finished file does not read back the same.
export async function makeBackup(userId, { client = supabase, download = downloadImage } = {}) {
  const tables = {};
  for (const table of Object.keys(TABLES)) tables[table] = await fetchAll(table, userId, { client });

  const pictures = {};
  const missing = [];
  await inBatches(picturesIn(tables), 6, async (path) => {
    try {
      pictures[path] = await toDataUrl(await download(path));
    } catch {
      missing.push(path);
    }
  });

  const blob = new Blob([JSON.stringify({ format: "cscp-backup", version: 1, tables, pictures, missing })], { type: "application/json" });
  const again = readBackup(await blob.text());
  for (const table of Object.keys(TABLES)) {
    if (again.tables[table].length !== tables[table].length) throw new Error("The backup file did not read back correctly.");
  }
  return {
    blob,
    name: `cscp-backup-${dayStr(new Date())}.json`,
    cards: tables.cards.length,
    notes: tables.notes.length,
    pictures: Object.keys(pictures).length,
    missing: missing.length,
  };
}

// Returns the backup, or throws when the text is not one.
export function readBackup(text) {
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* reported below */
  }
  const ok = data?.format === "cscp-backup" && data.version === 1 && Object.keys(TABLES).every((t) => Array.isArray(data.tables?.[t]));
  if (!ok) throw new Error("That file isn't a CSCP backup.");
  return data;
}

export function saveFile({ blob, name }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Returns { cards, notes } put back.
export async function restoreBackup(backup, userId, { client = supabase, upload = uploadImage } = {}) {
  const gone = {};
  for (const table of ["cards", "notes"]) {
    const here = new Set((await fetchAll(table, userId, { columns: "id", client })).map((r) => r.id));
    gone[table] = backup.tables[table].filter((r) => r.user_id === userId && !here.has(r.id));
  }
  // Pictures first, so nothing comes back pointing at a picture that isn't there.
  await inBatches(picturesIn(gone).filter((p) => backup.pictures[p] && p.startsWith(`${userId}/`)), 6, async (path) => {
    const [head, data] = backup.pictures[path].split(",");
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    await upload(path, new Blob([bytes], { type: /^data:([^;]+)/.exec(head)[1] }));
  });
  for (const table of ["cards", "notes"]) {
    for (let i = 0; i < gone[table].length; i += 200) {
      const { error } = await client.from(table).insert(gone[table].slice(i, i + 200));
      if (error) throw error;
    }
  }
  return { cards: gone.cards.length, notes: gone.notes.length };
}

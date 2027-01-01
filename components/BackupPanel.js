"use client";
import { useState } from "react";
import { makeBackup, readBackup, restoreBackup, saveFile } from "../lib/backup";

const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// onBackup is called once a complete backup has been downloaded.
export function BackupButton({ userId, onBackup }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function backup() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const made = await makeBackup(userId);
      saveFile(made);
      setMessage(
        `Backed up ${many(made.cards, "card")}, ${many(made.notes, "note")} and ${many(made.pictures, "picture")} to "${made.name}" in your downloads.` +
          (made.missing ? ` ${many(made.missing, "picture")} couldn't be found, so ${made.missing === 1 ? "it isn't" : "they aren't"} in the file.` : ""),
      );
      onBackup?.();
    } catch {
      setError("The backup didn't finish, so no file was saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="ghost" onClick={backup} disabled={busy}>{busy ? "Backing up…" : "Download a backup"}</button>
      {message && <div className="gen-success" style={{ marginTop: 10 }}>{message}</div>}
      {error && <div className="gen-error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
    </>
  );
}

export default function BackupPanel({ userId }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function restore(file) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const back = await restoreBackup(readBackup(await file.text()), userId);
      setMessage(
        back.cards + back.notes
          ? `Put back ${many(back.cards, "card")} and ${many(back.notes, "note")}.`
          : "Nothing was missing: every card and note in that backup is already here.",
      );
    } catch (e) {
      setError(/backup/.test(e?.message || "") ? e.message : "The restore didn't finish. Try the same file again: it only adds what is missing.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="eyebrow">Backup</div>
      <p className="gen-hint" style={{ margin: "6px 0 10px" }}>
        Download every card, note, picture, review date, study session and quiz score in one file. Keep it somewhere safe.
      </p>
      <BackupButton userId={userId} />
      <p className="gen-hint" style={{ margin: "16px 0 8px" }}>
        Restore from a backup: puts back cards and notes you have since deleted, with their review progress. It changes nothing else.
      </p>
      <input
        type="file"
        accept=".json,application/json"
        aria-label="Restore from a backup file"
        disabled={busy}
        onChange={(e) => { const [file] = e.target.files; e.target.value = ""; if (file) restore(file); }}
      />
      {busy && <div className="gen-hint">Restoring…</div>}
      {message && <div className="gen-success" style={{ marginTop: 10 }}>{message}</div>}
      {error && <div className="gen-error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
    </>
  );
}

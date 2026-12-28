"use client";
import { useSyncExternalStore } from "react";
import { reviewSaves } from "../lib/reviewSaves";

// Shown on every page while a card review hasn't reached the database.
export default function SaveWarning() {
  const { unsaved, retrying } = useSyncExternalStore(
    reviewSaves.subscribe,
    reviewSaves.getSnapshot,
    reviewSaves.getSnapshot
  );
  if (unsaved === 0) return null;
  return (
    <div className="save-warning" role="alert">
      <div className="save-warning-text">
        <strong>{unsaved === 1 ? "1 review didn't save" : `${unsaved} reviews didn't save`}</strong>
        <span>Check your connection and keep the app open.</span>
      </div>
      <button className="save-warning-retry" onClick={() => reviewSaves.retry()} disabled={retrying}>
        {retrying ? "Trying…" : "Try again"}
      </button>
      <button className="save-warning-close" onClick={() => reviewSaves.dismiss()} disabled={retrying} aria-label="Dismiss without saving">✕</button>
    </div>
  );
}

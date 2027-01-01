"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { isReferenceNote } from "../lib/constants";
import { looksGenerated } from "../lib/courseLesson";
import { fetchAll } from "../lib/backup";
import { BackupButton } from "./BackupPanel";

const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Clears out a module's earlier cards and notes, once every lesson has been
// saved again and a backup has been downloaded. Picture files stay: restoring
// a backup, and anyone the deck was shared with, may still need them.
export default function ReplaceOld({ userId, mod, ready, progress }) {
  const [old, setOld] = useState(null); // { cards, notes }
  const [ticked, setTicked] = useState(new Set()); // ids to remove
  const [backedUp, setBackedUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (ready) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  async function load() {
    try {
      const filter = (q) => q.eq("module_id", mod.id);
      const [cards, notes] = await Promise.all([fetchAll("cards", userId, { filter }), fetchAll("notes", userId, { filter })]);
      // Cards and notes made from a module folder know their lesson. Earlier ones don't.
      const earlier = {
        cards: cards.filter((c) => !c.session),
        notes: notes.filter((n) => !n.deleted_at && !isReferenceNote(n) && !(n.session && n.title === n.session)),
      };
      setOld(earlier);
      setTicked(new Set(earlier.cards.filter(looksGenerated).map((c) => c.id)));
    } catch {
      setError("Couldn't load the earlier cards and notes. Open this page again to retry.");
    }
  }

  function toggle(ids, on) {
    setTicked((t) => {
      const next = new Set(t);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  }

  const cardIds = (old?.cards || []).map((c) => c.id).filter((id) => ticked.has(id));
  const noteIds = (old?.notes || []).map((n) => n.id).filter((id) => ticked.has(id));

  async function remove() {
    if (!window.confirm(`Remove ${many(cardIds.length, "earlier card")} and move ${many(noteIds.length, "note")} to Trash?\n\nYour backup can put them back.`)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let removed = 0;
      for (let i = 0; i < noteIds.length; i += 100) {
        const { error: e } = await supabase.from("notes").update({ deleted_at: new Date().toISOString() }).eq("user_id", userId).in("id", noteIds.slice(i, i + 100));
        if (e) throw e;
      }
      for (let i = 0; i < cardIds.length; i += 100) {
        const { error: e, count } = await supabase.from("cards").delete({ count: "exact" }).eq("user_id", userId).in("id", cardIds.slice(i, i + 100));
        if (e) throw e;
        removed += count || 0;
      }
      setMessage(`Removed ${many(removed, "earlier card")} and moved ${many(noteIds.length, "note")} to Trash. The rest were kept.`);
    } catch {
      setError("That didn't finish. What is left is listed below: try again.");
    } finally {
      await load();
      setBusy(false);
    }
  }

  const group = (label, items, text) => items.length > 0 && (
    <div>
      <div className="gen-pics-head">
        <span>{label}: {items.filter((x) => ticked.has(x.id)).length} of {items.length} ticked to remove</span>
        <span className="row">
          <button className="ghost small" onClick={() => toggle(items.map((x) => x.id), true)}>Tick all</button>
          <button className="ghost small" onClick={() => toggle(items.map((x) => x.id), false)}>Untick all</button>
        </span>
      </div>
      <div className="mg-old">
        {items.map((x) => (
          <label className="gen-keep" key={x.id}>
            <input type="checkbox" checked={ticked.has(x.id)} onChange={(e) => toggle([x.id], e.target.checked)} />
            <span>{text(x)}</span>
          </label>
        ))}
      </div>
    </div>
  );

  return (
    <div className="mg-replace">
      <div className="eyebrow">Replace the earlier Module {mod.id} content</div>
      {!ready && <p className="gen-hint">This opens once every lesson in the module is in the app. So far: {progress}. Until then nothing old is touched.</p>}
      {message && <div className="gen-success" role="status">{message}</div>}
      {error && <div className="gen-error" role="alert">{error}</div>}
      {ready && old && !old.cards.length && !old.notes.length && <p className="gen-hint">There is no earlier content left in this module.</p>}
      {ready && old && (old.cards.length > 0 || old.notes.length > 0) && (
        <>
          <p className="gen-hint">
            Only ticked items are removed. Cards you typed in yourself start unticked, and so does every note, because the app
            can&apos;t tell which notes you wrote. Cards you added on the Generate page look generated, so check for those.
            Required Reading is always kept.
          </p>
          {group("Cards", old.cards, (c) => <>{c.front}{c.context && <em> (has saved Claude answers)</em>}</>)}
          {group("Notes", old.notes, (n) => n.title)}
          <div><BackupButton userId={userId} onBackup={() => setBackedUp(true)} /></div>
          <div className="row">
            <button className="danger" onClick={remove} disabled={busy || !backedUp || !(cardIds.length + noteIds.length)}>
              {busy ? "Removing…" : `Remove ${many(cardIds.length, "card")} and ${many(noteIds.length, "note")}`}
            </button>
            {!backedUp && <span className="gen-hint">Download a backup first.</span>}
          </div>
        </>
      )}
    </div>
  );
}

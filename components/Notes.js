"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MODULES, sessionsFor, isReferenceNote } from "../lib/constants";
import { noteOutline, orderNumber } from "../lib/noteOutline";
import { uploadImage, publicUrl, deleteImage, newImagePath } from "../lib/storage";
import DrawingPad from "./DrawingPad";
import NoteOrganizer from "./NoteOrganizer";
import NoteTrash from "./NoteTrash";

export default function Notes({ session }) {
  const userId = session.user.id;
  const [notes, setNotes] = useState([]);
  const [trashedNotes, setTrashedNotes] = useState([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState("");
  const [moduleId, setModuleId] = useState("0");
  const [area, setArea] = useState("");
  const [sessionName, setSessionName] = useState("");
  const [content, setContent] = useState("");
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState([]); // File objects not yet uploaded
  const [drawOpen, setDrawOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [openGroups, setOpenGroups] = useState({}); // modules the student opened
  const [closedAreas, setClosedAreas] = useState({}); // sections the student closed
  const [viewingNoteId, setViewingNoteId] = useState(null);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setLoading(true);
    const { data } = await supabase
      .from("notes")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    const all = data || [];
    const active = all.filter((n) => !n.deleted_at);
    let trashed = all.filter((n) => n.deleted_at);

    // Auto-purge notes that have been in Trash for more than 30 days.
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    const old = trashed.filter((n) => new Date(n.deleted_at).getTime() < cutoff);
    if (old.length) {
      for (const n of old) {
        for (const p of n.image_paths || []) await deleteImage(p);
        await supabase.from("notes").delete().eq("id", n.id);
      }
      const oldIds = new Set(old.map((n) => n.id));
      trashed = trashed.filter((n) => !oldIds.has(n.id));
    }

    setNotes(active);
    setTrashedNotes(trashed);
    setLoading(false);
  }

  function addFiles(fileList) {
    setPendingFiles((f) => [...f, ...Array.from(fileList)]);
  }
  function addDrawing(file) {
    setPendingFiles((f) => [...f, file]);
    setDrawOpen(false);
  }
  function removePendingFile(idx) {
    setPendingFiles((f) => f.filter((_, i) => i !== idx));
  }

  function resetForm() {
    setTitle("");
    setModuleId("0");
    setArea("");
    setSessionName("");
    setContent("");
    setPendingFiles([]);
    setEditingId(null);
  }

  async function saveNote() {
    if (!title.trim()) return;
    setSaving(true);
    try {
      const uploadedPaths = [];
      for (const file of pendingFiles) {
        const ext = (file.name.split(".").pop() || "png").toLowerCase();
        const path = newImagePath(userId, "notes", ext);
        await uploadImage(path, file);
        uploadedPaths.push(path);
      }

      if (editingId) {
        const existing = notes.find((n) => n.id === editingId);
        const image_paths = [...(existing?.image_paths || []), ...uploadedPaths];
        const { data } = await supabase
          .from("notes")
          .update({
            title: title.trim(),
            module_id: moduleId === "0" ? null : parseInt(moduleId),
            functional_area: moduleId === "0" ? null : area || null,
            session: moduleId === "0" || !area ? null : sessionName || null,
            content,
            image_paths,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingId)
          .select()
          .single();
        setNotes((ns) => ns.map((n) => (n.id === editingId ? data : n)));
      } else {
        const { data } = await supabase
          .from("notes")
          .insert({
            user_id: userId,
            title: title.trim(),
            module_id: moduleId === "0" ? null : parseInt(moduleId),
            functional_area: moduleId === "0" ? null : area || null,
            session: moduleId === "0" || !area ? null : sessionName || null,
            content,
            image_paths: uploadedPaths,
          })
          .select()
          .single();
        setNotes((ns) => [data, ...ns]);
      }
      resetForm();
    } finally {
      setSaving(false);
    }
  }

  function editNote(note) {
    setEditingId(note.id);
    setTitle(note.title);
    setModuleId(note.module_id ? String(note.module_id) : "0");
    setArea(note.functional_area || "");
    setSessionName(note.session || "");
    setContent(note.content || "");
    setPendingFiles([]);
  }

  async function removeImageFromNote(note, path) {
    const image_paths = (note.image_paths || []).filter((p) => p !== path);
    await supabase.from("notes").update({ image_paths }).eq("id", note.id);
    await deleteImage(path);
    setNotes((ns) => ns.map((n) => (n.id === note.id ? { ...n, image_paths } : n)));
  }

  // Soft delete → moves the note to Trash (recoverable for 30 days).
  async function deleteNote(note) {
    if (!window.confirm(`Move note "${note.title}" to Trash?\n\nYou can restore it from Trash for 30 days.`)) return false;
    const deleted_at = new Date().toISOString();
    await supabase.from("notes").update({ deleted_at }).eq("id", note.id);
    setNotes((ns) => ns.filter((n) => n.id !== note.id));
    setTrashedNotes((ts) => [{ ...note, deleted_at }, ...ts]);
    if (editingId === note.id) resetForm();
    return true;
  }

  async function restoreNote(note) {
    await supabase.from("notes").update({ deleted_at: null }).eq("id", note.id);
    setTrashedNotes((ts) => ts.filter((n) => n.id !== note.id));
    setNotes((ns) => [{ ...note, deleted_at: null }, ...ns]);
  }

  async function purgeNote(note) {
    if (!window.confirm(`Permanently delete "${note.title}"?\n\nThis cannot be undone.`)) return;
    for (const p of note.image_paths || []) await deleteImage(p);
    await supabase.from("notes").delete().eq("id", note.id);
    setTrashedNotes((ts) => ts.filter((n) => n.id !== note.id));
  }

  async function emptyTrash() {
    if (!window.confirm(`Permanently delete all ${trashedNotes.length} note(s) in Trash?\n\nThis cannot be undone.`)) return;
    for (const n of trashedNotes) {
      for (const p of n.image_paths || []) await deleteImage(p);
      await supabase.from("notes").delete().eq("id", n.id);
    }
    setTrashedNotes([]);
  }

  const moduleTitle = (id) => (id ? MODULES.find((m) => m.id === id)?.title.split(",")[0] : "General");

  const outline = useMemo(() => noteOutline(notes), [notes]);

  const untaggedCount = useMemo(
    () => notes.filter((n) => n.module_id && !n.functional_area && !isReferenceNote(n)).length,
    [notes],
  );

  function toggleGroup(key) {
    setOpenGroups((g) => ({ ...g, [key]: !g[key] }));
  }

  const noteRow = (n, number = "") => (
    <div className="note-row" key={n.id}>
      {number && <span className="note-row-number">{number}</span>}
      <div className="note-row-main">
        <button className="note-row-title" onClick={() => setViewingNoteId(n.id)}>
          {n.title}
          {n.image_paths && n.image_paths.length > 0 && <span className="note-row-icon"> 🖼</span>}
        </button>
        {isReferenceNote(n) ? (
          <div className="note-row-tag note-row-ref">Reference</div>
        ) : n.session && n.session !== n.title ? (
          <div className="note-row-tag">{n.session}</div>
        ) : null}
      </div>
      <button className="danger small" onClick={() => deleteNote(n)}>Delete</button>
    </div>
  );

  const group = (key, title, count, body) => (
    <div className="note-group" key={key}>
      <button className="note-group-header" aria-expanded={!!openGroups[key]} onClick={() => toggleGroup(key)}>
        <span>{openGroups[key] ? "▾" : "▸"} {title}</span>
        <span className="count">{count}</span>
      </button>
      {openGroups[key] && <div className="note-group-body">{count ? body() : <div className="empty">No notes yet.</div>}</div>}
    </div>
  );

  const viewingNote = viewingNoteId ? notes.find((n) => n.id === viewingNoteId) : null;

  return (
    <div className="cols">
      <div className="card">
        <h2>{editingId ? "Edit note" : "New note"}</h2>
        <div className="note-form">
          <input type="text" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select value={moduleId} onChange={(e) => { setModuleId(e.target.value); setArea(""); setSessionName(""); }}>
            <option value="0">General (no module)</option>
            {MODULES.map((m, i) => <option key={m.id} value={m.id}>{orderNumber(i)} {m.title}</option>)}
          </select>
          {moduleId !== "0" && (
            <>
              <select value={area} onChange={(e) => { setArea(e.target.value); setSessionName(""); }}>
                <option value="">Functional area (optional)</option>
                {(MODULES.find((m) => m.id === parseInt(moduleId))?.areas || []).map((a, i) => (
                  <option key={a} value={a}>{orderNumber(i)} {a}</option>
                ))}
              </select>
              {area && (
                <select value={sessionName} onChange={(e) => setSessionName(e.target.value)}>
                  <option value="">Session (optional)</option>
                  {sessionsFor(parseInt(moduleId), area).map((s, i) => <option key={s} value={s}>{orderNumber(i)} {s}</option>)}
                </select>
              )}
            </>
          )}
          <textarea placeholder="Notes, worked examples, anything text-based…" value={content} onChange={(e) => setContent(e.target.value)} />

          <div className="file-row">
            <input type="file" accept="image/*" multiple onChange={(e) => addFiles(e.target.files)} />
            <button className="ghost small" onClick={() => setDrawOpen(true)}>Draw a sketch</button>
          </div>

          {pendingFiles.length > 0 && (
            <div className="thumb-row">
              {pendingFiles.map((f, i) => (
                <div key={i} style={{ position: "relative" }}>
                  <img className="thumb" src={URL.createObjectURL(f)} alt="" />
                  <button
                    className="danger small"
                    style={{ position: "absolute", top: -8, right: -8, padding: "2px 6px", borderRadius: "50%" }}
                    onClick={() => removePendingFile(i)}
                  >×</button>
                </div>
              ))}
            </div>
          )}

          <div className="row">
            <button onClick={saveNote} disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Add note"}</button>
            {editingId && <button className="ghost" onClick={resetForm}>Cancel</button>}
          </div>
        </div>
      </div>

      <div className="card">
        <h2>
          <span>Your notes <span className="count">{notes.length}</span></span>
          <span className="note-head-actions">
            {untaggedCount > 0 && (
              <button className="ghost small" onClick={() => setOrganizerOpen(true)}>Organize ({untaggedCount})</button>
            )}
            {trashedNotes.length > 0 && (
              <button className="ghost small" onClick={() => setTrashOpen(true)}>🗑 Trash ({trashedNotes.length})</button>
            )}
          </span>
        </h2>
        {loading ? (
          <div className="empty">Loading…</div>
        ) : (
          <div className="notes-groups">
            {outline.modules.map((m) => group(m.id, `${m.number} ${m.title}`, m.count, () => (
              <>
                {m.reference.map((n) => noteRow(n))}
                {m.areas.map((a) => {
                  const key = `${m.id}|${a.name}`;
                  return (
                    <div key={key}>
                      <button
                        className="note-area-header"
                        aria-expanded={!closedAreas[key]}
                        onClick={() => setClosedAreas((c) => ({ ...c, [key]: !c[key] }))}
                      >
                        <span>{closedAreas[key] ? "▸" : "▾"} {a.number} {a.name}</span>
                        <span className="count">{a.rows.length}</span>
                      </button>
                      {!closedAreas[key] && <div className="note-area-body">{a.rows.map((r) => noteRow(r.note, r.number))}</div>}
                    </div>
                  );
                })}
                {m.loose.length > 0 && (
                  <div>
                    <div className="note-area-loose">Not in a section yet</div>
                    <div className="note-area-body">{m.loose.map((n) => noteRow(n))}</div>
                  </div>
                )}
              </>
            )))}
            {group(0, "General", outline.general.length, () => outline.general.map((n) => noteRow(n)))}
          </div>
        )}
      </div>

      {organizerOpen && (
        <NoteOrganizer
          session={session}
          notes={notes}
          onClose={() => setOrganizerOpen(false)}
          onSaved={load}
        />
      )}

      {trashOpen && (
        <NoteTrash
          trashed={trashedNotes}
          onRestore={restoreNote}
          onPurge={purgeNote}
          onEmpty={emptyTrash}
          onClose={() => setTrashOpen(false)}
        />
      )}

      {drawOpen && <DrawingPad onSave={addDrawing} onCancel={() => setDrawOpen(false)} />}

      {viewingNote && (
        <div className="note-viewer-overlay" onClick={() => setViewingNoteId(null)}>
          <div className="note-viewer-box" onClick={(e) => e.stopPropagation()}>
            <div className="note-top">
              <div>
                <div className="note-tag">{[moduleTitle(viewingNote.module_id), viewingNote.functional_area, viewingNote.session].filter(Boolean).join(" · ")}</div>
                <div className="note-title" style={{ fontSize: 19 }}>{viewingNote.title}</div>
              </div>
              <div className="dr-actions">
                <button className="ghost small" onClick={() => { editNote(viewingNote); setViewingNoteId(null); }}>Edit</button>
                <button className="danger small" onClick={async () => { if (await deleteNote(viewingNote)) setViewingNoteId(null); }}>Delete</button>
                <button className="ghost small" onClick={() => setViewingNoteId(null)}>Close</button>
              </div>
            </div>
            {viewingNote.content && <div className="note-content">{viewingNote.content}</div>}
            {viewingNote.image_paths && viewingNote.image_paths.length > 0 && (
              <div className="note-viewer-images">
                {viewingNote.image_paths.map((p) => (
                  <img key={p} className="note-viewer-image" src={publicUrl(p)} alt="" onClick={() => setLightbox(p)} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {lightbox && (
        <div className="drawpad-overlay" onClick={() => setLightbox(null)}>
          <img src={publicUrl(lightbox)} alt="" style={{ maxWidth: "90vw", maxHeight: "90vh", borderRadius: 10 }} />
        </div>
      )}
    </div>
  );
}

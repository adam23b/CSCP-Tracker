"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MODULES, dayStr } from "../lib/constants";
import { cardImageFolder, deleteImages, newImagePath, uploadImage } from "../lib/storage";
import { readLesson } from "../lib/lessonFile";
import { splitLesson } from "../lib/lessonParts";
import { pictureFromBlob, toBase64 } from "../lib/pictures";

const PRIORITY_LABEL = { high: "High-yield", medium: "Medium", low: "Low" };

export default function CardGenerator({ session }) {
  const userId = session.user.id;

  const [notes, setNotes] = useState("");
  const [moduleId, setModuleId] = useState("1");
  const [functionalArea, setFunctionalArea] = useState("");
  const [autoDetected, setAutoDetected] = useState(false);
  const [summarize, setSummarize] = useState(false); // also write a study-note summary

  // Summary returned for review before saving to Notes
  const [summary, setSummary] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [keepSummary, setKeepSummary] = useState(true);
  const [summaryOnlySaved, setSummaryOnlySaved] = useState(false);
  const [savingSummaryOnly, setSavingSummaryOnly] = useState(false);

  // Diagrams from a saved lesson, or pasted: [{ n, blob, url, caption, keep }]
  const [pictures, setPictures] = useState([]);
  const nextNumber = useRef(1);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [fileWarning, setFileWarning] = useState("");
  const [progress, setProgress] = useState(null); // { part, total } while generating
  const [unfinished, setUnfinished] = useState(null); // parts of a long lesson still to do

  const kept = pictures.filter((p) => p.keep);
  const parts = splitLesson(notes, kept.map((p) => ({ n: p.n, size: p.blob.size })));

  // Dropping a file beside the box would otherwise replace the app with that file.
  useEffect(() => {
    const block = (e) => e.preventDefault();
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  const areasFor = (id) => MODULES.find((m) => m.id === parseInt(id))?.areas || [];
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  // candidates: [{ front, back, topic, exam_priority, priority_reason, keep }]
  const [candidates, setCandidates] = useState(null); // null = nothing generated yet
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [savedNote, setSavedNote] = useState(false);

  async function addFiles(fileList) {
    const files = Array.from(fileList);
    if (!files.length || reading) return;
    setReading(true);
    setError("");
    setFileWarning("");
    const problems = [];
    try {
      for (const file of files) {
        let added = [];
        try {
          if (file.type.startsWith("image/")) {
            const picture = await pictureFromBlob(file);
            added = [{ n: nextNumber.current, blob: picture.blob, caption: "", keep: true }];
          } else {
            const lesson = await readLesson(file, nextNumber.current);
            if (!lesson) {
              problems.push(`"${file.name}" isn't a saved lesson. In Chrome or Edge press Ctrl+S and choose "Webpage, Single File".`);
              continue;
            }
            added = lesson.pictures;
            if (lesson.text) setNotes((t) => (t.trim() ? `${t.trim()}\n\n${lesson.text}` : lesson.text));
            if (lesson.missing) {
              problems.push(
                `${lesson.missing === 1 ? "1 picture isn't" : `${lesson.missing} pictures aren't`} in "${file.name}". Scroll to the bottom of the lesson before saving it, or paste a screenshot of what's missing.`,
              );
            }
          }
        } catch {
          problems.push(`"${file.name}" couldn't be read.`);
          continue;
        }
        nextNumber.current += added.length;
        const withUrls = added.map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
        setPictures((ps) => [...ps, ...withUrls]);
      }
    } finally {
      setFileWarning(problems.join(" "));
      setReading(false);
    }
  }

  function onPaste(e) {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    // Text copied from Word arrives with a picture of itself: keep the text.
    if (!images.length || e.clipboardData.getData("text/plain").trim()) return;
    e.preventDefault();
    addFiles(images);
  }

  function togglePicture(n) {
    setPictures((ps) => ps.map((p) => (p.n === n ? { ...p, keep: !p.keep } : p)));
  }

  function clearLesson() {
    pictures.forEach((p) => URL.revokeObjectURL(p.url));
    setPictures([]);
    setNotes("");
    setFileWarning("");
    setUnfinished(null);
  }

  function generate() {
    if (notes.trim().length < 20 && !kept.length) {
      setError("Paste a bit more text, or add a lesson file, to generate cards from.");
      return;
    }
    setSavedCount(0);
    setSavedNote(false);
    setCandidates(null);
    setSummary("");
    setNoteTitle("");
    setSummaryOnlySaved(false);
    runParts(parts, true);
  }

  // One request per part. Cards from finished parts stay if a later one fails.
  async function runParts(todo, first) {
    setError("");
    setUnfinished(null);
    setGenerating(true);
    let done = 0;
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      for (const part of todo) {
        setProgress({ part: done + 1, total: todo.length });
        const diagrams = await Promise.all(
          kept
            .filter((p) => part.numbers.includes(p.n))
            .map(async (p) => ({ number: p.n, type: p.blob.type, data: await toBase64(p.blob) })),
        );
        const res = await fetch("/api/generate-cards", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token || ""}`,
          },
          body: JSON.stringify({ notes: part.text, summarize, ...(diagrams.length ? { diagrams } : {}) }),
        });
        const payload = await res.json();
        if (!res.ok) {
          setError(payload?.error || "Something went wrong. Try again.");
          break;
        }
        if (first && done === 0) {
          if (payload.moduleId) {
            setModuleId(String(payload.moduleId));
            setAutoDetected(true);
          }
          const detectedAreas = areasFor(payload.moduleId || moduleId);
          setFunctionalArea(payload.functionalArea || detectedAreas[0] || "");
          setNoteTitle(payload.noteTitle || "");
          setKeepSummary(!!payload.summary);
        }
        if (payload.summary) setSummary((s) => (s ? `${s}\n\n${payload.summary}` : payload.summary));
        setCandidates((cs) => [...(cs || []), ...(payload.cards || []).map((c) => ({ ...c, keep: true }))]);
        done += 1;
      }
    } catch {
      setError("Couldn't reach the generator. Check your connection and try again.");
    } finally {
      if (done < todo.length && !(first && done === 0)) setUnfinished(todo.slice(done));
      setProgress(null);
      setGenerating(false);
    }
  }

  function updateCard(idx, field, value) {
    setCandidates((cs) => cs.map((c, i) => (i === idx ? { ...c, [field]: value } : c)));
  }
  function toggleKeep(idx) {
    setCandidates((cs) => cs.map((c, i) => (i === idx ? { ...c, keep: !c.keep } : c)));
  }
  function removeCard(idx) {
    setCandidates((cs) => cs.filter((_, i) => i !== idx));
  }
  function addBlankCard() {
    setCandidates((cs) => [
      ...(cs || []),
      { front: "", back: "", topic: "", exam_priority: "medium", priority_reason: "", diagram: 0, diagram_with_question: false, keep: true },
    ]);
  }

  const keptCards = (candidates || []).filter(
    (c) => c.keep && c.front.trim() && c.back.trim(),
  );

  // Every card and note gets its own copy of a diagram, so deleting one never
  // takes the picture away from another.
  async function uploadPicture(picture, folder, uploaded) {
    const path = newImagePath(userId, folder, picture.blob.type === "image/jpeg" ? "jpg" : "png");
    await uploadImage(path, picture.blob);
    uploaded.push(path);
    return path;
  }

  async function createCards() {
    if (keptCards.length === 0) return;
    setSaving(true);
    setError("");
    const uploaded = [];
    try {
      const today = dayStr(new Date());
      const rows = [];
      for (const c of keptCards) {
        const picture = kept.find((p) => p.n === c.diagram);
        rows.push({
          user_id: userId,
          module_id: parseInt(moduleId),
          functional_area: functionalArea || null,
          front: c.front.trim(),
          back: c.back.trim(),
          topic: c.topic.trim() || null,
          exam_priority: c.exam_priority || null,
          step: 0,
          due_date: today,
          image_path: picture
            ? await uploadPicture(picture, cardImageFolder(c.diagram_with_question), uploaded)
            : null,
        });
      }
      const { error: insertError } = await supabase.from("cards").insert(rows);
      if (insertError) throw insertError;
      setSavedCount(rows.length);
    } catch {
      setError("Couldn't save the cards. Try again.");
      await deleteImages(uploaded).catch(() => {});
      setSaving(false);
      return;
    }

    // Skip if the summary was already saved on its own via "Save summary to Notes".
    if (keepSummary && summary.trim() && !summaryOnlySaved) {
      if (!(await insertNote())) {
        // Keep the summary on screen: its own button can save it.
        setCandidates([]);
        setError("The cards were saved, but the note wasn't. Use \"Save summary to Notes\" to try again.");
        setSaving(false);
        return;
      }
      setSavedNote(true);
    } else {
      setSavedNote(summaryOnlySaved);
    }
    setCandidates(null);
    clearLesson();
    setAutoDetected(false);
    setFunctionalArea("");
    setSummary("");
    setNoteTitle("");
    setSummarize(false);
    setSummaryOnlySaved(false);
    setSaving(false);
  }

  // Saves the summary with every kept diagram. Returns whether it worked.
  async function insertNote() {
    const uploaded = [];
    try {
      for (const p of kept) await uploadPicture(p, "notes", uploaded);
      const captions = kept.some((p) => p.caption)
        ? `\n\nDiagrams\n${kept.map((p, i) => `${i + 1}. ${p.caption || "Untitled"}`).join("\n")}`
        : "";
      const { error: noteError } = await supabase.from("notes").insert({
        user_id: userId,
        module_id: parseInt(moduleId),
        functional_area: functionalArea || null,
        title: (noteTitle.trim() || functionalArea || "Summary").slice(0, 200),
        content: summary.trim() + captions,
        image_paths: uploaded,
      });
      if (noteError) throw noteError;
      return true;
    } catch {
      await deleteImages(uploaded).catch(() => {});
      return false;
    }
  }

  // Save just the study-note summary — no flashcards created.
  async function saveSummaryOnly() {
    if (!summary.trim()) return;
    setSavingSummaryOnly(true);
    setError("");
    if (await insertNote()) {
      setSummaryOnlySaved(true);
      setKeepSummary(false); // don't also save it when creating cards
    } else {
      setError("Couldn't save the note. Try again.");
    }
    setSavingSummaryOnly(false);
  }

  const keepableCount = (candidates || []).filter((c) => c.keep).length;
  const moduleTitle = (id) => MODULES.find((m) => m.id === parseInt(id))?.title.split(",")[0] || "";

  return (
    <div className="cols">
      <div className="card">
        <h2>Generate flashcards</h2>
        <div className="note-form" onPaste={onPaste}>
          <div
            className={`gen-drop ${dragOver ? "gen-drop-over" : ""}`}
            onDragOver={() => setDragOver(true)}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { setDragOver(false); addFiles(e.dataTransfer.files); }}
          >
            <div className="eyebrow">Add a whole lesson, with its diagrams</div>
            <div className="gen-hint">
              On your computer, open the lesson in Chrome or Edge and scroll to the bottom. Press Ctrl+S, choose
              “Webpage, Single File”, then drop the file here. Pictures and screenshots work too.
            </div>
            <input
              type="file"
              accept=".mhtml,.mht,image/*"
              multiple
              disabled={reading || generating}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
            />
            {reading && <div className="gen-hint">Reading…</div>}
          </div>
          {fileWarning && <div className="gen-warning" role="alert">{fileWarning}</div>}
          {pictures.length > 0 && (
            <>
              <div className="gen-pics-head">
                <span>{kept.length} of {pictures.length} picture{pictures.length === 1 ? "" : "s"} included. Untick any you don&apos;t want.</span>
                <button className="ghost small" onClick={clearLesson} disabled={generating || saving}>Clear all</button>
              </div>
              <div className="gen-pics">
                {pictures.map((p) => (
                  <label className={`gen-pic ${p.keep ? "" : "gen-pic-off"}`} key={p.n}>
                    <img src={p.url} alt="" />
                    <span>
                      <input type="checkbox" checked={p.keep} disabled={generating || saving} onChange={() => togglePicture(p.n)} />
                      {p.n}. {p.caption || "Picture"}
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="eyebrow" style={{ marginBottom: -2 }}>Or paste notes, a lesson or a screenshot</div>
          <textarea
            placeholder="Paste study notes or lesson content here — a module section, definitions, worked examples… The module and topics are detected automatically."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            style={{ minHeight: 240 }}
          />
          <div className="gen-hint">
            Claude writes exam-focused, retention-oriented Q&amp;A cards, auto-tags each with a topic,
            and flags how likely each is to be tested. You review and edit before anything is saved.
            Generation takes ~20–30 seconds (it checks the web to weight exam priority), or longer with diagrams.
            {parts.length > 1 && ` This lesson is long, so it will be done in ${parts.length} parts.`}
          </div>
          <label className="gen-summarize">
            <input type="checkbox" checked={summarize} onChange={(e) => setSummarize(e.target.checked)} />
            Also write a study-note summary into Notes
          </label>
          <div className="row">
            <button onClick={generate} disabled={generating || reading || saving}>
              {!generating
                ? "Generate flashcards"
                : progress?.total > 1 ? `Generating part ${progress.part} of ${progress.total}…` : "Generating…"}
            </button>
          </div>
          {error && <div className="gen-error">{error}</div>}
          {unfinished && (
            <div className="gen-warning">
              {unfinished.length === 1 ? "The last part" : `The last ${unfinished.length} parts`} of this lesson
              {unfinished.length === 1 ? " has" : " have"} no cards yet. The cards from the rest are ready to review.
              <div className="row" style={{ marginTop: 8 }}>
                <button className="ghost small" onClick={() => runParts(unfinished, false)} disabled={saving}>Finish the lesson</button>
              </div>
            </div>
          )}
          {savedCount > 0 && (
            <div className="gen-success">
              ✓ Added {savedCount} card{savedCount === 1 ? "" : "s"} to the deck — they're due today in the Dock.
              {savedNote && " A study-note summary was saved to Notes."}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <h2>
          Review
          {candidates && candidates.length > 0 && (
            <span className="count">{keepableCount} of {candidates.length} kept</span>
          )}
        </h2>

        {candidates === null ? (
          <div className="empty">
            {generating ? "Generating cards…" : "Generated cards will appear here for review."}
          </div>
        ) : (
          <>
            <div className="gen-module-row">
              <label className="gen-field-label" style={{ margin: 0 }}>
                Module {autoDetected && <span className="gen-auto">auto-detected</span>}
              </label>
              <select
                value={moduleId}
                onChange={(e) => {
                  const next = e.target.value;
                  setModuleId(next);
                  setAutoDetected(false);
                  setFunctionalArea(areasFor(next)[0] || "");
                }}
              >
                {MODULES.map((m) => (
                  <option key={m.id} value={m.id}>M{m.id} — {m.title.split(",")[0]}</option>
                ))}
              </select>
            </div>
            <div className="gen-module-row">
              <label className="gen-field-label" style={{ margin: 0 }}>Functional area</label>
              <select value={functionalArea} onChange={(e) => setFunctionalArea(e.target.value)}>
                {!areasFor(moduleId).includes(functionalArea) && functionalArea && (
                  <option value={functionalArea}>{functionalArea}</option>
                )}
                {areasFor(moduleId).map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>

            {summary && (
              <div className="gen-summary">
                <div className="gen-card-head">
                  <label className="gen-keep">
                    <input type="checkbox" checked={keepSummary} onChange={() => setKeepSummary((k) => !k)} disabled={summaryOnlySaved} />
                    Also save this summary when I create cards
                  </label>
                  <span className="gen-prio gen-prio-medium">Study note</span>
                </div>
                <label className="gen-field-label">Note title</label>
                <input
                  className="gen-summary-title"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Note title"
                />
                <label className="gen-field-label">Summary</label>
                <textarea
                  className="gen-field"
                  style={{ minHeight: 160 }}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                />
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="ghost" onClick={saveSummaryOnly} disabled={saving || generating || savingSummaryOnly || summaryOnlySaved || !summary.trim()}>
                    {summaryOnlySaved ? "✓ Saved to Notes" : savingSummaryOnly ? "Saving…" : "Save summary to Notes (no cards)"}
                  </button>
                </div>
                {summaryOnlySaved && (
                  <div className="gen-success" style={{ marginTop: 8 }}>
                    Saved to Notes under M{moduleId}{functionalArea ? ` · ${functionalArea}` : ""} — no cards created.
                  </div>
                )}
              </div>
            )}

            {candidates.length === 0 ? (
              <div className="empty">No cards. Add one below or generate again.</div>
            ) : (
              <div className="gen-list">
                {candidates.map((c, i) => (
                  <div className={`gen-card ${c.keep ? "" : "gen-card-off"}`} key={i}>
                    <div className="gen-card-head">
                      <label className="gen-keep">
                        <input type="checkbox" checked={c.keep} onChange={() => toggleKeep(i)} />
                        Keep
                      </label>
                      <div className="gen-head-right">
                        <span
                          className={`gen-prio gen-prio-${c.exam_priority}`}
                          title={c.priority_reason || ""}
                        >
                          {PRIORITY_LABEL[c.exam_priority] || c.exam_priority}
                        </span>
                        <button className="danger small" onClick={() => removeCard(i)}>Remove</button>
                      </div>
                    </div>

                    <div className="gen-meta-row">
                      <input
                        className="gen-topic"
                        value={c.topic}
                        placeholder="Topic"
                        onChange={(e) => updateCard(i, "topic", e.target.value)}
                      />
                      <select
                        className="gen-prio-select"
                        value={c.exam_priority}
                        onChange={(e) => updateCard(i, "exam_priority", e.target.value)}
                      >
                        <option value="high">High-yield</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                    </div>

                    <label className="gen-field-label">Front</label>
                    <textarea
                      className="gen-field"
                      value={c.front}
                      onChange={(e) => updateCard(i, "front", e.target.value)}
                      placeholder="Question / prompt"
                    />
                    <label className="gen-field-label">Back</label>
                    <textarea
                      className="gen-field"
                      value={c.back}
                      onChange={(e) => updateCard(i, "back", e.target.value)}
                      placeholder="Answer"
                    />
                    {kept.length > 0 && (
                      <>
                        <label className="gen-field-label">Diagram</label>
                        <div className="gen-diagram">
                          <select
                            value={kept.some((p) => p.n === c.diagram) ? c.diagram : 0}
                            onChange={(e) => updateCard(i, "diagram", Number(e.target.value))}
                          >
                            <option value={0}>None</option>
                            {kept.map((p) => <option key={p.n} value={p.n}>{p.n}. {p.caption || "Picture"}</option>)}
                          </select>
                          {kept.filter((p) => p.n === c.diagram).map((p) => (
                            <div key={p.n} style={{ width: "100%" }}>
                              <img src={p.url} alt="" />
                              <label className="gen-summarize" style={{ marginTop: 6 }}>
                                <input
                                  type="checkbox"
                                  checked={!!c.diagram_with_question}
                                  onChange={(e) => updateCard(i, "diagram_with_question", e.target.checked)}
                                />
                                Show it with the question, not only with the answer
                              </label>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    {c.priority_reason && (
                      <div className="gen-reason">Why this priority: {c.priority_reason}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="row" style={{ marginTop: 14 }}>
              <button onClick={createCards} disabled={saving || generating || keptCards.length === 0}>
                {saving ? "Saving…" : `Create ${keptCards.length} card${keptCards.length === 1 ? "" : "s"}`}
              </button>
              <button className="ghost" onClick={addBlankCard}>Add a card</button>
            </div>
            <div className="gen-hint" style={{ marginTop: 8 }}>
              All kept cards are saved to <strong>M{moduleId} — {moduleTitle(moduleId)}</strong>
              {functionalArea ? <> · <strong>{functionalArea}</strong></> : ""}.
            </div>
          </>
        )}
      </div>
    </div>
  );
}

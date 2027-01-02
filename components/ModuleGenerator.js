"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MODULES, dayStr } from "../lib/constants";
import { NEW_CARDS_PER_DAY, mergeSections, noteText, placeLesson, planLesson, releaseDates } from "../lib/courseLesson";
import { cardImageFolder, deleteImages, newImagePath, uploadImage } from "../lib/storage";
import { draftKey, dropDraft, keepDraft, loadDrafts } from "../lib/lessonDrafts";
import { fetchAll } from "../lib/backup";
import { readLesson } from "../lib/lessonFile";
import { droppedFiles } from "../lib/droppedFiles";
import { toBase64 } from "../lib/pictures";
import CardDraft from "./CardDraft";
import ReplaceOld from "./ReplaceOld";

const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sessionsOf = (m) => m.areas.flatMap((a) => m.sessions[a]);
const hasDraft = (l) => !!l.cards;
const NOTHING_CAME = "No files arrived from the browser. Choose the folder again, and if the browser asks whether to upload the files, press Upload. You can also drag the folder here.";
const usable = (c) => c.keep && c.front.trim() && c.back.trim();

// Works through one saved module folder, lesson by lesson. Each lesson's place
// in the course comes from its page. Nothing is saved until the student says so.
export default function ModuleGenerator({ session }) {
  const userId = session.user.id;
  const [moduleId, setModuleId] = useState(null);
  const [lessons, setLessons] = useState({}); // key -> lesson
  const [picked, setPicked] = useState({}); // key -> generate this one
  const [savedLessons, setSavedLessons] = useState(new Set()); // sessions with a generated note in the app
  const [openKey, setOpenKey] = useState(null);
  const [reading, setReading] = useState("");
  const [running, setRunning] = useState(null); // { name, at, total }
  const [saving, setSaving] = useState(null); // key
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const stop = useRef(false);
  const folderInput = useRef(null);
  const filesInput = useRef(null);
  const latest = useRef({});
  latest.current = lessons;

  const mod = MODULES.find((m) => m.id === moduleId);
  const rows = useMemo(() => {
    if (!mod) return [];
    const byName = Object.fromEntries(Object.values(lessons).filter((l) => l.moduleId === mod.id).map((l) => [l.session, l]));
    return mod.areas.flatMap((area) => mod.sessions[area].map((name) => ({ area, name, lesson: byName[name] })));
  }, [mod, lessons]);
  const toRun = rows.filter((r) => r.lesson && picked[r.lesson.key] && !hasDraft(r.lesson)).map((r) => r.lesson);
  const spent = rows.reduce((sum, r) => sum + (r.lesson?.cost || 0), 0);
  const busy = !!(reading || running || saving);

  // Lessons generated earlier and not saved yet are still on this computer.
  useEffect(() => {
    loadDrafts(userId)
      .then((drafts) => {
        if (!drafts.length) return;
        setLessons((ls) => ({ ...Object.fromEntries(drafts.map((d) => [d.key, d])), ...ls }));
        setModuleId((m) => m || drafts[0].moduleId);
      })
      .catch(() => {});
  }, [userId]);

  useEffect(() => {
    if (moduleId) loadSaved(moduleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  useEffect(() => {
    if (!running && !saving) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running, saving]);

  async function loadSaved(id) {
    const { data } = await supabase.from("notes").select("title, session").eq("user_id", userId).eq("module_id", id).is("deleted_at", null);
    const names = new Set((data || []).filter((n) => n.session && n.title === n.session).map((n) => n.session));
    setSavedLessons(names);
    return names;
  }

  function update(key, change, keep = true) {
    const next = { ...latest.current[key], ...change };
    latest.current = { ...latest.current, [key]: next };
    setLessons(latest.current);
    if (keep) keepDraft(next).catch(() => setNotice("This browser can't keep drafts, so save your lessons before you close the page."));
    return next;
  }

  function forget(key) {
    const { [key]: _, ...rest } = latest.current;
    latest.current = rest;
    setLessons(rest);
    if (openKey === key) setOpenKey(null);
    return dropDraft(key).catch(() => {});
  }

  // The browser says nothing else when its own upload question is turned down.
  useEffect(() => {
    const inputs = [folderInput.current, filesInput.current];
    const cancelled = () => setError(NOTHING_CAME);
    inputs.forEach((i) => i.addEventListener("cancel", cancelled));
    return () => inputs.forEach((i) => i.removeEventListener("cancel", cancelled));
  }, []);

  // Whatever happens to the files, the page says so.
  async function take(getFiles) {
    setError("");
    try {
      const files = await getFiles();
      if (files.length) await chooseFolder(files);
      else setError(NOTHING_CAME);
    } catch {
      setError("Those files couldn't be opened. If they are in OneDrive, right-click the folder, choose “Always keep on this device”, then try again.");
    }
  }

  function takePicked(e) {
    const files = Array.from(e.target.files);
    e.target.value = "";
    take(() => files);
  }

  async function chooseFolder(fileList) {
    const files = Array.from(fileList).filter((f) => /\.mht(ml)?$/i.test(f.name));
    setError("");
    setNotice("");
    setProblems([]);
    if (!files.length) {
      setError("There are no saved lessons (.mhtml files) in that folder.");
      return;
    }
    const found = {};
    const issues = [];
    try {
      for (const [i, file] of files.entries()) {
        setReading(`Reading lesson ${i + 1} of ${files.length}…`);
        const page = await readLesson(file).catch(() => null);
        if (!page) {
          issues.push(`"${file.name}" couldn't be opened, so it was left out. If it is in OneDrive, right-click it, choose “Always keep on this device”, then try again.`);
          continue;
        }
        const place = placeLesson(page.text);
        if (!place) {
          issues.push(`"${file.name}" isn't a lesson in the course outline, so it was left out.`);
          continue;
        }
        const key = draftKey(userId, place);
        if (found[key]) {
          issues.push(`"${file.name}" is a second copy of ${place.session}, so it was left out.`);
          continue;
        }
        const pictures = page.pictures.filter((p) => p.keep).map(({ n, blob, caption }) => ({ n, blob, caption }));
        const parts = planLesson(place, pictures.map((p) => ({ n: p.n, size: p.blob.size })));
        found[key] = {
          key, moduleId: place.moduleId, area: place.area, session: place.session, topics: place.topics,
          parts, pictures, missing: page.missing, blank: page.blank, results: [], sections: null, cards: null, cost: 0, error: "",
        };
      }
    } finally {
      setReading("");
    }
    const ids = [...new Set(Object.values(found).map((l) => l.moduleId))];
    if (ids.length !== 1) {
      setProblems(issues);
      setError(ids.length ? "That folder holds lessons from more than one module. Choose the folder of a single module." : "None of those files could be used as a lesson.");
      return;
    }
    const saved = await loadSaved(ids[0]);
    // A lesson that has already cost something keeps what came back.
    const merged = { ...latest.current };
    for (const [key, lesson] of Object.entries(found)) if (!merged[key]?.results.some(Boolean)) merged[key] = lesson;
    latest.current = merged;
    setLessons(merged);
    setPicked(Object.fromEntries(Object.values(found).map((l) => [l.key, !l.missing && !l.blank.length && !saved.has(l.session)])));
    setModuleId(ids[0]);
    setProblems(issues);
  }

  async function runPart(lesson, part, token) {
    const diagrams = await Promise.all(
      lesson.pictures
        .filter((p) => part.numbers.includes(p.n))
        .map(async (p) => ({ number: p.n, type: p.blob.type, data: await toBase64(p.blob) })),
    );
    const res = await fetch("/api/generate-cards", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token || ""}` },
      body: JSON.stringify({
        notes: part.text,
        ...(diagrams.length ? { diagrams } : {}),
        lesson: { moduleId: lesson.moduleId, area: lesson.area, session: lesson.session, topics: part.topics, cards: part.cards },
      }),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload) {
      const failure = new Error(payload?.error || "Something went wrong. Try again.");
      failure.stopAll = res.status === 401 || res.status === 429;
      throw failure;
    }
    return payload;
  }

  async function generate() {
    const queue = toRun.map((l) => l.key);
    stop.current = false;
    setError("");
    setNotice("");
    try {
      for (const [i, key] of queue.entries()) {
        if (stop.current) break;
        const lesson = latest.current[key];
        setRunning({ name: lesson.session, at: i + 1, total: queue.length });
        const { data } = await supabase.auth.getSession();
        // Parts that came back before a failure are kept, so they are not paid for twice.
        const todo = lesson.parts.map((_, n) => n).filter((n) => !lesson.results[n]);
        const answers = await Promise.allSettled(todo.map((n) => runPart(lesson, lesson.parts[n], data.session?.access_token)));
        const results = lesson.parts.map((_, n) => lesson.results[n] || null);
        answers.forEach((a, j) => { if (a.status === "fulfilled") results[todo[j]] = a.value; });
        const failed = answers.find((a) => a.status === "rejected");
        const cost = results.reduce((sum, r) => sum + (r?.cost || 0), 0);
        if (failed) {
          const network = failed.reason instanceof TypeError;
          update(key, { results, cost, error: network ? "Couldn't reach the generator. Check your connection." : failed.reason.message });
          if (network || failed.reason.stopAll) {
            setError(`Stopped at ${lesson.session}. ${network ? "Check your connection, then press Generate to carry on." : failed.reason.message}`);
            break;
          }
        } else {
          update(key, {
            results,
            cost,
            error: "",
            sections: mergeSections(lesson.topics, results),
            cards: results.flatMap((r) => r.cards).map((c) => ({ ...c, keep: true })),
          });
        }
      }
    } finally {
      setRunning(null);
    }
  }

  async function saveLesson(lesson) {
    setSaving(lesson.key);
    setError("");
    setNotice("");
    const uploaded = [];
    let noteId = null;
    const upload = async (picture, folder) => {
      const path = newImagePath(userId, folder, picture.blob.type === "image/jpeg" ? "jpg" : "png");
      await uploadImage(path, picture.blob);
      uploaded.push(path);
      return path;
    };
    try {
      const noteImages = [];
      for (const p of lesson.pictures) noteImages.push(await upload(p, "notes"));
      const captions = lesson.pictures.length
        ? `\n\n\nDIAGRAMS\n\n${lesson.pictures.map((p, i) => `${i + 1}. ${p.caption || "Formula or picture"}`).join("\n")}`
        : "";

      const cards = lesson.cards.filter(usable);
      const waiting = await fetchAll("cards", userId, {
        columns: "due_date",
        filter: (q) => q.eq("step", 0).not("session", "is", null).gte("due_date", dayStr(new Date())),
      });
      const dates = releaseDates(cards.length, waiting.map((c) => c.due_date));
      const cardRows = [];
      for (const [i, c] of cards.entries()) {
        const picture = lesson.pictures.find((p) => p.n === c.diagram);
        cardRows.push({
          user_id: userId,
          module_id: lesson.moduleId,
          functional_area: lesson.area,
          session: lesson.session,
          topic: c.topic,
          front: c.front.trim(),
          back: c.back.trim(),
          exam_priority: c.exam_priority,
          step: 0,
          due_date: dates[i],
          image_path: picture ? await upload(picture, cardImageFolder(c.diagram_with_question)) : null,
        });
      }

      const { data: note, error: noteError } = await supabase
        .from("notes")
        .insert({
          user_id: userId,
          module_id: lesson.moduleId,
          functional_area: lesson.area,
          session: lesson.session,
          title: lesson.session,
          content: noteText(lesson.sections) + captions,
          image_paths: noteImages,
        })
        .select("id")
        .single();
      if (noteError) throw noteError;
      noteId = note.id;
      if (cardRows.length) {
        const { error: cardError } = await supabase.from("cards").insert(cardRows);
        if (cardError) throw cardError;
      }
      await forget(lesson.key);
      setSavedLessons((s) => new Set(s).add(lesson.session));
      setPicked((p) => ({ ...p, [lesson.key]: false }));
      const last = dates[dates.length - 1];
      setNotice(`Saved ${lesson.session}: one note and ${many(cardRows.length, "card")}${last ? `, ready to review between ${dates[0]} and ${last}` : ""}.`);
    } catch {
      if (noteId) await supabase.from("notes").delete().eq("id", noteId);
      await deleteImages(uploaded).catch(() => {});
      setError(`${lesson.session} wasn't saved. Your draft is still here: try again.`);
    } finally {
      setSaving(null);
    }
  }

  function discard(lesson) {
    if (!window.confirm(`Discard the draft of ${lesson.session}?\n\nMaking it again costs Claude credit.`)) return;
    forget(lesson.key);
  }

  const savedCount = mod ? sessionsOf(mod).filter((s) => savedLessons.has(s)).length : 0;

  return (
    <div className="card">
      <h2>Generate a whole module</h2>
      <div className="note-form">
        <div className="gen-hint">
          On your computer, choose the folder of one module. Every saved lesson in it gets one note, with a section for each
          topic, and about 10 to 15 cards. You check each lesson before it is saved.
        </div>
        <div
          className={`gen-drop ${dragOver ? "gen-drop-over" : ""}`}
          onDragOver={() => setDragOver(true)}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { setDragOver(false); if (!busy) take(() => droppedFiles(e.dataTransfer)); }}
        >
          <div className="gen-hint">
            Drag the module&apos;s folder here, or choose it. On Windows the folder can look empty while you choose it: press
            Upload anyway, and again if the browser asks.
          </div>
          <div className="row">
            <button className="small" disabled={busy} onClick={() => folderInput.current.click()}>Choose folder</button>
            <button className="ghost small" disabled={busy} onClick={() => filesInput.current.click()}>Choose files instead</button>
          </div>
          <input ref={folderInput} type="file" webkitdirectory="" multiple hidden aria-label="Choose a module folder" onChange={takePicked} />
          <input ref={filesInput} type="file" accept=".mhtml,.mht" multiple hidden aria-label="Choose lesson files" onChange={takePicked} />
        </div>
        {reading && <div className="gen-hint" role="status">{reading}</div>}
        {problems.map((p) => <div className="gen-warning" key={p}>{p}</div>)}
        {error && <div className="gen-error" role="alert">{error}</div>}
        {notice && <div className="gen-success" role="status">{notice}</div>}
      </div>

      {mod && (
        <>
          <h3 className="mg-title">Module {mod.id}: {mod.title}</h3>
          <div className="mg-list">
            {rows.map(({ area, name, lesson }, i) => (
              <div key={name}>
                {area !== rows[i - 1]?.area && <div className="eyebrow mg-area">{area}</div>}
                <LessonRow
                  name={name}
                  lesson={lesson}
                  saved={savedLessons.has(name)}
                  picked={!!picked[lesson?.key]}
                  open={!!lesson && openKey === lesson.key}
                  busy={busy}
                  saving={saving === lesson?.key}
                  onPick={() => setPicked((p) => ({ ...p, [lesson.key]: !p[lesson.key] }))}
                  onOpen={() => setOpenKey(openKey === lesson.key ? null : lesson.key)}
                  onChange={(change) => update(lesson.key, change)}
                  onSave={() => saveLesson(lesson)}
                  onDiscard={() => discard(lesson)}
                />
              </div>
            ))}
          </div>

          <div className="row" style={{ marginTop: 14 }}>
            <button onClick={generate} disabled={busy || !toRun.length}>
              {running ? `Generating ${running.at} of ${running.total}…` : `Generate ${many(toRun.length, "lesson")}`}
            </button>
            {running && <button className="ghost" onClick={() => { stop.current = true; }}>Stop after this lesson</button>}
          </div>
          <div className="gen-hint" style={{ marginTop: 8 }} role="status">
            {running ? `Working on ${running.name}. Keep this page open: a lesson takes a minute or two. ` : ""}
            {spent > 0 && `The drafts on this page have cost about $${spent.toFixed(2)} of Claude credit. `}
            New cards arrive at most {NEW_CARDS_PER_DAY} a day.
          </div>

          <ReplaceOld
            key={mod.id}
            userId={userId}
            mod={mod}
            ready={savedCount === sessionsOf(mod).length}
            progress={`${savedCount} of ${sessionsOf(mod).length} lessons saved`}
          />
        </>
      )}
    </div>
  );
}

function LessonRow({ name, lesson, saved, picked, open, busy, saving, onPick, onOpen, onChange, onSave, onDiscard }) {
  const draft = lesson && hasDraft(lesson);
  let status = saved ? "In the app" : "Not in this folder";
  if (draft) status = "Ready to check";
  else if (lesson?.error) status = "Not finished";
  else if (lesson && !saved) status = `${many(lesson.topics.length, "topic")}, ${many(lesson.pictures.length, "picture")}`;
  return (
    <div className={`mg-row ${draft ? "mg-row-ready" : ""}`}>
      <div className="mg-row-head">
        {lesson && !draft ? (
          <label className="gen-keep"><input type="checkbox" checked={picked} disabled={busy} onChange={onPick} />{name}</label>
        ) : (
          <span className="mg-name">{name}</span>
        )}
        <span className={`mg-status ${saved && !draft ? "mg-status-saved" : ""}`}>{status}</span>
        {draft && <button className="ghost small" onClick={onOpen} aria-expanded={open}>{open ? "Close" : "Check it"}</button>}
      </div>
      {lesson?.missing > 0 && !draft && (
        <div className="gen-warning">
          {many(lesson.missing, "picture")} didn&apos;t load before this page was saved. Save it again, scrolling slowly to the bottom first, then choose the folder again.
        </div>
      )}
      {lesson?.blank?.length > 0 && !draft && (
        <div className="gen-warning">
          {many(lesson.blank.length, "interactive graphic")} saved blank{lesson.blank.some(Boolean) && ` (${lesson.blank.filter(Boolean).join("; ")})`}. Save the page again once you can see the graphic, then choose the folder again. Or tick the lesson to go without it.
        </div>
      )}
      {saved && lesson && picked && !draft && <div className="gen-warning">This lesson is already in the app. Saving it again adds a second copy.</div>}
      {lesson?.error && !draft && <div className="gen-error">{lesson.error}</div>}
      {draft && open && <LessonDraft lesson={lesson} busy={busy} saving={saving} onChange={onChange} onSave={onSave} onDiscard={onDiscard} />}
    </div>
  );
}

function LessonDraft({ lesson, busy, saving, onChange, onSave, onDiscard }) {
  const [urls, setUrls] = useState([]);
  useEffect(() => {
    const made = lesson.pictures.map((p) => ({ n: p.n, caption: p.caption, url: URL.createObjectURL(p.blob) }));
    setUrls(made);
    return () => made.forEach((p) => URL.revokeObjectURL(p.url));
  }, [lesson.pictures]);
  const empty = lesson.sections.filter((s) => !s.content.trim());
  const kept = lesson.cards.filter(usable).length;
  const setCard = (i, change) => onChange({ cards: lesson.cards.map((c, j) => (j === i ? { ...c, ...change } : c)) });

  return (
    <div className="mg-draft">
      {empty.length > 0 && (
        <div className="gen-warning">The note has nothing for {empty.map((s) => s.topic).join(", ")}. Write it below, or leave it out.</div>
      )}
      <div className="eyebrow">Note</div>
      {lesson.sections.map((s, i) => (
        <label key={s.topic}>
          <span className="gen-field-label">{s.topic}</span>
          <textarea
            className="gen-field mg-section"
            value={s.content}
            onChange={(e) => onChange({ sections: lesson.sections.map((x, j) => (j === i ? { ...x, content: e.target.value } : x)) })}
          />
        </label>
      ))}
      {urls.length > 0 && (
        <div className="gen-pics">
          {urls.map((p) => <div className="gen-pic" key={p.n}><img src={p.url} alt="" /><span>{p.n}. {p.caption || "Formula or picture"}</span></div>)}
        </div>
      )}
      <div className="eyebrow">Cards: {kept} of {lesson.cards.length} kept</div>
      {lesson.cards.map((c, i) => (
        <CardDraft
          key={i}
          card={c}
          pictures={urls}
          topics={lesson.topics}
          onChange={(field, value) => setCard(i, { [field]: value })}
          onRemove={() => onChange({ cards: lesson.cards.filter((_, j) => j !== i) })}
        />
      ))}
      <div className="row">
        <button onClick={onSave} disabled={busy}>{saving ? "Saving…" : `Save the note and ${many(kept, "card")}`}</button>
        <button className="ghost" onClick={onDiscard} disabled={busy}>Discard this draft</button>
      </div>
    </div>
  );
}

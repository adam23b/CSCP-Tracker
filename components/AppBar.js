"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { MENU_ITEMS, MENU_SETTINGS_PATH, arrangeMenu, menuFromCookies, menuHref, parseMenu } from "../lib/menu";

// The menu bar and the Ctrl+K jump list, as Tracker, CSCP and Health show them.
// What is in the bar is the owner's choice, made in Notes and carried to this
// app in a cookie (lib/menu.js).
//
// This is app/AppBar.tsx from the Tracker and Health repositories with the
// types taken off, and lib/menu.js is their lib/menu.ts the same way. Change
// them all together.

const WORDS = {
    more: "More",
    choose: "Choose what shows",
    goTo: "Go to",
    placeholder: "Jump to an app or a page...",
    here: "Here",
    apps: "Go to",
    nothing: "Nothing matches that.",
    move: "move",
    open: "open",
    close: "close",
    add: "Add",
    addTask: "Add task",
    addNote: "New note",
    addIssue: "Add Tracker issue",
    addHint: "Type what to add, then press Enter.",
    addingNow: "Adding...",
    searching: "Searching...",
    openIt: "Open",
    signIn: "Sign in to Notes in this browser to search it and add to it from here.",
    failed: "That could not be added just now. Try again in a moment.",
};
function MoreMenu({ items, href, current, settings, words }) {
    const [open, setOpen] = useState(false);
    const box = useRef(null);
    useEffect(() => {
        if (!open)
            return;
        const away = (e) => {
            if (!box.current?.contains(e.target))
                setOpen(false);
        };
        const esc = (e) => {
            if (e.key === "Escape")
                setOpen(false);
        };
        document.addEventListener("mousedown", away);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("mousedown", away);
            document.removeEventListener("keydown", esc);
        };
    }, [open]);
    return (<div className="appbar-more" ref={box}>
      <button type="button" className={`appbar-more-btn${items.some((item) => item.key === current) ? " here" : ""}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        {words.more}
        <span aria-hidden="true">&#9662;</span>
      </button>
      {open && (<div className="appbar-menu">
          {items.map((item) => (<a key={item.key} href={href(item)} aria-current={item.key === current ? "page" : undefined}>
              {item.label}
            </a>))}
          <a href={settings} className="appbar-menu-edit">
            {words.choose}
          </a>
        </div>)}
    </div>);
}
/**
 * Ctrl+K: type a few letters of an app or a page and press Enter.
 *
 * An app can also let it find things and add things. `search` looks through
 * the app's own content. `reach` asks Notes as well, straight from the
 * browser and as whoever is signed in to Notes in it, so this app's server
 * never sees Notes and holds no key to it; someone not signed in to Notes is
 * told so and gets nothing. Typed text then goes to those two places and
 * nowhere else. With neither, as in Health, nothing typed leaves the browser.
 *
 * Adding: a task or a note goes to Notes, an issue to Tracker. Starting with
 * "+" skips the search, so "+ call the bank" and Enter adds it: as an issue
 * in Tracker, where that is the thing to add, and as a task anywhere else.
 */
function JumpList({ targets, words, notesAt: notesLive, search, reach, addIssue, onClose, }) {
    const router = useRouter();
    const [q, setQ] = useState("");
    const [active, setActive] = useState(0);
    const [own, setOwn] = useState([]);
    const [far, setFar] = useState([]);
    const [busy, setBusy] = useState(false);
    const [signedOut, setSignedOut] = useState(false);
    const [said, setSaid] = useState(null);
    const input = useRef(null);
    const list = useRef(null);
    const turn = useRef(0);
    const working = useRef(false);
    // Once Notes has said nobody is signed in, it is not asked again while this list stays open.
    const notesOut = useRef(false);
    // An app being run on the developer's own machine asks the Notes running beside it, not the live one.
    const notesAt = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) ? "http://localhost:3000" : notesLive;
    useEffect(() => {
        input.current?.focus();
    }, []);
    const raw = q.trim();
    const adding = raw.startsWith("+");
    const text = (adding ? raw.slice(1) : raw).trim();
    const query = text.toLowerCase();
    const finds = Boolean(search || reach);
    // Look things up after a short pause in typing; an answer to an earlier query is dropped.
    useEffect(() => {
        const stamp = ++turn.current;
        if (!finds || adding || text.length < 2) {
            setOwn([]);
            setFar([]);
            setBusy(false);
            return;
        }
        setBusy(true);
        const timer = setTimeout(() => {
            const mine = search ? search(text).catch(() => []) : Promise.resolve([]);
            const theirs = reach && !notesOut.current
                ? fetch(notesAt + "/api/across/search", {
                    method: "POST",
                    credentials: "include",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ q: text, tracker: reach === "everything" }),
                })
                    .then(async (res) => {
                    if (res.status === 401) {
                        notesOut.current = true;
                        setSignedOut(true);
                    }
                    if (!res.ok)
                        return [];
                    const found = (await res.json());
                    return (found.hits ?? []).map((h) => ({ ...h, away: true }));
                })
                    .catch(() => [])
                : Promise.resolve([]);
            void mine.then((hits) => stamp === turn.current && setOwn(hits));
            void theirs.then((hits) => stamp === turn.current && setFar(hits));
            void Promise.all([mine, theirs]).then(() => stamp === turn.current && setBusy(false));
        }, 180);
        return () => clearTimeout(timer);
    }, [text, adding, finds, search, reach, notesAt]);
    const quoted = "\u201c" + text + "\u201d";
    const offer = (add, label, hint) => ({ id: "add:" + add, group: words.add, title: label + " " + quoted, hint, href: "", away: false, add });
    const toNotes = reach ? [offer("task", words.addTask, "Notes"), offer("note", words.addNote, "Notes")] : [];
    const toTracker = addIssue || reach ? [offer("issue", words.addIssue, "Tracker")] : [];
    const adds = text.length < 2 ? [] : addIssue ? [...toTracker, ...toNotes] : [...toNotes, ...toTracker];
    const pages = targets.filter((t) => !query || t.title.toLowerCase().includes(query) || (t.hint ?? "").toLowerCase().includes(query));
    const hits = [...own, ...far].map((h, i) => ({ id: "hit:" + i + ":" + h.href, group: h.group, title: h.title, hint: h.hint, href: h.href, away: Boolean(h.away) }));
    const found = adding ? [] : [...pages, ...hits];
    const items = [...found, ...adds];
    const at = items.length ? Math.min(active, items.length - 1) : 0;
    useEffect(() => {
        list.current?.querySelector(".cp-item.active")?.scrollIntoView({ block: "nearest" });
    }, [at, items.length]);
    const capture = async (kind) => {
        if (working.current)
            return;
        working.current = true;
        setBusy(true);
        let done;
        try {
            if (kind === "issue" && addIssue) {
                done = await addIssue(text, window.location.pathname);
            }
            else {
                const res = await fetch(notesAt + "/api/across/add", {
                    method: "POST",
                    credentials: "include",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ kind, text }),
                });
                done = res.status === 401 ? { ok: false, message: words.signIn } : res.ok ? (await res.json()) : { ok: false, message: words.failed };
            }
        }
        catch {
            done = { ok: false, message: words.failed };
        }
        working.current = false;
        setBusy(false);
        setSaid(done);
        if (done.ok) {
            setQ("");
            setActive(0);
        }
        input.current?.focus();
    };
    const go = (item) => {
        if (item.add) {
            void capture(item.add);
            return;
        }
        onClose();
        if (item.away)
            window.location.assign(item.href);
        else
            router.push(item.href);
    };
    const onKeyDown = (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive(Math.min(at + 1, items.length - 1));
        }
        else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive(Math.max(at - 1, 0));
        }
        else if (e.key === "Enter") {
            e.preventDefault();
            if (items[at])
                go(items[at]);
        }
        else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
        }
    };
    let group = "";
    const row = (item, i) => {
        const header = item.group !== group ? <div className="cp-group">{item.group}</div> : null;
        group = item.group;
        return (<div key={item.id}>
        {header}
        <button type="button" className={"cp-item" + (i === at ? " active" : "") + (item.add ? " cp-add" : "")} onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(item)}>
          <span className="cp-item-title">{item.title}</span>
          {item.hint ? <span className="cp-item-sub">{item.hint}</span> : null}
          {item.away ? (<span className="cp-item-ext" aria-hidden="true">
              &#8599;
            </span>) : null}
        </button>
      </div>);
    };
    return (<div className="cp-backdrop" onMouseDown={onClose}>
      <div className="cp" role="dialog" aria-label={words.goTo} onMouseDown={(e) => e.stopPropagation()}>
        <input ref={input} className="cp-input" type="text" value={q} placeholder={words.placeholder} autoComplete="off" spellCheck={false} onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            if (said)
                setSaid(null);
        }} onKeyDown={onKeyDown}/>
        <div className="cp-list" ref={list}>
          {said ? (<div className={"cp-said" + (said.ok ? "" : " bad")} role="status">
              <span>{said.message}</span>
              {said.ok && said.href ? <a href={said.href}>{words.openIt}</a> : null}
            </div>) : null}
          {found.map((item, i) => row(item, i))}
          {!adding && found.length === 0 && text && !busy ? <div className="cp-empty">{words.nothing}</div> : null}
          {adding && adds.length === 0 && !said ? <div className="cp-empty">{words.addHint}</div> : null}
          {signedOut && reach && !adding && text.length >= 2 ? (<div className="cp-empty">
              {words.signIn} <a href={notesAt}>Notes &#8599;</a>
            </div>) : null}
          {adds.map((item, i) => row(item, found.length + i))}
        </div>
        <div className="cp-foot">
          <span>&uarr;&darr; {words.move}</span>
          <span>&crarr; {words.open}</span>
          <span>esc {words.close}</span>
          {reach || addIssue ? <span>+ {words.add.toLowerCase()}</span> : null}
          {busy ? <span className="cp-busy">{adding ? words.addingNow : words.searching}</span> : null}
        </div>
      </div>
    </div>);
}
export default function AppBar({ here, hosts, menu, pages = [], loadPages, search, reach, addIssue, words: given, }) {
    const words = { ...WORDS, ...given };
    const [fromBrowser, setFromBrowser] = useState(undefined);
    const [open, setOpen] = useState(false);
    const [mod, setMod] = useState("Ctrl");
    const [loaded, setLoaded] = useState(null);
    useEffect(() => {
        if (/Mac|iPhone|iPad/.test(navigator.platform))
            setMod("⌘");
        setFromBrowser(menuFromCookies(document.cookie));
    }, []);
    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
                e.preventDefault();
                setOpen((o) => !o);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    useEffect(() => {
        if (!open || loaded || !loadPages)
            return;
        let live = true;
        loadPages()
            .then((found) => live && setLoaded(found))
            .catch(() => live && setLoaded([]));
        return () => {
            live = false;
        };
    }, [open, loaded, loadPages]);
    const carried = menu !== undefined ? menu : fromBrowser;
    const ready = carried !== undefined;
    const { shown, more } = useMemo(() => arrangeMenu(parseMenu(carried)), [carried]);
    const href = (item) => menuHref(item, here, hosts);
    const settings = `${hosts.notes}${MENU_SETTINGS_PATH}`;
    const targets = [
        ...[...pages, ...(loaded ?? [])].map((p, i) => ({ id: `page:${i}:${p.href}`, group: words.here, title: p.title, hint: p.hint, href: p.href, away: false })),
        ...MENU_ITEMS.map((item) => ({ id: `app:${item.key}`, group: words.apps, title: item.label, href: href(item), away: item.app !== here })),
    ];
    return (<>
      <nav className="appbar" aria-label="Apps">
        {/* Until the choice is known the links hold their place unseen, so the bar never shows one menu and then another. */}
        <div className="appbar-links" style={ready ? undefined : { visibility: "hidden" }}>
          {shown.map((item) => item.app === here ? (<Link key={item.key} href={item.path} aria-current="page">
                {item.label}
              </Link>) : (<a key={item.key} href={href(item)}>
                {item.label}
              </a>))}
        </div>
        <div className="appbar-end">
          {ready && more.length > 0 ? <MoreMenu items={more} href={href} current={here} settings={settings} words={words}/> : null}
          <button type="button" className="appbar-search" onClick={() => setOpen(true)} title={`${words.goTo} (${mod}+K)`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7"/>
              <path d="M20 20l-3.5-3.5"/>
            </svg>
            <span className="appbar-search-label">{words.goTo}</span>
            <kbd>{mod} K</kbd>
          </button>
        </div>
      </nav>
      {open && <JumpList targets={targets} words={words} notesAt={hosts.notes} search={search} reach={reach} addIssue={addIssue} onClose={() => setOpen(false)}/>}
    </>);
}

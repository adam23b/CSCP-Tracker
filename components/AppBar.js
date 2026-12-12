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
    nothing: "Nothing to jump to matches that. To search notes and tasks, open Notes and press Ctrl+K there.",
    move: "move",
    open: "open",
    close: "close",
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

/** Ctrl+K: type a few letters of an app or a page and press Enter. Nothing typed here leaves the browser. */
function JumpList({ targets, words, onClose }) {
    const router = useRouter();
    const [q, setQ] = useState("");
    const [active, setActive] = useState(0);
    const input = useRef(null);
    const list = useRef(null);

    useEffect(() => {
        input.current?.focus();
    }, []);

    const query = q.trim().toLowerCase();
    const items = targets.filter((t) => !query || t.title.toLowerCase().includes(query) || (t.hint ?? "").toLowerCase().includes(query));
    const at = items.length ? Math.min(active, items.length - 1) : 0;

    useEffect(() => {
        list.current?.querySelector(".cp-item.active")?.scrollIntoView({ block: "nearest" });
    }, [at, items.length]);

    const go = (target) => {
        onClose();
        if (target.away)
            window.location.assign(target.href);
        else
            router.push(target.href);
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
    return (<div className="cp-backdrop" onMouseDown={onClose}>
      <div className="cp" role="dialog" aria-label={words.goTo} onMouseDown={(e) => e.stopPropagation()}>
        <input ref={input} className="cp-input" type="text" value={q} placeholder={words.placeholder} autoComplete="off" spellCheck={false} onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
        }} onKeyDown={onKeyDown}/>
        <div className="cp-list" ref={list}>
          {items.map((item, i) => {
            const header = item.group !== group ? <div className="cp-group">{item.group}</div> : null;
            group = item.group;
            return (<div key={item.id}>
                {header}
                <button type="button" className={`cp-item${i === at ? " active" : ""}`} onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => go(item)}>
                  <span className="cp-item-title">{item.title}</span>
                  {item.hint ? <span className="cp-item-sub">{item.hint}</span> : null}
                  {item.away ? (<span className="cp-item-ext" aria-hidden="true">
                      &#8599;
                    </span>) : null}
                </button>
              </div>);
        })}
          {items.length === 0 ? <div className="cp-empty">{words.nothing}</div> : null}
        </div>
        <div className="cp-foot">
          <span>&uarr;&darr; {words.move}</span>
          <span>&crarr; {words.open}</span>
          <span>esc {words.close}</span>
        </div>
      </div>
    </div>);
}

export default function AppBar({ here, hosts, menu, pages = [], loadPages, words: given, }) {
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
      {open && <JumpList targets={targets} words={words} onClose={() => setOpen(false)}/>}
    </>);
}

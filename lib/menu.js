
/** Everything the bar can hold, in the order it shows until someone chooses otherwise. */
export const MENU_ITEMS = [
    { key: "home", label: "Home", app: "notes", path: "/" },
    { key: "notes", label: "Notes", app: "notes", path: "/notes" },
    { key: "tasks", label: "Tasks", app: "notes", path: "/tasks" },
    { key: "projects", label: "Projects", app: "notes", path: "/projects" },
    { key: "opportunities", label: "Job search", app: "notes", path: "/opportunities" },
    { key: "money", label: "Money", app: "notes", path: "/money" },
    { key: "boards", label: "Boards", app: "notes", path: "/boards" },
    { key: "calendar", label: "Calendar", app: "notes", path: "/calendar" },
    { key: "meetings", label: "Meetings", app: "notes", path: "/meetings" },
    { key: "people", label: "People", app: "notes", path: "/people" },
    { key: "review", label: "Weekly review", app: "notes", path: "/review" },
    { key: "plan", label: "Plan", app: "notes", path: "/plan" },
    { key: "ask", label: "Ask", app: "notes", path: "/ask" },
    { key: "tracker", label: "Tracker", app: "tracker", path: "/" },
    { key: "cscp", label: "CSCP", app: "cscp", path: "/" },
    { key: "health", label: "Health", app: "health", path: "/" },
    { key: "tucker", label: "Tucker Tracker", app: "tucker", path: "/" },
];

/** Always in the bar and always first: the way back, whatever else is hidden. */
export const MENU_PINNED = "home";

/** Where in Notes the bar is chosen. */
export const MENU_SETTINGS_PATH = "/settings#menu";

export const MENU_COOKIE = "clash_menu";

/**
 * What the cookie holds for someone who has made no choice: everything shows.
 * Having the cookie at all says "this browser has been signed in to Notes",
 * which is how Health knows whether the bar belongs on its pages.
 */
export const MENU_EVERYTHING = "~";

const KEY = /^[a-z]{1,24}$/;

/** The stored form: shown keys joined by dots, a tilde, then the hidden ones. "home.tasks.tracker~money.boards" */
export function formatMenu(choice) {
    return `${choice.shown.join(".")}~${choice.hidden.join(".")}`;
}

/** Read the stored form back. Anything that is not one comes back as null, which means "no choice made". */
export function parseMenu(raw) {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > 600)
        return null;
    let text = raw;
    try {
        text = decodeURIComponent(raw);
    }
    catch {
        return null;
    }
    const parts = text.split("~");
    if (parts.length !== 2)
        return null;
    const keys = (part) => (part === "" ? [] : part.split("."));
    const shown = keys(parts[0]);
    const hidden = keys(parts[1]);
    if (![...shown, ...hidden].every((k) => KEY.test(k)))
        return null;
    return { shown, hidden };
}

/**
 * The bar for a choice: what shows, in order, and what sits under "More".
 * Home is always shown first. Names that are no longer items are dropped, a
 * name listed twice counts once, and an item the choice has never heard of is
 * shown at the end, so a new app turns up without anyone having to look for it.
 */
export function arrangeMenu(choice) {
    const byKey = new Map(MENU_ITEMS.map((item) => [item.key, item]));
    const pinned = byKey.get(MENU_PINNED);
    if (!choice)
        return { shown: [...MENU_ITEMS], more: [] };

    const seen = new Set([MENU_PINNED]);
    const take = (keys) => {
        const items = [];
        for (const key of keys) {
            const item = byKey.get(key);
            if (!item || seen.has(key))
                continue;
            seen.add(key);
            items.push(item);
        }
        return items;
    };
    const shown = [pinned, ...take(choice.shown)];
    const hidden = new Set(take(choice.hidden).map((item) => item.key));
    for (const item of MENU_ITEMS)
        if (!seen.has(item.key))
            shown.push(item);
    // What is under "More" keeps the usual order: it is a place to look things up, not to arrange.
    return { shown, more: MENU_ITEMS.filter((item) => hidden.has(item.key)) };
}

/** The choice as it should be stored: only real items, each once, Home left out because it is not a choice. */
export function tidyMenu(choice) {
    if (!choice)
        return null;
    const { shown, more } = arrangeMenu(choice);
    return { shown: shown.filter((item) => item.key !== MENU_PINNED).map((item) => item.key), hidden: more.map((item) => item.key) };
}

/**
 * Where an item leads from a page in the app `here`. Inside its own app it is
 * a plain path; in another app it is that app's own page. Tracker needs no
 * special way in: it sends a browser that is not signed in to it through its
 * sign-on with Notes by itself, and lets a signed-in one straight through.
 */
export function menuHref(item, here, hosts) {
    if (item.app === here)
        return item.path;
    return `${hosts[item.app]}${item.path}`;
}

/** The domain the cookie is set on, so every app of the family can read it. Null for anything else (localhost, previews). */
export function menuCookieDomain(hostname) {
    const name = hostname.toLowerCase();
    for (const parent of ["clashapp.online", "tuckertracker.com"]) {
        if (name === parent || name.endsWith(`.${parent}`))
            return `.${parent}`;
    }
    return null;
}

/** The line to hand to `document.cookie` to keep a choice for a year. */
export function menuCookie(value, hostname, secure) {
    const domain = menuCookieDomain(hostname);
    return [
        `${MENU_COOKIE}=${value}`,
        "Path=/",
        `Max-Age=${60 * 60 * 24 * 365}`,
        "SameSite=Lax",
        ...(domain ? [`Domain=${domain}`] : []),
        ...(secure ? ["Secure"] : []),
    ].join("; ");
}

/** The choice a browser is carrying, out of its `document.cookie` or a Cookie header. */
export function menuFromCookies(cookies) {
    for (const part of (cookies ?? "").split(";")) {
        const at = part.indexOf("=");
        if (at > 0 && part.slice(0, at).trim() === MENU_COOKIE)
            return part.slice(at + 1).trim() || null;
    }
    return null;
}

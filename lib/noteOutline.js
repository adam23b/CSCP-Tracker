import { MODULES, isReferenceNote } from "./constants";

// "01", "02"… as in the numbered folders of the course.
export const orderNumber = (i) => String(i + 1).padStart(2, "0");

const oldestFirst = (a, b) => ((a.created_at || "") < (b.created_at || "") ? -1 : 1);

// Notes in reading order: module, then section (functional area), then lesson.
// A lesson's own note (named after it) comes before other notes on that lesson.
// Numbers come from the course outline, so they stay the same when a note is missing.
export function noteOutline(notes) {
  const left = new Set([...notes].sort(oldestFirst));
  const take = (test) => {
    const found = [...left].filter(test);
    found.forEach((n) => left.delete(n));
    return found;
  };
  const modules = MODULES.map((m, i) => {
    const mine = (n) => n.module_id === m.id;
    const reference = take((n) => mine(n) && isReferenceNote(n));
    const areas = m.areas
      .map((name, a) => {
        const lessons = m.sessions[name].flatMap((session, s) => {
          const here = (n) => mine(n) && n.functional_area === name && n.session === session;
          return [...take((n) => here(n) && n.title === session), ...take(here)].map((note) => ({ note, number: orderNumber(s) }));
        });
        const others = take((n) => mine(n) && n.functional_area === name).map((note) => ({ note, number: "" }));
        return { name, number: orderNumber(a), rows: [...lessons, ...others] };
      })
      .filter((area) => area.rows.length);
    const loose = take(mine);
    const count = reference.length + loose.length + areas.reduce((sum, area) => sum + area.rows.length, 0);
    return { id: m.id, number: orderNumber(i), title: m.title, reference, areas, loose, count };
  });
  return { modules, general: [...left] };
}

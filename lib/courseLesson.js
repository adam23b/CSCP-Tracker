// Works out where a saved lesson belongs in the course from the page itself,
// so nothing has to be guessed. Shared with the tests: no browser code here.
import { MODULES, dayStr } from "./constants";
import { splitLesson } from "./lessonParts";

export const NEW_CARDS_PER_DAY = 15;

const plain = (s) => (s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const paragraphs = (text) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

// A lesson page reads: its name, a list of its name and topics, then the
// lesson. Returns { moduleId, area, session, topics, body }, or null when the
// page is not a lesson in the course.
export function placeLesson(text) {
  const paras = paragraphs(text).filter((p) => !/^\[audio\]/i.test(p));
  const name = plain(paras[0]);
  let place = null;
  for (const m of MODULES) {
    for (const area of m.areas) {
      const session = m.sessions[area].find((s) => plain(s) === name);
      if (session) place = { moduleId: m.id, area, session };
    }
  }
  if (!place) return null;

  let end = 1;
  const topics = [];
  while (paras[end]?.startsWith("- ")) topics.push(...paras[end++].split("\n").map((l) => l.replace(/^- /, "").trim()));
  if (plain(topics[0]) === name) topics.shift();
  // A page without the list still gets one topic: the lesson itself.
  return { ...place, topics: topics.length ? [...new Set(topics)] : [place.session], body: paras.slice(end).join("\n\n") };
}

// Headings can carry a prefix, as in "Quantitative Methods: Time-Series Forecasting".
const isHeading = (para, topic) => para === topic || para.endsWith(`: ${topic}`);

// Returns [{ text, numbers, topics, cards }]: the topics each part covers, in
// course order, and how many cards to ask for. 10 to 15 cards for the lesson.
export function planLesson({ body, topics }, pictures) {
  const parts = splitLesson(body, pictures);
  const length = parts.reduce((sum, p) => sum + p.text.length, 0);
  const total = Math.max(cardsFor(length), parts.length);
  let current = 0;
  const planned = parts.map((part) => {
    const covered = new Set();
    for (const para of paragraphs(part.text)) {
      const next = topics.findIndex((t, i) => i >= current && isHeading(para, t));
      if (next >= 0) current = next;
      covered.add(topics[current]); // text before a heading belongs to the topic already open
    }
    if (!covered.size) covered.add(topics[current]);
    return { ...part, topics: [...covered] };
  });
  // Share the cards out by length, and give what rounding leaves to the longest parts.
  const cards = planned.map((p) => Math.max(1, Math.floor((total * p.text.length) / (length || 1))));
  const byLength = planned.map((_, i) => i).sort((a, b) => planned[b].text.length - planned[a].text.length);
  for (let i = 0, left = total - cards.reduce((a, b) => a + b, 0); left > 0; i += 1, left -= 1) cards[byLength[i % byLength.length]] += 1;
  return planned.map((p, i) => ({ ...p, cards: cards[i] }));
}

export const cardsFor = (length) => Math.min(15, 10 + Math.floor(length / 10000));

// Joins the note sections from each part: one per topic, in course order.
export function mergeSections(topics, results) {
  return topics.map((topic) => ({
    topic,
    content: results.flatMap((r) => r.sections || []).filter((s) => s.topic === topic && s.content).map((s) => s.content).join("\n\n"),
  }));
}

export const noteText = (sections) =>
  sections.filter((s) => s.content.trim()).map((s) => `${s.topic.toUpperCase()}\n\n${s.content.trim()}`).join("\n\n\n");

// Dates for new cards, at most perDay on any one day. taken: the dates of new
// cards already waiting.
export function releaseDates(count, taken, from = new Date(), perDay = NEW_CARDS_PER_DAY) {
  const used = {};
  for (const d of taken) used[d] = (used[d] || 0) + 1;
  const dates = [];
  const day = new Date(from);
  while (dates.length < count) {
    const key = dayStr(day);
    for (let n = used[key] || 0; n < perDay && dates.length < count; n += 1) dates.push(key);
    day.setDate(day.getDate() + 1);
  }
  return dates;
}

// Cards typed by hand have no exam priority: only Generate sets one.
export const looksGenerated = (card) => !!card.exam_priority;

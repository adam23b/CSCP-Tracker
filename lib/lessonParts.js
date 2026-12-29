// Splits a lesson into parts small enough for one AI request each. Shared by
// the Generate page, which splits, and the generate-cards route, which refuses
// anything bigger. Vercel rejects a request body over 4.5 MB.
export const MAX_PART_CHARS = 24000;
export const MAX_PART_DIAGRAMS = 12;
export const MAX_PART_BYTES = 3_000_000; // picture bytes, before base64 adds a third

export const marker = (n, caption) => `[Diagram ${n}${caption ? `: ${caption}` : ""}]`;
const MARKER = /\[Diagram (\d+)(?::[^\]\n]*)?\]/g;

const markersIn = (text) => [...text.matchAll(MARKER)].map((m) => Number(m[1]));

// pictures: [{ n, size }], only those the student kept. Returns
// [{ text, numbers }]: every character of the lesson and every picture is in
// exactly one part. Pictures with no marker go wherever there is room.
export function splitLesson(text, pictures) {
  const sizes = new Map(pictures.map((p) => [p.n, p.size]));
  const cleaned = text.replace(MARKER, (m, n) => (sizes.has(Number(n)) ? m : "")).trim();

  const pieces = [];
  for (const para of cleaned.split(/\n\s*\n/)) {
    for (let i = 0; i < para.length; i += MAX_PART_CHARS) pieces.push(para.slice(i, i + MAX_PART_CHARS));
  }

  const parts = [];
  const placed = new Set();
  const newPart = () => {
    const part = { text: "", numbers: [], bytes: 0 };
    parts.push(part);
    return part;
  };
  const hasRoom = (part, numbers) =>
    part.numbers.length + numbers.length <= MAX_PART_DIAGRAMS &&
    part.bytes + numbers.reduce((sum, n) => sum + sizes.get(n), 0) <= MAX_PART_BYTES;
  const place = (part, numbers) => {
    for (const n of numbers) {
      part.numbers.push(n);
      part.bytes += sizes.get(n);
      placed.add(n);
    }
  };

  let part = null;
  for (const piece of pieces) {
    const numbers = [...new Set(markersIn(piece))].filter((n) => sizes.has(n) && !placed.has(n));
    if (!part || part.text.length + 2 + piece.length > MAX_PART_CHARS || (part.text && !hasRoom(part, numbers))) {
      part = newPart();
    }
    part.text += (part.text ? "\n\n" : "") + piece;
    // A single paragraph can hold more pictures than fit; the rest are placed below.
    for (const n of numbers) if (hasRoom(part, [n])) place(part, [n]);
  }
  for (const { n } of pictures) {
    if (!placed.has(n)) place(parts.find((p) => hasRoom(p, [n])) || newPart(), [n]);
  }
  return parts.map(({ text: t, numbers }) => ({ text: t, numbers }));
}

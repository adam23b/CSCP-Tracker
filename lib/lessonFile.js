// Browser-only: pulls the text and the diagrams out of a saved lesson page.
// Nothing in the file runs: the page is only parsed, and drawn (to colour its
// line drawings) in a frame that allows no scripts and no network.
import { decodeHtml, parseSavedPage } from "./savedPage";
import { pictureFromBlob, pictureFromSvg } from "./pictures";
import { marker } from "./lessonParts";

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "NAV", "FOOTER", "BUTTON", "AUDIO", "VIDEO", "SELECT", "INPUT", "TEXTAREA"]);
const PARAGRAPH = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "SECTION", "ARTICLE", "FIGURE", "TABLE", "UL", "OL", "BLOCKQUOTE", "PRE", "DETAILS"]);
const LINE = new Set(["DIV", "LI", "TR", "DT", "DD", "FIGCAPTION", "CAPTION", "SUMMARY", "MAIN", "HEADER", "ASIDE"]);
const SVG_STYLES = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-opacity", "opacity", "color",
  "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "display", "visibility",
];

// Leaves out icons.
const bigEnough = (w, h) => Math.min(w, h) >= 50 && Math.max(w, h) >= 120;
// Formulas are picture files too: wide and very short.
const worthKeeping = (w, h) => bigEnough(w, h) || (w >= 200 && h >= 12);
// The course names its decorative photos this way. They teach nothing.
const isStockPhoto = (url) => /\/stock_[^/]*$/i.test(url || "");
const tidy = (s) => (s || "").replace(/[\s[\]]+/g, " ").trim().slice(0, 160);

const px = (value) => (/^\s*[\d.]+(px)?\s*$/.test(value || "") ? parseFloat(value) : 0);
const statedSize = (el) => [px(el.getAttribute("width")) || px(el.style?.width), px(el.getAttribute("height")) || px(el.style?.height)];

function captionFor(el) {
  const figure = el.closest("figure");
  const title = figure && figure.querySelectorAll("img, svg, canvas").length === 1 && figure.querySelector("figcaption, h1, h2, h3, h4, h5, h6");
  return tidy(title?.textContent) || tidy(el.getAttribute("alt") || el.getAttribute("aria-label"));
}

// What the page calls the thing at this point: the exhibit's title or the heading.
function lineAbove(text) {
  const line = tidy(text.trimEnd().split("\n").pop());
  return line.length < 120 ? line : "";
}

function resolve(url, base) {
  try {
    return new URL(url, base).href.split("#")[0];
  } catch {
    return url;
  }
}

function imageUrls(img, base) {
  const sets = [img, ...(img.closest("picture")?.querySelectorAll("source") || [])]
    .flatMap((el) => (el.getAttribute("srcset") || "").split(/,\s+/))
    .map((s) => s.trim().split(/\s+/)[0]);
  return [img.getAttribute("src"), img.getAttribute("data-src"), ...sets].filter(Boolean).map((u) => resolve(u, base));
}

// Line drawings written into the page take their colours from its styles, so
// draw the page out of sight and copy the colours onto each drawing.
async function drawInlineSvgs(doc, css) {
  const svgs = [...doc.querySelectorAll("svg")].filter((s) => !s.parentElement?.closest("svg"));
  const drawn = new Map();
  if (!svgs.length) return drawn;
  svgs.forEach((s, i) => s.setAttribute("data-drawing", i));

  const copy = doc.cloneNode(true);
  copy.querySelectorAll("script, link, base, meta, iframe, object, embed").forEach((el) => el.remove());
  const policy = copy.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  const style = copy.createElement("style");
  style.textContent = css;
  copy.head.prepend(policy, style);

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.style.cssText = "position:fixed;left:-5000px;top:0;width:1280px;height:900px;visibility:hidden";
  frame.srcdoc = "<!DOCTYPE html>" + copy.documentElement.outerHTML;
  const loaded = new Promise((done) => (frame.onload = done));
  document.body.append(frame);
  try {
    await loaded;
    for (const live of frame.contentDocument.querySelectorAll("svg[data-drawing]")) {
      const rect = live.getBoundingClientRect();
      const [w, h] = statedSize(live);
      const size = { width: rect.width || w, height: rect.height || h };
      if (!bigEnough(size.width, size.height)) continue;
      const clone = live.cloneNode(true);
      const targets = [clone, ...clone.querySelectorAll("*")];
      [live, ...live.querySelectorAll("*")].forEach((el, i) => {
        const computed = frame.contentWindow.getComputedStyle(el);
        for (const name of SVG_STYLES) {
          const value = computed.getPropertyValue(name);
          // The frame itself is hidden, which every drawing in it inherits.
          if (value && !(name === "visibility")) targets[i].style.setProperty(name, value);
        }
      });
      clone.style.setProperty("display", "block");
      const picture = await pictureFromSvg(new XMLSerializer().serializeToString(clone), size).catch(() => null);
      if (picture) drawn.set(live.getAttribute("data-drawing"), picture);
    }
  } finally {
    frame.remove();
  }
  return drawn;
}

// Returns { text, pictures, missing, blank }, or null when the file is not a
// saved page. Text holds a [Diagram n] marker where each diagram was.
// pictures: [{ n, blob, width, height, caption, keep }], numbered from firstNumber.
// missing counts diagrams the file refers to but does not hold.
// blank names the interactive graphics that hadn't drawn when the page was saved.
export async function readLesson(file, firstNumber = 1) {
  const parts = parseSavedPage(new Uint8Array(await file.arrayBuffer()));
  if (!parts) return null;

  const css = parts.filter((p) => p.type === "text/css").map((p) => new TextDecoder().decode(p.bytes)).join("\n");
  const byLocation = new Map(parts.map((p) => [p.location.split("#")[0], p]));
  const byId = new Map(parts.filter((p) => p.id).map((p) => [`cid:${p.id}`, p]));
  const numberOf = new Map(); // part -> n, so a picture used twice is listed once
  const pictures = [];
  const seen = new Set(); // picture parts dealt with in the lesson itself
  let missing = 0;
  const blank = [];

  function add(picture, caption, keep) {
    const n = firstNumber + pictures.length;
    pictures.push({ n, blob: picture.blob, width: picture.width, height: picture.height, caption, keep });
    return n;
  }

  async function readImage(img, base) {
    const [w, h] = statedSize(img);
    const urls = imageUrls(img, base);
    const part = urls.map((u) => byLocation.get(u)).find((p) => p?.type.startsWith("image/"));
    const inline = urls.find((u) => u.startsWith("data:image/"));
    if (part) seen.add(part);
    if ((w && w < 50) || (h && h < 12) || (w && h && !worthKeeping(w, h))) return "";
    if (part && numberOf.has(part)) return "";
    if (!part && !inline) {
      if (urls.length && (!w || !h || worthKeeping(w, h))) missing += 1;
      return "";
    }
    let picture;
    try {
      const blob = part ? new Blob([part.bytes], { type: part.type }) : await (await fetch(inline)).blob();
      picture = await pictureFromBlob(blob);
    } catch {
      missing += 1;
      return "";
    }
    if (!worthKeeping(picture.shownWidth || picture.width, picture.shownHeight || picture.height)) return "";
    const caption = captionFor(img);
    const n = add(picture, caption, !isStockPhoto(part?.location));
    if (part) numberOf.set(part, n);
    return marker(n, caption);
  }

  async function readPage(part) {
    const doc = new DOMParser().parseFromString(decodeHtml(part.bytes), "text/html");
    const drawings = await drawInlineSvgs(doc, css);
    let out = "";

    async function walk(node, wholePage) {
      if (node.nodeType === 3) {
        out += node.data.replace(/\s+/g, " ");
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toUpperCase();
      if (SKIP.has(tag) || node.getAttribute("role") === "button" || (wholePage && tag === "HEADER")) return;
      if (tag === "IMG") {
        const mark = await readImage(node, part.location);
        if (mark) out += `\n\n${mark}\n\n`;
        return;
      }
      if (tag === "SVG") {
        const picture = drawings.get(node.getAttribute("data-drawing"));
        if (picture) {
          const caption = captionFor(node);
          out += `\n\n${marker(add(picture, caption, true), caption)}\n\n`;
        }
        return;
      }
      if (tag === "CANVAS") {
        // Drawn by the page's own code, which a saved page does not keep.
        if (bigEnough(px(node.getAttribute("width")) || 300, px(node.getAttribute("height")) || 150)) missing += 1;
        return;
      }
      if (tag === "IFRAME" || tag === "FRAME") {
        const src = node.getAttribute("src") || "";
        const inner = byId.get(src) || byLocation.get(resolve(src, part.location));
        if (inner?.type !== "text/html" || inner === part) return;
        const before = { pictures: pictures.length, missing, blank: blank.length };
        const content = (await readPage(inner)).trim();
        if (pictures.length === before.pictures && missing === before.missing && content.length < 200) {
          // At most a file name or "You are offline": not worth keeping as text.
          blank.splice(before.blank, Infinity, lineAbove(out));
          return;
        }
        out += `\n\n${content}\n\n`;
        return;
      }
      if (tag === "BR") {
        out += "\n";
        return;
      }
      const edge = PARAGRAPH.has(tag) ? "\n\n" : LINE.has(tag) ? "\n" : "";
      out += edge + (tag === "LI" ? "- " : "");
      for (const child of node.childNodes) await walk(child, wholePage);
      out += tag === "TD" || tag === "TH" ? " | " : edge;
    }

    // Prefer the lesson itself over the menus around it, unless it is only a shell.
    const main = doc.querySelector("main, [role=main]") || doc.querySelector("article");
    const useMain = main && (main.textContent.trim().length >= 200 || main.querySelector("iframe"));
    await walk(useMain ? main : doc.body, !useMain);
    return out;
  }

  const raw = await readPage(parts[0]);
  const text = raw
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/^- ?\n+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Everything else in the file (menus, backgrounds) is offered, but left out
  // unless the student picks it.
  for (const part of parts) {
    if (!part.type.startsWith("image/") || seen.has(part)) continue;
    const picture = await pictureFromBlob(new Blob([part.bytes], { type: part.type })).catch(() => null);
    if (!picture) continue;
    const [w, h] = [picture.shownWidth || picture.width, picture.shownHeight || picture.height];
    if (Math.min(w, h) >= 100) add(picture, "", false);
  }

  return { text, pictures, missing, blank };
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PART_BYTES, MAX_PART_CHARS, MAX_PART_DIAGRAMS, marker, splitLesson } from "../lib/lessonParts";
import { decodeHtml, parseSavedPage } from "../lib/savedPage";
import { showImage } from "../lib/storage";

vi.mock("../lib/supabaseClient", () => ({ supabase: {} }));
const { askClaude } = vi.hoisted(() => ({ askClaude: vi.fn() }));
vi.mock("../lib/aiAccess", () => ({ refuseAiAccess: async () => null }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: askClaude };
  },
}));

const pics = (count, size = 1000) => Array.from({ length: count }, (_, i) => ({ n: i + 1, size }));

describe("splitLesson", () => {
  it("keeps a short lesson in one part", () => {
    const text = `Intro\n\n${marker(1, "Exhibit 2-2: Fit")}\n\nEnd`;
    expect(splitLesson(text, pics(1))).toEqual([{ text, numbers: [1] }]);
  });

  it("loses no text and keeps each diagram with its paragraph", () => {
    const paras = Array.from({ length: 60 }, (_, i) => `${i} ${"word ".repeat(200)}`.trim() + (i % 20 === 5 ? `\n${marker(i / 20 + 0.75, "x")}` : ""));
    const text = paras.join("\n\n");
    const parts = splitLesson(text, pics(3));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p) => p.text).join("\n\n")).toBe(text);
    for (const p of parts) {
      expect(p.text.length).toBeLessThanOrEqual(MAX_PART_CHARS);
      for (const n of p.numbers) expect(p.text).toContain(marker(n, "x"));
    }
    expect(parts.flatMap((p) => p.numbers)).toEqual([1, 2, 3]);
  });

  it("splits a single huge paragraph", () => {
    const text = "a".repeat(MAX_PART_CHARS * 2 + 5);
    expect(splitLesson(text, []).map((p) => p.text).join("")).toBe(text);
  });

  it("never puts too many or too large pictures in a part", () => {
    const text = Array.from({ length: 30 }, (_, i) => marker(i + 1)).join("\n\n");
    for (const [size, t] of [[1000, text], [800_000, text], [800_000, text.replaceAll("\n\n", " ")], [800_000, ""]]) {
      const parts = splitLesson(t, pics(30, size));
      for (const p of parts) {
        expect(p.numbers.length).toBeLessThanOrEqual(MAX_PART_DIAGRAMS);
        expect(p.numbers.length * size).toBeLessThanOrEqual(MAX_PART_BYTES);
      }
      expect(parts.flatMap((p) => p.numbers).sort((a, b) => a - b)).toEqual(pics(30).map((p) => p.n));
    }
  });

  it("drops the marker of a picture the student left out", () => {
    expect(splitLesson(`A\n\n${marker(1, "Logo")}\n\nB`, [])[0].text).not.toContain("Diagram");
  });
});

describe("parseSavedPage", () => {
  const file = (html, type = "quoted-printable") =>
    new TextEncoder().encode(
      [
        "From: <Saved by Blink>",
        "MIME-Version: 1.0",
        'Content-Type: multipart/related;\r\n\ttype="text/html";\r\n\tboundary="--B--"',
        "", "",
        "----B--",
        "Content-Type: text/html",
        "Content-ID: <frame-1@mhtml.blink>",
        `Content-Transfer-Encoding: ${type}`,
        "Content-Location: https://example.com/lesson",
        "",
        html,
        "----B--",
        "Content-Type: image/png",
        "Content-Transfer-Encoding: base64",
        "Content-Location: https://example.com/a.png",
        "",
        "AQID\r\n/w==",
        "",
        "----B----",
        "",
      ].join("\r\n"),
    );

  it("reads the page and its pictures", () => {
    const [page, image] = parseSavedPage(file("<p class=3D\"x\">Caf=C3=A9 sup=\r\nply</p>"));
    expect(decodeHtml(page.bytes)).toBe('<p class="x">Café supply</p>');
    expect(page).toMatchObject({ type: "text/html", id: "frame-1@mhtml.blink", location: "https://example.com/lesson" });
    expect(image).toMatchObject({ type: "image/png", location: "https://example.com/a.png" });
    expect([...image.bytes]).toEqual([1, 2, 3, 255]);
  });

  it("uses the character set the page names", () => {
    const [page] = parseSavedPage(file("<meta charset=3Dwindows-1252>=93EOQ=94"));
    expect(decodeHtml(page.bytes)).toContain("“EOQ”");
  });

  it("refuses other files", () => {
    expect(parseSavedPage(new TextEncoder().encode("<html><body>hi</body></html>"))).toBeNull();
    expect(parseSavedPage(new Uint8Array([137, 80, 78, 71, 13, 10, 13, 10]))).toBeNull();
  });
});

it("holds back only pictures that belong with the answer", () => {
  expect(showImage("u/answers/1.png", false)).toBe(false);
  expect(showImage("u/answers/1.png", true)).toBe(true);
  expect(showImage("u/cards/1.png", false)).toBe(true);
  expect(showImage(null, true)).toBe(false);
});

describe("generate-cards with diagrams", () => {
  const card = { front: "Q", back: "A", topic: "T", exam_priority: "high", priority_reason: "" };
  const reply = (cards) => ({
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ module_id: 1, functional_area: "", cards }) }],
  });
  const post = async (body) => {
    const { POST } = await import("../app/api/generate-cards/route.js");
    return POST(new Request("http://localhost", { method: "POST", body: JSON.stringify(body) }));
  };
  const diagram = { number: 4, type: "image/png", data: "AAAA" };
  const notes = "Safety stock buffers against variability.";

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    askClaude.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends the pictures and returns which card each belongs to", async () => {
    askClaude.mockResolvedValue(reply([
      { ...card, diagram: 4, diagram_with_question: true },
      { ...card, diagram: 9, diagram_with_question: true },
    ]));
    const { cards } = await (await post({ notes, diagrams: [diagram] })).json();
    expect(cards.map((c) => [c.diagram, c.diagram_with_question])).toEqual([[4, true], [0, false]]);
    const sent = askClaude.mock.lastCall[0];
    expect(sent.messages[0].content[1].source).toEqual({ type: "base64", media_type: "image/png", data: "AAAA" });
    expect(sent.output_config.format.schema.properties.cards.items.properties.diagram.enum).toEqual([0, 4]);
  });

  it("asks nothing about diagrams when there are none", async () => {
    askClaude.mockResolvedValue(reply([card]));
    await post({ notes });
    const sent = askClaude.mock.lastCall[0];
    expect(sent.output_config.format.schema.properties.cards.items.properties).not.toHaveProperty("diagram");
    expect(sent.system).not.toContain("DIAGRAM");
  });

  it.each([
    ["too much text", { notes: "a".repeat(MAX_PART_CHARS + 1) }, 413],
    ["too many diagrams", { notes, diagrams: Array.from({ length: MAX_PART_DIAGRAMS + 1 }, (_, i) => ({ ...diagram, number: i + 1 })) }, 400],
    ["a repeated number", { notes, diagrams: [diagram, diagram] }, 400],
    ["another file type", { notes, diagrams: [{ ...diagram, type: "image/svg+xml" }] }, 400],
    ["nothing at all", { notes: "", diagrams: [] }, 400],
  ])("refuses %s before calling Claude", async (_, body, status) => {
    expect((await post(body)).status).toBe(status);
    expect(askClaude).not.toHaveBeenCalled();
  });
});

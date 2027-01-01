import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODULES } from "../lib/constants";
import { mergeSections, noteText, placeLesson, planLesson, releaseDates } from "../lib/courseLesson";
import { fetchAll, makeBackup, readBackup, restoreBackup } from "../lib/backup";

vi.mock("../lib/supabaseClient", () => ({ supabase: {} }));
const { askClaude } = vi.hoisted(() => ({ askClaude: vi.fn() }));
vi.mock("../lib/aiAccess", () => ({ refuseAiAccess: async () => null }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: askClaude }; } }));

const page = (name, topics, body) => [name, "[audio] playlist_title", ...[name, ...topics].map((t) => `- ${t}`), body].join("\n\n");

describe("placing a saved lesson", () => {
  it("has one place for every lesson name in the course", () => {
    const names = MODULES.flatMap((m) => m.areas.flatMap((a) => m.sessions[a]));
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });

  it("reads the place and topics from the page, whatever the file is called", () => {
    const text = page("Connectivity, Visibility/Sharing, and Legal", ["A", "B"], "Intro\n\nA\n\none\n\nB\n\ntwo");
    expect(placeLesson(text)).toEqual({
      moduleId: 2,
      area: "End-to-End Connectivity and Visibility",
      session: "Connectivity, Visibility/Sharing, and Legal",
      topics: ["A", "B"],
      body: "Intro\n\nA\n\none\n\nB\n\ntwo",
    });
  });

  it("refuses a page that is not a lesson, and copes without a topic list", () => {
    expect(placeLesson("My account\n\nHello")).toBeNull();
    expect(placeLesson("Contracts\n\nA contract binds.").topics).toEqual(["Contracts"]);
  });
});

describe("planning a lesson", () => {
  const topics = ["One", "Two", "Three"];
  const fill = (n) => Array.from({ length: n }, () => "word ".repeat(200).trim()).join("\n\n");

  it("gives each part the topics it covers, including one carried over", () => {
    const parts = planLesson({ topics, body: `Intro\n\nOne\n\n${fill(15)}\n\nMethods: Two\n\n${fill(20)}\n\nThree\n\n${fill(3)}` }, []);
    expect(parts.map((p) => p.topics)).toEqual([["One", "Two"], ["Two", "Three"]]);
  });

  it("asks for 10 to 15 cards however long the lesson is", () => {
    for (const n of [1, 30, 60, 110]) {
      const parts = planLesson({ topics, body: fill(n) }, []);
      const total = parts.reduce((sum, p) => sum + p.cards, 0);
      expect(total).toBeGreaterThanOrEqual(10);
      expect(total).toBeLessThanOrEqual(15);
      expect(Math.min(...parts.map((p) => p.cards))).toBeGreaterThan(0);
    }
  });

  it("joins a topic split over two parts, and shows a topic with nothing", () => {
    const merged = mergeSections(topics, [
      { sections: [{ topic: "One", content: "a" }, { topic: "Two", content: "b" }] },
      { sections: [{ topic: "Two", content: "c" }] },
    ]);
    expect(merged.map((s) => s.content)).toEqual(["a", "b\n\nc", ""]);
    expect(noteText(merged)).toBe("ONE\n\na\n\n\nTWO\n\nb\n\nc");
  });
});

it("releases new cards a few a day, around those already waiting", () => {
  const from = new Date(2027, 0, 30, 12);
  expect(releaseDates(5, ["2027-01-30", "2027-01-31", "2027-01-31"], from, 2)).toEqual([
    "2027-01-30", "2027-02-01", "2027-02-01", "2027-02-02", "2027-02-02",
  ]);
});

describe("generate-cards for a placed lesson", () => {
  const lesson = { moduleId: 1, area: "Forecasting", session: "Forecasting Methods", topics: ["One", "Two"], cards: 6 };
  const post = async (body) => {
    const { POST } = await import("../app/api/generate-cards/route.js");
    return POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ notes: "Long enough to make cards from.", ...body }) }));
  };
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    askClaude.mockReset();
  });

  it("allows only the lesson's topics and returns what it cost", async () => {
    const card = { front: "Q", back: "A", exam_priority: "high", priority_reason: "" };
    askClaude.mockResolvedValue({
      usage: { input_tokens: 100_000, output_tokens: 10_000, server_tool_use: { web_search_requests: 2 } },
      content: [{ type: "text", text: JSON.stringify({ sections: [{ topic: "One", content: " x " }, { topic: "Nine", content: "y" }], cards: [{ ...card, topic: "Two" }] }) }],
    });
    const answer = await (await post({ lesson })).json();
    expect(answer.sections).toEqual([{ topic: "One", content: "x" }]);
    expect(answer.cards[0].topic).toBe("Two");
    expect(answer.cost).toBeCloseTo(0.77);
    const sent = askClaude.mock.lastCall[0];
    expect(sent.output_config.format.schema.properties.cards.items.properties.topic.enum).toEqual(["One", "Two"]);
    expect(sent.system).toContain("Write 6 cards");
    expect(sent.system).not.toContain("DETECT MODULE");
  });

  it.each([
    ["an unknown lesson", { session: "Nope" }],
    ["a lesson in the wrong area", { area: "Demand Management" }],
    ["no topics", { topics: [] }],
    ["too many cards", { cards: 500 }],
  ])("refuses %s before calling Claude", async (_, change) => {
    expect((await post({ lesson: { ...lesson, ...change } })).status).toBe(400);
    expect(askClaude).not.toHaveBeenCalled();
  });
});

describe("backup", () => {
  // Stands in for Supabase: answers at most 1000 rows at a time, as it does.
  function fakeDb(tables) {
    return {
      tables,
      from: (name) => ({
        select: () => {
          const q = { eq: () => q, order: () => q, range: async (a, b) => ({ data: tables[name].slice(a, Math.min(b + 1, a + 1000)), count: tables[name].length, error: null }) };
          return q;
        },
        insert: async (rows) => { tables[name].push(...rows); return { error: null }; },
      }),
    };
  }
  const start = () => ({
    settings: [{ user_id: "u" }], modules_progress: [], sessions: [], quiz_scores: [],
    cards: Array.from({ length: 2300 }, (_, i) => ({ id: `c${i}`, user_id: "u", step: 3, image_path: i === 5 ? "u/cards/a.png" : null })),
    notes: [{ id: "n1", user_id: "u", image_paths: ["u/notes/b.png", "u/notes/gone.png"] }],
  });
  const download = async (path) => {
    if (path.includes("gone")) throw new Error("404");
    return new Blob([new Uint8Array([1, 2, 255])], { type: "image/png" });
  };

  it("holds every row past the first thousand, and says which pictures it couldn't get", async () => {
    const made = await makeBackup("u", { client: fakeDb(start()), download });
    expect(made).toMatchObject({ cards: 2300, notes: 1, pictures: 2, missing: 1 });
  });

  it("puts back only what is gone, with its progress and picture", async () => {
    const made = await makeBackup("u", { client: fakeDb(start()), download });
    const db = fakeDb(start());
    db.tables.cards = db.tables.cards.slice(10).map((c) => ({ ...c, step: 6 }));
    const upload = vi.fn();
    const back = await restoreBackup(readBackup(await made.blob.text()), "u", { client: db, upload });
    expect(back).toEqual({ cards: 10, notes: 0 });
    expect(db.tables.cards).toHaveLength(2300);
    expect(db.tables.cards.find((c) => c.id === "c5").step).toBe(3);
    expect(db.tables.cards.find((c) => c.id === "c50").step).toBe(6);
    expect(upload.mock.calls.map((c) => c[0])).toEqual(["u/cards/a.png"]);
    expect([...new Uint8Array(await upload.mock.lastCall[1].arrayBuffer())]).toEqual([1, 2, 255]);
  });

  it("fails rather than leave rows out", async () => {
    const client = { from: () => ({ select: () => { const q = { eq: () => q, order: () => q, range: async () => ({ data: [], count: 3, error: null }) }; return q; } }) };
    await expect(fetchAll("cards", "u", { client })).rejects.toThrow("Only 0 of 3");
  });

  it("refuses other files", () => {
    expect(() => readBackup("hello")).toThrow("isn't a CSCP backup");
    expect(() => readBackup("{}")).toThrow("isn't a CSCP backup");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODULES } from "../lib/constants";
import { blendReadiness, cardMastery, readiness, weakestAreas } from "../lib/readiness";
import { buildTodayPlan } from "../lib/todayEngine";

const TODAY = "2026-06-15";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
});
afterEach(() => vi.useRealTimers());

describe("today's plan", () => {
  const plan = (over = {}) =>
    buildTodayPlan({
      settings: { start_date: "2026-06-01", exam_date: "2026-12-01", target_hours: 100 },
      progress: {},
      sessions: [],
      ...over,
    });

  it("puts due cards first, then the current module", () => {
    const cards = [{ due_date: "2026-06-14" }, { due_date: TODAY }, { due_date: "2026-06-16" }];
    const { items, dueCount } = plan({ cards, progress: { 1: "done", 2: "progress" } });
    expect(dueCount).toBe(2);
    expect(items[0]).toMatchObject({ kind: "cards", label: "Clear 2 due cards" });
    expect(items[1].label).toContain("Module 2");
  });

  it("keeps the daily target between 15 and 120 minutes", () => {
    expect(plan({ sessions: [{ module_id: 1, minutes: 6000 }] }).dailyTargetMin).toBe(15);
    const settings = { start_date: "2026-06-01", exam_date: "2026-06-20", target_hours: 500 };
    expect(plan({ settings }).dailyTargetMin).toBe(120);
  });

  it("moves through the four legs as the exam approaches", () => {
    const leg = (day) => {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`));
      return plan().legIndex;
    };
    expect(["2026-06-15", "2026-10-01", "2026-11-01", "2026-11-28"].map(leg)).toEqual([0, 1, 2, 3]);
  });
});

describe("readiness", () => {
  it("halves the mastery of an overdue card", () => {
    expect(cardMastery({ step: 6, due_date: TODAY }, TODAY)).toBe(1);
    expect(cardMastery({ step: 6, due_date: "2026-06-14" }, TODAY)).toBe(0.5);
  });

  it("weights high-priority cards more heavily", () => {
    const cards = [
      { step: 6, due_date: TODAY, exam_priority: "high" },
      { step: 0, due_date: TODAY, exam_priority: "low" },
    ];
    expect(readiness(cards, TODAY).pct).toBe(75);
  });

  it("blends quiz and flashcard scores, and copes with either missing", () => {
    expect(blendReadiness(50, 100)).toBe(80);
    expect(blendReadiness(50, null)).toBe(50);
    expect(blendReadiness(null, 70)).toBe(70);
    expect(blendReadiness(null, null)).toBe(null);
  });

  it("ranks weakest first and leaves out areas with nothing to measure", () => {
    const [a, b] = MODULES[0].areas;
    const ranked = weakestAreas(MODULES, [], { [`1::${a}`]: 90, [`1::${b}`]: 40 }, TODAY);
    expect(ranked.map((r) => r.area)).toEqual([b, a]);
  });
});

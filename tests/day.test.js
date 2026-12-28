import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayStr } from "../lib/constants";
import { buildTodayPlan } from "../lib/todayEngine";

const originalZone = process.env.TZ;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const at = (zone, instant) => {
  process.env.TZ = zone;
  vi.setSystemTime(new Date(instant));
};

describe("a new day", () => {
  it.each([
    ["Asia/Shanghai", "2026-12-26T15:59:59Z", "2026-12-26T16:00:00Z"],
    ["America/New_York", "2026-12-27T04:59:59Z", "2026-12-27T05:00:00Z"],
    ["Asia/Kolkata", "2026-12-26T18:29:59Z", "2026-12-26T18:30:00Z"],
    ["UTC", "2026-12-26T23:59:59Z", "2026-12-27T00:00:00Z"],
  ])("starts at midnight in %s", (zone, before, after) => {
    at(zone, before);
    expect(dayStr(new Date())).toBe("2026-12-26");
    at(zone, after);
    expect(dayStr(new Date())).toBe("2026-12-27");
  });

  it("doesn't add cards at 8 AM in Shanghai", () => {
    const cards = [{ due_date: "2026-12-26" }, { due_date: "2026-12-27" }, { due_date: "2026-12-28" }];
    const due = () =>
      buildTodayPlan({
        settings: { start_date: "2026-12-01", exam_date: "2027-08-01", target_hours: 100 },
        progress: {},
        sessions: [],
        cards,
      }).dueCount;
    at("Asia/Shanghai", "2026-12-26T23:59:00Z"); // 7:59 AM on the 27th
    expect(due()).toBe(2);
    at("Asia/Shanghai", "2026-12-27T00:01:00Z"); // 8:01 AM on the 27th
    expect(due()).toBe(2);
  });
});

import { describe, expect, it } from "vitest";
import { noteOutline } from "../lib/noteOutline";

const note = (title, functional_area, session, more) => ({ title, module_id: 1, functional_area, session, created_at: "2027-01-01", ...more });
const notes = [
  note("Measures of Forecast Error", "Forecasting", "Measures of Forecast Error"),
  note("An older summary", "Introduction to Supply Chains", "Supply Chain Models", { created_at: "2026-01-01" }),
  note("Supply Chain Models", "Introduction to Supply Chains", "Supply Chain Models"),
  note("Whole section", "Forecasting", null, { created_at: "2025-01-01" }),
  note("Required Reading", null, null),
  note("Unplaced", null, null),
  note("Renamed section", "No longer a section", null),
  note("My own", null, null, { module_id: null }),
];

describe("note outline", () => {
  const { modules, general } = noteOutline(notes);
  it("follows the course order and keeps the course numbers", () => {
    expect(modules.map((m) => m.number)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08"]);
    expect(modules[0].areas.map((a) => [a.number, a.name, a.rows.map((r) => [r.number, r.note.title])])).toEqual([
      ["01", "Introduction to Supply Chains", [["01", "Supply Chain Models"], ["01", "An older summary"]]],
      ["04", "Forecasting", [["03", "Measures of Forecast Error"], ["", "Whole section"]]],
    ]);
  });
  it("loses no note", () => {
    expect(modules[0].reference.map((n) => n.title)).toEqual(["Required Reading"]);
    expect(modules[0].loose.map((n) => n.title)).toEqual(["Unplaced", "Renamed section"]);
    expect(general.map((n) => n.title)).toEqual(["My own"]);
    expect(modules.reduce((sum, m) => sum + m.count, general.length)).toBe(notes.length);
  });
});

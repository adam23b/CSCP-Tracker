import { describe, expect, it } from "vitest";
import { droppedFiles } from "../lib/droppedFiles";

const file = (name) => ({ isDirectory: false, file: (ok) => ok({ name }) });
const folder = (...children) => ({
  isDirectory: true,
  createReader() {
    const left = [...children];
    return { readEntries: (ok) => ok(left.splice(0, 100)) };
  },
});
const drop = (entries, files = []) => ({ items: entries.map((e) => ({ webkitGetAsEntry: () => e })), files });
const names = async (d) => (await droppedFiles(d)).map((f) => f.name);

describe("dropped files", () => {
  it("finds files inside folders, however deep", async () => {
    expect(await names(drop([folder(folder(file("a"), file("b")), folder(folder(file("c"))))]))).toEqual(["a", "b", "c"]);
  });
  it("reads a folder the browser gives in batches", async () => {
    expect(await names(drop([folder(...Array.from({ length: 250 }, (_, i) => file(`f${i}`)))]))).toHaveLength(250);
  });
  it("falls back to the plain file list", async () => {
    expect(await names(drop([], [{ name: "x" }]))).toEqual(["x"]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/supabaseClient", () => ({ supabase: null }));
import { createReviewSaves, writeReview } from "../lib/reviewSaves";

const GOOD = { step: 2, due_date: "2026-06-22" };
const AGAIN = { step: 0, due_date: "2026-06-16" };

// Stands in for supabase-js: `answer` is what the request resolves to.
const client = (answer) => {
  const query = {};
  for (const step of ["from", "update", "eq", "select"]) query[step] = () => query;
  query.abortSignal = () => answer;
  return query;
};

afterEach(() => vi.useRealTimers());

describe("writing a review", () => {
  it("counts as saved only when the database returns the card", async () => {
    expect(await writeReview("a", GOOD, client(Promise.resolve({ data: [{ id: "a" }], error: null })))).toBe(true);
    expect(await writeReview("a", GOOD, client(Promise.resolve({ data: [], error: null })))).toBe(false);
    expect(await writeReview("a", GOOD, client(Promise.resolve({ data: null, error: { message: "no" } })))).toBe(false);
    expect(await writeReview("a", GOOD, client(Promise.reject(new Error("offline"))))).toBe(false);
  });

  it("gives up on a connection that never answers", async () => {
    vi.useFakeTimers();
    const result = writeReview("a", GOOD, client(new Promise(() => {})));
    await vi.advanceTimersByTimeAsync(15000);
    expect(await result).toBe(false);
  });
});

describe("unsaved reviews", () => {
  it("reports a failure, and clears it once a retry works", async () => {
    let online = false;
    const saves = createReviewSaves(async () => online);
    const onSaved = vi.fn();
    saves.onSaved(onSaved);
    await saves.save("a", GOOD);
    await saves.save("b", GOOD);
    expect(saves.getSnapshot().unsaved).toBe(2);
    online = true;
    await saves.retry();
    expect(saves.getSnapshot()).toEqual({ unsaved: 0, retrying: false });
    expect(onSaved.mock.calls).toEqual([["a", GOOD], ["b", GOOD]]);
  });

  it("stops a retry at the first failure and keeps every review", async () => {
    const write = vi.fn(async () => false);
    const saves = createReviewSaves(write);
    await saves.save("a", GOOD);
    await saves.save("b", GOOD);
    await saves.retry();
    expect(write).toHaveBeenCalledTimes(3);
    expect(saves.getSnapshot()).toEqual({ unsaved: 2, retrying: false });
  });

  it("never lets an older review replace a newer one", async () => {
    const finish = [];
    const write = vi.fn(() => new Promise((resolve) => finish.push(resolve)));
    const saves = createReviewSaves(write);
    const first = saves.save("a", AGAIN);
    const second = saves.save("a", GOOD);
    await Promise.resolve();
    expect(write).toHaveBeenCalledTimes(1); // the second waits for the first
    finish[0](false);
    await first;
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    finish[1](true);
    await second;
    expect(write).toHaveBeenLastCalledWith("a", GOOD);
    expect(saves.getSnapshot().unsaved).toBe(0);
    await saves.retry();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("forgets the unsaved reviews when dismissed", async () => {
    const write = vi.fn(async () => false);
    const saves = createReviewSaves(write);
    await saves.save("a", GOOD);
    saves.dismiss();
    await saves.retry();
    expect(write).toHaveBeenCalledTimes(1);
    expect(saves.getSnapshot().unsaved).toBe(0);
  });
});

import { supabase } from "./supabaseClient";

// Saves card reviews, and remembers the ones that didn't reach the database so
// SaveWarning can say so. Kept outside the pages, so leaving the Dock with a
// review unsaved doesn't lose it. Closing the app does.

const SAVE_TIMEOUT_MS = 15000;

/** Resolves to true only once the database confirms that it changed the card. */
export async function writeReview(cardId, change, client = supabase) {
  const abort = new AbortController();
  let timer;
  const tooSlow = new Promise((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(false);
    }, SAVE_TIMEOUT_MS);
  });
  // Asks for the row back, because an update that a lapsed sign-in isn't allowed
  // to make changes nothing and still reports no error.
  const write = (async () => {
    const { data, error } = await client
      .from("cards")
      .update(change)
      .eq("id", cardId)
      .select("id")
      .abortSignal(abort.signal);
    return !error && data?.length === 1;
  })().catch(() => false);
  const saved = await Promise.race([write, tooSlow]);
  clearTimeout(timer);
  return saved;
}

export function createReviewSaves(write) {
  const newest = new Map(); // card id -> its latest review, until that is saved
  const running = new Map(); // card id -> the save in progress
  const failed = new Map(); // card id -> the review that didn't save
  const watchers = new Set();
  const savedListeners = new Set();
  let snapshot = { unsaved: 0, retrying: false };

  function publish(retrying = snapshot.retrying) {
    snapshot = { unsaved: failed.size, retrying };
    watchers.forEach((fn) => fn());
  }

  // One save at a time per card, so an older review can't land on a newer one.
  async function attempt(cardId, change) {
    while (running.has(cardId)) await running.get(cardId);
    if (newest.get(cardId) !== change) return false;
    const job = write(cardId, change);
    running.set(cardId, job);
    const saved = await job;
    running.delete(cardId);
    if (newest.get(cardId) !== change) return saved; // reviewed again meanwhile
    if (saved) {
      newest.delete(cardId);
      failed.delete(cardId);
      savedListeners.forEach((fn) => fn(cardId, change));
    } else {
      failed.set(cardId, change);
    }
    publish();
    return saved;
  }

  return {
    save(cardId, change) {
      newest.set(cardId, change);
      if (failed.delete(cardId)) publish();
      return attempt(cardId, change);
    },
    /** Tries each unsaved review again, stopping at the first that still fails. */
    async retry() {
      if (snapshot.retrying) return;
      publish(true);
      for (const [cardId, change] of [...failed]) {
        if (failed.get(cardId) !== change) continue;
        if (!(await attempt(cardId, change)) && failed.get(cardId) === change) break;
      }
      publish(false);
    },
    dismiss() {
      failed.forEach((change, cardId) => {
        if (newest.get(cardId) === change) newest.delete(cardId);
      });
      failed.clear();
      publish();
    },
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    getSnapshot: () => snapshot,
    onSaved(fn) {
      savedListeners.add(fn);
      return () => savedListeners.delete(fn);
    },
  };
}

export const reviewSaves = createReviewSaves(writeReview);

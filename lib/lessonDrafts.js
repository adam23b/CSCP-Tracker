// Browser-only: keeps generated lessons on this computer until they are saved
// or discarded, so closing the page doesn't waste what they cost to make.
function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("cscp-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("lessons", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("lessons", mode);
      const request = work(tx.objectStore("lessons"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const draftKey = (userId, lesson) => `${userId}|${lesson.moduleId}|${lesson.session}`;
export const loadDrafts = async (userId) => (await run("readonly", (s) => s.getAll())).filter((d) => d.key.startsWith(`${userId}|`));
export const keepDraft = (lesson) => run("readwrite", (s) => s.put(lesson));
export const dropDraft = (key) => run("readwrite", (s) => s.delete(key));

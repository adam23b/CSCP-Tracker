// Every file in what was dropped, looking inside folders too. The entries must be
// taken before the first await: the browser empties the drop after that.
export function droppedFiles(dataTransfer) {
  const entries = Array.from(dataTransfer.items || []).map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return Promise.resolve(Array.from(dataTransfer.files || []));
  return filesIn(entries);
}

async function filesIn(entries) {
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory) files.push(...(await filesIn(await childrenOf(entry))));
    else files.push(await new Promise((resolve, reject) => entry.file(resolve, reject)));
  }
  return files;
}

// A folder is read in batches: Chrome gives 100 at a time, then an empty one.
async function childrenOf(folder) {
  const reader = folder.createReader();
  const children = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return children;
    children.push(...batch);
  }
}

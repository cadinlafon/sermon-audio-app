////////////////////////////////////////////////////////////////
// UPLOAD DRAFTS — every upload is written to the browser's IndexedDB (the
// audio file included) before it starts, and removed once the recording is
// saved. If the tab closes or the app reloads mid-upload, the draft is still
// there and the upload can be resumed without picking the file again.
//
// If the browser won't store the file (storage full, private browsing) the
// details are still kept and the admin is asked to choose the file again.
// Every call fails soft: a browser without IndexedDB just has no drafts.
////////////////////////////////////////////////////////////////

const DB_NAME = "pf-uploads";
const STORE = "drafts";

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveDraft(draft) {
  try {
    await run("readwrite", (s) => s.put(draft));
  } catch {
    try { await run("readwrite", (s) => s.put({ ...draft, file: null })); } catch { /* no drafts in this browser */ }
  }
}

// Merge `patch` into an existing draft (no-op if it's gone, e.g. cancelled).
export async function patchDraft(id, patch) {
  try {
    await run("readwrite", (s) => {
      const get = s.get(id);
      get.onsuccess = () => { if (get.result) s.put({ ...get.result, ...patch }); };
      return get;
    });
  } catch { /* best effort */ }
}

export async function deleteDraft(id) {
  try { await run("readwrite", (s) => s.delete(id)); } catch { /* best effort */ }
}

export async function listDrafts() {
  try { return (await run("readonly", (s) => s.getAll())) || []; } catch { return []; }
}

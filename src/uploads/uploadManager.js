import { collection, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { cancelledError, deletePrivateAudio, uploadPrivateAudio } from "../utils/privateAudioUpload";
import { createTranscriptionCopy } from "../utils/transcodeForTranscription";
import { ADD_TO_BOTTOM, getBottomAudioOrder, getNextAudioOrder } from "../utils/audioOrder";
import { markAdminBusy } from "../utils/adminIdle";
import { setAppBusy } from "../utils/appUpdate";
import { deleteDraft, listDrafts, patchDraft, saveDraft } from "./draftStore";

////////////////////////////////////////////////////////////////
// UPLOAD MANAGER — audio uploads run here, outside any page, so they carry on
// while the admin moves around the app. The Upload page and the floating box
// (components/UploadDock.jsx) both just read this.
//
// A job goes: queued → uploading → preparing (AI copy) → copy → saving → done
// (or error). Each upload is also saved as a draft (draftStore.js) until it's
// done, so it can be resumed after the tab is closed.
////////////////////////////////////////////////////////////////

export const CLOSE_AFTER_DONE_MS = 5000;
const ACTIVE = new Set(["queued", "uploading", "preparing", "copy", "saving"]);
export const isActive = (job) => !!job && ACTIVE.has(job.phase);

let snapshot = { jobs: [], results: {}, draftsVersion: 0 };
const listeners = new Set();
const runtime = new Map(); // id → { controller, file, release }

export function subscribeUploads(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function getUploads() { return snapshot; }

function set(next) {
  snapshot = { ...snapshot, ...next };
  const busy = snapshot.jobs.some(isActive);
  setAppBusy("upload", busy); // a new release must not reload the app mid-upload
  listeners.forEach((fn) => fn());
}
const getJob = (id) => snapshot.jobs.find((j) => j.id === id);
const patchJob = (id, patch) => { if (getJob(id)) set({ jobs: snapshot.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }); };
const dropJob = (id) => set({ jobs: snapshot.jobs.filter((j) => j.id !== id) });
const settle = (id, result) => set({ results: { ...snapshot.results, [id]: result } });
const draftsChanged = () => set({ draftsVersion: snapshot.draftsVersion + 1 });

// The browser's own "leave this page?" warning while something is uploading.
// (Browsers don't allow custom wording there; the floating box explains that
// a closed tab leaves a draft.)
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (!snapshot.jobs.some(isActive)) return;
    e.preventDefault();
    e.returnValue = "";
  });
}

// Several uploads can finish together, and each picks "the next order number"
// by reading the collection — so pick + write is queued.
let orderQueue = Promise.resolve();
function saveRecording(audioId, data, position, fixedOrder) {
  const task = orderQueue.then(async () => {
    const order = fixedOrder ?? (position === ADD_TO_BOTTOM ? await getBottomAudioOrder() : await getNextAudioOrder());
    await setDoc(doc(db, "audio", audioId), { ...data, order, createdAt: serverTimestamp() });
  });
  orderQueue = task.catch(() => {});
  return task;
}

// Bulk uploads go one file at a time; single uploads run side by side.
let bulkQueue = Promise.resolve();

// Hold a browser-wide lock while this tab owns an upload, so another tab
// doesn't offer to "resume" something that is still running here.
const lockName = (id) => `pf-upload-${id}`;
const withLock = (id, work) => (navigator.locks ? navigator.locks.request(lockName(id), work) : work());

/**
 * Start an upload.
 *   file        the audio File
 *   data        the recording's fields (title, speaker, type, duration, …)
 *   position    add to top / bottom of the list
 *   makeAiCopy  also make the small transcription copy
 *   order       fixed order number (bulk uploads reserve a block)
 *   batchId     groups the files of one bulk upload
 * Returns the job id.
 */
export function startUpload({ file, data, position, makeAiCopy = true, order, batchId = null, draft = null }) {
  const id = draft?.id || crypto.randomUUID();
  if (getJob(id) && isActive(getJob(id))) return id;
  const record = {
    id,
    uid: auth.currentUser?.uid || null,
    audioId: draft?.audioId || doc(collection(db, "audio")).id,
    data,
    position,
    makeAiCopy,
    order: order ?? null,
    batchId,
    fileName: file.name,
    fileSize: file.size,
    audioStorageKey: draft?.audioStorageKey || null,
    transcribeStorageKey: draft?.transcribeStorageKey || null,
    savedAt: Date.now(),
  };
  const job = { id, batchId, title: data.title, fileName: file.name, fileSize: file.size, phase: "queued", percent: 0, stagePercent: null, secondsLeft: null, error: "", viewers: getJob(id)?.viewers || 0, closeAt: null };
  set({ jobs: [...snapshot.jobs.filter((j) => j.id !== id), job] });

  const controller = new AbortController();
  runtime.set(id, { controller, file, record, release: markAdminBusy() }); // uploading isn't "inactivity"
  const saved = saveDraft({ ...record, file }).then(draftsChanged);

  withLock(id, async () => {
    await saved;
    if (batchId) {
      const turn = bulkQueue.then(() => execute(id));
      bulkQueue = turn.catch(() => {});
      return turn;
    }
    return execute(id);
  });
  return id;
}

async function execute(id) {
  const rt = runtime.get(id);
  if (!rt || rt.controller.signal.aborted) return;
  const { file, record, controller } = rt;
  const { signal } = controller;
  const check = () => { if (signal.aborted) throw cancelledError(); };
  const withCopy = record.makeAiCopy;

  try {
    // Already saved (the tab closed just after saving)? Then there's nothing left to do.
    const existing = await getDoc(doc(db, "audio", record.audioId)).catch(() => null);
    check();
    if (existing?.exists()) return await finish(id);

    // 1. the recording itself
    if (!record.audioStorageKey) {
      const started = Date.now();
      patchJob(id, { phase: "uploading", stagePercent: 0, secondsLeft: null });
      record.audioStorageKey = await uploadPrivateAudio(file, (pct, sent, total) => {
        const elapsed = (Date.now() - started) / 1000;
        const speed = elapsed > 1 ? sent / elapsed : 0;
        patchJob(id, { stagePercent: pct, percent: Math.round(pct * (withCopy ? 0.7 : 0.98)), secondsLeft: speed ? (total - sent) / speed : null });
      }, { signal });
      await patchDraft(id, { audioStorageKey: record.audioStorageKey });
    }
    check();

    // 2. a smaller, speech-only copy for AI summaries (keeps long sermons under
    // the transcription size cap). Best effort: if it fails the upload still
    // succeeds and summaries use the original file.
    if (withCopy && !record.transcribeStorageKey) {
      try {
        const started = Date.now();
        patchJob(id, { phase: "preparing", percent: 70, stagePercent: null, secondsLeft: null });
        const copy = await createTranscriptionCopy(file, (p) => {
          const elapsed = (Date.now() - started) / 1000;
          patchJob(id, { stagePercent: Math.round(p * 100), percent: 70 + Math.round(p * 20), secondsLeft: p > 0.05 ? (elapsed * (1 - p)) / p : null });
        }, { signal });
        check();
        patchJob(id, { phase: "copy", percent: 90, stagePercent: 0, secondsLeft: null });
        record.transcribeStorageKey = await uploadPrivateAudio(copy, (pct) => patchJob(id, { stagePercent: pct, percent: 90 + Math.round(pct * 0.08) }), { signal });
        await patchDraft(id, { transcribeStorageKey: record.transcribeStorageKey });
      } catch (copyError) {
        if (signal.aborted) throw cancelledError();
        console.warn("Couldn't create a transcription-optimized copy; AI summaries will use the original file", copyError);
      }
    }
    check();

    // 3. save the recording
    patchJob(id, { phase: "saving", percent: 98, stagePercent: null, secondsLeft: null });
    await saveRecording(record.audioId, {
      ...record.data,
      audioStorageKey: record.audioStorageKey,
      ...(record.transcribeStorageKey ? { transcribeStorageKey: record.transcribeStorageKey } : {}),
    }, record.position, record.order);
    await finish(id);
  } catch (error) {
    if (signal.aborted) return; // cancelUpload() already tidied up
    console.error("Upload failed", error);
    rt.release();
    patchJob(id, { phase: "error", error: error?.message || "Upload failed.", secondsLeft: null });
    settle(id, "error");
  }
}

async function finish(id) {
  const rt = runtime.get(id);
  rt?.release();
  await deleteDraft(id);
  draftsChanged();
  settle(id, "done");
  const job = getJob(id);
  if (!job) return;
  runtime.delete(id);
  // Part of a batch with more still to go: drop quietly and let the last one announce.
  if (job.batchId && snapshot.jobs.some((j) => j.id !== id && j.batchId === job.batchId && isActive(j))) {
    dropJob(id);
    return;
  }
  patchJob(id, { phase: "done", percent: 100, closeAt: Date.now() + CLOSE_AFTER_DONE_MS });
  setTimeout(() => { if (getJob(id)?.phase === "done") dropJob(id); }, CLOSE_AFTER_DONE_MS);
}

async function removeFiles(record) {
  // Best effort — a leftover private file never breaks anything.
  await Promise.allSettled([record?.audioStorageKey, record?.transcribeStorageKey].filter(Boolean).map(deletePrivateAudio));
}

/** Stop an upload and throw away its draft and anything already sent. */
export async function cancelUpload(id) {
  const rt = runtime.get(id);
  const job = getJob(id);
  if (job?.phase === "saving" || job?.phase === "done") return; // too late to cancel
  rt?.controller.abort();
  rt?.release();
  runtime.delete(id);
  dropJob(id);
  settle(id, "cancelled");
  await deleteDraft(id);
  draftsChanged();
  await removeFiles(rt?.record);
}

/** Try a failed upload again (finished steps are not repeated). */
export function retryUpload(id) {
  const rt = runtime.get(id);
  if (!rt || getJob(id)?.phase !== "error") return;
  const { record, file } = rt;
  const results = { ...snapshot.results };
  delete results[id];
  set({ results });
  dropJob(id);
  startUpload({ file, data: record.data, position: record.position, makeAiCopy: record.makeAiCopy, order: record.order, draft: record });
}

/** Unfinished uploads of this user that no open tab is working on. */
export async function findDrafts(uid) {
  if (!uid) return [];
  const all = await listDrafts();
  const held = navigator.locks ? new Set((await navigator.locks.query()).held.map((l) => l.name)) : new Set();
  return all.filter((d) => d.uid === uid && !getJob(d.id) && !held.has(lockName(d.id))).sort((a, b) => a.savedAt - b.savedAt);
}

/** Resume a draft. `file` is needed only when the browser couldn't keep it. */
export function resumeDraft(draft, file = draft.file) {
  if (!file) return null;
  // A different file can't reuse what was already sent.
  const sameFile = file.name === draft.fileName && file.size === draft.fileSize;
  const source = sameFile ? draft : { ...draft, audioStorageKey: null, transcribeStorageKey: null };
  return startUpload({ file, data: draft.data, position: draft.position, makeAiCopy: draft.makeAiCopy, order: draft.order ?? undefined, draft: source });
}

export async function discardDraft(draft) {
  await deleteDraft(draft.id);
  draftsChanged();
  await removeFiles(draft);
}

/** A page showing a job's progress itself (so the floating box stays out of the way). */
export function watchJob(id) {
  patchJob(id, { viewers: (getJob(id)?.viewers || 0) + 1 });
  return () => patchJob(id, { viewers: Math.max(0, (getJob(id)?.viewers || 1) - 1) });
}

export function dismissJob(id) {
  runtime.delete(id);
  dropJob(id);
  draftsChanged(); // a dismissed failed upload stays available as a draft
}

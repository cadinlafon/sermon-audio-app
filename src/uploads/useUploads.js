import { useEffect, useState, useSyncExternalStore } from "react";
import { findDrafts, getUploads, subscribeUploads } from "./uploadManager";

export function useUploads() {
  return useSyncExternalStore(subscribeUploads, getUploads, getUploads);
}

// Unfinished uploads for the signed-in user (re-read whenever drafts change).
export function useUploadDrafts(uid) {
  const { draftsVersion, jobs } = useUploads();
  const jobIds = jobs.map((j) => j.id).join();
  const [drafts, setDrafts] = useState([]);
  useEffect(() => {
    let current = true;
    findDrafts(uid).then((list) => { if (current) setDrafts(list); });
    return () => { current = false; };
  }, [uid, draftsVersion, jobIds]);
  return uid ? drafts : [];
}

const STAGE = { queued: "Waiting to start", uploading: "Uploading", preparing: "Preparing AI copy", copy: "Uploading AI copy", saving: "Saving", done: "Upload complete", error: "Upload stopped" };
const duration = (s) => (s < 60 ? `${Math.max(1, Math.round(s))}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

// "Uploading · 42% · about 1m 5s left"
export function describeJob(job) {
  const parts = [STAGE[job.phase] || ""];
  if (job.stagePercent != null && job.phase !== "done" && job.phase !== "error") parts.push(`${job.stagePercent}%`);
  if (job.secondsLeft != null) parts.push(`about ${duration(job.secondsLeft)} left`);
  return parts.join(" · ");
}

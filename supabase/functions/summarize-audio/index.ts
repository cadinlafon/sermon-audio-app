import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.10.0";
import { CORS_ALLOW_HEADERS, firestoreDb, serveForChurch } from "../_shared/church.ts";

const GROQ_API_URL = "https://api.groq.com/openai/v1";
const MAX_TRANSCRIPT_CHARS = 110_000;
// Groq's free-tier hard cap on the transcription API is 25MB, for both
// the "url" and direct-upload parameters — this app's Groq key is on
// that tier, and there's no way to make Groq accept a bigger single
// file there. (A byte-range chunking approach was tried and reverted:
// splitting an already-encoded audio file at arbitrary byte offsets
// doesn't produce a file any decoder — Groq included — can parse past
// the first piece; real chunking would need actual audio transcoding,
// which isn't available in this Deno Edge Function runtime — no
// ffmpeg/native binaries, and the 2-second CPU cap rules out a
// WASM-based decoder too.)
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const allowedTypes = new Set(["sermon", "homily", "sundayschool"]);

// PF_-prefixed since this Supabase project is shared with other apps —
// generic names like GROQ_API_KEY would collide with their secrets.
const firebaseProjectId = Deno.env.get("PF_FIREBASE_PROJECT_ID");
const firebaseStorageBucket = Deno.env.get("PF_FIREBASE_STORAGE_BUCKET");
const b2DownloadHostSuffix = ".backblazeb2.com";
const groqApiKey = Deno.env.get("PF_GROQ_API_KEY");

const firebaseJwks = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

function corsHeaders(request: Request) {
  return {
    "Access-Control-Allow-Origin": request.headers.get("origin") ?? "*",
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(request: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), "Content-Type": "application/json" },
  });
}

function userMessage(status: number, code: string, message: string) {
  return { status, code, message };
}

async function requireFirebaseUser(request: Request) {
  if (!firebaseProjectId) {
    throw userMessage(500, "server_misconfigured", "AI summaries are not configured yet.");
  }

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) {
    throw userMessage(401, "authentication_required", "Please sign in to summarize audio.");
  }

  try {
    const { payload } = await jwtVerify(token, firebaseJwks, {
      audience: firebaseProjectId,
      issuer: `https://securetoken.google.com/${firebaseProjectId}`,
    });
    if (!payload.sub) throw new Error("Missing Firebase subject");
    return { payload, token };
  } catch (error) {
    console.warn("Firebase token verification failed", error);
    throw userMessage(401, "invalid_session", "Your session has expired. Please sign in again.");
  }
}

// Firestore's REST API (used here instead of the client SDK) enforces a
// separate, stricter per-minute quota than the gRPC/WebChannel protocol the
// app's own listeners use — a short burst of requests can trip a transient
// 429 that has nothing to do with real access. Retry those before treating
// the read as failed (see audio-download-url's identical helper).
async function fetchWithRetry(url: string | URL, init?: RequestInit, attempts = 3) {
  let response: Response;
  for (let i = 0; i < attempts; i++) {
    response = await fetch(url, init);
    if (response.status !== 429) return response;
    // Only discard the body when another attempt is actually coming — the
    // final attempt's response (429 or not) is returned to the caller,
    // whose own error handling reads its body. Cancelling it here first
    // left that read throwing "Body already consumed".
    if (i < attempts - 1) {
      await response.body?.cancel().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)));
    }
  }
  return response!;
}

async function saveFirestoreSummary(firebaseToken: string, audioId: string, summary: string) {
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/audio/${audioId}`);
  url.searchParams.set("updateMask.fieldPaths", "aiSummary");
  url.searchParams.append("updateMask.fieldPaths", "aiSummaryPending");
  let response: Response;
  try {
    response = await fetchWithRetry(url, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ fields: { aiSummary: { stringValue: summary }, aiSummaryPending: { booleanValue: false } } }),
    });
  } catch (error) {
    console.error("Firestore summary save threw", error);
    throw userMessage(500, "summary_save_failed", "The summary was created but couldn't be saved. Please try again.");
  }
  if (!response || !response.ok) {
    console.error("Firestore summary save failed", response.status, await response.text());
    throw userMessage(500, "summary_save_failed", "The summary was created but couldn't be saved. Please try again.");
  }
}

// How long a claimed "in progress" lock is honored before a request is
// allowed to try again — long enough for even a slow transcription,
// short enough that a crashed attempt doesn't block things forever.
const PENDING_LOCK_MS = 10 * 60 * 1000;

// One read to check for an existing (or in-flight) summary before doing
// any paid work — this is the actual cost control: it's what stops two
// listeners hitting "play" on the same never-summarized sermon at once
// from each kicking off a full transcription, and what makes repeat
// "Summarize"/auto-summarize calls on already-summarized audio free.
// Deliberately not batched with any other lookup (see the audioId
// comment below) — this one earns its own request.
async function readFirestoreSummaryState(firebaseToken: string, audioId: string) {
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/audio/${audioId}`);
  url.searchParams.set("mask.fieldPaths", "aiSummary");
  url.searchParams.append("mask.fieldPaths", "aiSummaryPending");
  url.searchParams.append("mask.fieldPaths", "aiSummaryPendingAt");
  try {
    const response = await fetchWithRetry(url, { headers: { Authorization: `Bearer ${firebaseToken}` } });
    if (!response.ok) {
      if (response.status !== 404) console.warn("Couldn't read existing summary state", response.status);
      return { summary: null, pending: false };
    }
    const data = await response.json();
    const fields = data.fields || {};
    const summary = fields.aiSummary?.stringValue || null;
    const pendingSince = fields.aiSummaryPendingAt?.timestampValue ? new Date(fields.aiSummaryPendingAt.timestampValue).getTime() : 0;
    const pending = Boolean(fields.aiSummaryPending?.booleanValue) && Date.now() - pendingSince < PENDING_LOCK_MS;
    return { summary, pending };
  } catch (error) {
    // If the check itself fails, proceed as if nothing exists rather than
    // blocking summarization entirely over a transient read error.
    console.warn("Summary state check threw; proceeding without it", error);
    return { summary: null, pending: false };
  }
}

async function claimSummaryPending(firebaseToken: string, audioId: string) {
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/audio/${audioId}`);
  url.searchParams.set("updateMask.fieldPaths", "aiSummaryPending");
  url.searchParams.append("updateMask.fieldPaths", "aiSummaryPendingAt");
  await fetchWithRetry(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: { aiSummaryPending: { booleanValue: true }, aiSummaryPendingAt: { timestampValue: new Date().toISOString() } },
    }),
  }).catch((error) => console.warn("Couldn't claim summary lock", error));
}

async function releaseSummaryPending(firebaseToken: string, audioId: string) {
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/audio/${audioId}`);
  url.searchParams.set("updateMask.fieldPaths", "aiSummaryPending");
  await fetchWithRetry(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { aiSummaryPending: { booleanValue: false } } }),
  }).catch((error) => console.warn("Couldn't release summary lock", error));
}

////////////////////////////////////////////////////////////////
// TRANSCRIPTS (transcripts/{audioId}) — timestamped segments, plus AI
// sections/topics. Saved with the caller's own Firebase token, like summaries.
////////////////////////////////////////////////////////////////
type Segment = { start: number; end: number; text: string };
type Transcription = { text: string; segments: Segment[]; language: string; duration: number };

const transcriptUrl = (audioId: string) =>
  new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/transcripts/${audioId}`);

const segmentValue = (seg: Segment) => ({ mapValue: { fields: { start: { doubleValue: seg.start }, end: { doubleValue: seg.end }, text: { stringValue: seg.text } } } });

async function readTranscript(firebaseToken: string, audioId: string): Promise<{ segments: Segment[] } | null> {
  try {
    const response = await fetchWithRetry(transcriptUrl(audioId), { headers: { Authorization: `Bearer ${firebaseToken}` } });
    if (!response.ok) return null;
    const data = await response.json();
    // deno-lint-ignore no-explicit-any
    const values = (data.fields?.segments?.arrayValue?.values ?? []) as any[];
    const segments = values.map((v) => ({ start: Number(v.mapValue?.fields?.start?.doubleValue ?? v.mapValue?.fields?.start?.integerValue ?? 0), end: Number(v.mapValue?.fields?.end?.doubleValue ?? v.mapValue?.fields?.end?.integerValue ?? 0), text: String(v.mapValue?.fields?.text?.stringValue ?? "") }));
    return { segments };
  } catch {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
type FirebaseTokenPayload = { sub?: string; name?: string; email?: string; [key: string]: any };

// Feeds the "Users who have ran the AI Summarize" log on the admin
// Advanced page (src/pages/Admin/Settings.jsx). Best-effort: logging is
// never allowed to fail (or slow down) the actual summary the user is
// waiting on, so failures here are only ever warned about, never thrown.
async function logAiSummaryRun(firebaseToken: string, payload: FirebaseTokenPayload, audioId: string, audioType: string, title: string) {
  try {
    const url = new URL(`https://firestore.googleapis.com/v1/projects/${firebaseProjectId}/databases/${firestoreDb()}/documents/aiSummaryLogs`);
    const response = await fetchWithRetry(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: payload.sub ?? "" },
          userName: { stringValue: payload.name || payload.email || "Unknown user" },
          userEmail: { stringValue: payload.email ?? "" },
          audioId: { stringValue: audioId },
          audioTitle: { stringValue: title },
          audioType: { stringValue: audioType },
          createdAt: { timestampValue: new Date().toISOString() },
        },
      }),
    });
    if (!response.ok) console.warn("AI summary log write failed", response.status, await response.text());
  } catch (error) {
    console.warn("AI summary log write threw", error);
  }
}

async function saveTranscript(firebaseToken: string, audioId: string, t: Transcription) {
  const url = transcriptUrl(audioId);
  for (const f of ["segments", "language", "duration", "createdAt"]) url.searchParams.append("updateMask.fieldPaths", f);
  const response = await fetchWithRetry(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        segments: { arrayValue: { values: t.segments.map(segmentValue) } },
        language: { stringValue: t.language },
        duration: { doubleValue: t.duration },
        createdAt: { timestampValue: new Date().toISOString() },
      },
    }),
  });
  if (!response.ok) {
    console.error("Transcript save failed", response.status, await response.text());
    throw userMessage(500, "transcript_save_failed", "The transcript was created but couldn't be saved. Check that the app is allowed to store transcripts.");
  }
}

async function saveSections(firebaseToken: string, audioId: string, sections: Array<{ title: string; start: number }>, topics: string[]) {
  const url = transcriptUrl(audioId);
  for (const f of ["sections", "topics"]) url.searchParams.append("updateMask.fieldPaths", f);
  await fetchWithRetry(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${firebaseToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        sections: { arrayValue: { values: sections.map((x) => ({ mapValue: { fields: { title: { stringValue: x.title }, start: { doubleValue: x.start } } } })) } },
        topics: { arrayValue: { values: topics.map((x) => ({ stringValue: x })) } },
      },
    }),
  }).catch((error) => console.warn("Couldn't save sections", error));
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Asks the model to split the talk into titled sections with start times.
async function generateSections(segments: Segment[], title: string) {
  // Merge into ~30-second lines so the prompt stays compact.
  const lines: string[] = [];
  let bucketStart = 0; let bucket = "";
  for (const seg of segments) {
    if (!bucket) bucketStart = seg.start;
    bucket += ` ${seg.text}`;
    if (seg.end - bucketStart >= 30) { lines.push(`[${clock(bucketStart)}|${Math.floor(bucketStart)}] ${bucket.trim()}`); bucket = ""; }
  }
  if (bucket) lines.push(`[${clock(bucketStart)}|${Math.floor(bucketStart)}] ${bucket.trim()}`);
  const transcript = lines.join("\n").slice(0, MAX_TRANSCRIPT_CHARS);

  const prompt = `Divide this recording titled "${title}" into 4 to 12 logical sections for a table of contents. Reply with ONLY JSON in this shape: {"sections":[{"title":"short descriptive title","start":SECONDS}],"topics":["up to 8 important topics or themes"]}. Each start must be the second value shown after the | in a bracketed timestamp. Do not invent content.\n\nTranscript:\n${transcript}`;
  const response = await fetch(`${GROQ_API_URL}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "openai/gpt-oss-120b", temperature: 0.1, max_completion_tokens: 1200, messages: [{ role: "system", content: "You return strict JSON only." }, { role: "user", content: prompt }] }),
  });
  if (!response.ok) throw new Error(`sections ${response.status}`);
  const data = await response.json();
  const content = String(data.choices?.[0]?.message?.content ?? "");
  const parsed = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1));
  const sections = (Array.isArray(parsed.sections) ? parsed.sections : [])
    .map((x: { title?: string; start?: number }) => ({ title: String(x.title ?? "").slice(0, 120), start: Math.max(0, Number(x.start) || 0) }))
    .filter((x: { title: string }) => x.title)
    .sort((a: { start: number }, b: { start: number }) => a.start - b.start)
    .slice(0, 16);
  const topics = (Array.isArray(parsed.topics) ? parsed.topics : []).map((x: unknown) => String(x).slice(0, 60)).filter(Boolean).slice(0, 10);
  return { sections, topics };
}

function validateAudioUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2_048) {
    throw userMessage(400, "invalid_audio", "This audio file cannot be summarized.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw userMessage(400, "invalid_audio", "This audio file cannot be summarized.");
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const isSupabaseAudio = Boolean(
    supabaseUrl &&
      url.origin === new URL(supabaseUrl).origin &&
      url.pathname.startsWith("/storage/v1/object/public/audio/"),
  );
  const isFirebaseAudio = Boolean(
    firebaseStorageBucket &&
      url.hostname === "firebasestorage.googleapis.com" &&
      url.pathname.startsWith(`/v0/b/${firebaseStorageBucket}/o/`),
  );
  const isBackblazeAudio = url.hostname.endsWith(b2DownloadHostSuffix);

  if (url.protocol !== "https:" || (!isSupabaseAudio && !isFirebaseAudio && !isBackblazeAudio)) {
    throw userMessage(400, "untrusted_audio_url", "Only audio published by this app can be summarized.");
  }
  return url.toString();
}

async function sendTranscriptionRequest(form: FormData) {
  return await fetch(`${GROQ_API_URL}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${groqApiKey}` },
    body: form,
  });
}

function audioFileName(audioUrl: string) {
  const pathname = decodeURIComponent(new URL(audioUrl).pathname);
  return pathname.split("/").pop()?.replace(/[^a-zA-Z0-9._-]/g, "_") || "recording.mp3";
}

async function parseTranscriptionText(response: Response) {
  let data: Record<string, unknown>;
  try {
    data = await response.json();
  } catch (error) {
    // A 2xx status doesn't guarantee a parseable body — a proxy timeout or
    // truncated response can still return non-JSON. Left unguarded this
    // throws raw and falls through to the generic catch-all.
    console.error("Groq transcription response wasn't valid JSON", error);
    throw userMessage(502, "transcription_parse_failed", "We couldn't read the transcription result. Please try again.");
  }
  if (!data.text || typeof data.text !== "string") {
    throw userMessage(502, "transcription_empty", "We couldn't find speech to summarize in this audio.");
  }
  // Timestamped segments power the transcript viewer (click a line to jump).
  const rawSegments = Array.isArray(data.segments) ? (data.segments as Array<Record<string, unknown>>) : [];
  const segments = rawSegments
    .map((seg) => ({ start: Number(seg.start) || 0, end: Number(seg.end) || 0, text: String(seg.text ?? "").trim() }))
    .filter((seg) => seg.text);
  return { text: data.text, segments, language: typeof data.language === "string" ? data.language : "en", duration: Number(data.duration) || 0 };
}

async function transcribe(audioUrl: string) {
  const form = new FormData();
  // Groq's transcription API supports a URL, avoiding an unnecessary
  // download/re-upload through the Edge Function — tried first since
  // it's the cheapest path when it works.
  form.append("url", audioUrl);
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "en");
  form.append("temperature", "0");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");

  let response: Response;
  try {
    response = await sendTranscriptionRequest(form);
  } catch (error) {
    // A raw fetch() rejection (DNS blip, reset connection, timeout) isn't an
    // HTTP error response — left unhandled it falls through to the generic
    // 500 catch-all below with no useful message for the user or the logs.
    console.error("Groq transcription request threw", error);
    throw userMessage(502, "transcription_unreachable", "We couldn't reach the transcription service. Please try again in a moment.");
  }
  let failureDetails = response.ok ? "" : await response.text();

  // A few storage providers serve audio to browsers but reject Groq's remote
  // fetch. For files within Groq's multipart limit, retry with a secure server
  // side download. The URL was already restricted to this app's own storage
  // domains by validateAudioUrl.
  if (!response.ok) {
    try {
      const audioResponse = await fetch(audioUrl, { redirect: "error" });
      const size = Number(audioResponse.headers.get("content-length") ?? 0);
      if (audioResponse.ok && (!size || size <= MAX_UPLOAD_BYTES)) {
        const audioBlob = await audioResponse.blob();
        if (audioBlob.size <= MAX_UPLOAD_BYTES) {
          const uploadForm = new FormData();
          uploadForm.append("file", new File([audioBlob], audioFileName(audioUrl), { type: audioBlob.type || "audio/mpeg" }));
          uploadForm.append("model", "whisper-large-v3-turbo");
          uploadForm.append("language", "en");
          uploadForm.append("temperature", "0");
          uploadForm.append("response_format", "verbose_json");
          uploadForm.append("timestamp_granularities[]", "segment");
          response = await sendTranscriptionRequest(uploadForm);
          failureDetails = response.ok ? "" : await response.text();
        }
      }
    } catch (error) {
      console.warn("Audio download fallback failed", error);
    }
  }
  if (!response.ok) {
    console.error("Groq transcription failed", response.status, failureDetails);
    // Groq's transcription API rejects files over 25MB outright (its own
    // hard limit on this app's free-tier key) — worth its own message,
    // since "try again" would never help and the file itself isn't broken.
    if (failureDetails.includes("media_too_large")) {
      throw userMessage(413, "audio_too_large", "This recording is too long to summarize automatically — it's over the 25MB limit for AI transcription.");
    }
    throw userMessage(502, "transcription_failed", "We couldn't transcribe this audio right now. Please try again.");
  }
  return parseTranscriptionText(response);
}

async function summarize(transcript: string, audioType: string, title: string) {
  const contentType = audioType === "sundayschool" ? "Sunday School lesson" : audioType;
  const prompt = `Summarize this ${contentType} titled "${title}" for a church listening app.\n\nUse this exact readable plain-text structure:\nMain topic:\nA concise paragraph.\n\nKey points:\n• 3 to 6 concrete points\n\nScripture references:\n• List only references that are actually mentioned; write "Not specifically mentioned" if none are clear.\n\nTakeaway:\nA short, pastoral and practical application.\n\nDo not invent quotations, Bible references, claims, speakers, or details.\n\nTranscript:\n${transcript.slice(0, MAX_TRANSCRIPT_CHARS)}`;
  let response: Response;
  try {
    response = await fetch(`${GROQ_API_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        temperature: 0.2,
        max_completion_tokens: 900,
        messages: [{ role: "system", content: "You create accurate, concise church-audio summaries." }, { role: "user", content: prompt }],
      }),
    });
  } catch (error) {
    console.error("Groq summary request threw", error);
    throw userMessage(502, "summary_unreachable", "We couldn't reach the summary service. Please try again in a moment.");
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    console.error("Groq summary failed", response.status, bodyText);
    throw userMessage(502, "summary_failed", "We couldn't generate the summary right now. Please try again.");
  }
  let data: Record<string, unknown>;
  try {
    data = await response.json();
  } catch (error) {
    console.error("Groq summary response wasn't valid JSON", error);
    throw userMessage(502, "summary_parse_failed", "We couldn't read the summary result. Please try again.");
  }
  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  const summary = choices?.[0]?.message?.content?.trim();
  if (!summary) throw userMessage(502, "summary_empty", "We couldn't generate the summary right now. Please try again.");
  return summary;
}

serveForChurch(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(request) });
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!groqApiKey) return json(request, { error: "AI summaries are not configured yet.", code: "missing_groq_key" }, 500);

  try {
    const { token, payload } = await requireFirebaseUser(request);
    // deno-lint-ignore no-explicit-any
    let body: any;
    try {
      body = await request.json();
    } catch {
      throw userMessage(400, "invalid_request", "This request couldn't be read. Please try again.");
    }
    if (!allowedTypes.has(body.audioType)) throw userMessage(400, "invalid_type", "This content type cannot be summarized.");
    const audioId = body.audioId;
    // validateAudioUrl below is what keeps this from being pointed at an
    // arbitrary URL; the client already had legitimate read access to
    // audioType/audioUrl from its own Firestore read of this doc.
    if (typeof audioId !== "string" || !/^[A-Za-z0-9_-]{1,150}$/.test(audioId)) {
      throw userMessage(400, "invalid_audio", "This audio file cannot be summarized.");
    }
    const force = body.force === true;
    const mode = body.mode === "transcript" ? "transcript" : body.mode === "sections" ? "sections" : "summary";

    // Regenerate just the AI sections/topics from a transcript already saved.
    if (mode === "sections") {
      const existing = await readTranscript(token, audioId);
      if (!existing || existing.segments.length === 0) throw userMessage(404, "no_transcript", "This recording doesn't have a transcript yet.");
      try {
        const result = await generateSections(existing.segments, typeof body.title === "string" ? body.title.slice(0, 300) : "Untitled audio");
        await saveSections(token, audioId, result.sections, result.topics);
        return json(request, { ok: true, sections: result.sections, topics: result.topics });
      } catch (error) {
        console.error("Section generation failed", error);
        throw userMessage(502, "sections_failed", "We couldn't generate sections right now. Please try again.");
      }
    }

    // Transcript-only requests skip the summary cache check, but never
    // transcribe twice: an existing transcript is returned as-is.
    if (mode === "transcript" && !force) {
      const existing = await readTranscript(token, audioId);
      if (existing && existing.segments.length > 0) return json(request, { ok: true, cached: true });
    }

    const title = typeof body.title === "string" ? body.title.slice(0, 300) : "Untitled audio";

    // One read up front — this is what actually saves the money/limits:
    // it stops any two callers (a manual click, a background
    // auto-summarize triggered by playback, a re-summarize, whatever)
    // from paying for the same transcription twice.
    const state = await readFirestoreSummaryState(token, audioId);
    if (mode === "summary" && !force && state.summary) {
      // Still a real "ran the AI Summarize" event from the listener's
      // point of view (they clicked it and got a summary back) — logged
      // the same as a freshly-generated one, just skipping the transcribe/
      // summarize work that a cache hit exists specifically to skip.
      await logAiSummaryRun(token, payload, audioId, body.audioType, title);
      return json(request, { summary: state.summary, cached: true });
    }
    if (state.pending) {
      return json(request, {
        pending: true,
        code: "summary_in_progress",
        error: "This summary is already being generated — check back in a moment.",
      }, 202);
    }

    const audioUrl = validateAudioUrl(body.audioUrl);

    await claimSummaryPending(token, audioId);
    let summary: string | null = null;
    try {
      const transcription = await transcribe(audioUrl);
      // Keep the timestamped transcript (best-effort in summary mode; the
      // point of transcript mode, so a failure there is reported).
      try {
        if (transcription.segments.length) await saveTranscript(token, audioId, transcription);
      } catch (error) {
        if (mode === "transcript") throw error;
        console.warn("Transcript save skipped", error);
      }

      // One transcription serves both: summarize too unless one already exists.
      if (mode === "summary" || !state.summary || force) {
        summary = await summarize(transcription.text, body.audioType, title);
        await saveFirestoreSummary(token, audioId, summary);
        if (mode === "summary") await logAiSummaryRun(token, payload, audioId, body.audioType, title);
      } else {
        await releaseSummaryPending(token, audioId);
      }

      if (mode === "transcript" && transcription.segments.length) {
        try {
          const result = await generateSections(transcription.segments, title);
          await saveSections(token, audioId, result.sections, result.topics);
        } catch (error) {
          console.warn("Sections skipped", error);
        }
      }
    } catch (error) {
      await releaseSummaryPending(token, audioId);
      throw error;
    }
    return mode === "transcript" ? json(request, { ok: true, cached: false, summary }) : json(request, { summary, cached: false });
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) {
      const expected = error as { status: number; code: string; message: string };
      return json(request, { error: expected.message, code: expected.code }, expected.status);
    }
    console.error("Unexpected summarize-audio error", error);
    return json(request, { error: "We couldn't generate the summary right now. Please try again.", code: "internal_error" }, 500);
  }
});

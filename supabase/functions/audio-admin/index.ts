import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.10.0";
import { CORS_ALLOW_HEADERS, firestoreDb, isChurchKey, serveForChurch, storagePrefix } from "../_shared/church.ts";

// PF_-prefixed since this Supabase project is shared with other apps —
// generic names like BACKBLAZE_KEY_ID would collide with their secrets.
const projectId = Deno.env.get("PF_FIREBASE_PROJECT_ID");
const bucketId = Deno.env.get("PF_BACKBLAZE_BUCKET_ID");
const keyId = Deno.env.get("PF_BACKBLAZE_ADMIN_KEY_ID");
const applicationKey = Deno.env.get("PF_BACKBLAZE_ADMIN_APPLICATION_KEY");
const jwks = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const cors = (r: Request) => ({ "Access-Control-Allow-Origin": r.headers.get("origin") ?? "*", "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS, "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" });
const json = (r: Request, b: Record<string, unknown>, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors(r), "Content-Type": "application/json" } });

// Firestore's REST API enforces a separate, stricter per-minute quota
// than the gRPC/WebChannel protocol the app's own listeners use — a
// short burst of requests elsewhere (e.g. the AI-transcription backfill
// tool hitting several other functions in quick succession) can trip a
// transient 429 here that has nothing to do with this admin's actual
// access. Retry those before treating the check as failed (same
// pattern as audio-download-url's and summarize-audio's identical
// helper) — this call had none, so it turned into a false "forbidden"
// under exactly that kind of burst.
async function fetchWithRetry(url: string, init?: RequestInit, attempts = 3) {
  let response: Response;
  for (let i = 0; i < attempts; i++) {
    response = await fetch(url, init);
    if (response.status !== 429) return response;
    if (i < attempts - 1) {
      await response.body?.cancel().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)));
    }
  }
  return response!;
}

class Forbidden extends Error {
  constructor(public detail: string) { super("forbidden"); }
}

async function requireAdmin(r: Request) {
  const token = r.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !projectId) throw new Error("unauthorized");
  const { payload } = await jwtVerify(token, jwks, { audience: projectId, issuer: `https://securetoken.google.com/${projectId}` });
  const user = await fetchWithRetry(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDb()}/documents/users/${payload.sub}`, { headers: { Authorization: `Bearer ${token}` } });
  // Say WHY when the admin check fails (the app shows this to the admin):
  // "your profile couldn't be read" and "your profile isn't an admin" need
  // very different fixes, and both used to look identical.
  if (!user.ok) {
    const body = await user.text().catch(() => "");
    console.error("requireAdmin: profile read failed", user.status, body.slice(0, 300));
    let reason = body;
    try { reason = JSON.parse(body)?.error?.message || body; } catch { /* not JSON — use the raw text */ }
    throw new Forbidden(`Couldn't read your profile (Firestore ${user.status}: ${String(reason || "no details").slice(0, 160)})`);
  }
  const record = await user.json();
  const role = record?.fields?.role?.stringValue;
  if (role !== "admin") {
    console.error("requireAdmin: profile read ok but role is", role);
    throw new Forbidden(`Your profile's role is "${role ?? "missing"}", not "admin"`);
  }
}
async function authorize() {
  if (!keyId || !applicationKey || !bucketId) throw new Error("unconfigured");
  const r = await fetch("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", {
    headers: { Authorization: `Basic ${btoa(`${keyId}:${applicationKey}`)}` },
  });
  if (!r.ok) throw new Error("storage");
  return await r.json();
}
// Only this church's keys (PF: audio/…, images/… — VC: vc/audio/…, vc/images/…).
const validKey = (key: unknown) => isChurchKey(key);

serveForChurch(async (r) => {
  if (r.method === "OPTIONS") return new Response("ok", { headers: cors(r) });
  if (r.method !== "POST") return json(r, { error: "Method not allowed" }, 405);
  try {
    await requireAdmin(r);
    const body = await r.json();
    const account = await authorize();
    const apiUrl = account.apiInfo.storageApi.apiUrl;
    if (body.action === "upload") {
      const mediaType = body.mediaType === "image" ? "image" : "audio";
      const prefix = mediaType === "image" ? "images" : "audio";
      const fallbackName = mediaType === "image" ? "image.jpg" : "audio.mp3";
      const name = typeof body.fileName === "string" ? body.fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(-160) : fallbackName;
      const storageKey = `${storagePrefix()}${prefix}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${name}`;
      const upload = await fetch(`${apiUrl}/b2api/v3/b2_get_upload_url`, { method: "POST", headers: { Authorization: account.authorizationToken, "Content-Type": "application/json" }, body: JSON.stringify({ bucketId }) });
      const data = await upload.json();
      if (!upload.ok) throw new Error("storage");
      return json(r, { storageKey, uploadUrl: data.uploadUrl, uploadToken: data.authorizationToken });
    }
    if (body.action === "delete" && validKey(body.storageKey)) {
      const listed = await fetch(`${apiUrl}/b2api/v3/b2_list_file_versions`, { method: "POST", headers: { Authorization: account.authorizationToken, "Content-Type": "application/json" }, body: JSON.stringify({ bucketId, startFileName: body.storageKey, maxFileCount: 100 }) });
      const data = await listed.json();
      for (const file of data.files ?? []) {
        if (file.fileName !== body.storageKey) break;
        await fetch(`${apiUrl}/b2api/v3/b2_delete_file_version`, { method: "POST", headers: { Authorization: account.authorizationToken, "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.fileName, fileId: file.fileId }) });
      }
      return json(r, { deleted: true });
    }
    return json(r, { error: "Invalid request" }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (e instanceof Forbidden) return json(r, { error: `Admin access required. ${e.detail}.` }, 403);
    // Anything else (a bad/expired token, Backblaze trouble…) — log it so it shows in the function logs.
    if (message !== "unauthorized") console.error("audio-admin failed:", e);
    return json(r, { error: message === "forbidden" ? "Admin access required." : message === "unauthorized" ? "Please sign in." : "Storage is unavailable." }, message === "forbidden" ? 403 : message === "unauthorized" ? 401 : 503);
  }
});

// Which church a request is for. The Palouse Fellowship and Valley Covenant
// apps share these edge functions, one Firebase project (shared Auth) and
// one Backblaze bucket. Per church:
//   • Firestore: one shared "(default)" database. PF's collections are at
//     the top (audio/…, users/…); VC's are under churches/vc/ (churches/vc/audio/…)
//   • Backblaze key prefix: PF "" (audio/…, images/…), VC "vc/" (vc/audio/…)
// The web app sends `X-App-Id: pf|vc` on every call (src/supabase.js);
// a missing header means PF, so older PF clients keep working unchanged.
//
// The church is kept in request-scoped storage, so the existing helpers in
// each function can call firestoreDocs() / storagePrefix() without having the
// request passed down to them.
import { AsyncLocalStorage } from "node:async_hooks";

export type Church = { id: "pf" | "vc"; firestoreRoot: string; storagePrefix: string };

export const CHURCHES: Record<string, Church> = {
  pf: { id: "pf", firestoreRoot: "", storagePrefix: "" },
  vc: { id: "vc", firestoreRoot: "churches/vc/", storagePrefix: "vc/" },
};

export const APP_ID_HEADER = "x-app-id";
// Append to every function's Access-Control-Allow-Headers.
export const CORS_ALLOW_HEADERS = "authorization, x-client-info, apikey, content-type, x-app-id";

const store = new AsyncLocalStorage<Church>();

export function churchFromRequest(request: Request): Church | null {
  let raw = request.headers.get(APP_ID_HEADER);
  if (!raw) {
    try { raw = new URL(request.url).searchParams.get("app"); } catch { /* ignore */ }
  }
  return CHURCHES[(raw || "pf").toLowerCase()] ?? null;
}

// Drop-in replacement for Deno.serve that runs the handler "inside" the
// request's church.
export function serveForChurch(handler: (request: Request) => Response | Promise<Response>) {
  return Deno.serve((request) => {
    const church = churchFromRequest(request);
    if (!church) {
      return new Response(JSON.stringify({ error: "Unknown app." }), {
        status: 400,
        headers: { "Access-Control-Allow-Origin": request.headers.get("origin") ?? "*", "Content-Type": "application/json" },
      });
    }
    return store.run(church, () => handler(request));
  });
}

export const currentChurch = (): Church => store.getStore() ?? CHURCHES.pf;
// Base of this church's documents for the Firestore REST API, ending in "/",
// e.g. ".../databases/(default)/documents/churches/vc/" for VC.
export const firestoreDocs = (projectId: string | undefined) =>
  `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${currentChurch().firestoreRoot}`;
export const storagePrefix = () => currentChurch().storagePrefix;

// True when `key` is a storage key that belongs to the current church,
// e.g. "audio/2026-01-01/x.mp3" for PF or "vc/audio/2026-01-01/x.mp3" for VC.
// A PF request can't touch vc/… keys and a VC request can't touch PF keys.
export function isChurchKey(key: unknown, kinds: Array<"audio" | "images"> = ["audio", "images"]) {
  if (typeof key !== "string" || key.includes("..")) return false;
  const prefix = storagePrefix().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`^${prefix}(?:${kinds.join("|")})\\/[A-Za-z0-9._/-]{1,500}$`).test(key);
}

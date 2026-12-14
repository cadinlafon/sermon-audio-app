import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useAdminPin } from "../../context/AdminPinContext";
import { useModulePermissions } from "../../hooks/usePermissions";
import { discardDraft, resumeDraft } from "../../uploads/uploadManager";
import { useUploadDrafts } from "../../uploads/useUploads";

////////////////////////////////////////////////////////////////
// Uploads that didn't finish (the tab was closed, the app reloaded, or it
// failed). Shown at the top of Upload Audio: resume them or throw them away.
////////////////////////////////////////////////////////////////

export default function UnfinishedUploads() {
  const { user } = useAuth();
  const drafts = useUploadDrafts(user?.uid);
  const perms = useModulePermissions("upload");
  const pinCtx = useAdminPin();
  const requirePin = pinCtx?.requirePin || (async () => true);
  const [busy, setBusy] = useState(null);

  if (drafts.length === 0) return null;

  const resume = async (draft, file) => {
    if (!perms.requireEdit()) return;
    setBusy(draft.id);
    if (await requirePin("uploadAudio")) resumeDraft(draft, file);
    setBusy(null);
  };

  return (
    <section style={box} aria-label="Unfinished uploads">
      <h2 style={heading}>Unfinished uploads</h2>
      <p style={hint}>These were saved as drafts and haven't been published. Resuming carries on from the last finished step.</p>
      {drafts.map((d) => (
        <div key={d.id} style={row}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={title}>{d.data.title}</div>
            <div style={hint}>
              {[d.data.speaker, d.fileName, new Date(d.savedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")}
            </div>
            {!d.file && <div style={{ ...hint, color: "var(--color-dc2626)" }}>This browser couldn't keep the file — choose it again to resume.</div>}
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {d.file ? (
              <button type="button" style={primary} disabled={busy === d.id} onClick={() => resume(d, d.file)}>Resume upload</button>
            ) : (
              <label style={primary}>
                Choose file &amp; resume
                <input type="file" accept="audio/*" style={{ display: "none" }} onChange={(e) => e.target.files[0] && resume(d, e.target.files[0])} />
              </label>
            )}
            <button type="button" style={danger} onClick={() => { if (window.confirm(`Discard the draft “${d.data.title}”?`)) discardDraft(d); }}>Discard</button>
          </div>
        </div>
      ))}
    </section>
  );
}

const box = { display: "flex", flexDirection: "column", gap: "10px", background: "var(--color-fef3e2)", border: "1px solid var(--color-c97c2e)", borderRadius: "14px", padding: "14px 16px", marginBottom: "18px" };
const heading = { margin: 0, fontSize: "16px", fontWeight: "normal", color: "var(--color-3d2200)", fontFamily: "'Georgia', serif" };
const hint = { margin: 0, fontSize: "12px", color: "var(--color-9b7040)", fontFamily: "sans-serif", lineHeight: 1.45, wordBreak: "break-word" };
const row = { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", background: "var(--color-fffdf9)", border: "1px solid var(--color-eddfc8)", borderRadius: "10px", padding: "10px 12px" };
const title = { fontSize: "14px", fontWeight: 600, color: "var(--color-3d2200)", fontFamily: "sans-serif" };
const primary = { padding: "8px 14px", borderRadius: "999px", border: "none", background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))", color: "var(--color-fff8ee)", fontSize: "13px", fontFamily: "sans-serif", cursor: "pointer" };
const danger = { padding: "8px 14px", borderRadius: "999px", border: "1px solid var(--color-fca5a5)", background: "var(--color-fdf8f3)", color: "var(--color-dc2626)", fontSize: "13px", fontFamily: "sans-serif", cursor: "pointer" };

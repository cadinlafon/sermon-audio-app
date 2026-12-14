import { useState } from "react";
import { usePages } from "../../context/PagesContext";
import { useAuth } from "../../context/AuthContext";
import { savePageConfig } from "../../lib/pageManagerFirestore";
import { FEATURES } from "../../church";

////////////////////////////////////////////////////////////////
// DOCTRINE PAGE ON/OFF — top of Admin → Doctrine.
//
// Flips the Doctrine page's Page Manager "enabled" flag (pages/doctrine).
// A church whose church.config.js has doctrineEnabledByDefault: false
// (Valley Covenant) starts with the page off, so visitors don't see an
// empty Doctrine page before it's been set up.
////////////////////////////////////////////////////////////////

export default function DoctrinePageSwitch({ canEdit }) {
  const { getBasePage, loading } = usePages();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = getBasePage("doctrine");
  if (loading || !base) return null;
  const on = base.enabled !== false;

  const toggle = async () => {
    if (!canEdit || busy) return;
    if (!on && !window.confirm("Turn the Doctrine page on? Everyone will be able to see it.")) return;
    setBusy(true);
    setError("");
    try {
      await savePageConfig("doctrine", base, { enabled: !on }, user ? { uid: user.uid, email: user.email } : null);
    } catch (e) {
      setError(e?.message || "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ ...box, ...(on ? onBox : offBox) }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={heading}>{on ? "✅ Doctrine page is on" : "⏸️ Doctrine page is off"}</div>
        <p style={text}>
          {on
            ? "Visitors can open the Doctrine page and see it in the navigation."
            : FEATURES.doctrineEnabledByDefault
              ? "Visitors can't see the Doctrine page right now."
              : "The Doctrine page stays hidden until it's set up. Fill in the campaign below (title, speaker, recordings, weekly topics), then turn it on."}
        </p>
        {error && <p style={{ ...text, color: "#991b1b" }}>{error}</p>}
      </div>
      {canEdit && (
        <button type="button" onClick={toggle} disabled={busy} style={on ? offBtn : onBtn}>
          {busy ? "Saving…" : on ? "Turn off" : "Turn on"}
        </button>
      )}
    </div>
  );
}

const box = { display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap", padding: "16px 18px", borderRadius: "12px", marginBottom: "18px", border: "1px solid" };
const onBox = { background: "#f0fdf4", borderColor: "#bbf7d0" };
const offBox = { background: "#fffbeb", borderColor: "#fde68a" };
const heading = { fontWeight: 600, fontSize: "15px", color: "#1f2937", fontFamily: "sans-serif" };
const text = { margin: "4px 0 0", fontSize: "13px", lineHeight: 1.5, color: "#4b5563", fontFamily: "sans-serif" };
const btn = { padding: "9px 18px", borderRadius: "8px", border: "none", fontWeight: 600, cursor: "pointer", fontSize: "14px" };
const onBtn = { ...btn, background: "#166534", color: "#fff" };
const offBtn = { ...btn, background: "#e5e7eb", color: "#1f2937" };

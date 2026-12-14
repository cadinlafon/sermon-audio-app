import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getOverlayRoot } from "../lib/viewport";

////////////////////////////////////////////////////////////////
// NEW-ADMIN TUTORIAL
//
// Shown once after accepting an admin invitation. The page darkens and offers
// a short tour: it opens the account sidebar and points at its Admin button,
// then opens "More" and points at the one there.
//
// TopBar and BottomBar open and close their panels when they hear "pf:tour";
// the buttons to point at carry data-tour="admin-profile" / "admin-more".
////////////////////////////////////////////////////////////////

const KEY = "pf-admin-tutorial"; // uid of the person who still has it to see
const START_EVENT = "pf:admin-tutorial";

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function startAdminTutorial(uid) {
  try { localStorage.setItem(KEY, uid); } catch { /* shown for this visit only */ }
  window.dispatchEvent(new CustomEvent(START_EVENT, { detail: uid }));
}

const openPanel = (name) => window.dispatchEvent(new CustomEvent("pf:tour", { detail: name }));

const STEPS = {
  profile: { title: "Your account menu", text: "Tap your initial at the top right, then Admin, to open the admin dashboard.", button: "Next" },
  more: { title: "Also under More", text: "You can get there from the bottom bar too: More, then Admin.", button: "Done" },
};

export default function AdminTutorial() {
  const { user, isAdmin } = useAuth();
  const location = useLocation();
  const [forUid, setForUid] = useState(read);
  const [step, setStep] = useState("ask"); // ask | profile | more
  const [target, setTarget] = useState(null); // where the highlighted button is
  const buttonRef = useRef(null);

  const active = !!user && isAdmin && forUid === user.uid && location.pathname !== "/admin-invite";

  useEffect(() => {
    const onStart = (e) => { setForUid(e.detail); setStep("ask"); };
    window.addEventListener(START_EVENT, onStart);
    return () => window.removeEventListener(START_EVENT, onStart);
  }, []);

  const finish = useCallback(() => {
    try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
    setForUid(null);
    openPanel(null);
  }, []);

  // Open the panel this step points into, and close it on the way out.
  useEffect(() => {
    if (!active || step === "ask") return undefined;
    openPanel(step);
    return () => openPanel(null);
  }, [active, step]);

  // Follow the button while its panel slides in (and if the window changes).
  useEffect(() => {
    setTarget(null);
    if (!active || step === "ask") return undefined;
    const measure = () => {
      const el = document.querySelector(`[data-tour="admin-${step}"]`);
      if (!el) { setTarget(null); return; }
      let r = el.getBoundingClientRect();
      // Keep it clear of the edge: the sidebar scrolls on short screens, and
      // jumps back to the top when it re-focuses its close button.
      if (r.bottom > window.innerHeight - 12 || r.top < 0) { el.scrollIntoView({ block: "center" }); r = el.getBoundingClientRect(); }
      setTarget((t) => (t && t.left === r.left && t.top === r.top && t.width === r.width ? t : { left: r.left, top: r.top, width: r.width, height: r.height }));
    };
    const timer = setInterval(measure, 100);
    window.addEventListener("resize", measure);
    return () => { clearInterval(timer); window.removeEventListener("resize", measure); };
  }, [active, step]);

  useEffect(() => {
    if (!active) return undefined;
    const focus = setTimeout(() => buttonRef.current?.focus(), 350);
    const onKey = (e) => { if (e.key === "Escape") finish(); };
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(focus); window.removeEventListener("keydown", onKey); };
  }, [active, step, finish]);

  if (!active) return null;

  const W = window.innerWidth;
  const H = window.innerHeight;
  const cardW = Math.min(300, W - 24);

  const close = <button type="button" style={closeBtn} onClick={finish} aria-label="Close the tutorial" title="Close">✕</button>;

  let content;
  if (step === "ask") {
    content = (
      <div style={dimCentre}>
        <div style={{ ...card, width: cardW }} role="dialog" aria-modal="true" aria-label="Admin tutorial">
          {close}
          <div style={{ fontSize: "30px" }} aria-hidden="true">🎉</div>
          <h2 style={heading}>You're an admin now</h2>
          <p style={text}>Want a quick look at where the admin dashboard is?</p>
          <button ref={buttonRef} type="button" style={primary} onClick={() => setStep("profile")}>View tutorial</button>
        </div>
      </div>
    );
  } else {
    const info = STEPS[step];
    const above = target && target.top > 260;
    const centre = target ? target.left + target.width / 2 : W / 2;
    const cardLeft = Math.min(Math.max(12, centre - cardW / 2), W - cardW - 12);
    const place = !target
      ? { left: (W - cardW) / 2, top: H / 3 }
      : above
        ? { left: cardLeft, bottom: Math.max(12, H - target.top + 62) }
        : { left: cardLeft, top: target.top + target.height + 62 };

    content = (
      <>
        {/* blocks everything underneath; the spotlight's shadow does the darkening */}
        <div style={{ position: "absolute", inset: 0, background: target ? "transparent" : DIM }} />
        {target && (
          <>
            <div className="pf-tour-spot" style={{ ...spot, left: target.left - 6, top: target.top - 6, width: target.width + 12, height: target.height + 12 }} />
            <svg className={above ? "pf-tour-arrow" : "pf-tour-arrow up"} width="40" height="46" viewBox="0 0 40 46" aria-hidden="true" style={{ position: "absolute", left: centre - 20, ...(above ? { top: target.top - 56 } : { top: target.top + target.height + 10 }) }}>
              <path d="M14 2h12v24h11L20 44 3 26h11z" transform={above ? undefined : "rotate(180 20 23)"} fill="var(--color-e08930)" stroke="#fff8ee" strokeWidth="2.5" strokeLinejoin="round" />
            </svg>
          </>
        )}
        <div style={{ ...card, ...place, position: "absolute", width: cardW }} role="dialog" aria-modal="true" aria-label={info.title}>
          {close}
          <h2 style={heading}>{info.title}</h2>
          <p style={text}>{info.text}</p>
          <button ref={buttonRef} type="button" style={primary} onClick={() => (step === "profile" ? setStep("more") : finish())}>{info.button}</button>
        </div>
      </>
    );
  }

  return createPortal(
    <div style={layer}>
      <style>{CSS}</style>
      {content}
    </div>,
    getOverlayRoot()
  );
}

const DIM = "rgba(20,8,0,0.68)";

const CSS = `
.pf-tour-spot { animation: pfTourPulse 1.4s ease-in-out infinite; }
.pf-tour-arrow { animation: pfTourBob 0.9s ease-in-out infinite; }
.pf-tour-arrow.up { animation-name: pfTourBobUp; }
@keyframes pfTourPulse { 50% { border-color: #fff8ee; } }
@keyframes pfTourBob { 50% { transform: translateY(-7px); } }
@keyframes pfTourBobUp { 50% { transform: translateY(7px); } }
@media (prefers-reduced-motion: reduce) { .pf-tour-spot, .pf-tour-arrow { animation: none !important; } }
`;

const layer = { position: "fixed", inset: 0, zIndex: 12000, fontFamily: "sans-serif" };
const dimCentre = { position: "absolute", inset: 0, background: DIM, display: "flex", alignItems: "center", justifyContent: "center" };
const spot = { position: "absolute", boxSizing: "border-box", borderRadius: "14px", border: "3px solid var(--color-e08930)", boxShadow: `0 0 0 9999px ${DIM}`, pointerEvents: "none" };
const card = { position: "relative", boxSizing: "border-box", background: "var(--color-fffdf9)", border: "1px solid var(--color-eddfc8)", borderRadius: "16px", padding: "22px 20px 18px", textAlign: "center", boxShadow: "0 14px 40px rgba(0,0,0,0.4)" };
const heading = { margin: "4px 0 6px", fontSize: "18px", fontWeight: "normal", fontFamily: "'Georgia', serif", color: "var(--color-3d2200)" };
const text = { margin: "0 0 14px", fontSize: "13px", lineHeight: 1.5, color: "var(--color-7a5530)" };
const primary = { width: "100%", padding: "11px", borderRadius: "10px", border: "none", background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))", color: "var(--color-fff8ee)", fontSize: "14px", fontWeight: 600, cursor: "pointer" };
const closeBtn = { position: "absolute", top: "8px", right: "8px", width: "28px", height: "28px", borderRadius: "50%", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", fontSize: "12px", cursor: "pointer", padding: 0 };

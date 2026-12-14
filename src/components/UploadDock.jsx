import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { cancelUpload, dismissJob, isActive, retryUpload } from "../uploads/uploadManager";
import { describeJob, useUploadDrafts, useUploads } from "../uploads/useUploads";

////////////////////////////////////////////////////////////////
// FLOATING UPLOAD BOX
//
// Follows the admin around the app while something uploads: title, time left,
// progress and Cancel. Drag it by the bar at the top; "−" folds it down to
// that bar and "▢" opens it again. When an upload finishes it counts down and
// closes itself. After a tab was closed mid-upload it offers to resume.
//
// Mounted once at the app root, outside the pages, so it stays where it is
// while the pages underneath change.
////////////////////////////////////////////////////////////////

const POS_KEY = "pf-upload-dock-pos";
const FOLD_KEY = "pf-upload-dock-folded";
const MARGIN = 8;

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered */ } };
const clamp = (v, max) => Math.min(Math.max(MARGIN, v), Math.max(MARGIN, max));

export default function UploadDock() {
  const { user } = useAuth();
  const { jobs } = useUploads();
  const drafts = useUploadDrafts(user?.uid);
  const location = useLocation();
  const navigate = useNavigate();

  const [folded, setFolded] = useState(() => read(FOLD_KEY) === true);
  const [pos, setPos] = useState(() => read(POS_KEY)); // { x, y } or null = bottom-right
  const [box, setBox] = useState(null);
  const [size, setSize] = useState({ w: 290, h: 160 });
  const [, setTick] = useState(0);
  const [hiddenDrafts, setHiddenDrafts] = useState([]);
  const drag = useRef(null);

  // A job whose progress is already on screen (the Upload form) isn't repeated here.
  const shown = jobs.filter((j) => !j.viewers);
  const onUploadPage = location.pathname === "/admin/upload";
  const waiting = onUploadPage ? [] : drafts.filter((d) => !hiddenDrafts.includes(d.id));
  const visible = shown.length > 0 || waiting.length > 0;

  const counting = shown.some((j) => j.phase === "done");
  useEffect(() => {
    if (!counting) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [counting]);

  // Keep it on screen as it grows/shrinks or the window changes.
  useEffect(() => {
    if (!box) return undefined;
    const measure = () => setSize({ w: box.offsetWidth, h: box.offsetHeight });
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(box);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [box]);

  if (!visible) return null;

  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const wanted = pos || { x: viewW - size.w - 12, y: viewH - size.h - 100 }; // above the bottom nav
  const left = clamp(wanted.x, viewW - size.w - MARGIN);
  const top = clamp(wanted.y, viewH - size.h - MARGIN);

  // ── dragging by the top bar ───────────────────────────────────────────
  const onPointerDown = (e) => {
    if (e.target.closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { dx: e.clientX - left, dy: e.clientY - top, last: null };
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    const next = { x: clamp(e.clientX - drag.current.dx, viewW - size.w - MARGIN), y: clamp(e.clientY - drag.current.dy, viewH - size.h - MARGIN) };
    drag.current.last = next;
    setPos(next);
  };
  const onPointerUp = () => {
    if (drag.current?.last) write(POS_KEY, drag.current.last);
    drag.current = null;
  };
  // Arrow keys move it too.
  const onKeyDown = (e) => {
    const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (!step || e.target !== e.currentTarget) return;
    e.preventDefault();
    const next = { x: clamp(left + step[0], viewW - size.w - MARGIN), y: clamp(top + step[1], viewH - size.h - MARGIN) };
    setPos(next);
    write(POS_KEY, next);
  };

  const toggleFold = () => { setFolded((v) => { write(FOLD_KEY, !v); return !v; }); };

  const active = shown.filter(isActive);
  const lead = active[0] || shown[0];
  const summary = lead
    ? lead.phase === "done" ? "✓ Uploaded" : lead.phase === "error" ? "⚠ Upload stopped" : `Uploading ${lead.percent}%${active.length > 1 ? ` · ${active.length}` : ""}`
    : "Unfinished upload";

  const askCancel = (job) => {
    if (window.confirm(`Cancel uploading “${job.title}”? It won't be saved.`)) cancelUpload(job.id);
  };

  return (
    <div ref={setBox} style={{ ...dock, left, top, width: folded ? 176 : 290 }} role="region" aria-label="Uploads">
      <style>{CSS}</style>

      <div
        style={bar}
        className="pf-dock-bar"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        tabIndex={0}
        aria-label={`${summary}. Drag, or use the arrow keys, to move this box.`}
      >
        <span aria-hidden="true" style={grip} />
        <span style={barText}>{folded ? summary : "Uploads"}</span>
        <button type="button" onClick={toggleFold} style={foldBtn} aria-expanded={!folded} aria-label={folded ? "Expand upload box" : "Minimize upload box"} title={folded ? "Expand" : "Minimize"}>
          {folded ? <span aria-hidden="true" style={squareIcon} /> : <span aria-hidden="true">−</span>}
        </button>
      </div>

      {/* 1fr → 0fr animates the height without measuring it */}
      <div style={{ display: "grid", gridTemplateRows: folded ? "0fr" : "1fr", transition: "grid-template-rows 0.25s ease" }} aria-hidden={folded}>
        <div style={{ overflow: "hidden", minHeight: 0, visibility: folded ? "hidden" : "visible", transition: "visibility 0.25s" }}>
          <div style={body}>
            {shown.slice(0, 3).map((job) => (
              <div key={job.id} style={item}>
                <div style={title} title={job.title}>{job.title}</div>

                {job.phase === "done" ? (
                  <div role="status" style={doneText}>
                    ✓ Upload complete
                    <div style={meta}>Closing in {Math.max(1, Math.ceil((job.closeAt - Date.now()) / 1000))} seconds…</div>
                  </div>
                ) : (
                  <>
                    <div style={meta}>{job.phase === "error" ? job.error : describeJob(job)}</div>
                    <div style={track} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.percent} aria-label={`Uploading ${job.title}`}>
                      <div style={{ ...fill, width: `${job.percent}%`, ...(job.phase === "error" ? { background: "var(--color-dc2626)" } : null) }} />
                    </div>
                  </>
                )}

                <div style={actions}>
                  {isActive(job) && job.phase !== "saving" && <button type="button" style={dangerBtn} onClick={() => askCancel(job)}>Cancel</button>}
                  {job.phase === "error" && (
                    <>
                      <button type="button" style={btn} onClick={() => retryUpload(job.id)}>Try again</button>
                      <button type="button" style={dangerBtn} onClick={() => cancelUpload(job.id)}>Discard</button>
                      <button type="button" style={btn} onClick={() => dismissJob(job.id)} title="Keep it as a draft and close">Later</button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {shown.length > 3 && <div style={meta}>+ {shown.length - 3} more waiting</div>}

            {waiting.length > 0 && (
              <div style={item}>
                <div style={title}>{waiting.length === 1 ? waiting[0].data.title : `${waiting.length} unfinished uploads`}</div>
                <div style={meta}>Saved as a draft — it didn't finish last time.</div>
                <div style={actions}>
                  <button type="button" style={btn} onClick={() => navigate("/admin/upload")}>Review &amp; resume</button>
                  <button type="button" style={btn} onClick={() => setHiddenDrafts(drafts.map((d) => d.id))}>Hide</button>
                </div>
              </div>
            )}

            {active.length > 0 && <div style={note}>Keep this tab open. If it closes, the upload is saved as a draft you can resume.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

const CSS = `
@keyframes pfDockIn { from { opacity: 0; transform: scale(1.3); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .pf-dock-bar, .pf-dock-bar + div { transition: none !important; } }
`;

const dock = { position: "fixed", zIndex: 9500, maxWidth: "calc(100vw - 16px)", boxSizing: "border-box", background: "var(--color-fffdf9)", border: "1px solid var(--color-eddfc8)", borderRadius: "14px", boxShadow: "0 10px 30px rgba(40,18,0,0.28)", overflow: "hidden", fontFamily: "sans-serif", transition: "width 0.25s ease", animation: "pfDockIn 0.3s cubic-bezier(.2,.8,.2,1)" };
const bar = { display: "flex", alignItems: "center", gap: "8px", padding: "7px 8px 7px 10px", background: "linear-gradient(180deg, var(--color-3d2000), var(--color-2a1500))", color: "var(--color-fff8ee)", cursor: "grab", touchAction: "none", userSelect: "none", WebkitUserSelect: "none" };
const grip = { width: "14px", height: "10px", flexShrink: 0, opacity: 0.6, backgroundImage: "radial-gradient(currentColor 1.2px, transparent 1.3px)", backgroundSize: "5px 5px" };
const barText = { flex: 1, minWidth: 0, fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const foldBtn = { width: "26px", height: "24px", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "7px", border: "1px solid rgba(255,220,160,0.25)", background: "rgba(255,255,255,0.08)", color: "inherit", fontSize: "17px", lineHeight: 1, cursor: "pointer", padding: 0 };
const squareIcon = { width: "11px", height: "11px", border: "2px solid currentColor", borderRadius: "2px" };
const body = { padding: "10px 12px 12px", display: "flex", flexDirection: "column", gap: "12px", maxHeight: "50vh", overflowY: "auto" };
const item = { display: "flex", flexDirection: "column", gap: "5px" };
const title = { fontSize: "13px", fontWeight: 600, color: "var(--color-3d2200)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const meta = { fontSize: "12px", color: "var(--color-9b7040)", lineHeight: 1.4 };
const doneText = { fontSize: "13px", fontWeight: 600, color: "var(--color-2f8a4a)" };
const track = { height: "7px", background: "var(--color-eddfc8)", borderRadius: "999px", overflow: "hidden" };
const fill = { height: "100%", background: "linear-gradient(to right, var(--color-e08930), var(--color-c97c2e))", borderRadius: "999px", transition: "width 0.25s ease-out" };
const actions = { display: "flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" };
const btn = { padding: "5px 11px", borderRadius: "999px", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", fontSize: "12px", cursor: "pointer" };
const dangerBtn = { ...btn, border: "1px solid var(--color-fca5a5)", color: "var(--color-dc2626)" };
const note = { fontSize: "11px", color: "var(--color-9b7040)", lineHeight: 1.45, borderTop: "1px solid var(--color-eddfc8)", paddingTop: "8px" };

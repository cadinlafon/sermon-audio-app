import { useState, useRef, useEffect } from "react";
import { ADD_TO_TOP, ADD_TO_BOTTOM } from "../../utils/audioOrder";
import { cancelUpload, isActive, retryUpload, startUpload, watchJob } from "../../uploads/uploadManager";
import { describeJob, useUploads } from "../../uploads/useUploads";
import UnfinishedUploads from "../../components/Admin/UnfinishedUploads";
import BulkUploadAudio from "./BulkUploadAudio";
import UploadProgress from "../../components/UploadProgress";
import AudioAdvancedOptions from "../../components/Admin/AudioAdvancedOptions";
import { Toggle } from "../../components/Admin/ui";
import { advancedProblem, advancedToFields, emptyAdvanced } from "../../lib/audioExtras";
import { useModulePermissions } from "../../hooks/usePermissions";
import { useAdminPin } from "../../context/AdminPinContext";

const speakers = ["Jonathan McIntosh", "Rusty Olps", "Jason Farley", "Mark Thiele"];

function SingleUploadForm({ position, canAddAnother, onUploadAnother, onRemove }) {
  const perms = useModulePermissions("upload");
  const pinCtx = useAdminPin();
  const requirePin = pinCtx?.requirePin || (async () => true);
  const [title, setTitle] = useState("");
  const [series, setSeries] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [type, setType] = useState("sermon");
  // Date the message was given (shown small on the listener's card). Blank = the day it's uploaded.
  const [date, setDate] = useState("");
  const [advanced, setAdvanced] = useState(emptyAdvanced);
  const [guestSpeaker, setGuestSpeaker] = useState("");
  const [makeAiCopy, setMakeAiCopy] = useState(true);
  const [file, setFile] = useState(null);
  // The upload itself runs in uploads/uploadManager.js so it survives leaving
  // this page; this form just follows the one it started.
  const [jobId, setJobId] = useState(null);
  const [starting, setStarting] = useState(false);
  const [justUploaded, setJustUploaded] = useState("");
  const { jobs, results } = useUploads();
  const job = jobs.find((j) => j.id === jobId) || null;
  const uploading = starting || isActive(job);
  const [duration, setDuration] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef();

  const detectDuration = (f) => {
    const audio = document.createElement("audio");
    const objectUrl = URL.createObjectURL(f);
    audio.src = objectUrl;
    audio.addEventListener("loadedmetadata", () => {
      setDuration(Number.isFinite(audio.duration) ? Math.floor(audio.duration) : null);
      URL.revokeObjectURL(objectUrl);
    }, { once: true });
    audio.addEventListener("error", () => {
      setDuration(null);
      URL.revokeObjectURL(objectUrl);
    }, { once: true });
  };

  const handleFileSelect = (f) => {
    if (!f) return;
    if (!f.type.startsWith("audio/")) {
      alert("Please choose an audio file.");
      return;
    }
    setFile(f);
    detectDuration(f);
  };

  const resetForm = () => {
    setTitle(""); setSeries(""); setSpeaker(""); setType("sermon"); setFile(null); setDuration(null);
    setDate(""); setAdvanced(emptyAdvanced()); setGuestSpeaker(""); setMakeAiCopy(true);
  };

  const handleUpload = async () => {
    if (!perms.requireEdit()) return;
    const finalSpeaker = guestSpeaker.trim() || speaker;
    if (!file || !title || !finalSpeaker) { alert("Title, speaker, and file are required."); return; }
    const advancedIssue = advancedProblem(advanced);
    if (advancedIssue) { alert(advancedIssue); return; }
    setStarting(true);
    if (!(await requirePin("uploadAudio"))) { setStarting(false); return; }
    setJustUploaded("");
    // Where it goes is decided when you press Upload, even if you flip the
    // toggle while it uploads.
    setJobId(startUpload({
      file,
      position,
      makeAiCopy,
      data: {
        title,
        ...(series.trim() ? { series: series.trim() } : {}),
        speaker: finalSpeaker,
        type,
        ...(date ? { date } : {}),
        duration,
        ...advancedToFields(advanced).fields,
      },
    }));
    setStarting(false);
  };

  // While this form is on screen it shows the progress, so the floating box doesn't.
  useEffect(() => (jobId ? watchJob(jobId) : undefined), [jobId]);

  const result = jobId ? results[jobId] : null;
  useEffect(() => {
    if (result === "done") {
      setJustUploaded(title);
      resetForm();
      setJobId(null);
    } else if (result === "cancelled") {
      setJobId(null);
    }
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  return (
    <div style={card}>
        <div style={fieldGroup}>
          <label style={fieldLabel}>Title</label>
          <input
            placeholder="e.g. The Good Shepherd"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            style={input}
          />
        </div>

        <div style={fieldGroup}>
          <label style={fieldLabel}>Series <span style={{ textTransform: "none", letterSpacing: 0 }}>(optional)</span></label>
          <input
            placeholder="e.g. The Book of John"
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            style={input}
            maxLength={100}
          />
        </div>

        <div style={row2}>
          <div style={fieldGroup}>
            <label style={fieldLabel}>Speaker</label>
            <select value={speaker} onChange={(e) => setSpeaker(e.target.value)} style={input}>
              <option value="">Select speaker…</option>
              {speakers.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          <div style={fieldGroup}>
            <label style={fieldLabel}>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} style={input}>
              <option value="sermon">Sermon</option>
              <option value="homily">Homily</option>
              <option value="sundayschool">Sunday School</option>
            </select>
          </div>
        </div>

        <div style={fieldGroup}>
          <label style={fieldLabel}>Date <span style={{ textTransform: "none", letterSpacing: 0 }}>(optional)</span></label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ ...input, maxWidth: "240px" }} max="2100-12-31" />
          <span style={fieldHint}>When it was given. Listeners see it in small text on the card. Leave blank to use today.</span>
        </div>

        {/* DROP ZONE */}
        <div style={fieldGroup}>
          <label style={fieldLabel}>Audio File</label>
          <div
            onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFileSelect(e.dataTransfer.files[0]); }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onClick={() => fileInputRef.current.click()}
            style={{ ...dropZone, ...(dragOver ? dropZoneActive : {}) }}
          >
            {file ? (
              <div style={{ textAlign: "center" }}>
                <div style={dropIcon}>🎵</div>
                <div style={dropFileName}>{file.name}</div>
                {duration && <div style={dropDuration}>Duration: {fmt(duration)}</div>}
              </div>
            ) : (
              <div style={{ textAlign: "center" }}>
                <div style={dropIcon}>📁</div>
                <div style={dropText}>Drag & drop your audio file here</div>
                <div style={dropHint}>or click to browse — MP3, M4A, WAV, or OGG</div>
              </div>
            )}
          </div>
          <input ref={fileInputRef} type="file" accept="audio/*" style={{ display: "none" }} onChange={(e) => handleFileSelect(e.target.files[0])} />
        </div>

        {/* ADVANCED OPTIONS (dropdown) */}
        <AudioAdvancedOptions
          value={advanced}
          onChange={setAdvanced}
          base={{ title, speaker: guestSpeaker.trim() || speaker, type, date, series, duration }}
        >
          <div style={fieldGroup}>
            <label style={fieldLabel}>Guest speaker <span style={{ textTransform: "none", letterSpacing: 0 }}>(not in the list)</span></label>
            <input value={guestSpeaker} onChange={(e) => setGuestSpeaker(e.target.value)} style={input} maxLength={80} placeholder="Type a name to use instead of the speaker above" />
          </div>
          <Toggle checked={makeAiCopy} onChange={setMakeAiCopy}>Prepare the AI transcription copy (turn off for a faster upload — summaries then use the original file)</Toggle>
        </AudioAdvancedOptions>

        {/* UPLOADING STATE */}
        {job && (
          <div style={fieldGroup}>
            <UploadProgress
              percent={job.phase === "preparing" || job.phase === "queued" || job.phase === "saving" ? null : job.stagePercent}
              totalBytes={job.phase === "uploading" ? job.fileSize : undefined}
              label={job.phase === "error" ? `Upload failed: ${job.error}` : job.phase === "uploading" ? `Uploading… ${job.stagePercent ?? 0}%` : describeJob(job)}
            />
            {isActive(job) && (
              <>
                <span style={{ ...fieldHint, textAlign: "center" }}>You can leave this page — the upload keeps going in a small box. Keep the tab open.</span>
                {job.phase !== "saving" && (
                  <button type="button" style={removeBtn} onClick={() => { if (window.confirm("Cancel this upload?")) cancelUpload(job.id); }}>Cancel upload</button>
                )}
              </>
            )}
            {job.phase === "error" && <button type="button" style={uploadAnotherBtn} onClick={() => retryUpload(job.id)}>Try again</button>}
          </div>
        )}
        {justUploaded && !job && <div role="status" style={successText}>✓ “{justUploaded}” uploaded successfully 🎉</div>}

        <div style={actionRow}>
          <button onClick={handleUpload} disabled={uploading || !perms.canEdit} style={{ ...(uploading || !perms.canEdit ? { ...uploadBtn, opacity: 0.6 } : uploadBtn), flex: 1 }}>
            {uploading ? "Uploading…" : "🚀 Upload"}
          </button>
          {uploading && canAddAnother && (
            <button onClick={onUploadAnother} style={uploadAnotherBtn}>
              ➕ Upload Another
            </button>
          )}
        </div>
        {onRemove && !uploading && (
          <button onClick={onRemove} style={removeBtn}>Remove this form</button>
        )}
    </div>
  );
}

export default function UploadAudio() {
  const [mode, setMode] = useState("single");
  const [formIds, setFormIds] = useState([1]);
  // Where new recordings are placed in the list. Always starts on "top"
  // (the normal behavior) each time this page opens.
  const [position, setPosition] = useState(ADD_TO_TOP);
  const nextFormId = useRef(2);

  const addForm = () => setFormIds((ids) => [...ids, nextFormId.current++]);
  const removeForm = (id) => setFormIds((ids) => ids.filter((x) => x !== id));

  return (
    <div style={page}>
      <div style={pageHeader}>
        <h1 style={pageTitle}>Upload Audio</h1>
        <p style={pageSubtitle}>Add a new sermon, homily, or Sunday School lesson.</p>
      </div>

      <div style={modeRow}>
        <button
          style={mode === "single" ? { ...modeBtn, ...modeBtnActive } : modeBtn}
          onClick={() => setMode("single")}
        >
          Single Upload
        </button>
        <button
          style={mode === "bulk" ? { ...modeBtn, ...modeBtnActive } : modeBtn}
          onClick={() => setMode("bulk")}
        >
          Bulk Upload
        </button>
      </div>

      <div style={positionBox}>
        <div style={positionLabel}>Where should new uploads go?</div>
        <div style={positionRow} role="radiogroup" aria-label="Where new uploads go in the list">
          <button
            type="button"
            role="radio"
            aria-checked={position === ADD_TO_TOP}
            style={position === ADD_TO_TOP ? { ...positionBtn, ...positionBtnActive } : positionBtn}
            onClick={() => setPosition(ADD_TO_TOP)}
          >
            Add to top (Newest → Oldest)
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={position === ADD_TO_BOTTOM}
            style={position === ADD_TO_BOTTOM ? { ...positionBtn, ...positionBtnActive } : positionBtn}
            onClick={() => setPosition(ADD_TO_BOTTOM)}
          >
            Add to bottom (as oldest)
          </button>
        </div>
        <div style={positionHint}>
          {position === ADD_TO_TOP
            ? "New recordings appear first, as the newest."
            : "New recordings go to the very bottom, as the oldest — use this to add older sermons that aren't in the library yet."}
        </div>
      </div>

      <UnfinishedUploads />

      {mode === "bulk" && <BulkUploadAudio speakers={speakers} position={position} />}

      {mode === "single" && (
        <div style={formStack}>
          {formIds.map((id, i) => (
            <SingleUploadForm
              key={id}
              position={position}
              canAddAnother={i === formIds.length - 1}
              onUploadAnother={addForm}
              onRemove={i > 0 ? () => removeForm(id) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const positionBox = { background: "var(--color-fffdf9)", border: "1px solid var(--color-eddfc8)", borderRadius: "14px", padding: "14px 16px", marginBottom: "18px" };
const positionLabel = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)", letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: "8px" };
const positionRow = { display: "flex", gap: "8px", flexWrap: "wrap" };
const positionBtn = { padding: "9px 14px", borderRadius: "10px", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", fontSize: "13px", fontFamily: "sans-serif", cursor: "pointer" };
const positionBtnActive = { background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))", color: "var(--color-fff8ee)", border: "1px solid transparent" };
const positionHint = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)", marginTop: "8px", lineHeight: 1.5 };

const formStack = { display: "flex", flexDirection: "column", gap: "20px" };
const actionRow = { display: "flex", gap: "10px", flexWrap: "wrap" };
const uploadAnotherBtn = { padding: "13px 18px", borderRadius: "12px", border: "1px solid var(--color-c97c2e)", background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", fontSize: "15px", fontFamily: "sans-serif", cursor: "pointer" };
const removeBtn = { alignSelf: "center", background: "none", border: "none", color: "var(--color-9b7040)", fontSize: "12px", fontFamily: "sans-serif", cursor: "pointer", textDecoration: "underline" };

const page = { maxWidth: "640px" };
const pageHeader = { marginBottom: "24px" };
const pageTitle = { fontSize: "26px", fontWeight: "normal", color: "var(--color-3d2200)", margin: "0 0 4px", fontFamily: "'Georgia', serif" };
const pageSubtitle = { fontSize: "14px", color: "var(--color-9b7040)", fontFamily: "sans-serif", margin: 0 };

const modeRow = { display: "flex", gap: "8px", marginBottom: "20px" };
const modeBtn = { padding: "8px 16px", borderRadius: "999px", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", fontSize: "13px", fontFamily: "sans-serif", cursor: "pointer" };
const modeBtnActive = { background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))", color: "var(--color-fff8ee)", border: "none" };

const card = {
  background: "var(--color-fffdf9)",
  border: "1px solid var(--color-eddfc8)",
  borderRadius: "18px",
  padding: "28px",
  boxShadow: "0 2px 14px rgba(160,100,40,0.07)",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
};

const fieldGroup = { display: "flex", flexDirection: "column", gap: "6px" };
const fieldLabel = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)", letterSpacing: "0.06em", textTransform: "uppercase" };

const fieldHint = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)", lineHeight: 1.45 };

const successText = { fontSize: "14px", fontFamily: "sans-serif", fontWeight: 600, color: "var(--color-2f8a4a)", textAlign: "center" };

const row2 = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" };

const input = {
  padding: "10px 14px",
  borderRadius: "10px",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fdf8f3)",
  fontSize: "14px",
  fontFamily: "sans-serif",
  color: "var(--color-3d2200)",
  outline: "none",
  width: "100%",
  boxSizing: "border-box",
};

const dropZone = {
  border: "2px dashed var(--color-eddfc8)",
  borderRadius: "14px",
  padding: "36px 20px",
  cursor: "pointer",
  background: "var(--color-fdf8f3)",
  transition: "border-color 0.2s",
};

const dropZoneActive = { borderColor: "var(--color-c97c2e)", background: "var(--color-fef3e2)" };
const dropIcon = { fontSize: "32px", marginBottom: "8px" };
const dropFileName = { fontSize: "14px", fontFamily: "sans-serif", color: "var(--color-3d2200)", marginBottom: "4px" };
const dropDuration = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)" };
const dropText = { fontSize: "14px", fontFamily: "sans-serif", color: "var(--color-5c3a1e)", marginBottom: "4px" };
const dropHint = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-b08050)" };

const progressTrack = { height: "8px", background: "var(--color-eddfc8)", borderRadius: "999px", overflow: "hidden" };
const progressFillIndeterminate = {
  height: "100%",
  width: "40%",
  background: "linear-gradient(to right, var(--color-e08930), var(--color-c97c2e))",
  borderRadius: "999px",
  animation: "uploadSlide 1.1s ease-in-out infinite",
};
const progressFillDeterminate = {
  height: "100%",
  background: "linear-gradient(to right, var(--color-e08930), var(--color-c97c2e))",
  borderRadius: "999px",
  transition: "width 0.2s ease-out",
};
const progressLabel = { fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-9b7040)", margin: "6px 0 0", textAlign: "center" };

const uploadBtn = {
  padding: "13px",
  borderRadius: "12px",
  border: "none",
  background: "linear-gradient(135deg, var(--color-c97c2e) 0%, var(--color-a85e18) 100%)",
  color: "var(--color-fff8ee)",
  fontSize: "15px",
  fontFamily: "sans-serif",
  cursor: "pointer",
  boxShadow: "0 3px 12px rgba(160,80,20,0.28)",
};

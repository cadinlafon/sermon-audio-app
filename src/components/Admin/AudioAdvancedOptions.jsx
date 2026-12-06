import { useId, useMemo, useState } from "react";
import AudioCard from "../AudioCard";
import ButtonsEditor from "./ButtonsEditor";
import ColorField from "./ColorField";
import RichTextField from "./RichTextField";
import { Field, Toggle, ui } from "./ui";
import { ADVANCED_LIMITS, MAX_CARD_BUTTONS, MAX_TAGS, advancedToFields, countAdvanced, parseTags } from "../../lib/audioExtras";

////////////////////////////////////////////////////////////////
// "Advanced options" for one recording — a dropdown under the normal fields
// on Upload Audio and in the Content Manager's edit window.
//
//   value / onChange   the draft (see lib/audioExtras.js)
//   base               { title, speaker, type, date, series, duration } of the
//                      recording, used for the live card preview
//   children           extra, upload-only options (shown in their own group)
//   defaultOpen        start expanded
////////////////////////////////////////////////////////////////

export default function AudioAdvancedOptions({ value, onChange, base, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const set = (patch) => onChange({ ...value, ...patch });
  const used = countAdvanced(value);
  const tagList = parseTags(value.tags);

  // What the listener's card will look like (static, no database calls).
  const previewAudio = useMemo(() => ({
    id: "preview",
    title: base?.title?.trim() || "Your recording title",
    speaker: base?.speaker || "Speaker",
    type: base?.type || "sermon",
    date: base?.date || new Date().toISOString().slice(0, 10),
    series: base?.series?.trim() || undefined,
    duration: base?.duration || 2400,
    createdAt: { seconds: Math.floor(Date.now() / 1000) },
    ...advancedToFields(value).fields,
  }), [value, base]);

  return (
    <div style={wrap}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        style={toggleBtn}
      >
        <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span aria-hidden="true">⚙️</span>
          <span>Advanced options</span>
          {used > 0 && <span style={countPill}>{used} in use</span>}
        </span>
        <span aria-hidden="true" style={{ fontSize: "12px" }}>{open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <div id={panelId} style={panel}>
          <p style={ui.hint}>Everything here is optional. Leave it all empty and the recording looks the way it always has.</p>

          {/* ── On the card ───────────────────────────── */}
          <section style={ui.section}>
            <h3 style={ui.sectionTitle}>On the listener's card</h3>

            <div style={ui.twoCol}>
              <Field label="Scripture reference" hint="Shown under the title.">
                <input value={value.scripture} maxLength={ADVANCED_LIMITS.scripture} onChange={(e) => set({ scripture: e.target.value })} style={ui.input} placeholder="e.g. John 10:1-18" />
              </Field>
              <Field label="Part number" hint='With a series: “Series: John · Part 3”.'>
                <input type="number" min="1" max="999" inputMode="numeric" value={value.seriesPart} onChange={(e) => set({ seriesPart: e.target.value })} style={ui.input} placeholder="e.g. 3" />
              </Field>
            </div>

            <Field label="Short description" hint={`A line or two of context. Formatting works here. ${value.description.length}/${ADVANCED_LIMITS.description}`}>
              <RichTextField value={value.description} onChange={(v) => set({ description: v.slice(0, ADVANCED_LIMITS.description) })} rows={3} minimal preview={false} placeholder="What is this message about?" ariaLabel="Short description" />
            </Field>

            <Field label="Tags" hint={`Separate with commas — up to ${MAX_TAGS}. They show as small chips and are searchable.`}>
              <input value={value.tags} onChange={(e) => set({ tags: e.target.value })} style={ui.input} placeholder="e.g. Easter, Gospel of John, Youth" />
              {tagList.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                  {tagList.map((t) => <span key={t} style={tagChip}>#{t}</span>)}
                </div>
              )}
            </Field>

            <div style={ui.twoCol}>
              <Field label="Custom badge" hint='A colored label on the card, like “Easter 2026”.'>
                <input value={value.badgeText} maxLength={ADVANCED_LIMITS.badge} onChange={(e) => set({ badgeText: e.target.value })} style={ui.input} placeholder="e.g. Easter 2026" />
              </Field>
              <ColorField label="Badge color" value={value.badgeColor} onChange={(v) => set({ badgeColor: v })} fallback="#c97c2e" />
            </div>
          </section>

          {/* ── Notes ─────────────────────────────────── */}
          <section style={ui.section}>
            <h3 style={ui.sectionTitle}>Show notes</h3>
            <p style={ui.hint}>Outline, discussion questions, links to read — listeners open them with a “Notes” button on the card.</p>
            <RichTextField value={value.showNotes} onChange={(v) => set({ showNotes: v.slice(0, ADVANCED_LIMITS.showNotes) })} rows={6} placeholder={"# Outline\n1. …\n2. …"} ariaLabel="Show notes" />
          </section>

          {/* ── Buttons ───────────────────────────────── */}
          <section style={ui.section}>
            <h3 style={ui.sectionTitle}>Extra buttons on this card</h3>
            <p style={ui.hint}>Add up to {MAX_CARD_BUTTONS} buttons — a study guide, a giving page, a popup, an email. Each can have its own color.</p>
            <ButtonsEditor buttons={value.buttons} onChange={(b) => set({ buttons: b })} max={MAX_CARD_BUTTONS} />
          </section>

          {/* ── Per-recording switches ───────────────── */}
          <section style={ui.section}>
            <h3 style={ui.sectionTitle}>What listeners can do with this one</h3>
            <Toggle checked={value.allowDownload} onChange={(v) => set({ allowDownload: v })}>Allow downloading for offline listening</Toggle>
            <Toggle checked={value.allowShare} onChange={(v) => set({ allowShare: v })}>Show “Copy link” and “Share”</Toggle>
            <Toggle checked={!value.hideAiSummary} onChange={(v) => set({ hideAiSummary: !v })}>Offer the “Summarize with AI” button</Toggle>
            <Toggle checked={!value.hideTranscript} onChange={(v) => set({ hideTranscript: !v })}>Show the “View Transcript” button</Toggle>
          </section>

          {children && (
            <section style={ui.section}>
              <h3 style={ui.sectionTitle}>Upload options</h3>
              {children}
            </section>
          )}

          {/* ── Live preview ─────────────────────────── */}
          <section style={ui.section}>
            <h3 style={ui.sectionTitle}>Preview</h3>
            <p style={ui.hint}>How the card will look to listeners. Buttons and links are switched off here.</p>
            <div style={{ pointerEvents: "none" }} aria-hidden="true">
              <AudioCard audio={previewAudio} onPlay={() => {}} preview />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

const wrap = { border: "1px solid var(--color-eddfc8)", borderRadius: "14px", background: "var(--color-fdf8f3)", overflow: "hidden" };
const toggleBtn = { width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", padding: "12px 16px", border: "none", background: "transparent", color: "var(--color-3d2200)", fontSize: "14px", fontFamily: "sans-serif", fontWeight: 600, cursor: "pointer", textAlign: "left" };
const countPill = { fontSize: "11px", fontWeight: 600, padding: "2px 8px", borderRadius: "999px", background: "var(--color-fde8b8)", color: "var(--color-8a5a10)" };
const panel = { display: "flex", flexDirection: "column", gap: "14px", padding: "4px 16px 16px", borderTop: "1px solid var(--color-eddfc8)", paddingTop: "14px" };
const tagChip = { fontSize: "12px", fontFamily: "sans-serif", padding: "2px 9px", borderRadius: "999px", background: "var(--color-f0e4d0)", color: "var(--color-7a5530)" };

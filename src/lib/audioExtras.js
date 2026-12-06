import { buttonsForForm, sanitizeButtons, validateButtons } from "./actionButtons";
import { normalizeHex } from "./colors";

////////////////////////////////////////////////////////////////
// AUDIO EXTRAS — the optional per-recording extras an admin can set under
// "Advanced options" (Upload Audio and Content Manager). They live on the
// audio document next to title / speaker / type:
//
//   scripture       "John 10:1-18"                         small line on the card
//   description     rich text blurb                        under the title
//   showNotes       rich text                              "Notes" panel on the card
//   buttons         action buttons (lib/actionButtons.js)  extra buttons on the card
//   tags            ["Easter", "Gospel"]                   little chips, also searchable
//   badge           { text, bg }                           custom colored badge ("Easter 2026")
//   seriesPart      3                                      "Series: John · Part 3"
//   allowDownload   false = no offline download for this recording
//   allowShare      false = no copy-link / share buttons for this recording
//   hideAiSummary   true  = no "Summarize with AI" on this recording's card
//   hideTranscript  true  = no "View Transcript" button on this recording's card
//
// Every field is optional and a recording without any of them looks exactly as
// it always did. The form works with a "draft" (strings and booleans that are
// easy to edit); advancedToFields() turns a draft into what gets saved.
////////////////////////////////////////////////////////////////

export const MAX_CARD_BUTTONS = 4;
export const MAX_TAGS = 8;
const LIMITS = { scripture: 120, description: 600, showNotes: 5000, tag: 30, badge: 24 };

export const emptyAdvanced = () => ({
  scripture: "",
  seriesPart: "",
  description: "",
  tags: "",
  badgeText: "",
  badgeColor: "",
  showNotes: "",
  buttons: [],
  allowDownload: true,
  allowShare: true,
  hideAiSummary: false,
  hideTranscript: false,
});

// An audio document -> the form draft.
export function advancedFromAudio(audio) {
  const a = audio || {};
  return {
    scripture: a.scripture || "",
    seriesPart: a.seriesPart ? String(a.seriesPart) : "",
    description: a.description || "",
    tags: Array.isArray(a.tags) ? a.tags.join(", ") : "",
    badgeText: a.badge?.text || "",
    badgeColor: a.badge?.bg || "",
    showNotes: a.showNotes || "",
    buttons: buttonsForForm({ buttons: a.buttons }),
    allowDownload: a.allowDownload !== false,
    allowShare: a.allowShare !== false,
    hideAiSummary: a.hideAiSummary === true,
    hideTranscript: a.hideTranscript === true,
  };
}

export function parseTags(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || "").split(/[,\n]/)) {
    const t = raw.trim().replace(/^#/, "").slice(0, LIMITS.tag);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

const partNumber = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 999 ? n : null;
};

// The draft -> the fields to save, plus the names of fields that are now empty
// (an edit should remove those from the document).
export function advancedToFields(draft) {
  const d = { ...emptyAdvanced(), ...(draft || {}) };
  const fields = {};
  const clear = [];
  const put = (name, value, has) => (has ? (fields[name] = value) : clear.push(name));

  const scripture = d.scripture.trim().slice(0, LIMITS.scripture);
  put("scripture", scripture, !!scripture);

  const part = partNumber(d.seriesPart);
  put("seriesPart", part, part !== null);

  const description = d.description.trim().slice(0, LIMITS.description);
  put("description", description, !!description);

  const showNotes = d.showNotes.trim().slice(0, LIMITS.showNotes);
  put("showNotes", showNotes, !!showNotes);

  const tags = parseTags(d.tags);
  put("tags", tags, tags.length > 0);

  const badgeText = d.badgeText.trim().slice(0, LIMITS.badge);
  const badgeBg = normalizeHex(d.badgeColor);
  put("badge", { text: badgeText, bg: badgeBg || "" }, !!badgeText);

  const buttons = sanitizeButtons(d.buttons).slice(0, MAX_CARD_BUTTONS);
  put("buttons", buttons, buttons.length > 0);

  put("allowDownload", false, d.allowDownload === false);
  put("allowShare", false, d.allowShare === false);
  put("hideAiSummary", true, d.hideAiSummary === true);
  put("hideTranscript", true, d.hideTranscript === true);

  return { fields, clear };
}

// For updateDoc: the saved fields, with deleteField() for anything emptied.
export function advancedUpdates(draft, deleteField) {
  const { fields, clear } = advancedToFields(draft);
  const updates = { ...fields };
  for (const name of clear) updates[name] = deleteField();
  return updates;
}

// A plain-text problem to show before saving, or null.
export function advancedProblem(draft) {
  const d = { ...emptyAdvanced(), ...(draft || {}) };
  if (d.seriesPart.trim() && partNumber(d.seriesPart) === null) return "Series part must be a whole number from 1 to 999.";
  if (d.badgeColor.trim() && !normalizeHex(d.badgeColor)) return "The badge color must be a hex color like #c97c2e.";
  const buttonProblem = validateButtons(d.buttons);
  if (buttonProblem) return buttonProblem;
  return null;
}

// How many Advanced options are in use (shown next to the dropdown).
export function countAdvanced(draft) {
  const { fields } = advancedToFields(draft);
  return Object.keys(fields).length;
}

export const ADVANCED_LIMITS = LIMITS;

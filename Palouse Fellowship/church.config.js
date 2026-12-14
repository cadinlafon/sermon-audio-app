//////////////////////////////////////////////////////////////////
// PALOUSE FELLOWSHIP — everything that makes this build "PF".
// Shared code reads these through src/church.js (never import this
// file directly). Build with: npm run dev:pf / npm run build:pf
//////////////////////////////////////////////////////////////////

export default {
  id: "pf",
  name: "Palouse Fellowship",          // short name used across the UI
  fullName: "Palouse Fellowship Church",
  initials: "PF",
  appName: "PF Audio App",             // "Create a PF Audio App account"
  appUrl: "https://app.palousefellowship.com",
  // Contact page "Church" card. Email/phone live in the contact-info edge
  // function (only shown after the human check).
  contactName: "Jonathan McIntosh",

  // Firestore: PF's collections sit at the top of the project's database
  // (audio, users, pages…), exactly where they always were.
  firestoreRoot: "",
  // Backblaze: PF files stay at the root of the bucket (audio/…, images/…).
  storagePrefix: "",

  // Features that need per-church setup before they can be on.
  features: {
    doctrineEnabledByDefault: true,     // admins can still switch it off
    androidAppUrl: "https://palouse-fellowship-audio.en.uptodown.com/android",
    feedbackFormUrl: "https://pf-feedback.lovable.app",
    agentApi: true,                     // Admin → Agents (agent-api edge function)
    clarityInsights: true,              // Admin → Analytics → Clarity
    pushNotifications: true,            // Admin → Send Push
  },
};

//////////////////////////////////////////////////////////////////
// VALLEY COVENANT — everything that makes this build "VC".
// Shared code reads these through src/church.js (never import this
// file directly). Build with: npm run dev:vc / npm run build:vc
//////////////////////////////////////////////////////////////////

export default {
  id: "vc",
  name: "Valley Covenant",
  fullName: "Valley Covenant Church",
  initials: "VC",
  appName: "VC Audio App",
  // Firebase Hosting site "vc-audio-app" — swap for a custom domain later.
  appUrl: "https://vc-audio-app.web.app",
  // Contact page "Church" card — hidden until filled in here AND in the
  // contact-info edge function (supabase/functions/contact-info).
  contactName: "",

  // Firestore: VC has its own named database in the same Firebase project,
  // so sermons, Sunday School, doctrine, users/roles, stats… are all
  // separate from PF. Auth (accounts) is the project's, so it's shared.
  firestoreDatabaseId: "valley-covenant",
  // Backblaze: same bucket as PF, everything under vc/ (vc/audio/…, vc/images/…).
  storagePrefix: "vc/",

  features: {
    // Doctrine stays hidden until an admin sets it up and turns it on in
    // Admin → Doctrine.
    doctrineEnabledByDefault: false,
    androidAppUrl: "",       // no Android app yet — hides the Android badge/guide
    feedbackFormUrl: "",     // no feedback form yet — Feedback page shows a fallback
    agentApi: false,         // agent-api edge function is PF-only for now
    clarityInsights: false,  // needs VC's own Microsoft Clarity project + token
  },
};

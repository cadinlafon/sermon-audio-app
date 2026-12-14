//////////////////////////////////////////////////////////////////
// CHURCH — the one place shared code learns which church it's built for.
//
// "@church" is a Vite alias for the church folder chosen at build time
// (CHURCH=pf → "Palouse Fellowship/", CHURCH=vc → "Valley Covenant/").
// Both apps share one Firebase project and one Firestore database (so Auth
// is shared). PF's collections are at the top level; VC's are under
// churches/vc/ (src/lib/firestore.js adds that automatically). Each church
// has its own Backblaze key prefix, and every edge-function call says which
// church it's for (X-App-Id header).
//////////////////////////////////////////////////////////////////

import church from "@church/church.config.js";

export const CHURCH = church;
export const CHURCH_ID = church.id;
export const CHURCH_NAME = church.name;
export const CHURCH_FULL_NAME = church.fullName;
export const CHURCH_INITIALS = church.initials;
export const APP_NAME = church.appName;
export const APP_URL = church.appUrl;
export const FIRESTORE_ROOT = church.firestoreRoot;
export const STORAGE_PREFIX = church.storagePrefix;
export const FEATURES = church.features;

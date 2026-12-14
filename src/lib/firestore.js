//////////////////////////////////////////////////////////////////
// FIRESTORE, CHURCH-AWARE — import Firestore helpers from here, never
// straight from "firebase/firestore".
//
// Both churches share one database. Palouse Fellowship's collections are
// at the top (audio/…, users/…); Valley Covenant's live under
// churches/vc/ (churches/vc/audio/…, churches/vc/users/…). collection()
// and doc() called with `db` get that root added, so the rest of the app
// writes plain paths like doc(db, "users", uid) and gets the right
// church's data. Everything else is re-exported unchanged.
//////////////////////////////////////////////////////////////////

import { collection as fsCollection, doc as fsDoc } from "firebase/firestore";
import { db } from "../firebase";
import { FIRESTORE_ROOT } from "../church";

export * from "firebase/firestore";

const rooted = (segments) => (FIRESTORE_ROOT ? [FIRESTORE_ROOT, ...segments] : segments);

export function collection(base, ...segments) {
  return base === db ? fsCollection(base, ...rooted(segments)) : fsCollection(base, ...segments);
}

export function doc(base, ...segments) {
  // doc(collectionRef) with no id (auto-id) passes straight through.
  return base === db ? fsDoc(base, ...rooted(segments)) : fsDoc(base, ...segments);
}

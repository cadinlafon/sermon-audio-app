////////////////////////////////////////////////////////////////
// ADMIN INVITATIONS
//
// adminInvites/{token}: { email, name, status: "pending" | "accepted",
//   createdAt, expiresAt, invitedBy, invitedByName, acceptedBy, acceptedAt }
//
// The token is the document id and the secret in the emailed link. What
// actually protects this is firestore.rules: only a full admin can create an
// invitation, and someone can only become an admin with one that is pending,
// unexpired and addressed to the email they're signed in with.
////////////////////////////////////////////////////////////////

import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, where, writeBatch } from "firebase/firestore";
import { db } from "../firebase";

export const INVITE_DAYS = 7;
const TOKEN_STORAGE_KEY = "pf-invite-token"; // also written by index.html

export const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

export const isExpired = (invite) => (invite?.expiresAt?.toMillis?.() ?? 0) <= Date.now();

export const inviteLink = (token) => `${window.location.origin}/admin-invite?token=${token}`;

function newToken() {
  return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createInvite({ email, name, invitedBy, invitedByName }) {
  const token = newToken();
  const invite = {
    email: normalizeEmail(email),
    name: String(name || "").trim(),
    status: "pending",
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000)),
    invitedBy,
    invitedByName: invitedByName || "An admin",
  };
  await setDoc(doc(db, "adminInvites", token), invite);
  return { id: token, ...invite };
}

export async function listPendingInvites() {
  const snap = await getDocs(query(collection(db, "adminInvites"), where("status", "==", "pending")));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.expiresAt?.toMillis?.() ?? 0) - (a.expiresAt?.toMillis?.() ?? 0));
}

export const cancelInvite = (token) => deleteDoc(doc(db, "adminInvites", token));

export async function getInvite(token) {
  if (!token || !/^[a-f0-9]{48}$/.test(token)) return null;
  const snap = await getDoc(doc(db, "adminInvites", token));
  return snap.exists() ? { id: token, ...snap.data() } : null;
}

/** Makes the signed-in person an admin and marks the invitation used, together. */
export async function acceptInvite(token, user) {
  const userRef = doc(db, "users", user.uid);
  // A new account has no profile yet, or only the "last active" stamp the
  // activity log writes. Fill in what's missing. Role is left alone: only the
  // batch below may change it, and until then they're a plain user.
  const have = (await getDoc(userRef)).data() || {};
  const missing = {};
  if (!have.uid) missing.uid = user.uid;
  if (!have.email) missing.email = user.email;
  if (!have.fullName && user.displayName) missing.fullName = user.displayName;
  if (!have.createdAt) Object.assign(missing, { createdAt: serverTimestamp(), howDidYouFindUs: "Admin invitation" });
  if (Object.keys(missing).length) await setDoc(userRef, missing, { merge: true });
  const batch = writeBatch(db);
  batch.update(doc(db, "adminInvites", token), { status: "accepted", acceptedBy: user.uid, acceptedAt: serverTimestamp() });
  batch.update(userRef, { role: "admin", permissions: deleteField(), adminInviteId: token, adminSince: serverTimestamp() });
  await batch.commit();
}

// The token from the link: kept for this tab so signing in doesn't lose it.
export function readInviteToken(search) {
  const fromUrl = new URLSearchParams(search).get("token");
  try {
    if (fromUrl) sessionStorage.setItem(TOKEN_STORAGE_KEY, fromUrl);
    return fromUrl || sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return fromUrl;
  }
}

export function forgetInviteToken() {
  try { sessionStorage.removeItem(TOKEN_STORAGE_KEY); } catch { /* nothing kept */ }
}

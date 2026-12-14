////////////////////////////////////////////////////////////////
// "STAY LOGGED IN"
//
// Ticked (the default): you stay signed in on this device until you log out.
// Unticked: after a week without using the app you're signed out. The choice
// and the last time the app was used are kept on this device only.
////////////////////////////////////////////////////////////////

const KEY = "pf-session";
export const INACTIVITY_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}

function write(value) {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* storage blocked: stays signed in */ }
}

/** Call just before signing in. */
export function setStaySignedIn(stay) {
  write({ stay: !!stay, lastActive: Date.now() });
}

export function sessionExpired(now = Date.now()) {
  const s = read();
  return !!s && s.stay === false && now - s.lastActive > INACTIVITY_LIMIT_MS;
}

/** The app is being used — restart the week. */
export function touchSession() {
  const s = read();
  if (s && s.stay === false) write({ ...s, lastActive: Date.now() });
}

export function clearSessionChoice() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

import { createContext, useContext, useEffect, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";
import { clearSessionChoice, sessionExpired, touchSession } from "../utils/staySignedIn";

const AuthContext = createContext();
const INACTIVE_MESSAGE = "You were logged out after a week of not using the app. Log in again to continue.";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  // Absent/null permissions means a full (unrestricted) admin — the shape
  // every existing admin account already has today. A restricted admin
  // carries a real { moduleKey: { view, edit, delete } } object here.
  const [permissions, setPermissions] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  // Set briefly right before the forced sign-out below completes, so the
  // app can show a real reason instead of a silent, confusing logout.
  const [accountDisabledMessage, setAccountDisabledMessage] = useState("");
  // Set when "Stay logged in" was off and a week went by without use.
  const [signedOutNotice, setSignedOutNotice] = useState("");

  useEffect(() => {
    let unsubRole = null;

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser && sessionExpired()) {
        clearSessionChoice();
        setSignedOutNotice(INACTIVE_MESSAGE);
        signOut(auth);
        return;
      }
      if (!currentUser) clearSessionChoice();
      setUser(currentUser);

      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      if (currentUser) {
        unsubRole = onSnapshot(
          doc(db, "users", currentUser.uid),
          (snap) => {
            const data = snap.exists() ? snap.data() : null;

            // Same client-side enforcement model as the rest of this admin
            // panel — a flag on the profile, checked here and forced out,
            // rather than a real Firebase Auth account disable (no Admin
            // SDK credentials wired up for that).
            if (data?.disabled) {
              setAccountDisabledMessage(data.disabledReason || "This account has been disabled. Contact an admin if you believe this is a mistake.");
              signOut(auth);
              return;
            }

            setRole(data?.role || "user");
            const perms = data?.permissions;
            setPermissions(perms && typeof perms === "object" ? perms : null);
            setAuthLoading(false);
          },
          () => setAuthLoading(false)
        );
      } else {
        setRole(null);
        setPermissions(null);
        setAuthLoading(false);
      }
    });

    return () => {
      unsubscribe();
      if (unsubRole) unsubRole();
    };
  }, []);

  // While signed in: using the app restarts the week, and an app left open
  // (or woken up) after a week signs out rather than carrying on.
  useEffect(() => {
    if (!user) return undefined;
    let lastRun = 0;
    const check = () => {
      if (sessionExpired()) {
        clearSessionChoice();
        setSignedOutNotice(INACTIVE_MESSAGE);
        signOut(auth);
        return true;
      }
      return false;
    };
    const onActivity = () => {
      if (Date.now() - lastRun < 30 * 1000) return;
      lastRun = Date.now();
      if (!check()) touchSession();
    };
    const onVisible = () => { if (document.visibilityState === "visible") onActivity(); };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(check, 30 * 60 * 1000);
    onActivity();
    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [user]);

  const isAdmin = role === "admin";

  return (
    <AuthContext.Provider value={{ user, role, isAdmin, permissions, authLoading, accountDisabledMessage, clearAccountDisabledMessage: () => setAccountDisabledMessage(""), signedOutNotice, clearSignedOutNotice: () => setSignedOutNotice("") }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

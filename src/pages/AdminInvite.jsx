import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "../firebase";
import { useAuth } from "../context/AuthContext";
import LoginExtras from "../components/LoginExtras";
import { startAdminTutorial } from "../components/AdminTutorial";
import { acceptInvite, forgetInviteToken, getInvite, isExpired, normalizeEmail, readInviteToken } from "../lib/adminInvites";
import { setStaySignedIn } from "../utils/staySignedIn";
import { logEvent } from "../utils/logEvent";
import { logAdminAction } from "../utils/adminAudit";
import googleLogo from "../assets/auth/google-logo.png";
import { CHURCH_NAME, APP_NAME } from "../church";

////////////////////////////////////////////////////////////////
// ACCEPT AN ADMIN INVITATION  (/admin-invite?token=…)
//
// Signed in with the invited email → accepted straight away.
// Signed out → "Already have an account?" or "Create an account".
// Signed in as someone else → asked to switch accounts.
////////////////////////////////////////////////////////////////

export default function AdminInvite() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, authLoading } = useAuth();

  const [token] = useState(() => readInviteToken(location.search));
  const [invite, setInvite] = useState(undefined); // undefined = loading, null = no such invite
  const [loadFailed, setLoadFailed] = useState(false);
  const [mode, setMode] = useState(null); // null | "signin" | "create"
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [stay, setStay] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [acceptError, setAcceptError] = useState("");
  const accepting = useRef(false);

  useEffect(() => {
    getInvite(token)
      .then((i) => { setInvite(i); if (i?.name) setName(i.name); })
      .catch((err) => { console.error("Couldn't load the invitation", err); setLoadFailed(true); });
  }, [token]);

  const usable = invite && invite.status === "pending" && !isExpired(invite);
  const emailMatches = !!user && !!invite && normalizeEmail(user.email) === invite.email;

  const accept = useCallback(async (who) => {
    if (accepting.current) return;
    accepting.current = true;
    setAcceptError("");
    try {
      await acceptInvite(token, who);
      forgetInviteToken();
      logAdminAction({ category: "role_change", action: "acceptAdminInvite", targetType: "user", targetId: who.uid, targetLabel: who.email, before: { role: "user" }, after: { role: "admin" } });
      startAdminTutorial(who.uid);
      navigate("/", { replace: true });
    } catch (err) {
      console.error("Couldn't accept the invitation", err);
      setAcceptError("We couldn't make you an admin with this invitation. It may have been cancelled or already used — ask for a new one.");
      accepting.current = false;
    }
  }, [token, navigate]);

  // Already signed in as the invited person: nothing to press. (`busy` holds
  // this back while the form below is still creating the account.)
  useEffect(() => {
    if (usable && emailMatches && !busy && !acceptError && !authLoading) accept(user);
  }, [usable, emailMatches, busy, acceptError, authLoading, user, accept]);

  const run = async (action) => {
    setError("");
    setBusy(true);
    try {
      setStaySignedIn(stay);
      await action();
    } catch (err) {
      console.error("Invite sign-in failed", err);
      const code = err?.code || "";
      if (code === "auth/email-already-in-use") { setMode("signin"); setError("You already have an account with this email — sign in instead."); }
      else if (code === "auth/weak-password") setError("Choose a password with at least 6 characters.");
      else if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(code)) setError("That password doesn't match this email.");
      else if (code === "auth/popup-closed-by-user") setError("Google sign-in was cancelled.");
      else if (code === "auth/too-many-requests") setError("Too many tries. Wait a moment and try again.");
      else setError("That didn't work. Please try again.");
    }
    setBusy(false);
  };

  const submit = (e) => {
    e.preventDefault();
    if (mode === "create" && !name.trim()) { setError("Please enter your name."); return; }
    if (!password) { setError("Please enter a password."); return; }
    run(async () => {
      if (mode === "create") {
        const { user: created } = await createUserWithEmailAndPassword(auth, invite.email, password);
        await acceptWithName(created, name.trim());
      } else {
        await signInWithEmailAndPassword(auth, invite.email, password);
        logEvent("user_login", { via: "admin_invite" });
      }
    });
  };

  const acceptWithName = async (created, fullName) => {
    logEvent("account_created", { userId: created.uid, email: created.email, referralSource: "Admin invitation" });
    await accept({ uid: created.uid, email: created.email, displayName: fullName });
  };

  const google = () => run(async () => { await signInWithPopup(auth, googleProvider); });

  // ── what to show ──────────────────────────────────────────────────────
  let body;
  if (loadFailed) {
    body = <Message icon="📡" title="Couldn't load the invitation" text="Check your connection and open the link again." />;
  } else if (invite === undefined || authLoading) {
    body = <p style={muted}>Checking your invitation…</p>;
  } else if (invite === null) {
    body = <Message icon="✉️" title="This invitation isn't valid" text="It may have been cancelled, or the link is incomplete. Ask an admin to send a new one." />;
  } else if (invite.status !== "pending") {
    body = user && invite.acceptedBy === user.uid
      ? <Message icon="✓" title="You're already an admin" text="This invitation has been used." />
      : <Message icon="✓" title="Already used" text="This invitation has already been accepted. If that was you, just sign in to the app." />;
  } else if (isExpired(invite)) {
    body = <Message icon="⏳" title="This invitation has expired" text="Ask an admin to send you a new one." />;
  } else if (acceptError) {
    body = (
      <>
        <Message icon="⚠️" title="Something went wrong" text={acceptError} />
        {user && <button type="button" style={primary} onClick={() => accept(user)}>Try again</button>}
      </>
    );
  } else if (user && !emailMatches) {
    body = (
      <>
        <Message icon="👤" title="Wrong account" text={`This invitation is for ${invite.email}, but you're signed in as ${user.email}.`} />
        <button type="button" style={primary} onClick={() => signOut(auth)}>Sign out and continue</button>
      </>
    );
  } else if (user) {
    body = <p style={muted}>Setting up your admin access…</p>;
  } else if (!mode) {
    body = (
      <>
        <p style={question}>Already have an account with {APP_NAME}?</p>
        <button type="button" style={primary} onClick={() => setMode("signin")}>Yes, sign me in</button>
        <button type="button" style={secondary} onClick={() => setMode("create")}>Create a {APP_NAME} account</button>
      </>
    );
  } else {
    body = (
      <form onSubmit={submit} style={form}>
        <p style={question}>{mode === "create" ? `Create your ${APP_NAME} account` : `Sign in to ${APP_NAME}`}</p>
        <button type="button" style={googleBtn} onClick={google} disabled={busy}>
          <img src={googleLogo} alt="" style={{ width: "18px" }} /> Continue with Google
        </button>
        <span style={{ ...muted, fontSize: "12px" }}>or</span>
        {mode === "create" && (
          <input style={input} placeholder="Your name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" disabled={busy} />
        )}
        <input style={{ ...input, opacity: 0.75 }} type="email" value={invite.email} readOnly aria-label="Email" autoComplete="username" />
        <input style={input} type="password" placeholder={mode === "create" ? "Choose a password" : "Your password"} autoComplete={mode === "create" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" disabled={busy} />
        {mode === "signin" && <LoginExtras email={invite.email} stay={stay} onStayChange={setStay} disabled={busy} />}
        {error && <div style={errorBox} role="alert">{error}</div>}
        <button type="submit" style={primary} disabled={busy}>
          {busy ? "One moment…" : mode === "create" ? "Create account & accept" : "Sign in & accept"}
        </button>
        <button type="button" style={textBtn} onClick={() => { setMode(mode === "create" ? "signin" : "create"); setError(""); }}>
          {mode === "create" ? "I already have an account" : "I need to create an account"}
        </button>
      </form>
    );
  }

  return (
    <div style={page}>
      <div style={hero}>
        <p style={eyebrow}>{CHURCH_NAME}</p>
        <h1 style={heroTitle}>Admin Invitation</h1>
        {usable && <p style={heroSub}>{invite.invitedByName} invited you to help run the {APP_NAME}.</p>}
      </div>
      <div style={content}>
        <div style={card}>{body}</div>
        <button type="button" style={textBtn} onClick={() => navigate("/")}>← Back to App</button>
      </div>
    </div>
  );
}

function Message({ icon, title, text }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", alignItems: "center" }}>
      <span style={{ fontSize: "30px" }} aria-hidden="true">{icon}</span>
      <h2 style={{ margin: 0, fontSize: "19px", fontWeight: "normal", color: "var(--color-3d2200)" }}>{title}</h2>
      <p style={{ ...muted, margin: 0, wordBreak: "break-word" }}>{text}</p>
    </div>
  );
}

const page = { background: "var(--color-fdf8f3)", minHeight: "100vh", fontFamily: "'Georgia', serif" };
const hero = { background: "linear-gradient(135deg, var(--color-6b3a10) 0%, var(--color-3d2200) 100%)", padding: "40px 24px 34px", textAlign: "center" };
const eyebrow = { margin: "0 0 7px", fontSize: "12px", letterSpacing: "0.14em", textTransform: "uppercase", color: "rgba(255,235,190,0.65)", fontFamily: "sans-serif" };
const heroTitle = { margin: 0, fontSize: "28px", fontWeight: "normal", color: "var(--color-fff8ee)" };
const heroSub = { margin: "8px 0 0", fontSize: "14px", lineHeight: 1.5, color: "rgba(255,235,190,0.8)", fontFamily: "sans-serif" };
const content = { padding: "24px 20px 60px", maxWidth: "440px", margin: "0 auto", textAlign: "center" };
const card = { display: "flex", flexDirection: "column", gap: "12px", background: "var(--color-fffdf9)", borderRadius: "20px", padding: "26px 22px", border: "1px solid var(--color-eddfc8)", boxShadow: "0 4px 20px rgba(160,100,40,0.08)", marginBottom: "16px" };
const form = { display: "flex", flexDirection: "column", gap: "11px" };
const question = { margin: 0, fontSize: "17px", color: "var(--color-3d2200)" };
const muted = { fontSize: "13px", color: "var(--color-9b7040)", fontFamily: "sans-serif", lineHeight: 1.5 };
const input = { padding: "12px 14px", borderRadius: "10px", border: "1px solid var(--color-eddfc8)", fontSize: "14px", fontFamily: "sans-serif", background: "var(--color-fdf8f3)", color: "var(--color-3d2200)", outline: "none", boxSizing: "border-box", width: "100%" };
const primary = { width: "100%", padding: "13px", borderRadius: "12px", border: "none", background: "linear-gradient(135deg, var(--color-c97c2e) 0%, var(--color-a85e18) 100%)", color: "var(--color-fff8ee)", cursor: "pointer", fontSize: "14px", fontFamily: "sans-serif" };
const secondary = { ...primary, background: "var(--color-fdf8f3)", color: "var(--color-7a4f10)", border: "1px solid var(--color-eddfc8)" };
const googleBtn = { ...secondary, display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" };
const textBtn = { border: "none", background: "transparent", color: "var(--color-9b7040)", cursor: "pointer", fontSize: "13px", fontFamily: "sans-serif" };
const errorBox = { padding: "10px 12px", borderRadius: "9px", background: "var(--color-fbeaea)", border: "1px solid var(--color-efcaca)", color: "var(--color-a32d2d)", fontSize: "13px", fontFamily: "sans-serif", lineHeight: 1.4 };

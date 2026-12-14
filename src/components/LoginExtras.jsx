import { useState } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "../firebase";

// The "Stay logged in" tickbox and "Forgot password?" link under a login form.
export default function LoginExtras({ email, stay, onStayChange, disabled = false }) {
  const [message, setMessage] = useState(null); // { text, bad }
  const [sending, setSending] = useState(false);

  const forgot = async () => {
    const address = email.trim();
    if (!address) { setMessage({ bad: true, text: "Type your email above first, then press Forgot password." }); return; }
    setSending(true);
    setMessage(null);
    // Same answer whether or not the account exists, so this can't be used to
    // find out who has one.
    const sent = { text: `If there's an account for ${address}, a reset link is on its way. Check your spam folder too.` };
    try {
      await sendPasswordResetEmail(auth, address);
      setMessage(sent);
    } catch (err) {
      if (err?.code === "auth/user-not-found") setMessage(sent);
      else if (err?.code === "auth/invalid-email") setMessage({ bad: true, text: "Please enter a valid email address." });
      else setMessage({ bad: true, text: "Couldn't send the reset email. Please try again in a moment." });
    }
    setSending(false);
  };

  return (
    <div style={wrap}>
      <div style={row}>
        <label style={check}>
          <input type="checkbox" checked={stay} onChange={(e) => onStayChange(e.target.checked)} disabled={disabled} style={{ margin: 0, accentColor: "var(--color-c97c2e)" }} />
          Stay logged in
        </label>
        <button type="button" onClick={forgot} disabled={disabled || sending} style={link}>
          {sending ? "Sending…" : "Forgot password?"}
        </button>
      </div>
      {!stay && <span style={hint}>You'll be logged out after a week of not using the app.</span>}
      {message && <span role="status" style={{ ...hint, color: message.bad ? "var(--color-b3432c)" : "var(--color-2f8a4a)" }}>{message.text}</span>}
    </div>
  );
}

const wrap = { display: "flex", flexDirection: "column", gap: "6px", fontFamily: "sans-serif" };
const row = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" };
const check = { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--color-7a4f10)", cursor: "pointer" };
const link = { border: "none", background: "none", padding: 0, fontSize: "12px", fontFamily: "sans-serif", color: "var(--color-c97c2e)", fontWeight: 600, cursor: "pointer" };
const hint = { fontSize: "11px", color: "var(--color-9b7040)", lineHeight: 1.4 };

import { useAuth } from "../context/AuthContext";

// Shown once, right after AuthContext force-signs someone out because
// their account was disabled — otherwise that sign-out looks like a
// silent, unexplained logout.
// It also explains the "Stay logged in" timeout.
export default function AccountDisabledBanner() {
  const { accountDisabledMessage, clearAccountDisabledMessage, signedOutNotice, clearSignedOutNotice } = useAuth();
  const disabled = !!accountDisabledMessage;
  const message = accountDisabledMessage || signedOutNotice;
  if (!message) return null;

  return (
    <div style={overlay}>
      <div style={card}>
        <span style={{ fontSize: "30px" }}>{disabled ? "🚫" : "🔒"}</span>
        <h2 style={title}>{disabled ? "Account Disabled" : "Logged Out"}</h2>
        <p style={body}>{message}</p>
        <button style={btn} onClick={disabled ? clearAccountDisabledMessage : clearSignedOutNotice}>OK</button>
      </div>
    </div>
  );
}

const overlay = {
  position: "fixed",
  inset: 0,
  background: "rgba(40,18,0,0.55)",
  zIndex: 5000,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "20px",
};

const card = {
  background: "var(--color-fffdf9)",
  borderRadius: "18px",
  padding: "32px 28px",
  maxWidth: "380px",
  width: "100%",
  textAlign: "center",
  border: "1px solid var(--color-eddfc8)",
  fontFamily: "'Georgia', serif",
};

const title = { fontSize: "19px", fontWeight: "normal", color: "var(--color-3d2200)", margin: "10px 0 8px" };
const body = { fontSize: "13px", color: "var(--color-9b7040)", fontFamily: "sans-serif", lineHeight: 1.6, margin: "0 0 20px" };
const btn = {
  padding: "11px 24px",
  borderRadius: "10px",
  border: "none",
  background: "linear-gradient(135deg, var(--color-c97c2e) 0%, var(--color-a85e18) 100%)",
  color: "var(--color-fff8ee)",
  fontSize: "14px",
  fontFamily: "sans-serif",
  cursor: "pointer",
};

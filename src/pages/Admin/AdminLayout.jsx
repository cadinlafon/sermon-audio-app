import { useState } from "react";
import { Link, Outlet } from "react-router-dom";
import AdminSidebarNav from "./AdminSidebarNav";
import { AdminPinProvider, useAdminPin } from "../../context/AdminPinContext";
import useAdminIdleTimeout from "../../hooks/useAdminIdleTimeout";
import { CHURCH_NAME, CHURCH_INITIALS } from "../../church";

export default function AdminLayout() {
  useAdminIdleTimeout();

  return (
    <AdminPinProvider>
      <AdminShell />
    </AdminPinProvider>
  );
}

// Whether the admin sidebar is collapsed to icons — remembered on this device.
// With no saved choice it starts collapsed on a phone-width screen, where the
// full sidebar would leave almost no room for the page.
const COMPACT_KEY = "pf-admin-sidebar-collapsed";
function readCompact() {
  try {
    const saved = localStorage.getItem(COMPACT_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch { /* fall through to the default */ }
  return typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)").matches === true;
}

function AdminShell() {
  const pin = useAdminPin();
  const [compact, setCompact] = useState(readCompact);
  const toggleCompact = () => setCompact((v) => {
    try { localStorage.setItem(COMPACT_KEY, v ? "0" : "1"); } catch { /* the choice just won't be remembered */ }
    return !v;
  });

  return (
    <div style={shell}>
      {/* SIDEBAR */}
      <aside style={compact ? { ...sidebar, ...sidebarCompact } : sidebar}>
        <div style={compact ? { ...sidebarTop, ...sidebarTopCompact } : sidebarTop}>
          <div style={brandMark}>{CHURCH_INITIALS}</div>

          {!compact && (
            <div style={{ minWidth: 0 }}>
              <div style={brandName}>{CHURCH_NAME}</div>
              <div style={brandSub}>Admin Panel</div>
            </div>
          )}

          <button
            type="button"
            onClick={toggleCompact}
            style={compact ? collapseBtn : { ...collapseBtn, marginLeft: "auto" }}
            aria-label={compact ? "Expand sidebar" : "Collapse sidebar to icons"}
            aria-expanded={!compact}
            title={compact ? "Expand sidebar" : "Collapse sidebar"}
          >
            {compact ? "»" : "«"}
          </button>
        </div>

        <AdminSidebarNav compact={compact} />

        {pin?.pinEnabled && (
          <button
            onClick={pin.lockNow}
            style={compact ? { ...lockNowBtn, ...lockNowCompact } : lockNowBtn}
            aria-label="Lock Admin"
            title="Lock Admin"
          >
            🔒{!compact && " Lock Admin"}
          </button>
        )}

        <Link to="/" style={compact ? { ...backToApp, ...backToAppCompact } : backToApp} aria-label="Back to App" title="Back to App">
          ←{!compact && " Back to App"}
        </Link>
      </aside>

      {/* MAIN CONTENT */}
      <main style={main}>
        <Outlet />
      </main>
    </div>
  );
}

// ─────────────────────────────────────────────
// Styles
// ─────────────────────────────────────────────

const shell = {
  display: "flex",
  minHeight: "100vh",
  fontFamily: "'Georgia', serif",
};

const sidebar = {
  width: "240px",
  transition: "width 0.18s ease",
  flexShrink: 0,
  background: "linear-gradient(180deg, var(--color-3d2000) 0%, var(--color-2a1500) 100%)",
  display: "flex",
  flexDirection: "column",
  padding: "0",
  position: "sticky",
  top: 0,
  height: "100vh",
  overflowY: "auto",
};

// Collapsed to icons.
const sidebarCompact = { width: "68px", overflowX: "hidden" };
const sidebarTopCompact = { flexDirection: "column", justifyContent: "center", gap: "10px", padding: "16px 0 14px" };
const lockNowCompact = { width: "calc(100% - 16px)", margin: "12px 8px 0", padding: "10px 0", textAlign: "center" };
const backToAppCompact = { textAlign: "center", padding: "16px 0", fontSize: "16px" };

const collapseBtn = {
  width: "28px",
  height: "28px",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "8px",
  border: "1px solid rgba(255,220,160,0.2)",
  background: "rgba(255,255,255,0.05)",
  color: "rgba(255,220,160,0.85)",
  fontSize: "15px",
  lineHeight: 1,
  cursor: "pointer",
  padding: 0,
};

const sidebarTop = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  padding: "24px 20px 20px",
  borderBottom: "1px solid rgba(255,220,160,0.12)",
  marginBottom: "12px",
};

const brandMark = {
  width: "38px",
  height: "38px",
  borderRadius: "10px",
  background: "linear-gradient(135deg, var(--color-e08930), var(--color-c97c2e))",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontWeight: "bold",
  fontSize: "14px",
  color: "var(--color-fff8ee)",
  flexShrink: 0,
};

const brandName = {
  fontSize: "13px",
  color: "var(--color-fff8ee)",
  fontWeight: "normal",
  lineHeight: 1.2,
};

const brandSub = {
  fontSize: "10px",
  color: "rgba(255,210,140,0.55)",
  fontFamily: "sans-serif",
  letterSpacing: "0.08em",
  textTransform: "uppercase",
};

const nav = {
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  padding: "0 12px",
  flex: 1,
};

const link = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  padding: "10px 12px",
  borderRadius: "10px",
  fontSize: "13px",
  color: "rgba(255,220,160,0.7)",
  textDecoration: "none",
  fontFamily: "sans-serif",
  transition: "background 0.15s",
  position: "relative",
};

const linkActive = {
  background: "rgba(224,137,48,0.18)",
  color: "var(--color-fde8b8)",
};

const linkDisabled = {
  color: "rgba(255,220,160,0.28)",
  cursor: "not-allowed",
};

const chevron = {
  marginLeft: "auto",
  fontSize: "11px",
  opacity: 0.7,
};

// The sub-pages sit further in, with a guide line, so they read as part of Analytics.
const subNav = {
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  margin: "2px 0 4px 22px",
  paddingLeft: "10px",
  borderLeft: "1px solid rgba(255,220,160,0.22)",
};

const subLink = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  padding: "7px 10px",
  borderRadius: "8px",
  fontSize: "12.5px",
  color: "rgba(255,220,160,0.7)",
  textDecoration: "none",
  fontFamily: "sans-serif",
};

const subLinkActive = {
  background: "rgba(224,137,48,0.18)",
  color: "var(--color-fde8b8)",
};

const externalMark = {
  marginLeft: "auto",
  fontSize: "11px",
  opacity: 0.6,
};

const linkIcon = {
  fontSize: "16px",
  width: "20px",
  textAlign: "center",
};

const unseenDot = {
  marginLeft: "auto",
  minWidth: "9px",
  height: "9px",
  borderRadius: "50%",
  background: "var(--color-dc2626)",
  boxShadow: "0 0 0 2px rgba(239,68,68,0.28)",
};

const activeDot = {
  marginLeft: "auto",
  width: "6px",
  height: "6px",
  borderRadius: "50%",
  background: "var(--color-e08930)",
};

const backToApp = {
  display: "block",
  padding: "16px 20px",
  fontSize: "12px",
  fontFamily: "sans-serif",
  color: "rgba(255,210,140,0.45)",
  textDecoration: "none",
  borderTop: "1px solid rgba(255,220,160,0.1)",
  marginTop: "auto",
};

const lockNowBtn = {
  display: "block",
  width: "calc(100% - 24px)",
  margin: "12px 12px 0",
  padding: "10px 12px",
  borderRadius: "10px",
  border: "1px solid rgba(255,220,160,0.15)",
  background: "rgba(255,255,255,0.04)",
  color: "rgba(255,220,160,0.75)",
  fontSize: "12px",
  fontFamily: "sans-serif",
  cursor: "pointer",
  textAlign: "left",
};

const main = {
  flex: 1,
  background: "var(--color-fdf8f3)",
  padding: "36px 40px 60px",
  overflowY: "auto",
};
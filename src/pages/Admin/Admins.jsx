import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { collection, getDocs, query, where } from "../../lib/firestore";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import { useAdminPin } from "../../context/AdminPinContext";
import { useModulePermissions, usePermissions } from "../../hooks/usePermissions";
import { cancelInvite, createInvite, INVITE_DAYS, inviteLink, isExpired, listPendingInvites, normalizeEmail } from "../../lib/adminInvites";
import { emailConfigured, sendInviteEmail } from "../../utils/inviteEmail";
import { logAdminAction } from "../../utils/adminAudit";

////////////////////////////////////////////////////////////////
// ADMIN → AUTH → ADMINS
//
// Who the admins are, which invitations are waiting, and the form to invite
// someone. Only a full admin can invite (firestore.rules enforces it).
////////////////////////////////////////////////////////////////

const day = (ts) => ts?.toDate?.().toLocaleDateString([], { month: "short", day: "numeric" }) || "";

export default function Admins() {
  const { user } = useAuth();
  const { isRestricted } = usePermissions();
  const perms = useModulePermissions("admins");
  const pinCtx = useAdminPin();
  const requirePin = pinCtx?.requirePin || (async () => true);

  const [admins, setAdmins] = useState([]);
  const [invites, setInvites] = useState([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { text, bad, link }
  const [loadError, setLoadError] = useState("");

  const canInvite = !isRestricted && perms.canEdit;

  const load = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, "users"), where("role", "==", "admin")));
      setAdmins(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.fullName || a.email || "").localeCompare(b.fullName || b.email || "")));
    } catch (err) {
      console.error(err);
      setLoadError("Couldn't load the admin list.");
    }
    if (isRestricted) return;
    try {
      setInvites(await listPendingInvites());
    } catch (err) {
      console.error(err);
      setLoadError("Couldn't load invitations. If this is the first time, the new database rules need deploying.");
    }
  }, [isRestricted]);

  useEffect(() => { load(); }, [load]);

  const send = async (invite) => {
    const link = inviteLink(invite.id);
    try {
      await sendInviteEmail(invite);
      setNotice({ text: `Invitation emailed to ${invite.email}.`, link });
    } catch (err) {
      console.error("Invite email failed", err);
      setNotice({ bad: true, text: `The invitation is ready but wasn't emailed. ${err.message} Copy the link and send it to ${invite.email} yourself.`, link });
    }
  };

  const invite = async (e) => {
    e.preventDefault();
    if (!perms.requireEdit()) return;
    const address = normalizeEmail(email);
    if (!/^\S+@\S+\.\S+$/.test(address)) { setNotice({ bad: true, text: "Enter a valid email address." }); return; }
    if (admins.some((a) => normalizeEmail(a.email) === address)) { setNotice({ bad: true, text: `${address} is already an admin.` }); return; }
    if (invites.some((i) => i.email === address && !isExpired(i))) { setNotice({ bad: true, text: `${address} already has an invitation waiting — use Resend below.` }); return; }
    if (!(await requirePin("roleChange"))) return;

    setBusy(true);
    setNotice(null);
    try {
      // an old, expired one for the same person is replaced
      await Promise.all(invites.filter((i) => i.email === address).map((i) => cancelInvite(i.id)));
      const created = await createInvite({ email: address, name, invitedBy: user.uid, invitedByName: user.displayName || user.email });
      logAdminAction({ category: "role_change", action: "inviteAdmin", targetType: "invitation", targetId: address, targetLabel: address, before: null, after: { invited: true } });
      await send(created);
      setEmail("");
      setName("");
      await load();
    } catch (err) {
      console.error("Couldn't create the invitation", err);
      setNotice({ bad: true, text: "Couldn't create the invitation. If this is the first time, the new database rules need deploying." });
    }
    setBusy(false);
  };

  const resend = async (i) => {
    if (!perms.requireEdit()) return;
    setBusy(true);
    await send(i);
    setBusy(false);
  };

  const cancel = async (i) => {
    if (!perms.requireEdit()) return;
    if (!window.confirm(`Cancel the invitation for ${i.email}? Their link will stop working.`)) return;
    await cancelInvite(i.id);
    logAdminAction({ category: "role_change", action: "cancelAdminInvite", targetType: "invitation", targetId: i.email, targetLabel: i.email, before: { invited: true }, after: null });
    setNotice(null);
    load();
  };

  const copy = async (link) => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice((n) => ({ ...(n || {}), text: "Link copied. Only send it to the person it's for." , bad: false, link }));
    } catch {
      window.prompt("Copy this link:", link);
    }
  };

  return (
    <div style={page}>
      <header>
        <h1 style={title}>Admins</h1>
        <p style={subtitle}>Who can manage the app, and invitations to new admins.</p>
      </header>

      {loadError && <div style={{ ...banner, ...bannerBad }} role="alert">{loadError}</div>}

      <section style={card}>
        <h2 style={heading}>Admins ({admins.length})</h2>
        {admins.map((a) => (
          <div key={a.id} style={row}>
            <div style={grow}>
              <div style={primaryText}>{a.fullName || a.name || a.email}{a.id === user?.uid && <span style={you}> (you)</span>}</div>
              <div style={secondaryText}>{a.email}</div>
            </div>
            <span style={pill}>{a.permissions ? "Limited access" : "Full access"}</span>
          </div>
        ))}
        <p style={hint}>Change or remove access in <Link to="/admin/users" style={link}>Users</Link>.</p>
      </section>

      {isRestricted ? (
        <section style={card}><p style={hint}>Only a full admin can see or send invitations.</p></section>
      ) : (
        <>
          <section style={card}>
            <h2 style={heading}>Pending invitations ({invites.length})</h2>
            {invites.length === 0 && <p style={hint}>No invitations waiting.</p>}
            {invites.map((i) => (
              <div key={i.id} style={row}>
                <div style={grow}>
                  <div style={primaryText}>{i.name || i.email}</div>
                  <div style={secondaryText}>
                    {i.name ? `${i.email} · ` : ""}sent {day(i.createdAt)} · {isExpired(i) ? <strong style={{ color: "var(--color-dc2626)" }}>expired — invite again</strong> : `expires ${day(i.expiresAt)}`}
                  </div>
                </div>
                <div style={actions}>
                  {!isExpired(i) && <button type="button" style={small} disabled={busy} onClick={() => resend(i)}>Resend</button>}
                  {!isExpired(i) && <button type="button" style={small} onClick={() => copy(inviteLink(i.id))}>Copy link</button>}
                  <button type="button" style={smallDanger} onClick={() => cancel(i)}>Cancel</button>
                </div>
              </div>
            ))}
          </section>

          <section style={card}>
            <h2 style={heading}>Invite a new admin</h2>
            <p style={hint}>They get an email with a link that works once, for {INVITE_DAYS} days, and only for that email address. It gives full admin access.</p>
            {!emailConfigured() && <div style={{ ...banner, ...bannerBad }}>Email isn't set up yet (no EmailJS public key), so send people the copied link for now.</div>}
            <form onSubmit={invite} style={form}>
              <input style={input} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" maxLength={80} />
              <input style={input} type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address" required />
              <button type="submit" style={submit} disabled={busy || !canInvite}>{busy ? "Sending…" : "Send invitation"}</button>
            </form>
            {notice && (
              <div style={{ ...banner, ...(notice.bad ? bannerBad : bannerGood) }} role="status">
                <span>{notice.text}</span>
                {notice.link && <button type="button" style={small} onClick={() => copy(notice.link)}>Copy link</button>}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

const page = { padding: "28px 20px 60px", maxWidth: "760px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "16px", fontFamily: "sans-serif" };
const title = { margin: 0, fontSize: "26px", fontWeight: "normal", fontFamily: "'Georgia', serif", color: "var(--color-3d2200)" };
const subtitle = { margin: "4px 0 0", fontSize: "13px", color: "var(--color-9b7040)" };
const card = { background: "var(--color-fffdf9)", border: "1px solid var(--color-eddfc8)", borderRadius: "16px", padding: "18px", display: "flex", flexDirection: "column", gap: "10px" };
const heading = { margin: 0, fontSize: "17px", fontWeight: "normal", fontFamily: "'Georgia', serif", color: "var(--color-3d2200)" };
const row = { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", borderRadius: "10px", padding: "10px 12px" };
const grow = { flex: 1, minWidth: "160px" };
const primaryText = { fontSize: "14px", fontWeight: 600, color: "var(--color-3d2200)", wordBreak: "break-word" };
const secondaryText = { fontSize: "12px", color: "var(--color-9b7040)", wordBreak: "break-word" };
const you = { fontWeight: "normal", color: "var(--color-9b7040)" };
const pill = { fontSize: "11px", padding: "3px 9px", borderRadius: "999px", border: "1px solid var(--color-eddfc8)", color: "var(--color-7a4f10)" };
const hint = { margin: 0, fontSize: "12px", color: "var(--color-9b7040)", lineHeight: 1.5 };
const link = { color: "var(--color-c97c2e)", fontWeight: 600 };
const actions = { display: "flex", gap: "6px", flexWrap: "wrap" };
const small = { padding: "6px 12px", borderRadius: "999px", border: "1px solid var(--color-eddfc8)", background: "var(--color-fffdf9)", color: "var(--color-7a4f10)", fontSize: "12px", cursor: "pointer" };
const smallDanger = { ...small, border: "1px solid var(--color-fca5a5)", color: "var(--color-dc2626)" };
const form = { display: "flex", flexDirection: "column", gap: "8px" };
const input = { padding: "11px 13px", borderRadius: "10px", border: "1px solid var(--color-eddfc8)", background: "var(--color-fdf8f3)", color: "var(--color-3d2200)", fontSize: "14px", outline: "none", width: "100%", boxSizing: "border-box" };
const submit = { padding: "12px", borderRadius: "10px", border: "none", background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))", color: "var(--color-fff8ee)", fontSize: "14px", fontWeight: 600, cursor: "pointer" };
const banner = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", padding: "10px 12px", borderRadius: "10px", fontSize: "13px", lineHeight: 1.45, wordBreak: "break-word" };
const bannerBad = { background: "var(--color-fbeaea)", border: "1px solid var(--color-efcaca)", color: "var(--color-a32d2d)" };
const bannerGood = { background: "var(--color-dcfce7)", border: "1px solid var(--color-eddfc8)", color: "var(--color-166534)" };

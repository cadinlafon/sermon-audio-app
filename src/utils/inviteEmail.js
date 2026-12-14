////////////////////////////////////////////////////////////////
// Sends the admin invitation through EmailJS.
//
// Needs VITE_EMAILJS_PUBLIC_KEY in .env (EmailJS → Account → General).
// The template builds the link itself from {{invite_token}}, so this can't be
// used to email people a link to somewhere else.
////////////////////////////////////////////////////////////////

const SERVICE_ID = "service_hhsy35q";
const TEMPLATE_ID = "template_7aftvfj";
const PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY || "";

export const emailConfigured = () => !!PUBLIC_KEY;

export async function sendInviteEmail(invite) {
  if (!PUBLIC_KEY) throw new Error("Email isn't set up yet: the EmailJS public key is missing.");
  const res = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      service_id: SERVICE_ID,
      template_id: TEMPLATE_ID,
      user_id: PUBLIC_KEY,
      template_params: {
        to_email: invite.email,
        to_name: invite.name || "there",
        invited_by: invite.invitedByName,
        invite_token: invite.id,
        expires_on: invite.expiresAt.toDate().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }),
      },
    }),
  });
  if (!res.ok) throw new Error(`EmailJS couldn't send it: ${(await res.text()) || res.status}`);
}

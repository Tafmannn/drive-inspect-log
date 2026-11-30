// Read-only lookup of a sent email's latest status at Resend. Never sends.
const RESEND_EMAIL_ID = /^[0-9a-f-]{36}$/i;

export async function fetchResendLastEvent(apiKey: string, providerId: string | null): Promise<string | null> {
  if (!providerId || !RESEND_EMAIL_ID.test(providerId)) return null;
  try {
    const r = await fetch(`https://api.resend.com/emails/${providerId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const d = await r.json().catch(() => ({}));
    return r.ok && typeof d?.last_event === "string" ? d.last_event : null;
  } catch {
    return null;
  }
}

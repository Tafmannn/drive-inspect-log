// Shared Axentra-branded transactional email (invite, password reset, ...).
// Kept separate from POD's own renderHtml (send-pod-email/index.ts) since
// that one is customer-facing with different content; this module is for
// internal-user auth emails sent via Resend, replacing Supabase's generic
// default templates.

import { pickAppOrigin } from "./appOrigin.ts";
import { resolveLightEmailLogoUrl } from "./podEmail.ts";
import { emailDeliveryGate } from "./deliveryGuard.ts";
import { senderFor, SENDER_NOT_CONFIGURED } from "./emailSender.ts";
import { SUPPORT_EMAIL as REPLY_TO_SUPPORT } from "./actionEmail.ts";

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The page an auth action link should land on after Supabase verifies the
 * token: APP_URL, or the request Origin only if it is explicitly allowed
 * (APP_ALLOWED_ORIGINS, default the production app). Never an arbitrary
 * Origin, and never a Lovable preview host — see appOrigin.ts. Falls back to
 * the canonical app origin rather than Supabase's Site URL.
 */
export function resolveRedirectUrl(req: Request, path: string): string {
  const origin = pickAppOrigin(
    Deno.env.get("APP_URL"),
    Deno.env.get("APP_ALLOWED_ORIGINS"),
    req.headers.get("origin"),
  );
  return `${origin}${path}`;
}

/**
 * Absolute URL of the Axentra logo for the light banner, served by
 * the app (same asset as the POD email). null when no app origin is known;
 * the template then falls back to a text wordmark.
 */
export function brandLogoUrl(req: Request, operatorName = "Axentra Vehicle Logistics", operatorLogo: string | null = null): string | null {
  const origin = pickAppOrigin(
    Deno.env.get("APP_URL"),
    Deno.env.get("APP_ALLOWED_ORIGINS"),
    req.headers.get("origin"),
  );
  return resolveLightEmailLogoUrl(operatorName, operatorLogo, origin);
}

export { renderActionEmailHtml, portalInviteIntroHtml, appTokenLink, SUPPORT_EMAIL } from "./actionEmail.ts";

/** Sends via Resend. Returns ok:false (with detail) if RESEND_API_KEY is unset or the send fails. */
export async function sendBrandedEmail(opts: {
  to: string;
  subject: string;
  html: string;
  /** Where replies go. Omitted: Axentra support. null: no reply-to at all. */
  replyTo?: string | null;
}): Promise<{ ok: boolean; id?: string | null; detail?: unknown }> {
  const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
  if (!RESEND_API_KEY) return { ok: false, detail: "RESEND_API_KEY not configured" };

  // Never fall back to Resend's sandbox sender. Callers already fall back to
  // Supabase's own auth email when this returns ok:false.
  const fromAddress = senderFor("auth");
  if (!fromAddress) return { ok: false, detail: SENDER_NOT_CONFIGURED };

  const replyTo = opts.replyTo === undefined ? REPLY_TO_SUPPORT : opts.replyTo;
  const gate = emailDeliveryGate(opts.to);
  if (!gate.send) return { ok: false, detail: gate.reason };

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromAddress,
      to: [opts.to],
      subject: opts.subject,
      html: opts.html,
      // Replies (e.g. "this link expired") reach the monitored support inbox
      // named in the email footer rather than the sending-only address.
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  });
  if (!resp.ok) {
    const detail = await resp.json().catch(() => ({}));
    return { ok: false, detail };
  }
  const data = await resp.json().catch(() => ({}));
  return { ok: true, id: typeof data?.id === "string" ? data.id : null };
}

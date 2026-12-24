// Shared light transactional email identity, matching the approved invoice.
export const EMAIL_BRAND = {
  ink: "#172F52",
  muted: "#576B85",
  page: "#F4F7FA",
  border: "#D4E2F0",
  accent: "#2B7DC9",
  /** Fill for a second button: white text needs 4.5:1, which the accent just misses. */
  secondaryButton: "#2571B8",
  pale: "#EEF4FA",
  footer: "#F8FAFD",
  logoPath: "/axentra-logo.png",
} as const;

export function isAxentraBrand(name: string): boolean {
  return /^axentra(?: vehicles?| vehicle logistics)?$/i.test(name.trim());
}

/** The organisation an email is sent for, as read from `organisations`. */
export interface EmailOperator {
  name: string;
  primaryColour?: string | null;
  contactEmail?: string | null;
}

/** Axentra's identity on its own invoice and account emails. */
const AXENTRA_OPERATOR: EmailOperator = { name: "Axentra Vehicle Logistics", contactEmail: "info@axentravehicles.com" };

/** Axentra (or no operator given) keeps its fixed identity; anyone else is shown as themselves. */
export function emailOperator(operator?: EmailOperator | null): EmailOperator {
  const name = (operator?.name ?? "").trim();
  return !operator || !name || isAxentraBrand(name) ? AXENTRA_OPERATOR : { ...operator, name };
}

function escape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function emailBrandColour(name: string, configured?: string | null): string {
  if (isAxentraBrand(name)) return EMAIL_BRAND.accent;
  return configured && /^#[0-9a-f]{6}$/i.test(configured.trim()) ? configured.trim() : EMAIL_BRAND.ink;
}

/** Fill of an email's main button: navy for Axentra, as on the approved invoice email. */
export function emailButtonColour(name: string, configured?: string | null): string {
  return isAxentraBrand(name) ? EMAIL_BRAND.ink : emailBrandColour(name, configured);
}

/** "2026-12-24" as "24 December 2026", as printed on the PDFs. Anything else is returned as it is. */
export function emailDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : value;
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Closing strip: who sent this and where to ask. */
export function renderEmailBrandFooter(name: string, contactEmail?: string | null): string {
  const mail = (contactEmail ?? "").trim();
  const contact = mail
    ? `<br>Questions? Contact <a href="mailto:${escape(mail)}" style="color:${EMAIL_BRAND.accent};">${escape(mail)}</a>.`
    : "";
  return `<tr><td bgcolor="${EMAIL_BRAND.footer}" style="background:${EMAIL_BRAND.footer};padding:20px 32px;border-top:1px solid ${EMAIL_BRAND.border};color:${EMAIL_BRAND.muted};font-size:12px;line-height:1.6;"><strong style="color:${EMAIL_BRAND.ink};">${escape(name)}</strong>${contact}</td></tr>`;
}

export function renderEmailBrandHeader(name: string, logoUrl?: string | null): string {
  const axentra = isAxentraBrand(name);
  let logo: string | null = null;
  if (logoUrl) {
    try {
      const url = new URL(logoUrl);
      if (url.protocol === "https:") logo = url.toString();
    } catch { /* readable wordmark fallback */ }
  }
  const label = axentra ? "AXENTRA" : name;
  const subtitle = axentra ? '<br><span style="color:#576B85;font-size:11px;letter-spacing:1px;">VEHICLE LOGISTICS</span>' : "";
  const logoCell = logo ? `<td style="padding-right:12px;vertical-align:middle;"><img src="${escape(logo)}" width="${axentra ? 48 : 80}" alt="${escape(axentra ? "Axentra logo" : name)}" style="display:block;width:${axentra ? 48 : 80}px;height:auto;border:0;"></td>` : "";
  return `<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;padding:24px 32px 16px;border-bottom:1px solid #D4E2F0;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${logoCell}<td style="vertical-align:middle;"><span style="color:#172F52;font-size:24px;font-weight:bold;letter-spacing:${axentra ? 3 : 0}px;">${escape(label)}</span>${subtitle}</td></tr></table></td></tr>`;
}

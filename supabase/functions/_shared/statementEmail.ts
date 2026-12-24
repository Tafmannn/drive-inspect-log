import { emailBrandColour, isAxentraBrand, renderEmailBrandFooter, renderEmailBrandHeader } from "./emailBrand.ts";
import { escapeHtml, safeHttpsUrl } from "./customerStatusEmail.ts";

/**
 * The email that carries a driver's pay statement PDF. It names no amounts:
 * those stay in the attachment.
 */
export function renderStatementEmail(input: {
  operator: { name: string; logoUrl?: string | null; primaryColour?: string | null; contactEmail?: string | null };
  reference: string;
}): { subject: string; html: string; text: string } {
  const operator = input.operator.name.trim() || "Your vehicle logistics provider";
  const contact = (input.operator.contactEmail ?? "").trim();
  const subject = isAxentraBrand(operator) ? "Your Axentra pay statement" : `Your ${operator} pay statement`;
  const lead = "Your pay statement is attached as a PDF. It lists your earnings, any expenses paid back to you and the payments made so far.";
  const question = `Something not right? Contact ${operator}${contact ? ` at ${contact}` : ""} and quote ${input.reference}.`;
  const text = ["Hello,", "", lead, "", `Statement number: ${input.reference}`, "", question, "", "Kind regards,", operator].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(subject)}</title></head>
  <body style="margin:0;padding:0;background:#F4F7FA;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F7FA;padding:24px 12px;">
      <tr><td align="center">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;background:#ffffff;border-radius:12px;overflow:hidden;">
          ${renderEmailBrandHeader(operator, safeHttpsUrl(input.operator.logoUrl))}
          <tr><td style="padding:24px 32px 32px;color:#172F52;font-size:15px;line-height:1.6;">
            <p style="margin:0 0 6px;color:${emailBrandColour(operator, input.operator.primaryColour)};font-size:12px;font-weight:bold;letter-spacing:1.5px;">PAY STATEMENT</p>
            <p style="margin:0 0 16px;font-size:20px;font-weight:bold;">Your pay statement is ready</p>
            <p style="margin:0 0 16px;">Hello,</p>
            <p style="margin:0 0 20px;">${escapeHtml(lead)}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;"><tr><td bgcolor="#EEF4FA" style="background:#EEF4FA;border:1px solid #D4E2F0;border-radius:8px;padding:14px 16px;"><span style="font-size:13px;color:#576B85;">Statement number</span><br><strong style="font-size:18px;">${escapeHtml(input.reference)}</strong></td></tr></table>
            <p style="margin:0 0 16px;">${escapeHtml(question)}</p>
            <p style="margin:24px 0 0;">Kind regards,<br>${escapeHtml(operator)}</p>
          </td></tr>
          ${renderEmailBrandFooter(operator, contact)}
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  return { subject, html, text };
}

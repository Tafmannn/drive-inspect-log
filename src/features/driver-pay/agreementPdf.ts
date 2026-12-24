import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { cycleText, expenseText, headlineText, methodText, notIncluded, priorApprovalText, termRows, termsOf, ukDateTime, vatText } from "./agreementModel";
import { statementText } from "../../../supabase/functions/_shared/driverStatementPdf";
import { isAxentraBrand } from "../../../supabase/functions/_shared/emailBrand";
import { STATEMENT_LOGO } from "../../../supabase/functions/_shared/statementLogo";
import type { Agreement } from "./workspaceApi";

export interface AgreementPdfInput { agreement: Agreement & { activated_by_name?: string | null }; organisation: string; driverName: string; clientName: (id: string) => string }
type RGB = [number, number, number];
/** The invoice look (THEME in src/lib/invoicePdf.ts); the pay statement uses the same values. */
const NAVY: RGB = [23, 47, 82], MUTED: RGB = [87, 107, 133], LINE: RGB = [212, 226, 240], PALE: RGB = [237, 245, 252], STRIPE: RGB = [251, 252, 254], ACCENT: RGB = [43, 125, 201];
const PAGE_W = 210, PAGE_H = 297, M = 14, RIGHT = PAGE_W - M, BANNER_H = 46, CONT_H = 16, TOP = CONT_H + 8, BOTTOM = PAGE_H - 18;

/** A record of the activated terms. It does not replace the signed agreement. */
export function buildAgreementPdf({ agreement: a, organisation, driverName, clientName }: AgreementPdfInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" }), t = termsOf(a), org = statementText(organisation) || "Driver agreement", version = "version " + a.version_no;
  const font = (size: number, style: "normal" | "bold", c: RGB) => { doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(...c); };
  const rule = (y: number, c: RGB, width: number, inset = 0) => { doc.setDrawColor(...c); doc.setLineWidth(width); doc.line(inset, y, PAGE_W - inset, y); };

  if (isAxentraBrand(org)) {
    const k = (BANNER_H - 8) / STATEMENT_LOGO.height;
    doc.addImage(STATEMENT_LOGO.dataUrl, "PNG", M, 4, STATEMENT_LOGO.width * k, STATEMENT_LOGO.height * k, "axentra-logo", "FAST");
  } else {
    font(18, "bold", NAVY); doc.text((doc.splitTextToSize(org, 85) as string[]).slice(0, 3), M, 19);
  }
  font(22, "bold", NAVY); doc.text("PAY AGREEMENT", RIGHT, 19, { align: "right" });
  font(10, "bold", ACCENT); doc.text(statementText(a.verified_reference), RIGHT, 29, { align: "right", maxWidth: 85 });
  font(7.5, "normal", MUTED); doc.text("Driver pay agreement, " + version, RIGHT, 38, { align: "right" });
  rule(BANNER_H, ACCENT, 0.35);

  let y = BANNER_H + 8;
  const table = (title: string, rows: string[][]) => {
    // Keep a short table whole: a heading never sits alone at the foot of a page.
    if (y > TOP && y + 9 + Math.min(rows.length, 5) * 7.6 > BOTTOM) { doc.addPage(); y = TOP; }
    autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: TOP, bottom: PAGE_H - BOTTOM }, theme: "plain", rowPageBreak: "avoid",
      styles: { fontSize: 8.5, cellPadding: { top: 2.3, bottom: 2.3, left: 5, right: 5 }, valign: "middle", lineColor: LINE, lineWidth: 0.15, textColor: NAVY },
      headStyles: { fillColor: PALE, fontStyle: "bold", fontSize: 7.5, cellPadding: { top: 3, bottom: 3, left: 5, right: 5 } },
      alternateRowStyles: { fillColor: STRIPE }, columnStyles: { 0: { cellWidth: 66, fontStyle: "bold", textColor: MUTED } },
      head: [[{ content: title, colSpan: 2 }]], body: rows.map(row => row.map(statementText)),
    });
    y = ((doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 7;
  };
  table("AGREEMENT DETAILS", [["Driver", driverName], ["Pay", headlineText(t)], ["Starts", ukDateTime(a.effective_from) + " (UK time)"], ["Signed agreement reference", a.verified_reference],
    ["Activated", ukDateTime(a.activated_at) + (a.activated_by_name ? " by " + a.activated_by_name : "")], ["Reason", a.reason]]);
  table("PAY", [...termRows(t, clientName).map(r => [r.label, r.value]), ...notIncluded(t).map(name => [name, "Not included"])]);
  table("PAYMENT", [["Payment method", methodText(t)], ["Settlement cycle", cycleText(t.settlement_cycle)], ["VAT", vatText(t)], ["Currency", t.currency]]);
  table("EXPENSES", [["Can be claimed", expenseText(t)], ["Must be agreed before spending", priorApprovalText(t) ?? "Nothing"], ["Receipt", t.rules.expense_policy.receipt_required ? "Required" : "Not required"], ["Admin approval", "Always required"]]);
  if (y + 8 > BOTTOM) { doc.addPage(); y = TOP; }
  font(8, "normal", MUTED);
  doc.text(doc.splitTextToSize("This is a record of the terms held in Axentra. A job keeps the rate locked to it, and drivers are paid only after job evidence is approved.", RIGHT - M), M, y + 1);

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    if (i > 1) {
      font(10, "bold", NAVY); doc.text("PAY AGREEMENT", M, CONT_H / 2 + 1.5);
      font(8, "bold", MUTED); doc.text("CONTINUED", RIGHT, CONT_H / 2 + 1.5, { align: "right" });
      rule(CONT_H, ACCENT, 0.35);
    }
    rule(PAGE_H - 10, LINE, 0.2, M);
    font(6.5, "normal", MUTED);
    doc.text(org, M, PAGE_H - 6); doc.text(`Pay agreement ${version}  |  Page ${i} of ${pages}`, RIGHT, PAGE_H - 6, { align: "right" });
  }
  doc.setProperties({ title: "Driver pay agreement, " + version, author: org });
  return doc;
}
export const downloadAgreement = (input: AgreementPdfInput) => {
  const driver = input.driverName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "driver";
  buildAgreementPdf(input).save(`agreement-${driver}-v${input.agreement.version_no}.pdf`);
};

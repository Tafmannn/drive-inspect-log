import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { cycleText, expenseText, headlineText, methodText, notIncluded, priorApprovalText, termRows, termsOf, ukDateTime, vatText } from "./agreementModel";
import type { Agreement } from "./workspaceApi";

export interface AgreementPdfInput { agreement: Agreement & { activated_by_name?: string | null }; organisation: string; driverName: string; clientName: (id: string) => string }
/** A record of the activated terms. It does not replace the signed agreement. */
export function buildAgreementPdf({ agreement: a, organisation, driverName, clientName }: AgreementPdfInput): jsPDF {
  const doc = new jsPDF(), t = termsOf(a), styles = { fontSize: 9 }, headStyles = { fillColor: [35, 47, 65] as [number, number, number] };
  doc.setFontSize(17); doc.text(organisation || "Driver agreement", 14, 18);
  doc.setFontSize(13); doc.text("Driver pay agreement, version " + a.version_no, 14, 28);
  doc.setFontSize(10);
  const identity: string[] = doc.splitTextToSize(["Driver: " + driverName, "Pay: " + headlineText(t), "Starts: " + ukDateTime(a.effective_from) + " (UK time)", "Signed agreement reference: " + a.verified_reference,
    "Activated: " + ukDateTime(a.activated_at) + (a.activated_by_name ? " by " + a.activated_by_name : ""), "Reason: " + a.reason].join("\n"), 180);
  doc.text(identity, 14, 37);
  autoTable(doc, { startY: 39 + identity.length * 4.7, head: [["Pay", "Agreed terms"]], body: [...termRows(t, clientName).map(r => [r.label, r.value]), ...notIncluded(t).map(name => [name, "Not included"])], styles, headStyles });
  autoTable(doc, { head: [["Payment", "Agreed terms"]], body: [["Payment method", methodText(t)], ["Settlement cycle", cycleText(t.settlement_cycle)], ["VAT", vatText(t)], ["Currency", t.currency]], styles, headStyles });
  autoTable(doc, { head: [["Expenses", "Policy"]], body: [["Can be claimed", expenseText(t)], ["Must be agreed before spending", priorApprovalText(t) ?? "Nothing"], ["Receipt", t.rules.expense_policy.receipt_required ? "Required" : "Not required"], ["Admin approval", "Always required"]], styles, headStyles });
  const end = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 250;
  if (end > 275) doc.addPage();
  doc.setFontSize(9); doc.text(doc.splitTextToSize("This is a record of the terms held in Axentra. A job keeps the rate locked to it, and drivers are paid only after job evidence is approved.", 180), 14, end > 275 ? 18 : end + 8);
  return doc;
}
export const downloadAgreement = (input: AgreementPdfInput) => {
  const driver = input.driverName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "driver";
  buildAgreementPdf(input).save(`agreement-${driver}-v${input.agreement.version_no}.pdf`);
};

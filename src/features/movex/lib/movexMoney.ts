/** Movex money in one place. Pure. Must match axentra_private.movex_fees in the database. */
const penny = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function movexFees(agreed: number, feePercent: number, vatPercent: number) {
  const fee = penny((agreed * feePercent) / 100);
  const vat = penny((fee * vatPercent) / 100);
  return { fee, vat, net: penny(agreed - fee - vat) };
}

/** The job whose price covers this one (a Movex return car), or null when the job has its own price. */
export function includedWithJobId(pricing: object | null | undefined): string | null {
  const row = pricing as { pricing_metadata?: unknown; total_price?: unknown } | null | undefined;
  const meta = row?.pricing_metadata;
  const id = meta && typeof meta === "object" ? (meta as Record<string, unknown>).included_with_job_id : null;
  // Somebody who gives the return car its own price means it.
  return typeof id === "string" && !(Number(row?.total_price) > 0) ? id : null;
}

/** What the jobs are priced at in Axentra against what Movex pays. Null when they agree or either is unknown. */
export function priceGap(movexNet: number | null, prices: (number | null)[]): { ours: number; theirs: number } | null {
  if (movexNet == null || prices.every((p) => p == null)) return null;
  const ours = penny(prices.reduce<number>((s, p) => s + (p ?? 0), 0));
  return ours === penny(movexNet) ? null : { ours, theirs: penny(movexNet) };
}

export const INVOICE_REASON: Record<string, string> = {
  JOB_NOT_FOUND: "No finished job in Axentra matches these registrations and dates.",
  JOB_NOT_FINISHED: "The job isn't completed in Axentra yet. This records itself once it is.",
  VEHICLES_DIFFER: "The registrations on the invoice don't match the job.",
  PRICE_DIFFERS: "Movex paid a different amount from the price agreed.",
  TOTALS_DIFFER: "The amounts on the invoice don't add up. Check the PDF.",
  ALREADY_INVOICED: "This job is already on another invoice.",
  NUMBER_IN_USE: "This invoice number is already used by a different invoice.",
  ABORTED_JOB: "The job was aborted. Approve its fee, then record this from Invoice Prep.",
  TOO_MANY_CARS: "There are more than two cars on this invoice.",
  VAT_NOT_SUPPORTED: "Self-billed invoices can't be recorded while you are VAT registered yet.",
  CLIENT_NOT_SELF_BILLING: "Movex is set to be invoiced by you. Change its Invoicing setting first.",
};
export const invoiceReason = (code: string | null) => (code ? INVOICE_REASON[code] ?? code.replace(/^REFUSED: /, "") : "Waiting to be checked.");
/** Looking at it and saying yes is enough for these. The rest need something put right first. */
export const CAN_CONFIRM = new Set(["VEHICLES_DIFFER", "PRICE_DIFFERS"]);

const PROBLEM: Record<string, string> = {
  SENDER_NOT_VERIFIED: "Gmail couldn't confirm this came from Movex, so it wasn't used.",
  MORE_THAN_ONE_JOB: "The invoice covers more than one job. Record it from Invoice Prep.",
  TOTALS_DIFFER: "The amounts on the invoice don't add up. Check the PDF.",
  NOT_PAID: "The invoice isn't marked as paid.",
};
export const problemText = (code: string) => PROBLEM[code] ?? "Axentra couldn't read this email. Movex may have changed its layout. Add it by hand.";

export function movexErrorText(raw: string): string {
  const missing = /MOVEX_JOB_INCOMPLETE: (.+)/.exec(raw)?.[1];
  if (missing) return `Still needed: ${missing}.`;
  if (/MOVEX_JOB_CHANGED/.test(raw)) return "This job was changed somewhere else while you had it open. Reload the page and try again.";
  if (/MOVEX_JOB_NOT_A_DRAFT/.test(raw)) return "This job is already live. Change it from the job itself.";
  if (/MOVEX_JOB_CANNOT_LINK/.test(raw)) return "That job belongs to a different client or another Movex job.";
  if (/CLIENT_NOT_SELF_BILLING/.test(raw)) return "Choose a client whose Invoicing setting is “They invoice themselves”.";
  if (/MOVEX_PRICE_INVALID/.test(raw)) return "Enter the price as pounds and pence, like 113.20.";
  if (/ADMIN_REQUIRED/.test(raw)) return "Only an admin can do this.";
  if (/movex_|PGRST20[25]|does not exist/.test(raw)) return "The Movex import isn't switched on in the database yet.";
  return raw || "That didn't work. Try again.";
}

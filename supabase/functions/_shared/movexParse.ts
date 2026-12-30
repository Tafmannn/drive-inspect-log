// Reads the two emails Movex sends about a job (pure; unit-tested in
// src/test/movex-parse.test.ts). Email content is untrusted: every value is
// matched against a strict shape and anything missing or odd is refused, never
// guessed.

export const MOVEX_SENDER = "no-reply@movex.co.uk";

export type MovexMailKind = "accepted" | "paid_invoice" | "cancelled" | "other";

export function movexMailKind(subject: string): MovexMailKind {
  const s = subject.trim();
  if (/^movex:.*\boffer has been accepted!?$/i.test(s)) return "accepted";
  if (/^movex - paid invoice$/i.test(s)) return "paid_invoice";
  if (/^movex:.*\bcancelled\b/i.test(s)) return "cancelled";
  return "other";
}

export class MovexParseError extends Error {}

const ENTITIES: Record<string, string> = { nbsp: " ", pound: "£", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Visible text of an email, one line per cell or line break. */
export function htmlLines(html: string): string[] {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/<\/?(?:td|th|tr|table|div|p|br|li|h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .split("\n")
    .map((l) => l.replace(/[\s\u00a0]+/g, " ").trim())
    .filter(Boolean);
}

/** "ls126eg" → "LS12 6EG"; null when it isn't a UK postcode. */
export function ukPostcode(value: string | null | undefined): string | null {
  const c = (value ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(c) ? `${c.slice(0, -3)} ${c.slice(-3)}` : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};

/** "30 December" has no year: take the one closest to when the email arrived. */
export function dayNear(text: string | null, received: Date): string | null {
  const m = /^(\d{1,2})\s+([A-Za-z]{3,9})$/.exec((text ?? "").trim());
  const month = m ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) : -1;
  if (!m || month < 0) return null;
  const y = received.getUTCFullYear();
  const options = [y - 1, y, y + 1].map((year) => iso(year, month, Number(m[1]))).filter((d): d is string => !!d);
  const gap = (d: string) => Math.abs(new Date(`${d}T12:00:00Z`).getTime() - received.getTime());
  return options.sort((a, b) => gap(a) - gap(b))[0] ?? null;
}

function fullDate(text: string | undefined): string | null {
  const m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/.exec((text ?? "").trim());
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  return m && month >= 0 ? iso(Number(m[3]), month, Number(m[1])) : null;
}

const money = (text: string | undefined): number | null => {
  const v = (text ?? "").replace(/,/g, "");
  return /^\d{1,6}\.\d{2}$/.test(v) ? Math.round(Number(v) * 100) / 100 : null;
};

export interface MovexAccepted {
  movex_job_id: string;
  username: string | null;
  movement_type: string | null;
  from_postcode: string;
  to_postcode: string;
  collection_date: string;
  delivery_date: string | null;
  miles: number | null;
  has_release_note: boolean;
  agreed_price: number;
}

const LABELS = new Set([
  "job id", "username", "no of vehicles", "from", "to", "requested collection date", "offered collection date", "requested delivery date",
  "offered delivery date", "movement type", "service type", "driving distance", "duration (approx)", "fixed price", "actual price",
]);

/** The line after a label, unless that is another label (an empty cell). */
function after(lines: string[], label: string): string | null {
  const at = lines.findIndex((l) => l.toLowerCase() === label);
  const next = at < 0 ? undefined : lines[at + 1];
  return next && !LABELS.has(next.toLowerCase()) ? next : null;
}

export function parseAccepted(html: string, received: Date): MovexAccepted {
  const lines = htmlLines(html);
  const text = lines.join("\n");
  if (!/offer has been accepted, and the job is now active|have accepted the fixed price, and the job is now active/i.test(text)) {
    throw new MovexParseError("NOT_AN_ACCEPTANCE");
  }
  const id = after(lines, "job id");
  const from = ukPostcode(after(lines, "from"));
  const to = ukPostcode(after(lines, "to"));
  // What was offered and agreed; the requested date only when none was offered.
  const collection = dayNear(after(lines, "offered collection date") ?? after(lines, "requested collection date"), received);
  // "Actual Price" is ours. "Fixed Price or quote" above it is only the dealer's guide.
  const actual = lines.slice(lines.findIndex((l) => l.toLowerCase() === "actual price") + 1).join(" ");
  const price = lines.some((l) => l.toLowerCase() === "actual price") ? money(/£\s?([\d,]+\.\d{2})/.exec(actual)?.[1]) : null;
  if (!id || !/^\d{5,12}$/.test(id)) throw new MovexParseError("NO_JOB_ID");
  if (!from || !to) throw new MovexParseError("NO_POSTCODES");
  if (!collection) throw new MovexParseError("NO_COLLECTION_DATE");
  if (!price) throw new MovexParseError("NO_PRICE");
  const short = (v: string | null) => v?.slice(0, 80) ?? null;
  const miles = /^([\d.]+) miles$/i.exec(after(lines, "driving distance") ?? "")?.[1];
  return {
    movex_job_id: id,
    username: short(after(lines, "username")),
    movement_type: short(after(lines, "movement type")),
    from_postcode: from,
    to_postcode: to,
    collection_date: collection,
    delivery_date: dayNear(after(lines, "offered delivery date") ?? after(lines, "requested delivery date"), received),
    miles: miles ? Number(miles) : null,
    has_release_note: /contains a release note/i.test(text),
    agreed_price: price,
  };
}

/** The job a cancellation email is about. Null when it doesn't say. */
export function parseCancelled(subject: string, html: string): string | null {
  const id = /\bID: (\d{5,12})\)/.exec(subject)?.[1] ?? after(htmlLines(html), "job id");
  return id && /^\d{5,12}$/.test(id) ? id : null;
}

export interface MovexInvoice {
  invoice_number: string;
  movex_job_id: string;
  payment_ref: string;
  invoice_date: string;
  collection_date: string;
  delivery_date: string | null;
  regs: string[];
  gross: number;
  fee: number;
  fee_vat: number;
  net: number;
}

/**
 * The PDF has three pages: a summary (price, fee, what was paid), Movex's
 * self-billing invoice for our work, and their sales invoice for the fee.
 * The pages must agree with each other.
 */
export function parseInvoice(pages: string[]): MovexInvoice {
  const page = (title: string) => {
    const found = pages.find((p) => p.split("\n").some((l) => l.trim() === title));
    if (!found) throw new MovexParseError(`NO_${title.replace(/ /g, "_")}_PAGE`);
    return found.replace(/[ \t\u00a0]+/g, " ");
  };
  const summary = page("SUMMARY");
  const self = page("SELF BILLING INVOICE");
  const sales = page("SALES INVOICE");
  const jobs = [...summary.matchAll(/^(\d{5,12}) .*? ([\d,]+\.\d{2})$/gm)];
  if (jobs.length !== 1) throw new MovexParseError(jobs.length ? "MORE_THAN_ONE_JOB" : "NO_JOB");
  const number = /INVOICE NUMBER\s+(\d{4,12})\b/.exec(self)?.[1];
  const ref = /PAYMENT REFERENCE\s+([A-Z0-9/]{5,60})/.exec(summary)?.[1];
  const date = fullDate(/INVOICE DATE\s+(\d{1,2} [A-Za-z]+ \d{4})/.exec(self)?.[1]);
  const collection = fullDate(/Collection\s+Date: (\d{1,2} [A-Za-z]+ \d{4})/.exec(summary)?.[1]);
  const regs = (/Vehicle\(s\): (.+)/.exec(summary)?.[1] ?? "").split(",").map((r) => r.replace(/[^A-Za-z0-9]/g, "").toUpperCase()).filter(Boolean);
  const cost = /JOB COST ([\d,]+\.\d{2}) - ([\d,]+\.\d{2})/.exec(summary);
  const fee = /MOVEX FEE @ [\d.]+% -([\d,]+\.\d{2}) -([\d,]+\.\d{2}) -([\d,]+\.\d{2})/.exec(summary);
  const out = {
    gross: money(cost?.[1]), fee: money(fee?.[1]), fee_vat: money(fee?.[2]),
    net: money(/TOTAL GBP ([\d,]+\.\d{2})/.exec(summary)?.[1]),
  };
  if (!/DUE DATE\s+PAID/.test(summary)) throw new MovexParseError("NOT_PAID");
  if (!number || !ref || !date || !collection) throw new MovexParseError("INVOICE_DETAILS_MISSING");
  if (!ref.endsWith(`/${number}`)) throw new MovexParseError("INVOICE_NUMBERS_DIFFER");
  if (!regs.length || regs.some((r) => r.length < 2 || r.length > 8)) throw new MovexParseError("NO_REGISTRATION");
  if (out.gross == null || out.fee == null || out.fee_vat == null || out.net == null) throw new MovexParseError("NO_AMOUNTS");
  const pence = (n: number) => Math.round(n * 100);
  const selfTotal = money(/TOTAL GBP ([\d,]+\.\d{2})/.exec(self)?.[1]);
  const salesTotal = money(/TOTAL GBP ([\d,]+\.\d{2})/.exec(sales)?.[1]);
  if (pence(out.gross) - pence(out.fee) - pence(out.fee_vat) !== pence(out.net) || selfTotal !== out.gross ||
      salesTotal == null || pence(salesTotal) !== pence(out.fee) + pence(out.fee_vat)) {
    throw new MovexParseError("TOTALS_DIFFER");
  }
  return {
    invoice_number: number, movex_job_id: jobs[0][1], payment_ref: ref, invoice_date: date, collection_date: collection,
    delivery_date: fullDate(/Delivery Date: (\d{1,2} [A-Za-z]+ \d{4})/.exec(summary)?.[1]), regs,
    gross: out.gross, fee: out.fee, fee_vat: out.fee_vat, net: out.net,
  };
}

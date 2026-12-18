// Server-side invoice pack assembly: the pure rules.
//
// The browser renders the invoice PDF and one POD per job and uploads them to a
// private staging folder while it works; the assemble-invoice-pack function
// then zips them with the receipts already in storage. These helpers decide
// what belongs in that ZIP from the database alone. Paths are always derived
// from the invoice row, and a client manifest can only name receipts that are
// recharged on this invoice, so a caller can never pull in another file.

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PDF_NAME_RE = /^AXENTRA_(?:INV|CN)_[A-Za-z0-9_-]+\.pdf$/;
const FILE_PART_RE = /^[A-Za-z0-9._-]{1,160}$/;
const STAGED_EXT_RE = /\.(?:jpg|png|pdf|webp)$/;
const MAX_RECEIPTS = 500;

export const PACK_BUCKET = "invoice-pdfs";
export const RECEIPT_BUCKET = "expense-receipts";

/** `${org}/pack-v1-${invoice}/${folder}`: the same layout the invoice email and portal sign. */
export function packFolder(orgId: string, invoiceId: string, folderId: string): string {
  return `${orgId}/pack-v1-${invoiceId}/${folderId}`;
}

export function cleanPart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** "PODs/POD_AB12_CDE_<job id>.pdf" — identical to the browser pack builder. */
export function podEntryName(job: { id: string; vehicle_reg: string | null }): string {
  return "PODs/POD_" + cleanPart(job.vehicle_reg || "UNKNOWN") + "_" + cleanPart(job.id) + ".pdf";
}

/** Receipt file extension, exactly as the browser pack builder chooses it. */
export function guessExtension(url: string, mime?: string): string {
  const m = (mime ?? "").toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("pdf")) return ".pdf";
  if (m.includes("webp")) return ".webp";
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  const lower = (url || "").toLowerCase().split("?")[0];
  if (lower.endsWith(".png")) return ".png";
  if (lower.endsWith(".pdf")) return ".pdf";
  if (lower.endsWith(".webp")) return ".webp";
  return ".jpg";
}

export function looksLikePdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}

/** A receipt the server reads from storage itself, or one the browser staged. */
export type ReceiptManifestEntry =
  | { kind: "stored"; stem: string; ref: string }
  | { kind: "staged"; file: string };

export type PlannedReceipt =
  | { kind: "stored"; stem: string; ref: string; url: string }
  | { kind: "staged"; file: string };

export interface ExpenseLineRow { id: string; expense_id: string | null }
export interface ReceiptRow { expense_id: string; url: string | null; backend: string | null; backend_ref: string | null }

type Fail = { ok: false; error: string };

function validPart(value: unknown): value is string {
  return typeof value === "string" && FILE_PART_RE.test(value) && !value.includes("..");
}

/**
 * Check the browser's receipt manifest against the invoice's recharged expenses.
 * The counts must match what the browser builder would have zipped (one file per
 * receipt per expense line, same de-duplication), every stored receipt must belong
 * to one of those expenses, and only receipts outside Supabase storage may be staged.
 */
export function planReceipts(
  manifest: unknown,
  lines: ExpenseLineRow[],
  receipts: ReceiptRow[],
): { ok: true; receipts: PlannedReceipt[] } | Fail {
  if (!Array.isArray(manifest) || manifest.length > MAX_RECEIPTS) return { ok: false, error: "INVALID_RECEIPT_MANIFEST" };

  const byExpense = new Map<string, ReceiptRow[]>();
  for (const r of receipts) {
    if (!r.url) continue;
    const list = byExpense.get(r.expense_id) ?? [];
    list.push(r);
    byExpense.set(r.expense_id, list);
  }
  const storedUrl = new Map<string, string>();
  let expectedStored = 0;
  let expectedStaged = 0;
  for (const line of lines) {
    const files = line.expense_id ? byExpense.get(line.expense_id) ?? [] : [];
    if (!files.length) return { ok: false, error: "RECEIPT_MISSING" };
    const seen = new Set<string>();
    for (const f of files) {
      const identity = JSON.stringify([line.id, f.backend ?? "", f.backend_ref || f.url]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (f.backend === "supabase" && f.backend_ref) {
        expectedStored++;
        storedUrl.set(f.backend_ref, f.url ?? "");
      } else {
        expectedStaged++;
      }
    }
  }

  const planned: PlannedReceipt[] = [];
  const stems = new Set<string>();
  let stored = 0;
  let staged = 0;
  for (const raw of manifest) {
    const entry = raw as Partial<Record<string, unknown>> | null;
    if (entry?.kind === "stored" && validPart(entry.stem) && typeof entry.ref === "string" && storedUrl.has(entry.ref)) {
      if (stems.has(entry.stem)) return { ok: false, error: "DUPLICATE_RECEIPT_NAME" };
      stems.add(entry.stem);
      planned.push({ kind: "stored", stem: entry.stem, ref: entry.ref, url: storedUrl.get(entry.ref)! });
      stored++;
    } else if (entry?.kind === "staged" && validPart(entry.file) && STAGED_EXT_RE.test(entry.file)) {
      const stem = entry.file.replace(STAGED_EXT_RE, "");
      if (stems.has(stem)) return { ok: false, error: "DUPLICATE_RECEIPT_NAME" };
      stems.add(stem);
      planned.push({ kind: "staged", file: entry.file });
      staged++;
    } else {
      return { ok: false, error: "INVALID_RECEIPT_MANIFEST" };
    }
  }
  if (stored !== expectedStored || staged !== expectedStaged) return { ok: false, error: "RECEIPT_COUNT_MISMATCH" };
  return { ok: true, receipts: planned };
}

export interface PackInvoiceRow {
  org_id: string;
  client_id: string | null;
  job_id: string | null;
  document_type: string | null;
}
export interface PackJobRow { id: string; org_id: string; client_id: string | null; status: string; vehicle_reg: string | null }

/** The POD files the pack must contain: one per non-aborted job on the invoice. */
export function planPods(
  invoice: PackInvoiceRow,
  itemJobIds: (string | null)[],
  jobs: PackJobRow[],
): { ok: true; names: string[] } | Fail {
  if (invoice.document_type === "credit_note") return { ok: true, names: [] };
  const ids = [...new Set([invoice.job_id, ...itemJobIds].filter((id): id is string => !!id))];
  if (jobs.length !== ids.length || !jobs.every((j) => ids.includes(j.id))) return { ok: false, error: "JOBS_UNVERIFIED" };
  const names: string[] = [];
  for (const job of jobs) {
    if (job.org_id !== invoice.org_id || (invoice.client_id && job.client_id !== invoice.client_id)) {
      return { ok: false, error: "JOB_OWNERSHIP_MISMATCH" };
    }
    if (job.status === "aborted") continue;
    if (job.status !== "completed" && job.status !== "closed") return { ok: false, error: "POD_UNAVAILABLE" };
    names.push(podEntryName(job));
  }
  return { ok: true, names };
}

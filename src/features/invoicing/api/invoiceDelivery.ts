import { displayJobNumber } from "@/lib/displayJobNumber";
import { supabase } from "@/integrations/supabase/client";
import { generateInvoicePdf, invoicePdfFileName } from "@/lib/invoicePdf";
import { INVOICE_LIST_COLUMNS, type InvoiceRecord } from "../hooks/useInvoices";
import { issuedPackPath } from "./invoicePackPath";
import { buildInvoiceDocument, fetchInvoiceExpenseLines, receiptFileRef, type InvoiceExpenseLine, type OrgInvoiceSettings } from "./invoiceDocument";
import { buildInvoicePackArchive, guessExtension, planReceiptFiles } from "./receiptExport";
import { fetchReceiptBlob } from "./receiptImages";

const BUCKET = "invoice-pdfs";

function clean(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** No clean invoice is issued until both customer delivery endpoints advertise support. */
export async function requirePackDelivery() {
  const [portal, email] = await Promise.all([
    supabase.functions.invoke("portal-evidence", { body: { action: "invoice-pack-capability" } }),
    supabase.functions.invoke("send-invoice-email", { body: { action: "invoice-pack-capability" } }),
  ]);
  if (portal.error || email.error || portal.data?.invoicePackVersion !== 1 || email.data?.invoicePackVersion !== 1) {
    throw new Error("Invoice pack delivery is not enabled on this environment. Contact an administrator before issuing.");
  }
}

/** Plain-language progress while a pack is built ("Building POD 2 of 5…"). */
export type DeliveryProgress = (message: string) => void;

type DeliveryOwner = InvoiceRecord & { org_id: string; job_id: string | null };
type PodJob = { id: string; org_id: string; client_id: string | null; status: string; external_job_number: string | null; vehicle_reg: string | null };

/** "PODs/POD_AB12_CDE_<job id>.pdf" — the server assembler expects exactly this name. */
export function podEntryName(job: { id: string; vehicle_reg: string | null }) {
  return "PODs/POD_" + clean(job.vehicle_reg || "UNKNOWN") + "_" + clean(job.id) + ".pdf";
}

/** The current draft and its recharged expenses, checked against the billed total. */
async function loadDeliveryDraft(record: InvoiceRecord) {
  // Read the current financial record and persisted associations, not stale UI JSON.
  const { data: row, error: ownerError } = await supabase.from("invoices")
    .select(INVOICE_LIST_COLUMNS + ", job_id").eq("id", record.id).single();
  const owner = row as unknown as DeliveryOwner | null;
  if (ownerError || !owner || owner.status !== "draft" || (record.org_id && owner.org_id !== record.org_id)) {
    throw new Error("Invoice is no longer an accessible draft.");
  }
  const lines = await fetchInvoiceExpenseLines(owner.id);
  if (Number(owner.expenses_total ?? 0) > 0 &&
      Math.round(lines.reduce((sum, line) => sum + line.amount_charged, 0) * 100) !== Math.round(Number(owner.expenses_total) * 100)) {
    throw new Error("Invoice expense snapshot does not match the billed expenses. Review the invoice before issuing.");
  }
  return { owner, lines };
}

async function renderInvoicePdf(owner: DeliveryOwner, settings: OrgInvoiceSettings | null | undefined, lines: InvoiceExpenseLine[]) {
  const data = await buildInvoiceDocument(owner, { settings, withReceipts: false, expenseLines: lines });
  return generateInvoicePdf(data);
}

/** The jobs that need a POD in the pack (none for a credit note; aborted jobs have none). */
async function podJobsFor(owner: DeliveryOwner, invoiceId: string): Promise<PodJob[]> {
  const { data: items, error: itemError } = await supabase.from("invoice_items")
    .select("job_id").eq("invoice_id", invoiceId).eq("voided", false);
  if (itemError) throw new Error("Could not verify the jobs on this invoice: " + itemError.message);
  const ids = [...new Set([owner.job_id, ...(items ?? []).map(i => i.job_id)].filter((id): id is string => !!id))];
  if (owner.document_type === "credit_note" || !ids.length) return [];
  const { data: jobs, error } = await supabase.from("jobs")
    .select("id, org_id, client_id, status, external_job_number, vehicle_reg").in("id", ids);
  if (error || jobs?.length !== ids.length) throw new Error("Could not verify all invoice jobs.");
  const podJobs: PodJob[] = [];
  for (const job of (jobs ?? []) as PodJob[]) {
    if (job.org_id !== owner.org_id || (owner.client_id && job.client_id !== owner.client_id)) {
      throw new Error("Invoice job ownership mismatch.");
    }
    if (job.status === "aborted") continue; // no completed delivery for an abort
    if (job.status !== "completed" && job.status !== "closed") throw new Error("POD unavailable for " + displayJobNumber(job.external_job_number));
    podJobs.push(job);
  }
  return podJobs;
}

/** Render one job's POD after re-checking its delivery evidence. */
async function renderPod(job: PodJob): Promise<Blob> {
  const { getJobWithRelations } = await import("@/lib/api");
  const { generatePodPdf } = await import("@/lib/podPdf");
  const full = await getJobWithRelations(job.id);
  if (full.status !== job.status || !full.inspections.some(i => i.type === "pickup") || !full.inspections.some(i => i.type === "delivery")) {
    throw new Error("Delivery evidence is incomplete for " + displayJobNumber(job.external_job_number));
  }
  const pod = await generatePodPdf(full);
  if (!pod.size) throw new Error("POD could not be rendered for " + job.id);
  return pod;
}

const podLabel = (job: PodJob) => job.vehicle_reg || job.external_job_number || "job";

/** Build a single financial PDF and its exact ZIP before writing anything. */
export async function buildCompleteInvoiceDelivery(record: InvoiceRecord, settings?: OrgInvoiceSettings | null, onProgress?: DeliveryProgress) {
  const { owner, lines } = await loadDeliveryDraft(record);
  onProgress?.("Rendering the invoice…");
  const pdf = await renderInvoicePdf(owner, settings, lines);
  const pack = await buildInvoicePackArchive(
    owner,
    settings,
    onProgress ? (done, total) => onProgress(`Collecting receipts (${done} of ${total})…`) : undefined,
    { pdf, lines },
  );
  if (pack.failed.length) throw new Error("Invoice pack incomplete: " + pack.failed.join(", "));
  const { zip } = pack;
  const podJobs = await podJobsFor(owner, record.id);
  for (const [index, job] of podJobs.entries()) {
    onProgress?.(`Building POD ${index + 1} of ${podJobs.length} (${podLabel(job)})…`);
    zip.file(podEntryName(job), await renderPod(job));
  }
  onProgress?.("Packaging…");
  return { pdf, blob: await zip.generateAsync({ type: "blob" }), succeeded: pack.succeeded, failed: [], fileName: invoicePdfFileName(owner.invoice_number).replace(/\.pdf$/, ".zip"), owner };
}

/**
 * True when this environment's assemble-invoice-pack function is deployed. Until it
 * is (or if the probe fails) the pack is built and uploaded from the browser as before.
 */
export async function serverPackAssemblyAvailable(): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("assemble-invoice-pack", { body: { action: "capability" } });
    return !error && data?.invoicePackAssemblyVersion === 1;
  } catch {
    return false;
  }
}

/** Uploads run one at a time in the background while the next POD renders. */
function uploadQueue() {
  let chain: Promise<void> = Promise.resolve();
  let failure: Error | null = null;
  return {
    add(task: () => Promise<void>) {
      chain = chain.then(async () => {
        if (failure) return;
        try {
          await task();
        } catch (e) {
          failure = e instanceof Error ? e : new Error(String(e));
        }
      });
    },
    async done() {
      await chain;
      if (failure) throw failure;
    },
  };
}

type ReceiptManifestEntry = { kind: "stored"; stem: string; ref: string } | { kind: "staged"; file: string };

/**
 * Server-assembled pack: the browser renders the invoice PDF and PODs and uploads each
 * as soon as it is ready; receipts already in storage never leave the server. The
 * assemble-invoice-pack function then zips everything beside the PDF. Returns the PDF path.
 */
async function prepareWithServerAssembly(
  record: InvoiceRecord,
  orgId: string,
  currentPdfUrl: string | null,
  settings?: OrgInvoiceSettings | null,
  onProgress?: DeliveryProgress,
) {
  const { owner, lines } = await loadDeliveryDraft(record);
  if (owner.pdf_url !== currentPdfUrl) throw new Error("Invoice was prepared on another device. Refresh and retry.");
  if (owner.org_id !== orgId) throw new Error("Invoice organisation mismatch.");

  const folderId = crypto.randomUUID();
  const folder = `${orgId}/pack-v1-${record.id}/${folderId}`;
  const pdfFileName = invoicePdfFileName(owner.invoice_number);
  const bucket = supabase.storage.from(BUCKET);
  const uploads = uploadQueue();
  const upload = (path: string, blob: Blob, contentType: string, what: string) => uploads.add(async () => {
    const { error } = await bucket.upload(path, blob, { contentType, upsert: false });
    if (error) throw new Error(`Could not store ${what}: ${error.message}`);
  });

  // Receipts in Supabase storage are read by the server; any other receipt is staged.
  const plan = planReceiptFiles(owner, lines);
  const missing = plan.flatMap((item) => (item.kind === "missing" ? [`${item.ref} (no receipt on file)`] : []));
  if (missing.length) throw new Error("Invoice pack incomplete: " + missing.join(", "));
  const manifest: ReceiptManifestEntry[] = [];
  for (const item of plan) {
    if (item.kind !== "file") continue;
    if (item.file.backend === "supabase" && item.file.backend_ref) {
      manifest.push({ kind: "stored", stem: item.stem, ref: item.file.backend_ref });
      continue;
    }
    const blob = await fetchReceiptBlob(item.file);
    if (!blob?.size) throw new Error(`Invoice pack incomplete: ${receiptFileRef(item.line.ref, item.index)} (download failed)`);
    const file = item.stem + guessExtension(item.file.url, blob.type);
    upload(`${folder}/staging/receipts/${file}`, blob, blob.type || "application/octet-stream", "a receipt");
    manifest.push({ kind: "staged", file });
  }

  onProgress?.("Rendering the invoice…");
  upload(`${folder}/${pdfFileName}`, await renderInvoicePdf(owner, settings, lines), "application/pdf", "the invoice PDF");

  const podJobs = await podJobsFor(owner, record.id);
  for (const [index, job] of podJobs.entries()) {
    onProgress?.(`Building POD ${index + 1} of ${podJobs.length} (${podLabel(job)})…`);
    upload(`${folder}/staging/${podEntryName(job)}`, await renderPod(job), "application/pdf", "a POD");
  }

  onProgress?.("Finishing uploads…");
  await uploads.done();
  onProgress?.("Assembling the pack…");
  const { data, error } = await supabase.functions.invoke("assemble-invoice-pack", {
    body: { invoiceId: record.id, folderId, pdfFileName, receipts: manifest },
  });
  if (error || !data?.ok) {
    const code = typeof data?.error === "string" ? data.error : error?.message ?? "unknown error";
    throw new Error("Could not assemble the invoice pack: " + code);
  }
  return `${folder}/${pdfFileName}`;
}

/** Publish the prepared PDF path only if the draft has not changed since it was read. */
async function publishPdfPath(recordId: string, previousPdfUrl: string | null, pdfPath: string) {
  let update = supabase.from("invoices").update({ pdf_url: pdfPath }).eq("id", recordId).eq("status", "draft");
  update = previousPdfUrl ? update.eq("pdf_url", previousPdfUrl) : update.is("pdf_url", null);
  const { data, error } = await update.select("id");
  if (error || data?.length !== 1) throw new Error("Invoice changed during preparation. Refresh and retry.");
}

/** Freeze the pack before publishing its PDF path. Uploads never overwrite issued bytes. */
export async function prepareInvoiceDelivery(record: InvoiceRecord, orgId: string, settings?: OrgInvoiceSettings | null, onProgress?: DeliveryProgress) {
  if (record.status !== "draft") throw new Error("Only a draft can be prepared.");
  await requirePackDelivery();
  // A successful preparation is reused on retry, so another device cannot
  // overwrite the bytes while the first email is in flight.
  const { data: current, error: currentErr } = await supabase.from("invoices")
    .select("id, org_id, status, pdf_url").eq("id", record.id).single();
  if (currentErr || !current || current.status !== "draft" || current.org_id !== orgId) throw new Error("Invoice is no longer an accessible draft.");
  const existingPack = issuedPackPath(current.pdf_url, record.id);
  if (existingPack && current.pdf_url) {
    if (!current.pdf_url.startsWith(`${orgId}/`)) throw new Error("Invoice organisation mismatch.");
    const bucket = supabase.storage.from(BUCKET);
    const verify = async (path: string) => {
      // Existing private, immutable paths were only published after both uploads
      // completed. Check accessible non-empty objects without downloading the bytes.
      const info = await bucket.info(path);
      if (!info.error && typeof info.data?.size === "number") return info.data.size > 0;
      // Compatibility fallback for older storage responses with no usable size.
      const download = await bucket.download(path);
      return !download.error && !!download.data?.size;
    };
    const [pdfOk, packOk] = await Promise.all([verify(current.pdf_url), verify(existingPack)]);
    if (!pdfOk || !packOk) throw new Error("Previously prepared pack is unavailable; contact an administrator.");
    return current.pdf_url;
  }
  if (await serverPackAssemblyAvailable()) {
    const pdfPath = await prepareWithServerAssembly(record, orgId, current.pdf_url, settings, onProgress);
    await publishPdfPath(record.id, current.pdf_url, pdfPath);
    return pdfPath;
  }
  const prepared = await buildCompleteInvoiceDelivery(record, settings, onProgress);
  if (prepared.owner.pdf_url !== current.pdf_url) throw new Error("Invoice was prepared on another device. Refresh and retry.");
  if (prepared.owner.org_id !== orgId) throw new Error("Invoice organisation mismatch.");
  const pdfPath = `${orgId}/pack-v1-${record.id}/${crypto.randomUUID()}/${invoicePdfFileName(prepared.owner.invoice_number)}`;
  const zipPath = pdfPath.replace(/\.pdf$/, ".zip");
  const bucket = supabase.storage.from(BUCKET);
  onProgress?.("Uploading the pack…");
  const zipUpload = await bucket.upload(zipPath, prepared.blob, { contentType: "application/zip", upsert: false });
  if (zipUpload.error) throw new Error("Could not store invoice pack: " + zipUpload.error.message);
  const pdfUpload = await bucket.upload(pdfPath, prepared.pdf, { contentType: "application/pdf", upsert: false });
  if (pdfUpload.error) throw new Error("Could not store invoice PDF: " + pdfUpload.error.message);
  await publishPdfPath(record.id, prepared.owner.pdf_url, pdfPath);
  return pdfPath;
}

export async function markPreparedInvoiceSent(
  record: InvoiceRecord,
  orgId: string,
  settings?: OrgInvoiceSettings | null,
  prepare: (record: InvoiceRecord, orgId: string, settings?: OrgInvoiceSettings | null) => Promise<string> = prepareInvoiceDelivery,
) {
  const path = await prepare(record, orgId, settings);
  const { data, error } = await supabase.from("invoices")
    .update({ status: "sent", sent_at: new Date().toISOString() })
    .eq("id", record.id).eq("status", "draft").eq("pdf_url", path).select("id");
  if (error || data?.length !== 1) throw new Error("Invoice changed before issue. Refresh and retry.");
}

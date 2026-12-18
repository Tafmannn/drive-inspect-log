// Assemble a draft invoice's delivery pack on the server.
//
// The browser renders the invoice PDF and the job PODs (it has the layout code)
// and uploads them into the pack folder while it works. This function adds the
// recharged receipts straight from storage, zips everything and stores the ZIP
// next to the PDF. Receipts no longer travel down to the phone and back up, and
// the phone never uploads one large file at the end.
//
// Body: { invoiceId, folderId, pdfFileName, receipts: ReceiptManifestEntry[] }
//   or  { action: "capability" }
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { authenticateCaller, corsHeaders, inactiveAccountError, jsonRes } from "../_shared/auth.ts";
import {
  guessExtension,
  looksLikePdf,
  PACK_BUCKET,
  packFolder,
  PDF_NAME_RE,
  planPods,
  planReceipts,
  RECEIPT_BUCKET,
  UUID_RE,
} from "../_shared/invoicePackAssembly.ts";
import { buildStoredZip, type ZipEntry } from "../_shared/storeZip.ts";

const MAX_PACK_BYTES = 200 * 1024 * 1024;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = await authenticateCaller(req);
    if ("error" in auth) return auth.error;
    const { caller, admin } = auth;
    const inactive = inactiveAccountError(caller.accountStatus);
    if (inactive || (!caller.isAdmin && !caller.isSuperAdmin)) return jsonRes({ error: "FORBIDDEN" }, 403);

    const body = await req.json().catch(() => null);
    if (body?.action === "capability") return jsonRes({ invoicePackAssemblyVersion: 1 });

    const invoiceId = typeof body?.invoiceId === "string" ? body.invoiceId : "";
    const folderId = typeof body?.folderId === "string" ? body.folderId : "";
    const pdfFileName = typeof body?.pdfFileName === "string" ? body.pdfFileName : "";
    if (!UUID_RE.test(invoiceId) || !UUID_RE.test(folderId) || !PDF_NAME_RE.test(pdfFileName)) {
      return jsonRes({ error: "INVALID_REQUEST" }, 400);
    }

    const { data: invoice } = await admin.from("invoices")
      .select("id, org_id, client_id, status, document_type, job_id")
      .eq("id", invoiceId).maybeSingle();
    if (!invoice || (!caller.isSuperAdmin && invoice.org_id !== caller.orgId)) return jsonRes({ error: "FORBIDDEN" }, 403);
    if (invoice.status !== "draft") return jsonRes({ error: "INVOICE_NOT_DRAFT" }, 409);

    // ─── What belongs in the pack, from the database alone.
    const { data: lines, error: linesErr } = await admin.from("invoice_expenses")
      .select("id, expense_id").eq("invoice_id", invoiceId).order("sort_order", { ascending: true });
    if (linesErr) throw linesErr;
    const expenseIds = (lines ?? []).map((l) => l.expense_id).filter((id): id is string => !!id);
    const { data: receiptRows, error: receiptErr } = expenseIds.length
      ? await admin.from("expense_receipts").select("expense_id, url, backend, backend_ref")
        .in("expense_id", expenseIds).order("created_at", { ascending: true })
      : { data: [], error: null };
    if (receiptErr) throw receiptErr;
    const receiptPlan = planReceipts(body?.receipts, lines ?? [], receiptRows ?? []);
    if (!receiptPlan.ok) return jsonRes({ error: receiptPlan.error }, 409);

    const { data: items, error: itemsErr } = await admin.from("invoice_items")
      .select("job_id").eq("invoice_id", invoiceId).eq("voided", false);
    if (itemsErr) throw itemsErr;
    const jobIds = [...new Set([invoice.job_id, ...(items ?? []).map((i) => i.job_id)].filter((id): id is string => !!id))];
    const { data: jobs, error: jobsErr } = jobIds.length && invoice.document_type !== "credit_note"
      ? await admin.from("jobs").select("id, org_id, client_id, status, vehicle_reg").in("id", jobIds)
      : { data: [], error: null };
    if (jobsErr) throw jobsErr;
    const podPlan = planPods(invoice, (items ?? []).map((i) => i.job_id), jobs ?? []);
    if (!podPlan.ok) return jsonRes({ error: podPlan.error }, 409);

    // ─── Read every file. Anything missing or empty stops the pack.
    const folder = packFolder(invoice.org_id, invoiceId, folderId);
    const packs = admin.storage.from(PACK_BUCKET);
    const read = async (bucket: string, path: string): Promise<Blob | null> => {
      const { data, error } = await admin.storage.from(bucket).download(path);
      return error || !data || data.size === 0 ? null : data;
    };
    const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

    const receiptEntries: ZipEntry[] = [];
    const staged: string[] = [];
    for (const r of receiptPlan.receipts) {
      if (r.kind === "stored") {
        const blob = await read(RECEIPT_BUCKET, r.ref);
        if (!blob) return jsonRes({ error: "RECEIPT_UNAVAILABLE", receipt: r.stem }, 409);
        receiptEntries.push({ name: `receipts/${r.stem}${guessExtension(r.url, blob.type)}`, data: await bytes(blob) });
      } else {
        const path = `${folder}/staging/receipts/${r.file}`;
        const blob = await read(PACK_BUCKET, path);
        if (!blob) return jsonRes({ error: "RECEIPT_UNAVAILABLE", receipt: r.file }, 409);
        receiptEntries.push({ name: `receipts/${r.file}`, data: await bytes(blob) });
        staged.push(path);
      }
    }

    const pdfBlob = await read(PACK_BUCKET, `${folder}/${pdfFileName}`);
    const pdf = pdfBlob ? await bytes(pdfBlob) : null;
    if (!pdf || !looksLikePdf(pdf)) return jsonRes({ error: "INVOICE_PDF_UNAVAILABLE" }, 409);

    const podEntries: ZipEntry[] = [];
    for (const name of podPlan.names) {
      const path = `${folder}/staging/${name}`;
      const blob = await read(PACK_BUCKET, path);
      const data = blob ? await bytes(blob) : null;
      if (!data || !looksLikePdf(data)) return jsonRes({ error: "POD_UNAVAILABLE", pod: name }, 409);
      podEntries.push({ name, data });
      staged.push(path);
    }

    // Same layout as the browser builder: receipts, the invoice, then PODs.
    const entries: ZipEntry[] = [
      ...(receiptEntries.length ? [{ name: "receipts/" }] : []),
      ...receiptEntries,
      { name: pdfFileName, data: pdf },
      ...(podEntries.length ? [{ name: "PODs/" }] : []),
      ...podEntries,
    ];
    const total = entries.reduce((n, e) => n + (e.data?.length ?? 0), 0);
    if (total > MAX_PACK_BYTES) return jsonRes({ error: "PACK_TOO_LARGE" }, 413);
    const zip = buildStoredZip(entries);

    const zipPath = `${folder}/${pdfFileName.replace(/\.pdf$/, ".zip")}`;
    const { error: uploadErr } = await packs.upload(zipPath, zip, { contentType: "application/zip", upsert: false });
    if (uploadErr) {
      // A retry of the same folder must not overwrite issued bytes; an existing ZIP is a conflict.
      return jsonRes({ error: "PACK_STORE_FAILED", detail: uploadErr.message }, 409);
    }

    // The staged copies are now inside the ZIP. Removing them is best effort.
    if (staged.length) {
      const { error: removeErr } = await packs.remove(staged);
      if (removeErr) console.warn("assemble-invoice-pack: staging cleanup failed", removeErr.message);
    }

    return jsonRes({ ok: true, zipPath, files: entries.filter((e) => !e.name.endsWith("/")).length, bytes: zip.length });
  } catch (error) {
    console.error("assemble-invoice-pack failed", error instanceof Error ? error.message : error);
    return jsonRes({ error: "PACK_ASSEMBLY_FAILED" }, 500);
  }
});

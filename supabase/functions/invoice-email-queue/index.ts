import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authenticateCaller, corsHeaders, jsonRes, inactiveAccountError } from "../_shared/auth.ts";
import { callerAuthzFromProfile } from "../_shared/profileAuthz.ts";
import { pickAppOrigin } from "../_shared/appOrigin.ts";
import { resolveLightEmailLogoUrl } from "../_shared/podEmail.ts";
import { invoiceEmailSubject, renderInvoiceEmailHtml, renderInvoiceEmailText } from "../_shared/invoiceEmail.ts";
import { emailDeliveryGate } from "../_shared/deliveryGuard.ts";
import { resolveReplyTo, senderFor } from "../_shared/emailSender.ts";
import { invoiceEmailIdempotencyKey } from "../_shared/invoiceDelivery.ts";
import { readQueueRequest, queueRecipients, queuePackPath, queueProviderOutcome, queueDispatchEnabled } from "../_shared/invoiceEmailQueue.ts";

const publicColumns = "id,invoice_id,status,recipient,error_code,created_at,updated_at";
type QueueRow = {
  id: string; invoice_id: string; org_id: string; requested_by: string; attempt_id: string;
  recipient: string; cc: string[]; bcc: string[]; status: string; pdf_path: string;
  attempts: number; lease_token: string; lease_expires_at: string; provider_payload: Record<string, unknown> | null;
};
function safeRow(row: Record<string, unknown>) {
  return Object.fromEntries(publicColumns.split(",").map(key => [key, row[key]]));
}
function enabled() {
  return queueDispatchEnabled(Deno.env.get("INVOICE_BACKGROUND_EMAIL_ENABLED"), Deno.env.get("INVOICE_EMAIL_WORKER_SECRET"));
}
async function validSecret(input: string | null, expected: string | undefined) {
  if (!input || !expected) return false;
  const hash = (v: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  const [a,b] = await Promise.all([hash(input), hash(expected)]);
  return new Uint8Array(a).reduce((n, v, i) => n | (v ^ new Uint8Array(b)[i]), 0) === 0;
}

function stagingReadiness(workerSecretMatches: boolean) {
  const configured = Deno.env.get("STAGING_EMAIL_ALLOWLIST") || "";
  const entries = configured.split(",").map(value => value.trim()).filter(Boolean);
  return {
    worker_secret_matches: workerSecretMatches,
    worker_secret_configured: (Deno.env.get("INVOICE_EMAIL_WORKER_SECRET")?.length ?? 0) >= 32,
    queue_enabled: enabled(),
    provider_key_present: !!Deno.env.get("RESEND_API_KEY")?.trim(),
    invoice_sender_configured: !!senderFor("invoice"),
    pod_sender_configured: !!senderFor("pod"),
    invite_sender_configured: !!senderFor("auth"),
    allowlist_explicit: entries.length > 0,
    allowlist_mailboxes_only: entries.length > 0 && entries.every(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)),
  };
}

async function dispatch(admin: SupabaseClient, q: QueueRow) {
  const priorPossibleSend = !!q.provider_payload;
  let payload = q.provider_payload;
  const finish = async (status: string, error: string | null = null, providerId: string | null = null) => {
    const result = await admin.rpc("finish_invoice_email", {
      p_id: q.id, p_lease: q.lease_token, p_status: status, p_provider_id: providerId, p_error: error,
    });
    if (result.error || result.data !== true) throw new Error("QUEUE_FINALIZATION_FAILED");
  };
  const stop = (code: string) => finish(priorPossibleSend ? "review_required" : "failed", code);
  try {
    const { data: profile, error: profileError } = await admin.from("user_profiles")
      .select("role,org_id,account_status").eq("auth_user_id", q.requested_by).maybeSingle();
    if (profileError) throw new Error("PROFILE_LOOKUP_FAILED");
    const actor = callerAuthzFromProfile(profile);
    if (!actor.isAdmin || inactiveAccountError(actor.accountStatus) ||
        (!actor.isSuperAdmin && actor.orgId !== q.org_id)) return await stop("REQUESTER_NOT_AUTHORISED");
    for (const recipient of [q.recipient, ...q.cc, ...q.bcc]) {
      if (!emailDeliveryGate(recipient).send) return await stop("EMAIL_SUPPRESSED");
    }
    const { data: invoice, error: invoiceError } = await admin.from("invoices")
      .select("org_id,invoice_number,client_name,total,issue_date,due_date,created_at,pdf_url,document_type,status,self_billed")
      .eq("id", q.invoice_id).eq("org_id", q.org_id).maybeSingle();
    if (invoiceError) throw new Error("INVOICE_LOOKUP_FAILED");
    const zipPath = queuePackPath(q.pdf_path, q.org_id, q.invoice_id);
    if (!invoice || invoice.pdf_url !== q.pdf_path || !zipPath || invoice.self_billed ||
        invoice.document_type !== "invoice" || !["draft","sent","paid"].includes(invoice.status)) {
      return await stop("INVOICE_CHANGED");
    }
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey || !senderFor("invoice")) return await stop("SENDER_NOT_CONFIGURED");
    if (!payload) {
      const bucket = admin.storage.from("invoice-pdfs");
      const [pdf, zip, org] = await Promise.all([
        bucket.createSignedUrl(q.pdf_path, 60 * 60 * 24 * 30, { download: true }),
        bucket.createSignedUrl(zipPath, 60 * 60 * 24 * 30, { download: true }),
        admin.from("organisations").select("name, branding_name, logo_url, primary_colour, main_contact_email").eq("id", q.org_id).maybeSingle(),
      ]);
      // Storage signing failures are retryable (and no provider call was made).
      if (pdf.error || zip.error || org.error || !pdf.data?.signedUrl || !zip.data?.signedUrl) {
        return await finish("retry_wait", "PACK_UNAVAILABLE");
      }
      const operatorName = (org.data?.branding_name || org.data?.name || "").trim();
      if (!operatorName) return await finish("retry_wait", "ORGANISATION_UNAVAILABLE");
      const operator = { name: operatorName, primaryColour: org.data?.primary_colour, contactEmail: org.data?.main_contact_email };
      const content = {
        operator,
        logoUrl: resolveLightEmailLogoUrl(operatorName, org.data?.logo_url, pickAppOrigin(Deno.env.get("APP_URL"), Deno.env.get("APP_ALLOWED_ORIGINS"), null)),
        invoiceNumber: String(invoice.invoice_number ?? ""),
        documentType: invoice.document_type,
        clientName: String(invoice.client_name ?? ""),
        total: invoice.total != null ? Number(invoice.total) : null,
        issueDate: String(invoice.issue_date ?? invoice.created_at ?? "").slice(0,10),
        dueDate: invoice.due_date ? String(invoice.due_date).slice(0,10) : null,
        downloadHref: pdf.data.signedUrl.replace(/&/g,"&amp;").replace(/"/g,"&quot;"),
        packHref: zip.data.signedUrl.replace(/&/g,"&amp;").replace(/"/g,"&quot;"),
      };
      const replyTo = resolveReplyTo([org.data?.main_contact_email]);
      payload = {
        from: senderFor("invoice"), to: [q.recipient],
        ...(q.cc.length ? { cc: q.cc } : {}), ...(q.bcc.length ? { bcc: q.bcc } : {}),
        subject: invoiceEmailSubject(content.invoiceNumber, content.documentType, operator),
        html: renderInvoiceEmailHtml(content), text: renderInvoiceEmailText(content),
        ...(replyTo ? { reply_to: replyTo } : {}),
      };
      // Persist the EXACT request before attempting Resend. JSONB may reorder
      // keys, so use the returned canonical value on the first attempt too.
      const saved = await admin.from("invoice_email_outbox").update({ provider_payload: payload })
        .eq("id",q.id).eq("lease_token",q.lease_token).eq("status","sending")
        .gt("lease_expires_at",new Date().toISOString()).select("provider_payload").maybeSingle();
      if (saved.error || !saved.data?.provider_payload) throw new Error("LEASE_LOST");
      payload = saved.data.provider_payload;
    }
    // Do not start a provider call near lease expiry; reclaim safely instead.
    if (Date.parse(q.lease_expires_at) - Date.now() < 35_000) {
      return await finish("retry_wait", "LEASE_NEAR_EXPIRY");
    }
    const key = invoiceEmailIdempotencyKey(q.invoice_id,q.attempt_id);
    if (!key) return await stop("INVALID_ATTEMPT");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(25_000),
    });
    const result = await response.json().catch(() => ({}));
    const state = queueProviderOutcome(response.status,result?.id,priorPossibleSend);
    await finish(state,state === "accepted" ? null : "PROVIDER_" + response.status,
      state === "accepted" ? result.id : null);
  } catch {
    // Includes ambiguous network failure and DB failure after provider
    // acceptance. The persisted payload + key are replayed, never regenerated.
    // If finalization itself is unavailable, the lease expires for reclaim.
    await finish("retry_wait","DISPATCH_INTERRUPTED").catch(() => undefined);
  }
}
async function drain(admin: SupabaseClient, org: string | null, id: string | null) {
  // Bounded work per request; cron independently reclaims expired leases.
  const { data, error } = await admin.rpc("claim_invoice_email",{ p_org: org, p_id: id });
  if (error) throw new Error("QUEUE_CLAIM_FAILED");
  const job = (Array.isArray(data) ? data[0] : data) as QueueRow | null;
  if (!job?.id) return false;
  await dispatch(admin,job);
  return true;
}
function kick(admin: SupabaseClient, org: string, id: string) {
  // Supabase Edge Runtime can keep work alive beyond the response. Cron is
  // required as the durable fallback; the user never waits on this promise.
  const runtime = (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(drain(admin,org,id).catch(() => undefined));
}

serve(async req => {
  if (req.method === "OPTIONS") return new Response(null,{ headers: corsHeaders });
  if (req.method !== "POST") return jsonRes({ error: "METHOD_NOT_ALLOWED" },405);
  try {
    const body = await readQueueRequest(req);
    if (!body) return jsonRes({ error: "INVALID_REQUEST" },400);
    // Private, read-only staging readiness probe: never returns secret values,
    // performs provider requests, or claims a queue row.
    if (body?.action === "health") {
      const guard = emailDeliveryGate("fixture@axentra-staging.test");
      if (guard.environment !== "staging" ||
          !await validSecret(req.headers.get("x-invoice-worker-secret"),Deno.env.get("INVOICE_EMAIL_WORKER_SECRET"))) {
        return jsonRes({ error: "FORBIDDEN" },403);
      }
      return jsonRes(stagingReadiness(true));
    }
    if (body?.action === "drain") {
      if (!enabled() || !await validSecret(req.headers.get("x-invoice-worker-secret"),Deno.env.get("INVOICE_EMAIL_WORKER_SECRET"))) {
        return jsonRes({ error: "FORBIDDEN" },403);
      }
      const admin = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return jsonRes({ processed: await drain(admin,null,null) });
    }
    const auth = await authenticateCaller(req);
    if ("error" in auth) return auth.error;
    const { caller, admin } = auth;
    if (!caller.isAdmin || inactiveAccountError(caller.accountStatus)) return jsonRes({ error: "FORBIDDEN" },403);
    // Only the known synthetic staging admin can inspect configuration flags.
    // This is not a worker authentication fallback and cannot dispatch.
    if (body?.action === "configuration_health") {
      if (caller.id !== "5f000000-0000-4000-8000-0000000000a1" ||
          emailDeliveryGate("fixture@axentra-staging.test").environment !== "staging") {
        return jsonRes({ error: "FORBIDDEN" },403);
      }
      const matches = await validSecret(req.headers.get("x-invoice-worker-secret"),Deno.env.get("INVOICE_EMAIL_WORKER_SECRET"));
      return jsonRes(stagingReadiness(matches));
    }
    if (body?.action === "capability") {
      if (!enabled()) return jsonRes({ version: 0 });
      const { error } = await admin.from("invoice_email_outbox").select("id").limit(1);
      // A configuration mismatch must fail closed, not silently send directly.
      return error ? jsonRes({ error: "QUEUE_NOT_READY" },503) : jsonRes({ version: 1 });
    }
    if (typeof body.orgId !== "string" || (!caller.isSuperAdmin && body.orgId !== caller.orgId)) {
      return jsonRes({ error: "FORBIDDEN" },403);
    }
    const org = body.orgId;
    if (body.action === "list") {
      const { data,error } = await admin.from("invoice_email_outbox").select(publicColumns)
        .eq("org_id",org).order("created_at",{ ascending:false }).limit(200);
      return error ? jsonRes({ error: "QUEUE_LOOKUP_FAILED" },503) : jsonRes({ requests:data ?? [] });
    }
    if (body.action === "kick" || body.action === "cancel") {
      if (typeof body.id !== "string") return jsonRes({ error: "INVALID_REQUEST" },400);
      if (body.action === "kick") { if (!enabled()) return jsonRes({ error: "QUEUE_DISABLED" },503); kick(admin,org,body.id); return jsonRes({ queued:true }); }
      const { data,error } = await admin.rpc("cancel_queued_invoice_email",{ p_id:body.id,p_org:org });
      return error || data !== true ? jsonRes({ error: "ALREADY_DISPATCHING_OR_UNAVAILABLE" },409) : jsonRes({ cancelled:true });
    }
    if (body.action !== "enqueue") return jsonRes({ error: "INVALID_ACTION" },400);
    if (!enabled()) return jsonRes({ error: "QUEUE_DISABLED" },503);
    const recipients = queueRecipients(body);
    if (!recipients || typeof body.invoiceId !== "string" || !invoiceEmailIdempotencyKey(body.invoiceId,body.attemptId)) {
      return jsonRes({ error: "INVALID_REQUEST" },400);
    }
    for (const r of [recipients.to,...recipients.cc,...recipients.bcc]) {
      if (!emailDeliveryGate(r).send) return jsonRes({ error: "EMAIL_SUPPRESSED" },409);
    }
    const { data,error } = await admin.rpc("enqueue_invoice_email",{
      p_invoice:body.invoiceId,p_org:org,p_actor:caller.id,p_actor_email:caller.email || "unknown",
      p_attempt:body.attemptId,p_recipient:recipients.to,p_cc:recipients.cc,p_bcc:recipients.bcc,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row?.id) return jsonRes({ error: "QUEUE_REQUEST_REJECTED", detail: "Check for an existing request or changed invoice." },409);
    if (["queued","awaiting_pack"].includes(row.status)) kick(admin,org,row.id);
    return jsonRes({ request:safeRow(row) },202);
  } catch {
    return jsonRes({ error: "INVOICE_QUEUE_UNAVAILABLE" },503);
  }
});

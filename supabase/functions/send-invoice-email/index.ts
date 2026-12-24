import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { authenticateCaller, corsHeaders, inactiveAccountError } from "../_shared/auth.ts";
import { pickAppOrigin } from "../_shared/appOrigin.ts";
import { resolveLightEmailLogoUrl } from "../_shared/podEmail.ts";
import { invoiceEmailSubject, renderInvoiceEmailHtml, renderInvoiceEmailText } from "../_shared/invoiceEmail.ts";
import { emailDeliveryGate } from "../_shared/deliveryGuard.ts";
import { resolveReplyTo, senderFor, SENDER_NOT_CONFIGURED } from "../_shared/emailSender.ts";
import { queueDispatchEnabled } from "../_shared/invoiceEmailQueue.ts";
import { fetchResendLastEvent } from "../_shared/resendStatus.ts";
import { invoiceEmailIdempotencyKey, summariseDeliveries, type DeliveryRecord } from "../_shared/invoiceDelivery.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_COPY_RECIPIENTS = 10;

/**
 * Optional cc / bcc: absent, or an array of up to 10 valid addresses. Duplicates, the main
 * recipient, and (for bcc) anything already in cc are dropped. Returns null when invalid.
 */
function copyList(value: unknown, exclude: Set<string>): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_COPY_RECIPIENTS) return null;
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== "string") return null;
    const a = v.trim();
    if (!EMAIL_RE.test(a)) return null;
    const key = a.toLowerCase();
    if (exclude.has(key)) continue;
    exclude.add(key);
    out.push(a);
  }
  return out;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Only http(s) links belong in the "Download Invoice" button. Reject anything
// else (javascript:, data:, etc.) so a malformed/hostile downloadUrl can never
// become a live link, and attribute-escape it like every other interpolation.
function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return escapeHtml(url);
  } catch {
    return null;
  }
}


serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authResult = await authenticateCaller(req);
    if ("error" in authResult) return authResult.error;
    const { caller, admin } = authResult;

    // ─── Invoicing is an admin capability throughout the app (all invoice
    // screens are admin-routed and invoices RLS is admin-only for writes).
    // Requiring admin here is also what makes the free-recipient rule below
    // safe: unlike send-pod-email, whose callers include drivers and which
    // therefore pins recipients to on-file contacts, this function trusts
    // the org's admins to direct their own invoices — the confirm dialog in
    // the UI is the safeguard against typos.
    // Only active accounts: pending (not yet activated) and suspended are refused.
    const inactive = inactiveAccountError(caller.accountStatus);
    if (inactive || (!caller.isAdmin && !caller.isSuperAdmin)) {
      return new Response(
        JSON.stringify({ error: inactive ?? "FORBIDDEN" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json();
    if (body?.action === "invoice-pack-capability") {
      return new Response(JSON.stringify({ invoicePackVersion: 1 }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    if (!RESEND_API_KEY) {
      return new Response(
        JSON.stringify({ error: "RESEND_API_KEY not configured" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── Read-only delivery lookup. Reports what Resend knows about this
    // invoice's recorded sends (accepted ≠ delivered). It never touches the
    // invoice's financial status.
    if (body?.action === "delivery-status") {
      const invoiceId = typeof body.invoiceId === "string" ? body.invoiceId : "";
      const { data: inv } = invoiceId
        ? await admin.from("invoices").select("org_id").eq("id", invoiceId).maybeSingle()
        : { data: null };
      if (!inv || (!caller.isSuperAdmin && inv.org_id !== caller.orgId)) {
        return new Response(JSON.stringify({ error: "FORBIDDEN" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      const { data: rows } = await admin
        .from("admin_audit_log")
        .select("created_at, after_state")
        .eq("action", "invoice_emailed")
        .eq("target_org_id", inv.org_id)
        .contains("after_state", { invoice_id: invoiceId })
        .order("created_at", { ascending: false })
        .limit(5);
      const records: DeliveryRecord[] = [];
      for (const row of rows ?? []) {
        const s = (row.after_state ?? {}) as Record<string, unknown>;
        const providerId = typeof s.provider_id === "string" ? s.provider_id : null;
        const lastEvent = await fetchResendLastEvent(RESEND_API_KEY, providerId);
        records.push({
          sentAt: String(row.created_at ?? ""),
          recipient: typeof s.recipient === "string" ? s.recipient : "",
          providerId,
          lastEvent,
        });
      }
      return new Response(JSON.stringify({ deliveries: summariseDeliveries(records) }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Never fall back to Resend's sandbox sender: an unset/invalid sender fails closed.
    const fromAddress = senderFor("invoice");
    if (!fromAddress) {
      return new Response(
        JSON.stringify({ error: SENDER_NOT_CONFIGURED }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { to, invoiceId, downloadUrl } = body ?? {};

    if (!to || typeof to !== "string" || !EMAIL_RE.test(to)) {
      return new Response(
        JSON.stringify({ error: "Valid recipient 'to' email is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const seen = new Set<string>([to.trim().toLowerCase()]);
    const cc = copyList(body?.cc, seen);
    const bcc = copyList(body?.bcc, seen);
    if (!cc || !bcc) {
      return new Response(
        JSON.stringify({ error: `cc and bcc must each be up to ${MAX_COPY_RECIPIENTS} valid email addresses` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!invoiceId || typeof invoiceId !== "string") {
      return new Response(
        JSON.stringify({ error: "invoiceId is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    let downloadHref = typeof downloadUrl === "string" ? safeHref(downloadUrl) : null;
    if (!downloadHref) {
      return new Response(
        JSON.stringify({ error: "A valid http(s) downloadUrl is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── The invoice itself is the authority for what gets sent: number,
    // client, totals all come from the stored row, never from the request —
    // a caller can't spoof another org's invoice or inflate the figures in
    // the email. Org ownership is enforced the same way as send-pod-email.
    const { data: invoice } = await admin
      .from("invoices")
      .select("org_id, invoice_number, client_name, total, issue_date, due_date, created_at, pdf_url, document_type, status")
      .eq("id", invoiceId)
      .maybeSingle();

    if (!invoice || (!caller.isSuperAdmin && invoice.org_id !== caller.orgId)) {
      return new Response(
        JSON.stringify({ error: "FORBIDDEN" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Once the queue is enabled, older clients must refresh rather than race
    // a durable send with an independent provider request. Legacy documents
    // and credit notes retain their original (synchronous) path.
    if (queueDispatchEnabled(Deno.env.get("INVOICE_BACKGROUND_EMAIL_ENABLED"), Deno.env.get("INVOICE_EMAIL_WORKER_SECRET")) &&
        invoice.document_type === "invoice" &&
        (invoice.status === "draft" || invoice.pdf_url?.includes("/pack-v1-"))) {
      return new Response(JSON.stringify({ error: "BACKGROUND_EMAIL_REQUIRED" }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // The kill switch pauses processing; it must not permit a second send
    // for an already-persisted intent (including uncertain provider outcomes).
    if (invoice.document_type === "invoice") {
      const { data: pending, error: lookupError } = await admin.from("invoice_email_outbox")
        .select("id").eq("invoice_id", invoiceId)
        .in("status", ["awaiting_pack", "queued", "sending", "retry_wait", "review_required"]).limit(1);
      // The migration may not be installed yet during a staged rollout.
      if (pending?.length || (lookupError && !["42P01","PGRST205"].includes(lookupError.code))) {
        return new Response(JSON.stringify({ error: "EMAIL_QUEUE_PENDING_OR_UNAVAILABLE" }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Pack paths are bound to the database invoice. Never sign a client-supplied path.
    if (body.expectedPdfPath && body.expectedPdfPath !== invoice.pdf_url) {
      return new Response(JSON.stringify({ error: "INVOICE_CHANGED" }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    let packHref: string | undefined;
    if (typeof invoice.pdf_url === "string" && invoice.pdf_url.includes("/pack-v1-")) {
      const path = invoice.pdf_url;
      const parts = path.split("/");
      if (parts.length !== 4 || parts[0] !== String(invoice.org_id) || parts[1] !== `pack-v1-${invoiceId}` ||
          !/^[0-9a-f-]{36}$/i.test(parts[2]) || !/^AXENTRA_(?:INV|CN)_[A-Za-z0-9_-]+\.pdf$/.test(parts[3])) {
        return new Response(JSON.stringify({ error: "INVALID_INVOICE_PACK_PATH" }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      const ttl = 60 * 60 * 24 * 30;
      const [pdfLink, packLink] = await Promise.all([
        admin.storage.from("invoice-pdfs").createSignedUrl(path, ttl, { download: true }),
        admin.storage.from("invoice-pdfs").createSignedUrl(path.replace(/\.pdf$/, ".zip"), ttl, { download: true }),
      ]);
      const signedPdf = pdfLink.data?.signedUrl ? safeHref(pdfLink.data.signedUrl) : null;
      const signedPack = packLink.data?.signedUrl ? safeHref(packLink.data.signedUrl) : null;
      if (pdfLink.error || packLink.error || !signedPdf || !signedPack) {
        return new Response(JSON.stringify({ error: "INVOICE_PACK_UNAVAILABLE" }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      downloadHref = signedPdf;
      packHref = signedPack;
    }
    // The email goes out as the organisation that owns the invoice. Without its
    // details nothing is sent, rather than sending under another company's name.
    const { data: org, error: orgError } = await admin
      .from("organisations")
      .select("name, branding_name, logo_url, primary_colour, main_contact_email")
      .eq("id", invoice.org_id)
      .maybeSingle();
    const operatorName = (org?.branding_name || org?.name || "").trim();
    if (orgError || !operatorName) {
      return new Response(JSON.stringify({ error: "ORGANISATION_UNAVAILABLE" }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const operator = { name: operatorName, primaryColour: org?.primary_colour, contactEmail: org?.main_contact_email };
    const issueDate = String(invoice.issue_date ?? invoice.created_at ?? "").slice(0, 10);
    const subject = invoiceEmailSubject(String(invoice.invoice_number ?? ""), invoice.document_type, operator);
    const emailContent = {
      operator,
      logoUrl: resolveLightEmailLogoUrl(operatorName, org?.logo_url, pickAppOrigin(Deno.env.get('APP_URL'), Deno.env.get('APP_ALLOWED_ORIGINS'), req.headers.get('origin'))),
      invoiceNumber: String(invoice.invoice_number ?? ""),
      documentType: invoice.document_type,
      clientName: String(invoice.client_name ?? ""),
      total: invoice.total != null ? Number(invoice.total) : null,
      issueDate,
      dueDate: invoice.due_date ? String(invoice.due_date).slice(0, 10) : null,
      downloadHref,
      packHref,
    };
    const html = renderInvoiceEmailHtml(emailContent);
    // Explicit plain-text part (previously auto-derived from the HTML by Resend).
    const text = renderInvoiceEmailText(emailContent);

    // Replies go to the org's monitored contact address — the same Reply-To
    // the POD and customer-status emails already use — not the sending address.
    const replyTo = resolveReplyTo([org?.main_contact_email]);

    // Every recipient, copies included, must pass the environment guard (staging never
    // e-mails a real customer through a cc / bcc).
    for (const recipient of [to, ...cc, ...bcc]) {
      const gate = emailDeliveryGate(recipient);
      if (!gate.send) {
        return new Response(
          JSON.stringify({ error: "EMAIL_SUPPRESSED", detail: gate.reason }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // A retry of the same send attempt (e.g. a timed-out request) is
    // de-duplicated by Resend for 24h instead of emailing the client twice.
    const idempotencyKey = invoiceEmailIdempotencyKey(invoiceId, body?.sendAttemptId);
    const resendResp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [to],
        ...(cc.length ? { cc } : {}),
        ...(bcc.length ? { bcc } : {}),
        subject,
        html,
        text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    });

    const resendData = await resendResp.json().catch(() => ({}));

    if (!resendResp.ok) {
      return new Response(
        JSON.stringify({ error: "EMAIL_SEND_FAILED", detail: resendData }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // First successful send marks the invoice as issued — this is what makes
    // it visible in the client portal. Best-effort: the email has already
    // gone out, so a failure here must not turn the response into an error.
    try {
      await admin
        .from("invoices")
        .update({ sent_at: new Date().toISOString() })
        .eq("id", invoiceId)
        .is("sent_at", null);
    } catch (e) {
      console.error("send-invoice-email: sent_at stamp failed", e instanceof Error ? e.message : e);
    }

    // Record the provider message ID so delivery can be checked later
    // (provider acceptance is not delivery). Best-effort, like sent_at.
    try {
      await admin.from("admin_audit_log").insert({
        performed_by: caller.id,
        performed_by_email: caller.email || "unknown",
        action: "invoice_emailed",
        target_org_id: invoice.org_id,
        after_state: {
          invoice_id: invoiceId,
          invoice_number: invoice.invoice_number ?? null,
          recipient: to.trim(),
          cc_count: cc.length,
          bcc_count: bcc.length,
          provider: "resend",
          provider_id: typeof resendData?.id === "string" ? resendData.id : null,
        },
      });
    } catch (e) {
      console.error("send-invoice-email: delivery record failed", e instanceof Error ? e.message : e);
    }

    return new Response(
      JSON.stringify({ sent: true, id: resendData?.id ?? null, packIncluded: !!packHref }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

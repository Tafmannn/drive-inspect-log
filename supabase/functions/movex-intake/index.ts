// Receives Movex emails from the owner's own Gmail script (docs/movex-import.md).
//
// The caller is the script, not a signed-in person: it proves itself with the
// organisation's intake key, of which only a SHA-256 hash is stored
// (movex_settings.intake_key_hash). The key decides the organisation; nothing in
// the message can. Email content is untrusted and only ever read by the strict
// parsers in _shared/movexParse.ts.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { extractText, getDocumentProxy } from "npm:unpdf@1.9.1";
import { MOVEX_SENDER, MovexParseError, movexMailKind, parseAccepted, parseCancelled, parseInvoice } from "../_shared/movexParse.ts";

const MAX_BODY = 3 * 1024 * 1024;
const KEY = /^axmv_[0-9a-f]{64}$/;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  const key = req.headers.get("x-movex-key") ?? "";
  if (!KEY.test(key)) return reply({ error: "UNAUTHENTICATED" }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return reply({ error: "TOO_LARGE" }, 413);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: settings, error: lookupError } = await admin.from("movex_settings").select("org_id").eq("intake_key_hash", await sha256(key)).maybeSingle();
  if (lookupError) return reply({ error: "TEMPORARY" }, 503);
  if (!settings) return reply({ error: "UNAUTHENTICATED" }, 401);
  const org = settings.org_id as string;

  const raw = await req.text();
  if (raw.length > MAX_BODY) return reply({ error: "TOO_LARGE" }, 413);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
    if (!body || typeof body !== "object") throw new Error();
  } catch {
    return reply({ error: "BAD_REQUEST" }, 400);
  }

  // End of a run: retries invoices whose job has been finished since.
  if (body.done === true) {
    const { data, error } = await admin.rpc("movex_intake_seen", { p_org: org });
    return error ? reply({ error: "TEMPORARY" }, 503) : reply({ ok: true, recorded: data });
  }

  const messageId = str(body.messageId, 64);
  const subject = str(body.subject, 300);
  const received = new Date(str(body.receivedAt, 40) ?? "");
  if (!messageId || !/^[0-9a-f]+$/i.test(messageId) || !subject || Number.isNaN(received.getTime()) || body.from !== MOVEX_SENDER) {
    return reply({ error: "BAD_REQUEST" }, 400);
  }
  // An email that can't be used is listed in the app, so a change at Movex is never missed.
  const refuse = async (reason: string) => {
    const { error } = await admin.from("movex_problems").upsert(
      { org_id: org, message_id: messageId, subject: subject.slice(0, 200), reason, received_at: received.toISOString() },
      { onConflict: "org_id,message_id", ignoreDuplicates: true });
    return error ? reply({ error: "TEMPORARY" }, 503) : reply({ ok: false, outcome: "refused", reason });
  };
  // Gmail's own verdict on whether the email really came from Movex.
  if (body.authentic !== true) return await refuse("SENDER_NOT_VERIFIED");

  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(fn, args);
    if (!error) return reply({ ok: true, outcome: data });
    console.error(JSON.stringify({ fn: "movex-intake", rpc: fn, code: error.code, message: error.message }));
    // A value the database refuses will be refused next time too; anything else is worth another try.
    return /^2[23]/.test(error.code ?? "") ? await refuse("NOT_ACCEPTED") : reply({ error: "TEMPORARY" }, 503);
  };

  try {
    const html = str(body.html, 400_000) ?? "";
    switch (movexMailKind(subject)) {
      case "accepted":
        return await call("movex_import_accepted", { p_org: org, p: { ...parseAccepted(html, received), message_id: messageId, accepted_at: received.toISOString() } });
      case "cancelled": {
        const id = parseCancelled(subject, html);
        return id ? await call("movex_import_cancelled", { p_org: org, p_movex_job_id: id, p_at: received.toISOString() }) : reply({ ok: true, outcome: "ignored" });
      }
      case "paid_invoice": {
        const pdf = str(body.pdf, MAX_BODY);
        if (!pdf) return await refuse("NO_PDF");
        const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
        if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") return await refuse("NO_PDF");
        // The reader may keep the buffer it is given, so it gets its own copy.
        const { text } = await extractText(await getDocumentProxy(bytes.slice()), { mergePages: false });
        const invoice = parseInvoice(text);
        const path = `${org}/self-billed/movex/${invoice.invoice_number}.pdf`;
        const up = await admin.storage.from("invoice-pdfs").upload(path, bytes, { contentType: "application/pdf", upsert: false });
        if (up.error && !/exists|duplicate/i.test(up.error.message)) return reply({ error: "TEMPORARY" }, 503);
        const paidAt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(received);
        return await call("movex_import_invoice", { p_org: org, p: { ...invoice, paid_at: paidAt, pdf_path: path, message_id: messageId } });
      }
      default:
        return reply({ ok: true, outcome: "ignored" });
    }
  } catch (e) {
    const reason = e instanceof MovexParseError ? e.message : "UNREADABLE";
    console.error(JSON.stringify({ fn: "movex-intake", messageId, reason }));
    return await refuse(reason);
  }
});

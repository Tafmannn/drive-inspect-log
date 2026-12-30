// The script the owner pastes into Google Apps Script, run against stand-ins for Google's services.
import { describe, expect, it, vi } from "vitest";
import { buildIntakeScript, INTAKE_MANIFEST, intakeUrl } from "@/features/movex/lib/intakeScript";

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const GOOD = "mx.google.com;\n dkim=pass header.i=@movex.co.uk header.s=abc header.b=X;\n spf=pass smtp.mailfrom=eu-west-1.amazonses.com";
type Mail = { id: string; subject: string; from?: string; auth?: string; pdf?: boolean };

function run(mails: Mail[], respond: (body: Record<string, unknown>) => { code: number; body?: unknown } = () => ({ code: 200, body: { ok: true } }), done: string[] = []) {
  const sent: Record<string, unknown>[] = [];
  const headers: Record<string, string>[] = [];
  const store: Record<string, string> = { done: JSON.stringify(done) };
  const queries: string[] = [];
  const Gmail = { Users: { Messages: {
    list: (_: string, o: { q: string }) => { queries.push(o.q); return { messages: mails.map((m) => ({ id: m.id })) }; },
    get: (_: string, id: string) => {
      const m = mails.find((x) => x.id === id)!;
      return { internalDate: "1798668158000", payload: {
        mimeType: "multipart/mixed",
        headers: [{ name: "Authentication-Results", value: m.auth ?? GOOD }, { name: "Subject", value: m.subject }, { name: "From", value: m.from ?? "Movex <no-reply@movex.co.uk>" }],
        // Google returns bytes here, not text.
        parts: [{ mimeType: "text/html", body: { data: [...Buffer.from("<p>£80.00</p>")] } }, ...(m.pdf ? [{ mimeType: "application/pdf", filename: "invoice_1.pdf", body: { attachmentId: "a" } }] : [])],
      } };
    },
    Attachments: { get: () => ({ data: b64("%PDF-1") }) },
  } } };
  const env = {
    Gmail,
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => store[k], setProperty: (k: string, v: string) => { store[k] = v; } }) },
    Utilities: {
      base64DecodeWebSafe: (s: string) => [...Buffer.from(s, "base64url")], base64Encode: (b: number[]) => Buffer.from(b).toString("base64"),
      newBlob: (b: number[]) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }),
    },
    UrlFetchApp: { fetch: (_url: string, o: { payload: string; headers: Record<string, string> }) => {
      const body = JSON.parse(o.payload); sent.push(body); headers.push(o.headers);
      const r = respond(body);
      return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.body ?? {}) };
    } },
    ScriptApp: {}, console: { log: vi.fn(), warn: vi.fn() },
  };
  const names = Object.keys(env);
  const check = new Function(...names, `${buildIntakeScript("https://x.test/fn", "axmv_test")}; return checkMovex;`)(...names.map((n) => env[n as keyof typeof env]));
  let error: Error | null = null;
  try { check(); } catch (e) { error = e as Error; }
  return { sent: sent.filter((s) => !s.done), finished: sent.some((s) => s.done), headers, done: JSON.parse(store.done) as string[], queries, error };
}

describe("Gmail script", () => {
  it("sends the emails oldest first, with the page or the PDF, and remembers them", () => {
    const r = run([{ id: "b", subject: "Movex - Paid Invoice", pdf: true }, { id: "a", subject: "Movex: Your driven quote offer has been accepted!" }]);
    expect(r.sent.map((s) => s.messageId)).toEqual(["a", "b"]);
    expect(r.sent[0]).toMatchObject({ html: "<p>£80.00</p>", authentic: true, from: "no-reply@movex.co.uk", receivedAt: new Date(1798668158000).toISOString() });
    expect(r.sent[1]).toMatchObject({ html: "", pdf: Buffer.from("%PDF-1").toString("base64") });
    expect(r.headers[0]).toEqual({ "x-movex-key": "axmv_test" });
    expect(r.done).toEqual(["a", "b"]);
    expect(r.finished).toBe(true);
  });
  it("sends nothing twice, and stops at the first failure so order is kept", () => {
    const mails = [{ id: "c", subject: "Movex - Paid Invoice", pdf: true }, { id: "b", subject: "Movex: Your driven quote offer has been accepted!" }, { id: "a", subject: "Movex - Paid Invoice" }];
    const r = run(mails, (b) => (b.messageId === "b" ? { code: 503 } : { code: 200, body: { ok: true } }), ["a"]);
    expect(r.sent.map((s) => s.messageId)).toEqual(["b"]);
    expect(r.done).toEqual(["a"]);
  });
  it("says so when the key is no longer accepted", () => {
    expect(run([{ id: "a", subject: "Movex - Paid Invoice" }], () => ({ code: 401 })).error?.message).toMatch(/did not accept the key/);
  });
  it.each([
    ["mx.google.com; dkim=pass header.i=@movex.co.uk.evil.test header.s=a; spf=pass", false], ["mx.google.com; dkim=pass header.i=@evil-movex.co.uk header.s=a", false],
    ["mx.google.com; dkim=fail header.i=@movex.co.uk; spf=pass", false], ["evil.test; dkim=pass header.i=@movex.co.uk", false],
    ["mx.google.com; dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=movex.co.uk", true], ["mx.google.com; dkim=pass header.i=@amazonses.com; dkim=pass header.i=@movex.co.uk header.s=k", true],
  ])("trusts only Gmail's own word that it came from Movex (%s)", (auth, ok) => {
    expect(run([{ id: "a", subject: "Movex - Paid Invoice", auth }]).sent[0].authentic).toBe(ok);
  });
  it("ignores mail from anyone else", () => {
    expect(run([{ id: "a", subject: "Movex - Paid Invoice", from: '"no-reply@movex.co.uk" <x@evil.test>' }]).sent).toEqual([]);
  });
  it("asks Google only to read mail", () => {
    const scopes: string[] = JSON.parse(INTAKE_MANIFEST).oauthScopes;
    expect(scopes.filter((s) => /gmail|mail\.google/.test(s))).toEqual(["https://www.googleapis.com/auth/gmail.readonly"]);
    expect(intakeUrl("https://p.supabase.co/")).toBe("https://p.supabase.co/functions/v1/movex-intake");
  });
});

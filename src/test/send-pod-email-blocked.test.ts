/**
 * The send-pod-email edge function, run end to end with sign-in, the database and Resend faked: a job
 * that never moved (cancelled or aborted) gets no Proof of Collection or Delivery, whoever asks.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, supabase } from "./helpers/deskDb";

type Handler = (req: Request) => Promise<Response>;
const h = vi.hoisted(() => ({ handler: null as Handler | null, isAdmin: true }));
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (fn: Handler) => { h.handler = fn; } }));
vi.mock("../../supabase/functions/_shared/auth.ts", () => ({
  corsHeaders: {},
  jsonRes: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
  authenticateCaller: async () => ({
    caller: { id: "u1", email: "office@axentra-staging.test", orgId: "o1", accountStatus: "active", isAdmin: h.isAdmin, isSuperAdmin: false },
    admin: supabase,
  }),
}));

// The staging project, where the delivery guard only ever allows this reserved test domain.
const SB = "https://mfedxybzajdgavzmajkl.supabase.co";
const TO = "customer@axentra-staging.test";
const env: Record<string, string> = { SUPABASE_URL: SB, RESEND_API_KEY: "test", POD_EMAIL_FROM: "Axentra <pod@axentra-staging.test>" };
const resend = vi.fn(async (_url: string) => new Response(JSON.stringify({ id: "e1" })));

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
  // A Deno entry point: a computed path keeps it out of the app's TypeScript project.
  const entry = "../../supabase/functions/send-pod-email/index.ts";
  await import(/* @vite-ignore */ entry);
  vi.unstubAllGlobals();
}, 60_000);
beforeEach(() => {
  db.reset(); resend.mockClear(); h.isAdmin = true;
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
  vi.stubGlobal("fetch", resend);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function send(status: string, kind: string) {
  db.tables.jobs = [{ id: "j1", org_id: "o1", status, vehicle_reg: "AB12 CDE", delivery_contact_email: TO, pickup_contact_email: TO }];
  // Records from before the job was stopped must not make it sendable.
  db.tables.inspections = ["pickup", "delivery"].map((type) => ({ id: type, job_id: "j1", type, inspected_at: "2026-12-03T10:00:00Z", archived_at: null }));
  const res = await h.handler!(new Request("https://fn.test/", {
    method: "POST",
    body: JSON.stringify({ to: TO, jobId: "j1", kind, downloadUrl: `${SB}/storage/v1/object/sign/pod-pdfs/o1/a.pdf?token=t` }),
  }));
  return { status: res.status, body: await res.json() };
}

describe.each(["collection", "delivery"])("a %s report", (kind) => {
  it.each([["cancelled", true], ["cancelled", false], ["aborted", true], ["aborted", false]])("is refused for a job that is %s (admin: %s)", async (status, isAdmin) => {
    h.isAdmin = isAdmin;
    expect(await send(status, kind)).toMatchObject({ status: 409, body: { error: "NO_MOVEMENT" } });
    expect(resend).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });
  it("still goes out for a completed job", async () => {
    expect(await send("completed", kind)).toMatchObject({ status: 200, body: { sent: true } });
    expect(resend).toHaveBeenCalledOnce();
    expect(resend.mock.calls[0][0]).toBe("https://api.resend.com/emails");
  });
});

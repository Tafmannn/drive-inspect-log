// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { JobWithRelations } from "@/lib/types";

// Mirrors the setup in pod-pdf-smoke.test.ts — jsdom has no canvas/Image,
// every embedded image resolves to a placeholder, which is fine here since
// this test is only exercising the recipient-resolution logic.
vi.mock("@/lib/gcsProxyUrl", () => ({
  resolveImageUrlAsync: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/resolveSignatureUrlSimple", () => ({
  resolveSignatureUrlSimple: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/logger", () => ({ logClientEvent: vi.fn() }));

const invokeMock = vi.fn();
const uploadMock = vi.fn().mockResolvedValue({ error: null });
const createSignedUrlMock = vi.fn().mockResolvedValue({
  data: { signedUrl: "https://example.com/signed.pdf" },
});
const getSessionMock = vi.fn().mockResolvedValue({
  data: { session: { user: { id: "user-1" } } },
});
const maybeSingleMock = vi.fn().mockResolvedValue({ data: { org_id: "org-1" } });

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: getSessionMock },
    storage: {
      from: () => ({
        upload: uploadMock,
        createSignedUrl: createSignedUrlMock,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: maybeSingleMock,
        }),
      }),
    }),
    functions: { invoke: invokeMock },
  },
}));

import { emailPodPdf, emailPocPdf, preparePodPdfFile } from "@/lib/podPdf";

function makeJob(overrides: Partial<JobWithRelations> = {}): JobWithRelations {
  return {
    id: "job-1",
    external_job_number: "AX0063",
    status: "completed",
    vehicle_reg: "OV66BKY",
    vehicle_make: "VAUXHALL",
    vehicle_model: "Corsa",
    pickup_city: "Glasgow",
    delivery_city: "Hart",
    delivery_contact_email: "onfile@example.com",
    pickup_contact_email: "pickup-onfile@example.com",
    completed_at: "2026-07-12T23:48:00Z",
    inspections: [],
    photos: [],
    damage_items: [],
    activity_log: [],
    ...overrides,
  } as unknown as JobWithRelations;
}

function withFinanceData(job: JobWithRelations) {
  return Object.assign(job, {
    expenses: [{ category: "fuel", label: "PRIVATE_BILLABLE_EXPENSE", amount: 20, billable_on_pod: true }],
    driver_expenses: [{ category: "parking", label: "PRIVATE_DRIVER_EXPENSE", amount: 5, billable_on_pod: false }],
  });
}

async function expectEvidenceOnlyPdf(file: Blob) {
  const pdf = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(file, "windows-1252");
  });
  expect(pdf).toMatch(/^%PDF-/);
  expect(pdf).toContain("(JOURNEY)");
  expect(pdf).not.toMatch(/Billable Expenses|Driver Expenses|\(Expenses\)|PRIVATE_BILLABLE_EXPENSE|PRIVATE_DRIVER_EXPENSE/i);
}

describe("emailPodPdf recipient resolution", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    uploadMock.mockClear();
    createSignedUrlMock.mockClear();
    invokeMock.mockResolvedValue({ data: { sent: true }, error: null });
  });

  it("sends to the admin-confirmed override, not the job's stored contact email", async () => {
    const job = withFinanceData(makeJob());
    const result = await emailPodPdf(job, "confirmed@correct-address.com");

    expect(result).toEqual({ method: "resend", recipient: "confirmed@correct-address.com" });
    expect(invokeMock).toHaveBeenCalledWith(
      "send-pod-email",
      expect.objectContaining({ body: expect.objectContaining({ to: "confirmed@correct-address.com" }) })
    );
    expect(createSignedUrlMock).toHaveBeenCalledWith(
      "org-1/AXENTRA_POD_AX0063_OV66BKY_2026-07-12.pdf", 60 * 60 * 24 * 30, { download: true },
    );
    await expectEvidenceOnlyPdf(uploadMock.mock.calls.at(-1)?.[1] as Blob);
  });

  it("falls back to the job's stored contact email when no override is given", async () => {
    const job = makeJob();
    const result = await emailPodPdf(job);

    expect(result).toEqual({ method: "resend", recipient: "onfile@example.com" });
  });

  it("trims whitespace on the override before using it", async () => {
    const job = makeJob();
    const result = await emailPodPdf(job, "  spaced@example.com  ");

    expect(result).toEqual({ method: "resend", recipient: "spaced@example.com" });
  });

  it("an empty override does not suppress the stored contact email fallback", async () => {
    const job = makeJob();
    const result = await emailPodPdf(job, "   ");

    expect(result).toEqual({ method: "resend", recipient: "onfile@example.com" });
  });
});

describe("emailPodPdf when the branded email can't be sent", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("returns the server's reason and does not share anything by itself", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const message = "This job's customer email is onfile@example.com. Send it there, or ask an admin to send it to a different address.";
    invokeMock.mockResolvedValue({
      data: null,
      error: { message: "Edge Function returned a non-2xx status code", context: new Response(JSON.stringify({ error: "RECIPIENT_NOT_ON_FILE", message }), { status: 403 }) },
    });

    const result = await emailPodPdf(makeJob(), "someone-else@example.com");

    expect(result.method).toBe("failed");
    if (result.method !== "failed") throw new Error("unreachable");
    expect(result.message).toBe(message);
    expect(share).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("returns the generated PDF itself after email failure, never a text share", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    invokeMock.mockResolvedValue({ data: null, error: { message: "boom" } });

    const result = await emailPodPdf(withFinanceData(makeJob()), "x@example.com");
    if (result.method !== "failed") throw new Error("expected failure");
    expect(result.message).toBe("The email couldn't be sent. Please try again.");
    expect(share).not.toHaveBeenCalled();
    expect(result.file.name).toBe("AXENTRA_POD_AX0063_OV66BKY_2026-07-12.pdf");
    expect(result.file.type).toBe("application/pdf");
    const header = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(result.file.slice(0, 5));
    });
    expect(header).toBe("%PDF-");
    await expectEvidenceOnlyPdf(result.file);
  });

  it("returns a real named PDF if storage upload fails, without calling the email provider", async () => {
    uploadMock.mockResolvedValueOnce({ error: { message: "offline" } });
    const result = await emailPodPdf(makeJob());
    expect(result).toMatchObject({ method: "failed", message: expect.stringContaining("couldn't be uploaded") });
    if (result.method !== "failed") throw new Error("expected failure");
    expect(result.file.type).toBe("application/pdf");
    expect(result.file.name).toMatch(/\.pdf$/);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("prepares a named local POD without invoking the email service", async () => {
    const file = await preparePodPdfFile(withFinanceData(makeJob()));
    expect(file.name).toBe("AXENTRA_POD_AX0063_OV66BKY_2026-07-12.pdf");
    expect(file.type).toBe("application/pdf");
    expect(file.size).toBeGreaterThan(1000);
    await expectEvidenceOnlyPdf(file);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("says why when the network call itself fails", async () => {
    invokeMock.mockRejectedValue(new Error("offline"));
    const result = await emailPodPdf(makeJob(), "x@example.com");
    expect(result).toMatchObject({ method: "failed", message: expect.stringContaining("Couldn't reach the email service") });
  });
});

describe("emailPocPdf (manual Proof of Collection)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    uploadMock.mockClear();
    invokeMock.mockResolvedValue({ data: { sent: true }, error: null });
  });

  const collected = () =>
    makeJob({
      status: "in_transit",
      inspections: [
        { id: "ip", type: "pickup", inspected_at: "2026-11-17T09:00:00Z", customer_name: "Sam" },
      ] as unknown as JobWithRelations["inspections"],
    });

  it("defaults to the collection contact and asks the server for a collection email", async () => {
    const result = await emailPocPdf(collected());
    expect(result).toEqual({ method: "resend", recipient: "pickup-onfile@example.com" });
    expect(invokeMock).toHaveBeenCalledWith(
      "send-pod-email",
      expect.objectContaining({
        body: expect.objectContaining({ to: "pickup-onfile@example.com", kind: "collection" }),
      }),
    );
  });

  it("uploads a POC file, dated by the collection, and sends no photo ZIP", async () => {
    await emailPocPdf(collected(), "confirmed@example.com");
    const path = uploadMock.mock.calls.at(-1)?.[0] as string;
    expect(path).toMatch(/AXENTRA_POC_AX0063_OV66BKY_2026-11-17\.pdf$/);
    const body = invokeMock.mock.calls.at(-1)?.[1]?.body;
    expect(body.photosZipUrl).toBeUndefined();
    expect(body.to).toBe("confirmed@example.com");
  });

  it("the POD send does not carry the collection flag", async () => {
    await emailPodPdf(makeJob());
    const body = invokeMock.mock.calls.at(-1)?.[1]?.body;
    expect(body.kind).toBeUndefined();
  });
});

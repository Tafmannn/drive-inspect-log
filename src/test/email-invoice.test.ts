// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { InvoiceData } from "@/lib/invoicePdf";

// vi.mock factories are hoisted above const declarations, and emailInvoice.ts
// imports the supabase client statically — the mock fns must be hoisted too.
const { uploadMock, createSignedUrlMock, invokeMock, updateMock, updateEqMock, generateMock } = vi.hoisted(() => ({
  uploadMock: vi.fn(),
  createSignedUrlMock: vi.fn(),
  invokeMock: vi.fn(),
  updateMock: vi.fn(),
  updateEqMock: vi.fn(),
  generateMock: vi.fn(),
}));

vi.mock("@/lib/invoicePdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/invoicePdf")>()),
  generateInvoicePdf: generateMock,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: uploadMock,
        createSignedUrl: createSignedUrlMock,
      }),
    },
    functions: { invoke: invokeMock },
    from: (table: string) => {
      if (table !== "invoices") throw new Error(`unexpected table ${table}`);
      return {
        update: (values: unknown) => {
          updateMock(values);
          return { eq: (...a: unknown[]) => updateEqMock(...a) };
        },
      };
    },
  },
}));

import { emailInvoice } from "@/features/invoicing/api/emailInvoice";

const pdfData: InvoiceData = {
  invoiceNumber: "AX-INV-0042",
  issueDate: "2026-07-18",
  clientName: "BCA",
  lineItems: [{ description: "Transport", quantity: 1, unitPrice: 100 }],
  vatRate: 20,
};

const input = {
  invoiceId: "inv-1",
  invoiceNumber: "AX-INV-0042",
  orgId: "org-1",
  pdfData,
  to: "billing@client.com",
};

describe("emailInvoice", () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    createSignedUrlMock.mockReset().mockResolvedValue({
      data: { signedUrl: "https://example.com/signed.pdf" },
      error: null,
    });
    invokeMock.mockReset().mockResolvedValue({ data: { sent: true }, error: null });
    updateMock.mockReset();
    updateEqMock.mockReset().mockResolvedValue({ error: null });
    generateMock.mockReset().mockResolvedValue(new Blob(["pdf"], { type: "application/pdf" }));
  });

  it("uploads to the org-scoped path and invokes send-invoice-email with the confirmed recipient", async () => {
    const result = await emailInvoice(input);

    expect(result).toEqual({
      recipient: "billing@client.com",
      pdfPath: "org-1/AXENTRA_INV_AX-INV-0042.pdf",
      providerId: null,
    });
    expect(uploadMock).toHaveBeenCalledWith(
      "org-1/AXENTRA_INV_AX-INV-0042.pdf",
      expect.any(Blob),
      { contentType: "application/pdf", upsert: true }
    );
    expect(invokeMock).toHaveBeenCalledWith("send-invoice-email", {
      body: {
        to: "billing@client.com",
        invoiceId: "inv-1",
        downloadUrl: "https://example.com/signed.pdf",
      },
    });
  });

  it("passes the send attempt id through for provider-side de-duplication", async () => {
    await emailInvoice({ ...input, sendAttemptId: "3f0e6c1a-8d1b-4c5e-9d1a-2b3c4d5e6f70" });
    expect(invokeMock).toHaveBeenCalledWith("send-invoice-email", {
      body: expect.objectContaining({ sendAttemptId: "3f0e6c1a-8d1b-4c5e-9d1a-2b3c4d5e6f70" }),
    });
  });

  it("passes CC and BCC copies through to send-invoice-email", async () => {
    await emailInvoice({ ...input, cc: ["ops@client.com"], bcc: ["me@axentra.example"] });
    expect(invokeMock).toHaveBeenCalledWith("send-invoice-email", {
      body: {
        to: "billing@client.com",
        invoiceId: "inv-1",
        downloadUrl: "https://example.com/signed.pdf",
        cc: ["ops@client.com"],
        bcc: ["me@axentra.example"],
      },
    });
  });

  it("records the stored PDF path on the invoice before sending", async () => {
    await emailInvoice(input);

    expect(updateMock).toHaveBeenCalledWith({ pdf_url: "org-1/AXENTRA_INV_AX-INV-0042.pdf" });
    expect(updateEqMock).toHaveBeenCalledWith("id", "inv-1");
    expect(updateEqMock.mock.invocationCallOrder[0]).toBeLessThan(invokeMock.mock.invocationCallOrder[0]);
  });

  it("still sends when recording the stored PDF path fails", async () => {
    updateEqMock.mockRejectedValue(new Error("network"));

    await expect(emailInvoice(input)).resolves.toMatchObject({ recipient: "billing@client.com" });
    expect(invokeMock).toHaveBeenCalled();
  });

  it("re-sends the PDF frozen at issue without re-rendering or overwriting it", async () => {
    const result = await emailInvoice({ ...input, pdfData: undefined, storedPdfPath: "org-1/AXENTRA_INV_AX-INV-0042.pdf" });

    expect(generateMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
    expect(createSignedUrlMock).toHaveBeenCalledWith("org-1/AXENTRA_INV_AX-INV-0042.pdf", expect.any(Number));
    expect(result.pdfPath).toBe("org-1/AXENTRA_INV_AX-INV-0042.pdf");
  });

  it("requires the updated email endpoint and confirms the pack is included", async () => {
    const path = "org-1/pack-v1-inv-1/12345678-1234-1234-1234-123456789abc/AXENTRA_INV_AX-INV-0042.pdf";
    invokeMock.mockResolvedValueOnce({ data: { invoicePackVersion: 1 }, error: null })
      .mockResolvedValueOnce({ data: { sent: true, packIncluded: true }, error: null });
    await expect(emailInvoice({ ...input, storedPdfPath: path })).resolves.toMatchObject({ pdfPath: path });
    expect(invokeMock).toHaveBeenLastCalledWith("send-invoice-email", { body: { to: input.to, invoiceId: input.invoiceId, downloadUrl: "https://example.com/signed.pdf", expectedPdfPath: path } });
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("does not send a pack-backed invoice through an outdated endpoint", async () => {
    const path = "org-1/pack-v1-inv-1/12345678-1234-1234-1234-123456789abc/AXENTRA_INV_AX-INV-0042.pdf";
    await expect(emailInvoice({ ...input, storedPdfPath: path })).rejects.toThrow(/pack email delivery is unavailable/);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("throws when the upload fails and never invokes the send function", async () => {
    uploadMock.mockResolvedValue({ error: { message: "quota exceeded" } });

    await expect(emailInvoice(input)).rejects.toThrow(/quota exceeded/);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("throws when the edge function does not confirm the send", async () => {
    invokeMock.mockResolvedValue({ data: { error: "EMAIL_SEND_FAILED" }, error: null });

    await expect(emailInvoice(input)).rejects.toThrow(/EMAIL_SEND_FAILED/);
  });

  it("sanitises unusual invoice numbers in the storage path", async () => {
    await emailInvoice({ ...input, invoiceNumber: "INV/2026 #7" });

    expect(uploadMock).toHaveBeenCalledWith(
      "org-1/AXENTRA_INV_INV_2026__7.pdf",
      expect.any(Blob),
      expect.any(Object)
    );
  });
});

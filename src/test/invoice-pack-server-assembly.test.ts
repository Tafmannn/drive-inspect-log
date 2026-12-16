// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import JSZip from "jszip";

/**
 * Server-assembled invoice packs: the browser renders the invoice PDF and PODs and
 * uploads each as it is ready, sends a receipt manifest, and the assemble-invoice-pack
 * function zips them. Receipts already in Supabase storage never pass through the phone.
 */
type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  uploads: [] as { path: string; blob: Blob; opts: Row }[],
  updates: [] as Row[],
  invoke: vi.fn(),
  getJob: vi.fn(),
  generatePod: vi.fn(),
  uploadError: null as null | ((path: string) => { message: string } | null),
}));

vi.mock("@/integrations/supabase/client", () => {
  function query(table: string) {
    const result = () => ({ data: h.tables[table] ?? [], error: null });
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "is"]) chain[m] = () => chain;
    chain.update = (values: Row) => {
      h.updates.push(values);
      const u: Record<string, unknown> = {};
      for (const m of ["eq", "is"]) u[m] = () => u;
      u.select = () => Promise.resolve({ data: [{ id: "inv-1" }], error: null });
      return u;
    };
    chain.single = () => Promise.resolve({ data: (h.tables[table] ?? [])[0] ?? null, error: null });
    chain.maybeSingle = chain.single;
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return chain;
  }
  return {
    supabase: {
      from: (table: string) => query(table),
      functions: { invoke: (...a: unknown[]) => h.invoke(...a) },
      storage: {
        from: () => ({
          upload: async (path: string, blob: Blob, opts: Row) => {
            const error = h.uploadError?.(path) ?? null;
            if (!error) h.uploads.push({ path, blob, opts });
            return { data: error ? null : { path }, error };
          },
          createSignedUrl: async () => ({ data: { signedUrl: "https://signed.example/fresh" }, error: null }),
          info: async () => ({ data: { size: 1 }, error: null }),
          download: async () => ({ data: new Blob(["x"]), error: null }),
        }),
      },
    },
  };
});

vi.mock("@/lib/api", () => ({ getJobWithRelations: h.getJob }));
vi.mock("@/lib/podPdf", () => ({ generatePodPdf: h.generatePod }));
vi.mock("@/lib/mediaResolver", () => ({ resolveMediaUrlAsync: async (url: string) => `resolved:${url}` }));

import { prepareInvoiceDelivery } from "@/features/invoicing/api/invoiceDelivery";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import { planPods, planReceipts } from "../../supabase/functions/_shared/invoicePackAssembly";
import { buildStoredZip } from "../../supabase/functions/_shared/storeZip";

const LINE_ITEMS = [
  { description: "AX1042 | AB12 CDE", amount: 185, quantity: 1, sort_order: 0, job_id: "j1", job_ref: "AX1042", job_date: "2026-11-02", vehicle_reg: "AB12 CDE", expense_amount: 54.6 },
];
const INVOICE: Row = {
  id: "inv-1", org_id: "org-1", client_id: "c1", invoice_number: "AX26-1007", client_name: "Chris", client_company: "CJE Transport",
  client_email: null, client_address: null, issue_date: "2026-11-14", due_date: null, payment_terms: null, line_items: LINE_ITEMS,
  subtotal: 239.6, vat_rate: 0, vat_amount: 0, total: 239.6, notes: null, status: "draft", created_at: "2026-11-14",
  vat_registered: false, document_type: "invoice", expenses_total: 54.6, pdf_url: null, job_id: null,
};
const RECEIPTS = [
  { expense_id: "e1", url: "https://signed.example/old-1", backend: "supabase", backend_ref: "e1/a.jpg", created_at: "2026-11-02T10:00:00Z" },
  { expense_id: "e1", url: "gcs://legacy/b.png", backend: "internal", backend_ref: "legacy/b.png", created_at: "2026-11-02T10:05:00Z" },
];

function assemblyAvailable(available = true, assemble: () => unknown = () => ({ data: { ok: true }, error: null })) {
  h.invoke.mockImplementation(async (name: string, { body }: { body: Row }) => {
    if (name === "assemble-invoice-pack") {
      if (body.action === "capability") return available ? { data: { invoicePackAssemblyVersion: 1 }, error: null } : { data: null, error: { message: "not found" } };
      return assemble();
    }
    return { data: { invoicePackVersion: 1 }, error: null };
  });
}

const fetchMock = vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(["legacy-png"], { type: "image/png" }) }));

beforeEach(() => {
  h.tables = {
    invoices: [{ ...INVOICE }],
    invoice_expenses: [{ id: "l1", expense_id: "e1", job_id: "j1", ref: "R01", sort_order: 0, expense_date: "2026-11-02", category: "Fuel", supplier: "Shell", amount_gross: "54.60", amount_vat: "9.10", amount_charged: "54.60" }],
    expense_receipts: RECEIPTS,
    invoice_items: [{ job_id: "j1" }],
    jobs: [{ id: "j1", org_id: "org-1", client_id: "c1", status: "completed", external_job_number: "AX1042", vehicle_reg: "AB12 CDE" }],
  };
  h.uploads = [];
  h.updates = [];
  h.uploadError = null;
  h.invoke.mockReset();
  h.getJob.mockReset().mockResolvedValue({ status: "completed", inspections: [{ type: "pickup" }, { type: "delivery" }] });
  h.generatePod.mockReset().mockResolvedValue(new Blob(["%PDF-1.4\nPOD"], { type: "application/pdf" }));
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

const record = () => ({ ...INVOICE }) as unknown as InvoiceRecord;

describe("prepareInvoiceDelivery with server-side assembly", () => {
  it("uploads the invoice PDF and PODs as they are built, never a ZIP, and sends a receipt manifest", async () => {
    assemblyAvailable();
    const progress: string[] = [];
    const path = await prepareInvoiceDelivery(record(), "org-1", null, (m) => progress.push(m));

    const call = h.invoke.mock.calls.find(([name, { body }]) => name === "assemble-invoice-pack" && !body.action)!;
    const body = call[1].body as { invoiceId: string; folderId: string; pdfFileName: string; receipts: unknown[] };
    const folder = `org-1/pack-v1-inv-1/${body.folderId}`;
    expect(body.folderId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).toMatchObject({ invoiceId: "inv-1", pdfFileName: "AXENTRA_INV_AX26-1007.pdf" });
    expect(body.receipts).toEqual([
      { kind: "stored", stem: "R01_AX1042_Fuel_54.60", ref: "e1/a.jpg" },
      { kind: "staged", file: "R01b_AX1042_Fuel_54.60.png" },
    ]);

    expect(h.uploads.map((u) => u.path).sort()).toEqual([
      `${folder}/AXENTRA_INV_AX26-1007.pdf`,
      `${folder}/staging/PODs/POD_AB12_CDE_j1.pdf`,
      `${folder}/staging/receipts/R01b_AX1042_Fuel_54.60.png`,
    ].sort());
    expect(h.uploads.every((u) => u.opts.upsert === false)).toBe(true);
    expect(h.uploads.some((u) => u.path.endsWith(".zip"))).toBe(false);
    // Only the receipt outside Supabase storage was downloaded to the device (the other fetch is the invoice logo).
    const fetched = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(fetched).toContain("resolved:gcs://legacy/b.png");
    expect(fetched.some((u) => u.includes("e1/a.jpg") || u.includes("signed.example"))).toBe(false);

    expect(path).toBe(`${folder}/AXENTRA_INV_AX26-1007.pdf`);
    expect(h.updates).toEqual([{ pdf_url: path }]);
    expect(progress).toEqual(["Rendering the invoice…", "Building POD 1 of 1 (AB12 CDE)…", "Finishing uploads…", "Assembling the pack…"]);
  });

  it("produces a manifest the server accepts and the same ZIP layout as the browser builder", async () => {
    assemblyAvailable();
    await prepareInvoiceDelivery(record(), "org-1");
    const body = h.invoke.mock.calls.find(([n, { body }]) => n === "assemble-invoice-pack" && !body.action)![1].body;

    const receipts = planReceipts(body.receipts, h.tables.invoice_expenses as never, RECEIPTS);
    const pods = planPods(INVOICE as never, ["j1"], h.tables.jobs as never);
    expect(receipts.ok && pods.ok).toBe(true);
    if (!receipts.ok || !pods.ok) return;
    expect(pods.names.map((n) => `staging/${n}`)).toEqual(
      h.uploads.filter((u) => u.path.includes("/staging/PODs/")).map((u) => u.path.split("/").slice(3).join("/")),
    );

    const names = [
      ...receipts.receipts.map((r) => (r.kind === "stored" ? `receipts/${r.stem}.jpg` : `receipts/${r.file}`)),
      body.pdfFileName,
      ...pods.names,
    ];
    const zip = await JSZip.loadAsync(buildStoredZip(names.map((name) => ({ name, data: new Uint8Array([1]) }))));
    expect(Object.keys(zip.files).sort()).toEqual([
      "AXENTRA_INV_AX26-1007.pdf", "PODs/POD_AB12_CDE_j1.pdf",
      "receipts/R01_AX1042_Fuel_54.60.jpg", "receipts/R01b_AX1042_Fuel_54.60.png",
    ]);
  });

  it("falls back to building and uploading the whole ZIP when the function is not deployed", async () => {
    assemblyAvailable(false);
    const progress: string[] = [];
    await prepareInvoiceDelivery(record(), "org-1", null, (m) => progress.push(m));
    const paths = h.uploads.map((u) => u.path);
    expect(paths.some((p) => p.endsWith("/AXENTRA_INV_AX26-1007.zip"))).toBe(true);
    expect(paths.some((p) => p.includes("/staging/"))).toBe(false);
    expect(progress).toContain("Uploading the pack…");
  });

  it("does not publish the PDF path when assembly fails", async () => {
    assemblyAvailable(true, () => ({ data: { error: "POD_UNAVAILABLE" }, error: { message: "409" } }));
    await expect(prepareInvoiceDelivery(record(), "org-1")).rejects.toThrow(/Could not assemble the invoice pack: POD_UNAVAILABLE/);
    expect(h.updates).toEqual([]);
  });

  it("stops before assembling when an upload fails", async () => {
    assemblyAvailable();
    h.uploadError = (path) => (path.includes("/staging/PODs/") ? { message: "network" } : null);
    await expect(prepareInvoiceDelivery(record(), "org-1")).rejects.toThrow(/Could not store a POD: network/);
    expect(h.invoke.mock.calls.some(([n, { body }]) => n === "assemble-invoice-pack" && !body.action)).toBe(false);
    expect(h.updates).toEqual([]);
  });

  it("refuses an expense with no receipt before uploading anything", async () => {
    assemblyAvailable();
    h.tables.expense_receipts = [];
    await expect(prepareInvoiceDelivery(record(), "org-1")).rejects.toThrow(/Invoice pack incomplete: R01 \(no receipt on file\)/);
    expect(h.uploads).toEqual([]);
  });
});

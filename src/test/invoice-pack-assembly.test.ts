import { describe, it, expect } from "vitest";
import {
  guessExtension as serverGuessExtension,
  looksLikePdf,
  packFolder,
  planPods,
  planReceipts,
  podEntryName as serverPodEntryName,
  type ExpenseLineRow,
  type ReceiptRow,
} from "../../supabase/functions/_shared/invoicePackAssembly";
import { guessExtension as browserGuessExtension } from "@/features/invoicing/api/receiptExport";
import { podEntryName as browserPodEntryName } from "@/features/invoicing/api/invoiceDelivery";

const LINES: ExpenseLineRow[] = [
  { id: "l1", expense_id: "e1" },
  { id: "l2", expense_id: "e2" },
];
const RECEIPTS: ReceiptRow[] = [
  { expense_id: "e1", url: "https://x/old-1", backend: "supabase", backend_ref: "e1/a.jpg" },
  { expense_id: "e1", url: "https://x/old-2", backend: "supabase", backend_ref: "e1/b.png" },
  { expense_id: "e2", url: "gcs://bucket/legacy.jpg", backend: "internal", backend_ref: "legacy.jpg" },
];
const GOOD = [
  { kind: "stored", stem: "R01_AX1042_Fuel_54.60", ref: "e1/a.jpg" },
  { kind: "stored", stem: "R01b_AX1042_Fuel_54.60", ref: "e1/b.png" },
  { kind: "staged", file: "R02_AX1042_Tolls_8.90.jpg" },
];

describe("planReceipts: the browser's receipt manifest against the invoice", () => {
  it("accepts exactly the invoice's receipts and keeps each stored file's URL for naming", () => {
    const plan = planReceipts(GOOD, LINES, RECEIPTS);
    expect(plan).toEqual({
      ok: true,
      receipts: [
        { kind: "stored", stem: "R01_AX1042_Fuel_54.60", ref: "e1/a.jpg", url: "https://x/old-1" },
        { kind: "stored", stem: "R01b_AX1042_Fuel_54.60", ref: "e1/b.png", url: "https://x/old-2" },
        { kind: "staged", file: "R02_AX1042_Tolls_8.90.jpg" },
      ],
    });
  });

  it("never reads a stored file that is not a receipt on this invoice", () => {
    const foreign = [{ kind: "stored", stem: "R01_x", ref: "other-org/secret.pdf" }, GOOD[1], GOOD[2]];
    expect(planReceipts(foreign, LINES, RECEIPTS)).toEqual({ ok: false, error: "INVALID_RECEIPT_MANIFEST" });
  });

  it("does not let a staged copy stand in for a receipt the server can read itself", () => {
    const swapped = [{ kind: "staged", file: "R01_AX1042_Fuel_54.60.jpg" }, GOOD[1], GOOD[2]];
    expect(planReceipts(swapped, LINES, RECEIPTS)).toEqual({ ok: false, error: "RECEIPT_COUNT_MISMATCH" });
  });

  it("requires every receipt, and a receipt for every recharged expense", () => {
    expect(planReceipts(GOOD.slice(0, 2), LINES, RECEIPTS)).toEqual({ ok: false, error: "RECEIPT_COUNT_MISMATCH" });
    expect(planReceipts(GOOD, [...LINES, { id: "l3", expense_id: null }], RECEIPTS)).toEqual({ ok: false, error: "RECEIPT_MISSING" });
  });

  it("counts a file listed twice on one expense once, like the browser builder", () => {
    const dup = [...RECEIPTS, { ...RECEIPTS[0] }];
    expect(planReceipts(GOOD, LINES, dup).ok).toBe(true);
  });

  it("rejects unsafe names, duplicate names and malformed manifests", () => {
    const traversal = [{ ...GOOD[0], stem: "../escape" }, GOOD[1], GOOD[2]];
    const slash = [GOOD[0], GOOD[1], { kind: "staged", file: "receipts/x.jpg" }];
    const badExt = [GOOD[0], GOOD[1], { kind: "staged", file: "R02.exe" }];
    const dupName = [GOOD[0], { ...GOOD[1], stem: GOOD[0].stem }, GOOD[2]];
    for (const m of [traversal, slash, badExt]) expect(planReceipts(m, LINES, RECEIPTS)).toEqual({ ok: false, error: "INVALID_RECEIPT_MANIFEST" });
    expect(planReceipts(dupName, LINES, RECEIPTS)).toEqual({ ok: false, error: "DUPLICATE_RECEIPT_NAME" });
    expect(planReceipts("nope", LINES, RECEIPTS)).toEqual({ ok: false, error: "INVALID_RECEIPT_MANIFEST" });
    expect(planReceipts([], [], [])).toEqual({ ok: true, receipts: [] });
  });
});

describe("planPods: one POD per delivered job on the invoice", () => {
  const invoice = { org_id: "org-1", client_id: "c1", job_id: null, document_type: "invoice" };
  const job = (over: Record<string, unknown> = {}) => ({ id: "j1", org_id: "org-1", client_id: "c1", status: "completed", vehicle_reg: "AB12 CDE", ...over });

  it("names a POD for each completed or closed job and skips aborted ones", () => {
    const plan = planPods(invoice, ["j1", "j2", "j3", null], [job(), job({ id: "j2", status: "closed", vehicle_reg: null }), job({ id: "j3", status: "aborted" })]);
    expect(plan).toEqual({ ok: true, names: ["PODs/POD_AB12_CDE_j1.pdf", "PODs/POD_UNKNOWN_j2.pdf"] });
  });

  it("refuses jobs from another organisation or client, unfinished jobs and missing jobs", () => {
    expect(planPods(invoice, ["j1"], [job({ org_id: "org-2" })])).toEqual({ ok: false, error: "JOB_OWNERSHIP_MISMATCH" });
    expect(planPods(invoice, ["j1"], [job({ client_id: "c2" })])).toEqual({ ok: false, error: "JOB_OWNERSHIP_MISMATCH" });
    expect(planPods(invoice, ["j1"], [job({ status: "in_progress" })])).toEqual({ ok: false, error: "POD_UNAVAILABLE" });
    expect(planPods(invoice, ["j1", "j2"], [job()])).toEqual({ ok: false, error: "JOBS_UNVERIFIED" });
  });

  it("needs no PODs for a credit note", () => {
    expect(planPods({ ...invoice, document_type: "credit_note" }, ["j1"], [])).toEqual({ ok: true, names: [] });
  });
});

describe("server and browser agree on names", () => {
  it("names POD files identically", () => {
    for (const j of [{ id: "j1", vehicle_reg: "AB12 CDE" }, { id: "a-b_c", vehicle_reg: null }, { id: "x/y", vehicle_reg: "ÄÖ 1" }]) {
      expect(serverPodEntryName(j)).toBe(browserPodEntryName(j));
    }
  });

  it("chooses receipt extensions identically", () => {
    const cases: [string, string | undefined][] = [
      ["https://x/a.jpg", "image/jpeg"], ["https://x/a", "image/png"], ["https://x/a.PDF?sig=1", ""], ["https://x/a.webp", undefined],
      ["https://x/a", "application/pdf"], ["https://x/a", "image/webp"], ["", undefined], ["https://x/a.png", "application/octet-stream"],
    ];
    for (const [url, mime] of cases) expect(serverGuessExtension(url, mime)).toBe(browserGuessExtension(url, mime));
  });

  it("uses the pack folder the invoice email and portal sign", () => {
    expect(packFolder("org-1", "inv-1", "f")).toBe("org-1/pack-v1-inv-1/f");
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("<html>"))).toBe(false);
  });
});

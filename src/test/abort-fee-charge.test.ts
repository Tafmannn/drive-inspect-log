/** The jobs CSV and the job lists charge an aborted job its approved Abort fee, never the original quote. */
import { beforeEach, expect, it, vi } from "vitest";
import { db } from "./helpers/deskDb";

const h = vi.hoisted(() => ({ headers: [] as string[], rows: [] as unknown[][] }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/features/exports/api/csvWriter", () => ({
  buildCsv: (headers: string[], rows: unknown[][]) => { h.headers = headers; h.rows = rows; return ""; },
  downloadCsv: vi.fn(),
  isoRange: () => ({}),
}));

import { exportJobsCsvSql } from "@/features/exports/api/exportQueries";
import { withAbortFees } from "@/features/abort/api/abortApi";

const job = (id: string, status: string) => ({ id, status, external_job_number: id, is_hidden: false });
const abort = (job_id: string, finance_status: string, approved_amount: number | null, reopened_at: string | null = null) =>
  ({ id: `${job_id}-${reopened_at}`, job_id, finance_status, approved_amount, reopened_at });

beforeEach(() => {
  db.reset();
  db.tables.jobs = [job("approved", "aborted"), job("nil", "aborted"), job("pending", "aborted"), job("rejected", "aborted"),
    job("unclaimed", "aborted"), job("cancelled", "cancelled"), job("done", "completed")];
  db.tables.job_pricing = db.tables.jobs.map((j) => ({ job_id: j.id, total_price: 240 }));
  db.tables.job_aborts = [abort("approved", "approved", 60), abort("nil", "approved", 0), abort("pending", "pending_review", null),
    abort("rejected", "rejected", null),
    // Left from an earlier run that was reopened: neither may set a price.
    abort("unclaimed", "approved", 99, "2026-12-01T00:00:00Z"), abort("done", "approved", 99, "2026-12-01T00:00:00Z")];
});

it("exports the approved fee, a blank until one is approved, and other prices as before", async () => {
  await exportJobsCsvSql({});
  const price = h.headers.indexOf("Total Price");
  expect(Object.fromEntries(h.rows.map((r) => [r[0], r[price]]))).toEqual({
    approved: 60, nil: 0, pending: null, rejected: null, unclaimed: null, cancelled: 0, done: 240,
  });
});

it("stops the export when the Abort fees can't be read", async () => {
  db.fail.add("job_aborts");
  await expect(exportJobsCsvSql({})).rejects.toThrow("Could not load Abort fees");
  expect(await withAbortFees([job("done", "completed")])).toMatchObject([{ id: "done", abort_fee: null }]);
});

it("finds the fee for every job when there are more than one request can hold", async () => {
  const many = Array.from({ length: 101 }, (_, i) => job(`j${i}`, "aborted"));
  db.tables.job_aborts = many.map((j, i) => abort(j.id, "approved", i));
  expect((await withAbortFees(many)).map((j) => j.abort_fee)).toEqual(many.map((_, i) => i));
});

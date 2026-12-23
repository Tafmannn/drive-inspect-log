/* eslint-disable @typescript-eslint/no-explicit-any -- chainable database stub */
/**
 * Everything that shows a job price reads it from job_pricing (phase 2 of docs/security/job-pricing-split.md):
 * the job API, the JSON backup, the export, and the operations bucket count. The database is a
 * chainable stub: any query method returns the chain, and awaiting it gives that table's canned result.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => {
  const tables: Record<string, unknown> = {};
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const chain = (result: unknown, table = ""): any => {
    const c: any = new Proxy(function () {}, {
      get: (_t, prop) =>
        prop === "then"
          ? (res: any, rej: any) => Promise.resolve(result).then(res, rej)
          : (...args: unknown[]) => (calls.push({ table, method: String(prop), args }), c),
      apply: () => c,
    });
    return c;
  };
  const client = {
    from: (t: string) => chain(tables[t] ?? { data: [], error: null }, t),
    rpc: () => chain({ data: "AX-1", error: null }),
  };
  return { tables, calls, chain, client, downloaded: [] as unknown[], csv: [] as unknown[][] };
});
const { chain, client } = h;

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.client }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "org-1" }));
vi.mock("@/lib/customerNotifyApi", () => ({ kickCustomerNotifications: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logClientEvent: vi.fn() }));
vi.mock("@/features/exports/api/csvWriter", () => ({
  downloadJson: (p: unknown) => h.downloaded.push(p),
  downloadCsv: vi.fn(),
  buildCsv: (_h: string[], rows: unknown[][]) => (h.csv.push(...rows), ""),
  isoRange: () => ({}),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => h.client }));

import { listJobs, listCompletedJobs, getJob, createJob, updateJob } from "@/lib/api";
import { exportJsonBackup } from "@/features/exports/api/jsonBackup";
import { exportJobsCsvSql } from "@/features/exports/api/exportQueries";
import { countReadyToInvoice, countOrNull, fetchAllIds } from "@/hooks/useAdminOperationsBuckets";
import { fetchPricingByJobId } from "@/lib/jobPricingApi";

const pricing = (rows: Record<string, unknown>[]) => ({ data: rows, error: null });

beforeEach(() => {
  for (const k of Object.keys(h.tables)) delete h.tables[k];
  h.calls.length = 0;
  h.downloaded.length = 0;
  h.csv.length = 0;
  process.env.SUPABASE_URL = "http://x";
  process.env.SUPABASE_PUBLISHABLE_KEY = "k";
});

describe("job API puts the price from job_pricing onto each job", () => {
  beforeEach(() => {
    h.tables.job_pricing = pricing([{ job_id: "j1", total_price: 250, rate_per_mile: 1.5 }]);
  });

  it("listJobs", async () => {
    h.tables.jobs = { data: [{ id: "j1", total_price: null }, { id: "j2", total_price: null }], error: null };
    const jobs = await listJobs({ statuses: ["completed"] });
    expect(jobs.map((j) => j.total_price)).toEqual([250, null]);
  });

  it("listCompletedJobs", async () => {
    h.tables.jobs = { data: [{ id: "j1" }], error: null };
    expect((await listCompletedJobs())[0].total_price).toBe(250);
  });

  it("getJob", async () => {
    h.tables.jobs = { data: { id: "j1" }, error: null };
    expect((await getJob("j1")).rate_per_mile).toBe(1.5);
  });

  const jobsWrites = (method: "insert" | "update") =>
    h.calls.filter((c) => c.table === "jobs" && c.method === method).map((c) => c.args[0] as Record<string, unknown>);
  const pricingWrites = () => h.calls.filter((c) => c.table === "job_pricing" && c.method === "upsert").map((c) => c.args[0]);

  const booking = { vehicle_reg: "AB1", vehicle_make: "Ford", vehicle_model: "Focus", vehicle_colour: "Blue", job_source: "movex", job_date: "2099-01-05", pickup_contact_name: "A", pickup_contact_phone: "0123456789", pickup_address_line1: "1 Road", pickup_city: "Leeds", pickup_postcode: "LS1 1AA", delivery_contact_name: "B", delivery_contact_phone: "0123456789", delivery_address_line1: "2 Road", delivery_city: "York", delivery_postcode: "YO1 1AA" };

  it("createJob rejects incomplete data before any job insert", async () => {
    await expect(createJob({ vehicle_reg: "AB1", oneOffJob: true } as any)).rejects.toThrow("Make is required");
    expect(jobsWrites("insert")).toHaveLength(0);
  });

  it("rejects a complete booking that has not been confirmed", async () => {
    await expect(createJob({ ...booking, oneOffJob: true } as any)).rejects.toThrow("Confirm the final booking review");
    expect(jobsWrites("insert")).toHaveLength(0);
  });

  it("createJob keeps the price off the jobs row, writes it to job_pricing and returns it", async () => {
    h.tables.jobs = { data: { id: "j1" }, error: null };

    const job = await createJob({ ...booking, finalReviewConfirmed: true, oneOffJob: true, total_price: 250, caz_ulez_cost: 12, external_job_number: "X" });
    expect(job.total_price).toBe(250);
    expect(jobsWrites("insert")[0]).toEqual({ ...booking, external_job_number: "X", org_id: "org-1", client_id: null, client_company: null, client_name: null, client_email: null });
    expect(pricingWrites()[0]).toEqual({ job_id: "j1", org_id: "org-1", total_price: 250, caz_ulez_cost: 12 });
  });

  it("links a same-organisation client in the initial insert", async () => {
    h.tables.clients = { data: { id: "c1", org_id: "org-1", name: "Contact", company: "Client Ltd", email: "client@example.test" }, error: null };
    h.tables.jobs = { data: { id: "j1" }, error: null };
    await createJob({ ...booking, finalReviewConfirmed: true, client_id: "c1", external_job_number: "X" });
    expect(jobsWrites("insert")[0]).toMatchObject({ client_id: "c1", client_company: "Client Ltd", client_name: "Contact", client_email: "client@example.test" });
  });

  it("rejects a cross-organisation client before inserting a job", async () => {
    h.tables.clients = { data: { id: "c1", org_id: "different-org" }, error: null };
    await expect(createJob({ ...booking, finalReviewConfirmed: true, client_id: "c1" })).rejects.toThrow("organisation");
    expect(jobsWrites("insert")).toHaveLength(0);
  });

  it("rejects an inactive or foreign driver before inserting", async () => {
    h.tables.driver_profiles = { data: null, error: null };
    await expect(createJob({ ...booking, finalReviewConfirmed: true, oneOffJob: true, driver_id: "driver-x" })).rejects.toThrow("active driver");
    expect(jobsWrites("insert")).toHaveLength(0);
    expect(h.calls.filter(c => c.table === "driver_profiles" && c.method === "eq").map(c => c.args)).toContainEqual(["org_id", "org-1"]);
  });

  it("rejects a negative price before inserting", async () => {
    await expect(createJob({ ...booking, finalReviewConfirmed: true, oneOffJob: true, total_price: -1 })).rejects.toThrow("non-negative");
    expect(jobsWrites("insert")).toHaveLength(0);
  });

  it("distinguishes a saved job from a failed pricing write", async () => {
    h.tables.jobs = { data: { id: "j1" }, error: null };
    h.tables.job_pricing = { data: null, error: { message: "pricing failed" } };
    await expect(createJob({ ...booking, finalReviewConfirmed: true, oneOffJob: true, total_price: 250 })).rejects.toMatchObject({ name: "JobCreatedWithFollowupError", jobId: "j1" });
    expect(jobsWrites("insert")).toHaveLength(1);
  });

  it("updateJob splits a mixed edit: job fields to jobs, price to job_pricing", async () => {
    h.tables.jobs = { data: { id: "j1" }, error: null };
    expect((await updateJob("j1", { total_price: 250, vehicle_reg: "ZZ9" })).total_price).toBe(250);
    expect(jobsWrites("update")[0]).toEqual({ vehicle_reg: "ZZ9" });
    expect(pricingWrites()[0]).toEqual({ job_id: "j1", org_id: "org-1", total_price: 250 });
  });

  it("a price-only updateJob does not write the jobs table at all", async () => {
    h.tables.jobs = { data: { id: "j1" }, error: null };
    await updateJob("j1", { total_price: null });
    expect(jobsWrites("update")).toHaveLength(0);
    expect(pricingWrites()[0]).toEqual({ job_id: "j1", org_id: "org-1", total_price: null });
  });

  it("a driver (no pricing rows) gets the job untouched", async () => {
    h.tables.job_pricing = pricing([]);
    h.tables.jobs = { data: [{ id: "j1", total_price: null }], error: null };
    expect((await listJobs())[0].total_price).toBeNull();
  });
});

describe("JSON backup includes the prices", () => {
  it("adds a job_pricing table and counts it", async () => {
    h.tables.job_pricing = pricing([{ job_id: "j1", total_price: 9 }]);
    const res = await exportJsonBackup();
    expect((h.downloaded[0] as any).job_pricing).toEqual([{ job_id: "j1", total_price: 9 }]);
    expect((h.downloaded[0] as any).schemaVersion).toBe("1.2");
    expect(res.counts.job_pricing).toBe(1);
  });

  it("fails loudly if the pricing table cannot be read", async () => {
    h.tables.job_pricing = { data: null, error: { message: "denied" } };
    await expect(exportJsonBackup()).rejects.toThrow("denied");
  });
});

describe("CSV export", () => {
  it("writes the price from job_pricing", async () => {
    h.tables.jobs = { data: [{ id: "j1", total_price: null, rate_per_mile: null }], error: null };
    h.tables.job_pricing = pricing([{ job_id: "j1", total_price: 410, rate_per_mile: 2 }]);
    await exportJobsCsvSql({});
    expect(h.csv[0]).toContain(410);
  });
});

describe("operations bucket 'ready to invoice' counts only priced jobs", () => {
  const q = (data: unknown, error: { message: string } | null = null) => chain({ data, error });

  it("counts jobs whose pricing row (from job_pricing) has a total above zero", async () => {
    h.tables.job_pricing = pricing([
      { job_id: "a", total_price: 100 },
      { job_id: "b", total_price: 0 },
      { job_id: "c", total_price: null },
    ]);
    const ids = ["a", "b", "c", "d"];
    expect(countReadyToInvoice(ids, await fetchPricingByJobId(ids), new Set())).toBe(1);
  });

  it("is 0 with no candidates, and unknown (null, not 0) if a query fails", async () => {
    expect(await fetchAllIds(() => q([]))).toEqual([]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(fetchAllIds(() => q(null, { message: "boom" }))).rejects.toThrow("boom");
    expect(await countOrNull(chain({ count: null, error: { message: "boom" } }))).toBeNull();
    warn.mockRestore();
  });
});

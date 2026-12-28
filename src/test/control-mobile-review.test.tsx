import { dispatchStatus } from "@/features/jobs/selectors";
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReceiptPreview } from "@/features/control/components/ReceiptPreview";
import { MarginCard } from "@/features/control/components/MarginCard";
import { useClosureReviewQueue, useClosureKpis, selectClosureRows } from "@/features/control/hooks/useClosureReview";
import { useProfitabilityData, costReason } from "@/features/control/hooks/useControlProfitabilityData";
import type { FinanceRow } from "@/features/control/hooks/useControlFinanceData";

const h = vi.hoisted(() => ({ fail: "", sign: vi.fn(), expenses: false }));
vi.mock("@/lib/mediaResolver", () => ({ resolveMediaUrlAsync: async (url: string) => url }));
vi.mock("@/lib/jobPricingApi", () => ({ withPricing: async (rows: object[]) => rows.map(row => ({ ...row, total_price: 350 })) }));
vi.mock("@/lib/driverPayLegacyTerms", () => ({ fetchLegacyPayTerms: async () => new Map() }));
vi.mock("@/features/driver-pay/jobCosts", () => ({ fetchJobCosts: async () => new Map() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  storage: { from: () => ({ createSignedUrl: h.sign }) },
  from(table: string) {
    let ids: string[] = [], recent = false;
    return {
      select() { return this; }, order() { return this; }, is() { return this; }, not() { return this; },
      eq(key: string) { if (key === "status") recent = true; return this; },
      in(key: string, values: string[]) { if (key === "job_id") ids = values; return this; },
      gte() { return this; },
      async range(start: number, end: number) {
        if (table === h.fail) return { error: new Error("offline") };
        const jobs = Array.from({ length: recent && !h.expenses ? 52 : 201 }, (_, i) => ({
          id: (recent && !h.expenses ? "done" : "j") + i, status: recent ? "completed" : "pod_ready",
          updated_at: new Date().toISOString(), has_delivery_inspection: true, has_pickup_inspection: true,
          vehicle_reg: "AB12 CDE", completed_at: "2026-10-12T10:00:00Z",
        }));
        const inspections = ids.map(id => ({ id, job_id: id, driver_signature_url: "signed", customer_signature_url: id === "j200" ? "" : "signed" }));
        const costs = ids.includes("j200") ? Array.from({ length: 201 }, (_, i) => ({ id: String(i), job_id: "j200", amount: 1, amount_charged: 0.5 })) : [];
        const rows = table === "jobs" ? jobs : table === "inspections" ? inspections : costs;
        return { count: rows.length, data: rows.slice(start, end + 1), error: null };
      },
    };
  },
} }));
beforeEach(() => { h.fail = ""; h.expenses = false; h.sign.mockReset(); });
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
it("loads older and recent PODs beyond the former limits, including last-page signatures", async () => {
  const { result } = renderHook(useClosureReviewQueue, { wrapper: wrapper() });
  await waitFor(() => expect(result.current.data?.queue).toHaveLength(201));
  expect(result.current.data?.recentlyCompleted).toHaveLength(52);
  expect(result.current.data?.queue[200].evidence).toBe("missing_signatures");
  expect(result.current.data?.queue[199].evidence).toBe("complete");
});
it("does not turn a failed signature read into missing signatures", async () => {
  h.fail = "inspections";
  const { result } = renderHook(useClosureReviewQueue, { wrapper: wrapper() });
  await waitFor(() => expect(result.current.data?.signaturesUnknown).toBe(true));
  expect(result.current.data?.queue).toHaveLength(201);
  expect(selectClosureRows(result.current.data, "missing_signatures")).toHaveLength(0);
  expect(selectClosureRows(result.current.data, "ready")).toHaveLength(0);
});
it("rejects unavailable counts", async () => {
  const { result } = renderHook(useClosureKpis, { wrapper: wrapper() });
  await waitFor(() => expect(result.current.isError).toBe(true));
});
it("totals all cost pages and explains provisional amounts in the job card", async () => {
  h.expenses = true;
  const { result } = renderHook(() => useProfitabilityData("all"), { wrapper: wrapper() });
  await waitFor(() => expect(result.current.data?.rows).toHaveLength(201));
  const row = result.current.data!.rows.find(r => r.id === "j200")!;
  expect(row).toMatchObject({ loggedExpenses: 201, rechargedRevenue: 100.5, revenue: 450.5, margin: 249.5, costIncomplete: true });
  const card = (missing: boolean) => <MemoryRouter><MarginCard row={{ ...row, priceMissing: missing }} href="/jobs/j200" /></MemoryRouter>;
  const view = render(card(false));
  expect(screen.getByText(/No pay record/)).toBeVisible();
  fireEvent.click(screen.getByText("View calculation"));
  expect(screen.getByText("£100.50")).toBeVisible();
  expect(screen.getByRole("link")).toHaveAttribute("href", "/jobs/j200");
  view.rerender(card(true));
  expect(screen.getByText(/Excluded from totals/)).toBeVisible();
});
it("distinguishes unavailable, pending, incomplete and settled amounts", () => {
  const record = { expenses: 3, remuneration: 30, incomplete: true, payPending: true };
  expect(costReason(null)).toMatch(/unavailable/);
  expect(costReason(new Map(), record)).toMatch(/Driver pay/);
  expect(costReason(new Map(), { ...record, payPending: false })).toMatch(/Expense/);
  expect(costReason(new Map(), { ...record, payPending: false, incomplete: false })).toBeUndefined();
});

const row = { id: "e", amount: 12, category: "Fuel", receipts: [
  { id: "r", expense_id: "e", backend: "supabase", backend_ref: "e/r.jpg" },
  { id: "s", expense_id: "e", url: "second.jpg" },
  { id: "other", expense_id: "x", url: "other.jpg" },
] } as FinanceRow;
it("retries receipt loading, supports zoom, and isolates the selected expense", async () => {
  h.sign.mockResolvedValueOnce({ error: true }).mockResolvedValue({ data: { signedUrl: "first.jpg" } });
  const close = vi.fn();
  render(<ReceiptPreview row={row} close={close} />);
  fireEvent.click(await screen.findByText("Try again"));
  expect(h.sign).toHaveBeenCalledWith("e/r.jpg", 300);
  const img = await screen.findByAltText("Expense receipt");
  fireEvent.load(img);
  fireEvent.click(screen.getByText("Zoom in"));
  fireEvent.click(screen.getByText("Fit width"));
  fireEvent.click(screen.getByText("Next"));
  expect(await screen.findByAltText("Expense receipt")).toHaveAttribute("src", "second.jpg");
  expect(screen.getByText("2 of 2")).toBeVisible();
  fireEvent.click(screen.getByText("Previous"));
  fireEvent.error(await screen.findByAltText("Expense receipt"));
  expect(screen.getByRole("alert")).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(close).toHaveBeenCalledTimes(1);
});

it("only shows completion once the controller has closed the job", () => {
  const job = { id: "a", updated_at: "2026-12-27T09:00:00Z" };
  expect(dispatchStatus({ ...job, status: "pod_ready" })).toMatchObject({ label: "POD review", tone: "info" });
  expect(dispatchStatus({ ...job, status: "delivery_complete" })).toMatchObject({ label: "Delivered · review", tone: "info" });
  expect(dispatchStatus({ ...job, status: "completed" }).label).toBe("COMPLETED");
});

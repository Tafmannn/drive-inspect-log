/** The desktop Finance and Profitability pages: nothing unknown is ever counted as nothing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ExpenseWithJob } from "@/lib/expenseApi";
import type { ProfitabilityRow } from "@/features/control/hooks/useControlProfitabilityData";

const h = vi.hoisted(() => ({ desktop: true, fail: false, rows: [] as unknown[], profit: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/lib/expenseApi", async (real) => ({ ...(await real<object>()), listExpenses: async () => { if (h.fail) throw new Error("offline"); return h.rows; } }));
vi.mock("@/features/control/hooks/useControlProfitabilityData", async (real) => ({ ...(await real<object>()), useProfitabilityData: () => h.profit }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));

import { Finance, Profitability } from "@/features/control/desktop/money";
import { byCategory, bySpendingNeed, inPeriod, periodStart, spendingHeadline } from "@/features/control/desktop/money/spending";
import { byClient, byProfitNeed, findProfit, leftText, profitHeadline } from "@/features/control/desktop/money/profit";
import { ukToday } from "@/lib/collectionDate";
import { address, openDesk } from "./helpers/openDesk";

const TODAY = "2026-11-20";
const spend = (id: string, amount: number, date: string, receipt = true, over = {}) => ({ id, job_id: "j1", amount, date, category: "Fuel", label: null, notes: null, supplier: null, billable_on_pod: false, created_at: date, receipts: receipt ? [{ url: "https://x/r.jpg" }] : [], job_reg: "AB12 CDE", job_number: "AX-1", ...over }) as unknown as ExpenseWithJob;
const job = (id: string, over: Partial<ProfitabilityRow> = {}): ProfitabilityRow => ({ id, jobId: id, jobNumber: id, vehicleReg: `${id} AAA`, clientName: "Demo", driverName: "Amy", driverId: "d1", completedAt: "2026-11-18T10:00:00Z", revenue: 100, rechargedRevenue: 0, loggedExpenses: 20, driverCost: 50, cost: 70, margin: 30, marginPct: 30, costIncomplete: false, priceMissing: false, ...over });
const unpriced = job("P", { revenue: 0, margin: -70, marginPct: null, priceMissing: true });
const unpaid = job("U", { driverCost: null, cost: 20, margin: 80, marginPct: 80, costIncomplete: true });
const lost = job("L", { revenue: 40, margin: -30, marginPct: -75, clientName: "demo" });

describe("spending", () => {
  it("covers whole days and puts expenses with no receipt first", () => {
    expect([periodStart("7d", TODAY), periodStart("30d", TODAY), periodStart("12m", TODAY), periodStart("all", TODAY)]).toEqual(["2026-11-14", "2026-10-22", "2025-11-20", null]);
    const rows = [spend("a", 10, "2026-11-19"), spend("b", 5.1, "2026-11-01", false), spend("c", 5.2, "2026-11-13", false)];
    expect(inPeriod(rows, "7d", TODAY).map((r) => r.id)).toEqual(["a"]);
    expect([...rows].sort(bySpendingNeed).map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(spendingHeadline(rows, TODAY)).toEqual({ title: "Two expenses have no receipt.", detail: "£10.30 with nothing to back it up. £10.00 spent in the last 7 days." });
  });
  it("adds the small ones together so the parts make the whole", () => {
    const parts = byCategory([["A", 50], ["B", 20], ["C", 15], ["D", 10], ["", 5]].map(([category, amount]) => ({ category: category as string, amount: amount as number })), 3);
    expect(parts.map((p) => [p.name, p.amount, p.count])).toEqual([["A", 50, 1], ["B", 20, 1], ["Everything else", 30, 3]]);
    expect(parts.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1);
  });
});

describe("what each job left", () => {
  it("never calls a job with no price a loss, or counts its costs in the total", () => {
    expect(leftText(unpriced)).toEqual({ main: "Not known", sub: "No price", tone: "warning" });
    expect(leftText(unpaid).sub).toBe("before driver pay");
    expect(profitHeadline([job("A"), unpriced, unpaid], "12m")).toEqual({ title: "£110.00 left from 2 jobs in the last 12 months.", detail: "You charged £200.00 and £90.00 of costs are recorded. Driver pay isn't known for 1 of them, so the real figure is lower. One job has no price and isn't counted." });
    expect(profitHeadline([unpriced], "30d").title).toBe("No finished job in the last 30 days has a price.");
  });
  it("puts losses first, then jobs with no price, and finds each kind", () => {
    const all = [job("A"), unpaid, unpriced, lost];
    expect([...all].sort(byProfitNeed).map((r) => r.id)).toEqual(["L", "P", "A", "U"]);
    expect((["lost", "price", "pay"] as const).map((k) => findProfit(all, k, "").map((r) => r.id))).toEqual([["L"], ["P"], ["U"]]);
  });
  it("adds up each client, whatever the capitals, and says what isn't in the sum", () => {
    expect(byClient([job("A"), lost, unpriced])).toEqual([{ name: "Demo", jobs: 3, revenue: 140, cost: 140, left: 0, unpriced: 1, unpaid: 0, share: 0 }]);
  });
});

const PAGES = { "/control/finance": <Finance />, "/control/profitability": <Profitability /> };
beforeEach(() => { h.desktop = true; h.fail = false; h.rows = [spend("a", 10, ukToday()), spend("b", 5, ukToday(), false)]; h.profit = { data: { rows: [job("A"), unpriced], kpis: {} }, isLoading: false, isError: false, refetch: vi.fn() }; });
describe("the desktop money pages", () => {
  it("keeps the phone design on a phone", async () => { h.desktop = false; openDesk("/control/finance", PAGES); expect(await screen.findByText("Touch page")).toBeInTheDocument(); });
  it("opens on the expense with no receipt and leads to adding it, then back", async () => {
    openDesk("/control/finance?receipt=without", PAGES);
    const panel = await screen.findByRole("complementary", { name: "Selected expense" });
    expect(await within(panel).findByRole("heading", { name: "£5.00 for fuel" })).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("link", { name: "Add receipt" }));
    expect(address()).toBe("/expenses/b/edit?from=%2Fcontrol%2Ffinance%3Freceipt%3Dwithout");
  });
  it("offers a retry when expenses don't load, rather than saying there are none", async () => {
    h.fail = true; openDesk("/control/finance", PAGES);
    expect(await screen.findByText("Unable to load expenses")).toBeInTheDocument();
    expect(screen.queryByText(/No expenses/)).toBeNull();
  });
  it("adds jobs up by client, and opens that client's jobs", async () => {
    openDesk("/control/profitability", PAGES);
    fireEvent.click(await screen.findByRole("button", { name: "By client" }));
    fireEvent.click(await screen.findByText("Demo"));
    await waitFor(() => expect(address()).toBe("/control/profitability?search=Demo"));
  });
  it("keeps the last figures and says so when a refresh fails", async () => {
    h.profit = { ...h.profit, isError: true }; openDesk("/control/profitability", PAGES);
    expect(await screen.findByText(/couldn't be refreshed/)).toBeInTheDocument();
  });
});

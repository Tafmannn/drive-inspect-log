/** Pages opened from a job that was opened from Driver Pay come back to that job, not to Driver Pay. */
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

const job = { id: "j1", vehicle_reg: "AB12 CDE", external_job_number: "AX-1", status: "completed" };
const expense = { id: "e1", amount: 12.5, category: "Fuel", date: "2026-12-18", label: "Diesel", receipts: [] };
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/hooks/useExpenses", () => ({ useExpenses: () => ({ data: [expense] }), useExpenseTotals: () => ({}), useJobExpenses: () => ({ data: [expense], isLoading: false }) }));
vi.mock("@/hooks/useJobs", async (real) => ({ ...(await real<object>()), useJob: () => ({ data: job, isLoading: false }), useSuperAdminOverrideStatus: () => ({ isPending: false, mutateAsync: vi.fn() }) }));
vi.mock("@/hooks/useDriverGate", () => ({ useDriverGate: () => ({ isDriverOnly: false, driverProfileId: null }) }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, isAdmin: true, isSuperAdmin: true }) }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>Go back</button> }));

import { Expenses } from "@/pages/Expenses";
import { SuperAdminJobCorrections } from "@/pages/SuperAdminPages";

const JOB = `/jobs/j1?from=${encodeURIComponent("/control/driver-pay?section=earnings")}`;
const from = `from=${encodeURIComponent(JOB)}`;
function open(path: string, history = true) {
  const entries = [...(history ? [JOB] : []), { pathname: path.split("?")[0], search: `?${path.split("?")[1]}`, state: history ? { backTo: JOB } : null }];
  const router = createMemoryRouter([{ path: "/expenses", element: <Expenses /> }, { path: "/super-admin/jobs/:jobId/corrections", element: <SuperAdminJobCorrections /> }, { path: "*", element: <p>Elsewhere</p> }], { initialEntries: entries, initialIndex: entries.length - 1 });
  render(<RouterProvider router={router} />);
  return () => router.state.location.pathname + router.state.location.search;
}
const click = async (name: string | RegExp) => { fireEvent.click(await screen.findByRole("button", { name })); await screen.findByText("Elsewhere"); };

describe("Back from a page of a job", () => {
  it.each([true, false])("goes from expenses and corrections to the job (history: %s)", async (history) => {
    let at = open(`/expenses?jobId=j1&${from}`, history);
    await click("Go back"); expect(at()).toBe(JOB);
    document.body.innerHTML = "";
    at = open(`/super-admin/jobs/j1/corrections?${from}`, history);
    await click("Go back"); expect(at()).toBe(JOB);
    document.body.innerHTML = "";
    at = open(`/super-admin/jobs/j1/corrections?${from}`, history);
    await click("Return to job"); expect(at()).toBe(JOB);
  });
  it("lets the expense form come back to the job's expenses, with the way back to the job", async () => {
    const start = `/expenses?jobId=j1&${from}`, at = open(start);
    await click(/Add expense/i);
    expect(new URLSearchParams(at().split("?")[1]).get("from")).toBe(start);
  });
  it("keeps the corrections list as Back when nobody came from a job", async () => {
    const at = open("/super-admin/jobs/j1/corrections?x=1", false);
    await click("Go back"); expect(at()).toBe("/super-admin/jobs?".slice(0, -1));
  });
});

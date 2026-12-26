/** The desktop Exports page: what is missing before anything is handed over, and never a total made from a failed read. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { openDesk } from "./helpers/openDesk";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const h = vi.hoisted(() => ({ acc: {} as Record<string, unknown>, set: {} as Record<string, unknown>, jobs: vi.fn(), pack: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/features/accounts/hooks/useAccounts", async (real) => ({ ...(await real<object>()), useAccountsData: () => h.acc }));
vi.mock("@/features/invoicing/hooks/useInvoiceSettings", () => ({ useOrgInvoiceSettings: () => h.set }));
vi.mock("@/features/accounts/api/accountsPack", () => ({ buildAccountsPack: h.pack }));
vi.mock("@/features/exports/api/exportQueries", () => ({ exportJobsCsvSql: h.jobs, exportInspectionsCsvSql: vi.fn(), exportExpensesCsvSql: vi.fn() }));

let Exports: typeof import("@/features/control/desktop/exports").Exports;
beforeAll(async () => { ({ Exports } = await import("@/features/control/desktop/exports")); }, 60_000);
const open = () => openDesk("/control/exports", { "/control/exports": <Exports /> });

beforeEach(() => {
  h.jobs.mockReset().mockResolvedValue(3); h.pack.mockReset();
  h.set = { data: { vatRegistered: false }, isError: false, refetch: vi.fn() };
  h.acc = { data: { invoices: [], expenses: [] }, isLoading: false, error: null, isError: false, refetch: vi.fn() };
});

describe("Exports on a desktop", () => {
  it("says a quiet month is empty, not in order", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/nothing recorded yet/);
  });
  it("shows no totals and no accounts files when the figures didn't load", async () => {
    h.acc = { data: undefined, isLoading: false, error: new Error("x"), isError: true, refetch: vi.fn() };
    open();
    expect(await screen.findByText(/Unable to load the accounts figures/i)).toBeInTheDocument();
    expect(screen.queryByText("Income before VAT")).toBeNull();
    expect(screen.getByRole("button", { name: "Download accounts pack" })).toBeDisabled();
  });
  it("downloads jobs for the chosen dates, and not for dates the wrong way round", async () => {
    open();
    const from = await screen.findByLabelText("From");
    fireEvent.change(from, { target: { value: "10/12/2026" } }); fireEvent.blur(from);
    const to = screen.getByLabelText("To");
    fireEvent.change(to, { target: { value: "01/12/2026" } }); fireEvent.blur(to);
    expect(screen.getByRole("button", { name: "Download jobs" })).toBeDisabled();
    fireEvent.change(to, { target: { value: "20/12/2026" } }); fireEvent.blur(to);
    fireEvent.click(screen.getByRole("button", { name: "Download jobs" }));
    await waitFor(() => expect(h.jobs).toHaveBeenCalledWith({ dateFrom: "2026-12-10", dateTo: "2026-12-20" }));
    expect(h.pack).not.toHaveBeenCalled();
  });
});

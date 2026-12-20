import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ResetPassword } from "@/pages/ResetPassword";
import PortalInvoices from "@/features/portal/pages/PortalInvoices";
import { FinanceAlertsPanel } from "@/features/driver-pay/components/Batch05Controls";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  session: null as boolean | null,
  save: vi.fn(),
  status: "paid",
  loading: false,
  error: false,
}));
vi.mock("@/hooks/useEmailLinkSession", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useEmailLinkSession")>(),
  useEmailLinkSession: () => ({ hasSession: state.session, linkError: null, saveNewPassword: state.save }),
}));
vi.mock("@/features/portal/api", () => ({
  usePortalContext: () => ({}),
  usePortalInvoices: () => ({ data: [{ status: state.status, total: 45, due_date: null }], isLoading: state.loading, error: state.error }),
}));
vi.mock("@/features/driver-pay/workspaceApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/driver-pay/workspaceApi")>(),
  payRpc: async () => ["high", "medium", "low"].map(severity => ({
    severity, code: "test_alert", occurred_at: "2026-12-19T09:00", amount_minor: "100",
  })),
}));

describe("Context-specific feedback", () => {
  it("shows a labelled severity for each finance alert", async () => {
    render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
      <FinanceAlertsPanel org="fixture" drivers={[]} />
    </QueryClientProvider></MemoryRouter>);
    expect(await screen.findByText("High")).toHaveClass("text-destructive");
    expect(screen.getByText("Medium")).toHaveClass("text-warning");
    expect(screen.getByText("Low")).toHaveClass("text-muted-foreground");
  });

  it("distinguishes invoice loading, network failure and an empty unpaid filter", () => {
    const page = () => <MemoryRouter initialEntries={["/invoices?show=unpaid"]}><PortalInvoices /></MemoryRouter>;
    state.loading = true;
    const view = render(page());
    expect(screen.queryByText(/Nothing to pay. You're/)).toBeNull();
    state.loading = false;
    state.error = true;
    view.rerender(page());
    expect(screen.getByText(/couldn't load your invoices/)).toBeVisible();
    state.error = false;
    view.rerender(page());
    expect(screen.getByText(/Nothing to pay. You're/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
  });

  it("shows the correct paid filter message when only unpaid invoices exist", () => {
    state.status = "issued";
    render(<MemoryRouter initialEntries={["/invoices?show=paid"]}><PortalInvoices /></MemoryRouter>);
    expect(screen.getByText("No paid invoices yet.")).toBeVisible();
  });

  it("separates session verification, expired link, validation and confirmed reset", async () => {
    const page = () => <MemoryRouter><ResetPassword /></MemoryRouter>;
    state.session = null;
    const view = render(page());
    expect(screen.getByText(/Verifying your reset link/)).toBeVisible();
    state.session = false;
    view.rerender(page());
    expect(screen.getByText(/This reset link is invalid/)).toHaveClass("auth-warning");
    state.session = true;
    view.rerender(page());
    const password = screen.getByLabelText("New password");
    const confirmation = screen.getByLabelText("Confirm password");
    fireEvent.change(password, { target: { value: "Example-only-123!" } });
    fireEvent.change(confirmation, { target: { value: "Different-123!" } });
    const submit = screen.getByRole("button", { name: "Update password" });
    fireEvent.click(submit);
    expect(screen.getByRole("alert")).toHaveClass("auth-error");
    expect(state.save).not.toHaveBeenCalled();
    fireEvent.change(confirmation, { target: { value: "Example-only-123!" } });
    state.save.mockResolvedValueOnce(true);
    fireEvent.click(submit);
    expect(await screen.findByText("Password updated")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

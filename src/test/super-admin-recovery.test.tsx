import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { SuperAdminAudit, SuperAdminErrors, SuperAdminJobs, SuperAdminOrgs, SuperAdminUsers } from "@/pages/SuperAdminPages";

const api = vi.hoisted(() => ({ read: vi.fn(), create: vi.fn(), toast: vi.fn() }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: () => null }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/lib/adminApi", () => ({ createOrganisation: api.create }));
vi.mock("@/hooks/use-toast", () => ({ toast: api.toast }));
vi.mock("@/features/users/components/UserManagementPanel", () => ({
  UserManagementPanel: ({ initialCreate }: { initialCreate: boolean }) => <p>{initialCreate ? "Create user" : "User list"}</p>,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select() { return this; },
      eq() { return this; },
      in() { return this; },
      order() { return table === "organisations" ? api.read(table) : this; },
      limit() { return api.read(table); },
    }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.read.mockResolvedValue({ data: [], error: null });
});

it.each([
  [SuperAdminAudit, "admin_audit_log", "No audit entries yet."],
  [SuperAdminErrors, "client_logs", "No errors logged."],
  [SuperAdminOrgs, "organisations", "No organisations found."],
  [SuperAdminJobs, "jobs", "No jobs found."],
] as const)("distinguishes failed reads from empty results and retries %s", async (Page, table, empty) => {
  api.read.mockResolvedValueOnce({ error: { message: "Temporarily offline" } });
  render(<MemoryRouter><Page /></MemoryRouter>);
  expect(await screen.findByText("Temporarily offline")).toBeVisible();
  expect(screen.queryByText(empty)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(api.read).toHaveBeenLastCalledWith(table);
  expect(api.read).toHaveBeenCalledTimes(2);
});

it.each([null, "offline", {}, { message: 42 }])("gives a readable message for unexpected rejection %j", async error => {
  api.read.mockRejectedValueOnce(error);
  render(<MemoryRouter><SuperAdminAudit /></MemoryRouter>);
  expect(await screen.findByText(/request could not be completed/i)).toBeVisible();
});

it("shows audit records with and without a changed value", async () => {
  const row = { created_at: "2026-12-01T10:00:00Z", performed_by_email: "test@example.invalid" };
  api.read.mockResolvedValueOnce({ data: [
    { ...row, id: "1", action: "updated", after_state: { status: "active" } },
    { ...row, id: "2", action: "viewed", after_state: null },
  ] });
  render(<MemoryRouter><SuperAdminAudit /></MemoryRouter>);
  expect(await screen.findByText("updated")).toBeVisible();
  expect(screen.getByText("viewed")).toBeVisible();
  expect(screen.getByText(/"status":"active"/)).toBeVisible();
  expect(screen.queryByText("null")).toBeNull();
});

it("opens the create shortcut and keeps the name after a failed attempt", async () => {
  api.create.mockRejectedValueOnce({ message: "Name already used" }).mockResolvedValueOnce({});
  render(<MemoryRouter initialEntries={[{ pathname: "/super-admin/orgs", state: { openCreate: true } }]}><SuperAdminOrgs /></MemoryRouter>);
  const dialog = within(await screen.findByRole("dialog"));
  const name = dialog.getByRole("textbox");
  fireEvent.change(name, { target: { value: "Sample depot" } });
  const button = dialog.getByRole("button", { name: "Create" });
  fireEvent.click(button);
  await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "Name already used" })));
  expect(name).toHaveValue("Sample depot");
  fireEvent.change(name, { target: { value: "  Second depot " } });
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.create).toHaveBeenLastCalledWith("Second depot");
});

function ShortcutState() {
  const location = useLocation();
  return <output>{location.search + location.hash + String(location.state?.openCreate)}</output>;
}

it.each([true, false])("distinguishes user creation from management and consumes the shortcut once (%s)", async openCreate => {
  render(<MemoryRouter initialEntries={[{ pathname: "/super-admin/users", search: "?org=test", hash: "#users", state: { openCreate } }]}>
    <SuperAdminUsers /><ShortcutState />
  </MemoryRouter>);
  expect(await screen.findByText("?org=test#usersfalse")).toBeVisible();
  expect(screen.getByText(openCreate ? "Create user" : "User list")).toBeVisible();
});

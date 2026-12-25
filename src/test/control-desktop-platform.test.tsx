/** The desktop Super Admin pages: who gets them, what each one shows and changes, and what they say when something did not load. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({
  desktop: true, folded: false, tables: {} as Record<string, Record<string, unknown>[]>, fail: new Set<string>(), attention: {} as Record<string, unknown>,
  calls: [] as { table: string; op: string; args: unknown[] }[], rpc: vi.fn(), createOrg: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    let rows = h.tables[table] ?? [];
    let one = false;
    const answer = () => (h.fail.has(table) ? { data: null, error: { message: "offline" } } : { data: one ? rows[0] ?? null : rows, error: null });
    const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, no) };
    for (const op of ["select", "in", "is", "or", "not", "lt", "gte", "lte", "order", "limit", "range", "update", "insert", "neq", "gt", "filter"]) chain[op] = (...args: unknown[]) => { h.calls.push({ table, op, args }); return chain; };
    chain.eq = (key: string, value: unknown) => { h.calls.push({ table, op: "eq", args: [key, value] }); if (key === "id") rows = rows.filter((r) => r.id === value); return chain; };
    chain.maybeSingle = chain.single = () => { one = true; return chain; };
    return chain;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { from, rpc: h.rpc, channel: () => channel, removeChannel: () => {} } };
});
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: true, user: { id: "u1", name: "Alex Morgan", email: "alex@example.com", roles: ["SUPERADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/features/control/desktop/useMenuRail", () => ({ useMenuRail: () => [h.folded, () => {}] }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => ({ plan: null }), useNow: () => new Date("2026-11-20T11:20:00Z") }));
vi.mock("@/features/attention/hooks/useAttentionData", () => ({ useAttentionData: () => h.attention }));
vi.mock("@/features/control/components/NotificationsPopover", () => ({ NotificationsPopover: () => null }));
vi.mock("@/features/control/components/CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("@/lib/adminApi", async (load) => ({ ...(await load<object>()), createOrganisation: h.createOrg }));
vi.mock("@/features/users/components/UserManagementPanel", () => ({
  UserManagementPanel: ({ initialCreate, renderHeader, wrap }: { initialCreate?: boolean; renderHeader: (p: object) => React.ReactNode; wrap: (c: React.ReactNode) => React.ReactNode }) => <>{renderHeader({ selectedUserId: null })}{wrap(<p>{initialCreate ? "New user form" : "User list"}</p>)}</>,
}));

import { Toaster } from "@/components/ui/toaster";
import { BySize } from "@/features/control/desktop/BySize";
import { PlatformLayout } from "@/features/control/desktop/platform/PlatformLayout";
import * as P from "@/features/control/desktop/platform";

const TODAY = "2026-11-20";
const org = (id: string, name: string, over = {}) => ({
  id, name, legal_name: `${name} Ltd`, company_number: "01234567", registered_address: "1 Example Road", trading_address: null, main_contact_name: "Pat Lane", main_contact_email: "pat@example.com", main_contact_phone: "0113 496 0000",
  logo_url: "https://img/logo.png", primary_colour: "navy", billing_plan: "growth", max_users: 10, vat_registered: false, vat_number: null, bank_name: "Example Bank", bank_account_name: `${name} Ltd`, bank_sort_code: "112233", bank_account_number: "12345678", status: "active", created_at: "2026-03-02T09:00:00Z", ...over,
});
const user = (id: string, name: string, role: string, org_id: string) => ({ auth_user_id: id, display_name: name, first_name: null, last_name: null, email: `${id}@example.com`, org_id, role, account_status: "active" });
const log = (id: string, event: string, at: string, org_id: string, job_id: string | null = null) => ({ id, event, severity: "error", message: null, created_at: `${TODAY}T${at}:00Z`, job_id, user_id: "u2", context: { org_id } });
const job = (id: string, reg: string, status = "in_transit", over = {}) => ({ id, org_id: "o1", external_job_number: `AX-${id}`, vehicle_reg: reg, vehicle_make: "Ford", vehicle_model: "Transit", status, driver_id: "d1", driver_name: "Sam Reed", pickup_city: "Bristol", delivery_city: "Cardiff", job_date: TODAY, updated_at: `${TODAY}T10:00:00Z`, driver_profiles: null, ...over });
const alert = (over = {}) => ({ id: "x1", title: "Completed job has no price", detail: "Add a price", severity: "high", category: "billing", orgId: "o2", orgName: "Test Movers", jobId: "j1", jobNumber: "AX-j1", createdAt: `${TODAY}T09:00:00Z`, actionLabel: "View job", actionRoute: "/jobs/j1", ...over });

const Where = () => { const l = useLocation(); return <output>{l.pathname + l.search + l.hash}</output>; };
function open(path: string | { pathname: string; state: unknown }) {
  const page = (at: string, desktop: React.ReactNode) => <Route path={at} element={<BySize touch={<p>Touch page</p>} desktop={desktop} />} />;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Where /><Toaster />
        <Routes>
          <Route element={<PlatformLayout />}>
            {page("/super-admin", <P.PlatformOverview />)}{page("/super-admin/orgs", <P.PlatformOrganisations />)}{page("/super-admin/orgs/:orgId", <P.PlatformOrganisation />)}{page("/super-admin/users", <P.PlatformUsers />)}
            {page("/super-admin/jobs", <P.PlatformCorrections />)}{page("/super-admin/jobs/:jobId/corrections", <P.PlatformCorrections />)}{page("/super-admin/audit", <P.PlatformChanges />)}
            {page("/super-admin/errors", <P.PlatformProblems />)}{page("/super-admin/attention", <P.PlatformAlerts />)}{page("/super-admin/settings", <P.PlatformSettings />)}
          </Route>
          <Route path="*" element={<p>Elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const title = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });
const table = (name: string | RegExp) => screen.findByRole("region", { name }).then(within);
const panel = (name: string | RegExp) => within(screen.getByRole("complementary", { name }));
const where = () => document.querySelector("output")!.textContent;

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${TODAY}T11:20:00Z`)); });
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.desktop = true; h.folded = false; h.calls = []; h.fail = new Set();
  h.rpc.mockResolvedValue({ data: null, error: null });
  h.attention = { data: { exceptions: [], acknowledgedExceptions: [], acknowledgedCount: 0, incomplete: false }, isLoading: false, isError: false, refetch: vi.fn() };
  h.tables = {
    organisations: [org("o1", "Axentra"), org("o2", "Test Movers", { vat_registered: true })],
    user_profiles: [user("u1", "Alex Morgan", "super_admin", "o1"), user("u2", "Sam Reed", "driver", "o1"), user("u3", "Bea Lunt", "admin", "o2")],
    jobs: [job("j1", "LN19 FTO"), job("j2", "GK18 ZEA", "completed", { org_id: "o2" })],
    client_logs: [log("l1", "upload_failed", "11:00", "o2", "j1"), log("l2", "upload_failed", "08:40", "o2", "j2"), log("l3", "duplicate_job_skipped", "07:55", "o1")],
    admin_audit_log: [
      { id: "c1", action: "set_role", performed_by: "u1", performed_by_email: null, target_user_id: "u3", target_org_id: "o2", before_state: { role: "driver" }, after_state: { role: "admin" }, created_at: `${TODAY}T10:30:00Z` },
      { id: "c2", action: "update_profile", performed_by: "u1", performed_by_email: null, target_user_id: "u2", target_org_id: "o1", before_state: { phone: null }, after_state: { phone: "0113 496 0002" }, created_at: `${TODAY}T10:00:00Z` },
    ],
    job_status_overrides: [{ id: "v1", actor_id: "u1", job_id: "j1", org_id: "o1", from_status: "completed", to_status: "pod_ready", reason: "Signed POD needs checking again", created_at: `${TODAY}T11:14:00Z`, jobs: { vehicle_reg: "LN19 FTO" } }],
  };
});

describe("who gets the desktop pages", () => {
  it("puts the desktop menu round them on a computer", async () => {
    open("/super-admin");
    await title("One of two organisations needs something from you.");
    const pages = within(await screen.findByRole("list", { name: "Super Admin pages" }));
    expect(pages.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/super-admin/orgs", "/super-admin/errors", "/super-admin/audit", "/super-admin/users", "/super-admin/jobs", "/super-admin/vehicle-images", "/super-admin/settings"]);
    expect(pages.getByRole("link", { name: /^Organisations/ }).textContent).toBe("Organisations2");
    expect(pages.getByRole("link", { name: /^Problems/ }).textContent).toBe("Problems1");
  });
  it("lists the pages along the top while the menu is folded", async () => {
    h.folded = true;
    open("/super-admin/audit");
    const row = within(await screen.findByRole("navigation", { name: "Super Admin pages" }));
    expect(row.getAllByRole("link")).toHaveLength(7);
    expect(row.getByRole("link", { name: "Changes" }).getAttribute("aria-current")).toBe("true");
  });
  it("leaves phones and small tablets on the touch page, with nothing round it and nothing loaded", () => {
    h.desktop = false;
    open("/super-admin/orgs");
    expect(screen.getByText("Touch page")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(h.calls).toEqual([]);
  });
  it("leaves a count out of the menu when it did not load", async () => {
    h.fail = new Set(["client_logs", "user_profiles"]);
    open("/super-admin");
    const pages = within(await screen.findByRole("list", { name: "Super Admin pages" }));
    await waitFor(() => expect(pages.getByRole("link", { name: /^Organisations/ }).textContent).toBe("Organisations2"));
    expect(pages.getByRole("link", { name: /^Problems/ }).textContent).toBe("Problems");
    expect(pages.getByRole("link", { name: /^Users/ }).textContent).toBe("Users");
  });
});

describe("the overview", () => {
  it("opens the most urgent organisation, with its next step", async () => {
    open("/super-admin");
    await title("One of two organisations needs something from you.");
    const side = panel("Selected");
    expect(side.getByRole("heading", { level: 2 }).textContent).toBe("Test Movers");
    expect(side.getByRole("link", { name: "Add the number" }).getAttribute("href")).toBe("/super-admin/orgs/o2/complete");
    expect((await table("Problems today")).getByText("2 times")).toBeTruthy();
  });
  it("shows whatever is picked, from any of the three lists", async () => {
    open("/super-admin");
    fireEvent.click((await table("Recent changes")).getByText("Made Bea Lunt an admin"));
    expect(panel("Selected").getByText("Made Bea Lunt an admin")).toBeTruthy();
    fireEvent.click((await table("Problems today")).getByText("Photos didn't upload"));
    expect(panel("Selected").getByRole("heading", { level: 2 }).textContent).toBe("Photos didn't upload");
    fireEvent.click((await table("Organisations")).getByText("Axentra"), { detail: 1 });
    expect(panel("Selected").getByText("Nothing needs you here")).toBeTruthy();
    expect(where()).toBe("/super-admin");
  });
  it("moves down the list with the arrow keys, and opens an organisation with Enter", async () => {
    open("/super-admin");
    const list = await table("Organisations");
    const first = list.getByRole("link", { name: "Open Test Movers" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(list.getByRole("link", { name: "Open Axentra" }));
    expect(panel("Selected").getByRole("heading", { level: 2 }).textContent).toBe("Axentra");
    fireEvent.click(document.activeElement!, { detail: 0 }); // what a browser sends for Enter
    await waitFor(() => expect(where()).toBe("/super-admin/orgs/o1"));
  });
  it("narrows the changes to access and money", async () => {
    open("/super-admin");
    const list = await table("Recent changes");
    expect(list.getByText("Changed Sam Reed's details")).toBeTruthy();
    fireEvent.click(list.getByRole("button", { name: "Access and money" }));
    expect(list.queryByText("Changed Sam Reed's details")).toBeNull();
    expect(list.getByText("Corrected the status of LN19 FTO")).toBeTruthy();
  });
  it("adds an organisation from the top bar, then opens its set-up", async () => {
    h.createOrg.mockResolvedValue({ id: "o9" });
    open("/super-admin");
    fireEvent.click(await screen.findByRole("button", { name: "New organisation" }));
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByRole("button", { name: "Add organisation" })).toHaveProperty("disabled", true);
    fireEvent.change(form.getByLabelText("Name"), { target: { value: "  Sample Transport " } });
    fireEvent.click(form.getByRole("button", { name: "Add organisation" }));
    await waitFor(() => expect(where()).toBe("/super-admin/orgs/o9/complete?created=1"));
    expect(h.createOrg).toHaveBeenCalledWith("Sample Transport");
  });
});

describe("when something did not load", () => {
  it.each([
    ["organisations", "Unable to load organisations"], ["client_logs", "Unable to load problems"], ["admin_audit_log", "Unable to load changes"],
    ["user_profiles", "Users couldn't be loaded"], ["onboarding_documents", "Documents couldn't be loaded"], ["jobs", "Moves couldn't be loaded"], ["job_status_overrides", "Job corrections couldn't be loaded"],
  ])("says so for %s, and offers to try again", async (name, text) => {
    h.fail = new Set([name]);
    open("/super-admin");
    expect(await screen.findByText(new RegExp(text))).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Nothing needs you right now|Nothing has gone wrong|No changes recorded|No users yet/)).toBeNull();
  });
  it("never says all clear when the alerts did not load", async () => {
    h.tables.organisations = [org("o1", "Axentra")];
    h.attention = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    open("/super-admin");
    await title("Nothing found so far.");
    expect(panel("Selected").queryByText(/No urgent alerts/)).toBeNull();
  });
  it("shows no empty panel when there is nothing to select", async () => {
    h.tables = {};
    open("/super-admin");
    await title("No organisations yet.");
    expect(screen.queryByRole("complementary", { name: "Selected" })).toBeNull();
    expect(await screen.findByText("Nothing has gone wrong in the last 7 days.")).toBeTruthy();
  });
});

describe("one organisation", () => {
  it("shows its details, people and changes, and says what was never entered", async () => {
    open("/super-admin/orgs/o2");
    await title("Test Movers");
    expect((await table("People")).getByText("Bea Lunt")).toBeTruthy();
    expect((await table("People")).queryByText("Sam Reed")).toBeNull();
    await waitFor(async () => expect((await table("Recent changes")).getByText("Made Bea Lunt an admin")).toBeTruthy());
    expect((await table("Business")).getByText("Not added")).toBeTruthy();
  });
  it("saves the VAT switch to that organisation only", async () => {
    open("/super-admin/orgs/o2");
    fireEvent.click(await screen.findByRole("switch", { name: "VAT registered" }));
    await screen.findByText("VAT turned off");
    const saved = h.calls.filter((c) => c.table === "organisations" && (c.op === "update" || (c.op === "eq" && c.args[0] === "id")));
    expect(saved.map((c) => c.args)).toEqual([[{ vat_registered: false }], ["id", "o2"]]);
  });
  it("says when it can't be found", async () => { open("/super-admin/orgs/gone"); await title("Organisation not found"); });
});

describe("organisations", () => {
  it("filters by name and by who needs something", async () => {
    open("/super-admin/orgs");
    const list = await table("Organisations");
    expect(list.getAllByRole("link").map((l) => l.getAttribute("aria-label"))).toEqual(["Open Test Movers", "Open Axentra"]);
    fireEvent.click(screen.getByRole("button", { name: "Needs something" }));
    expect(list.getAllByRole("link")).toHaveLength(1);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nobody" } });
    expect(await screen.findByText("No organisation matches “nobody”.")).toBeTruthy();
  });
  it("opens the new form once when a link asks for it", async () => {
    open({ pathname: "/super-admin/orgs", state: { openCreate: true } });
    expect(await screen.findByRole("dialog", { name: "New organisation" })).toBeTruthy();
  });
  it("opens the new user form when a link asks for it", async () => {
    open({ pathname: "/super-admin/users", state: { openCreate: true } });
    expect(await screen.findByText("New user form")).toBeTruthy();
  });
});

describe("problems and alerts", () => {
  it("keeps what needs a look apart from what does not", async () => {
    open("/super-admin/errors");
    expect((await table("Worth a look")).getByText("Photos didn't upload")).toBeTruthy();
    expect((await table("Nothing to do")).getByText("Duplicate import row skipped")).toBeTruthy();
    expect(screen.getByText(/One is still happening/)).toBeTruthy();
  });
  it("starts with the organisation a link asked for, and puts urgent ones first", async () => {
    h.attention = { ...h.attention, data: { exceptions: [alert({ id: "x2", severity: "medium", title: "Right to work not captured", detail: "Bea Lunt — RTW status missing", jobId: undefined, category: "compliance" }), alert(), alert({ id: "x3", orgId: "o1", orgName: "Axentra" })], acknowledgedExceptions: [], acknowledgedCount: 0, incomplete: false } };
    open("/super-admin/attention?org=o2");
    expect((await table("Urgent")).getAllByRole("row")).toHaveLength(2);
    expect((await table("When you can")).getByText("Right to work isn't recorded")).toBeTruthy();
    expect(screen.getByText("2 alerts, 1 urgent, with the filters on")).toBeTruthy();
    expect(panel("Selected alert").getByRole("link", { name: "Open job" }).getAttribute("href")).toBe("/jobs/j1?from=%2Fsuper-admin%2Fattention");
  });
  it("marks one as dealt with only once a note is written", async () => {
    h.attention = { ...h.attention, data: { exceptions: [alert()], acknowledgedExceptions: [], acknowledgedCount: 0, incomplete: false } };
    open("/super-admin/attention");
    await table("Urgent");
    const side = panel("Selected alert");
    fireEvent.click(side.getByRole("button", { name: "Mark as dealt with" }));
    const save = side.getAllByRole("button", { name: "Mark as dealt with" })[1];
    expect(save).toHaveProperty("disabled", true);
    expect(h.rpc).not.toHaveBeenCalled();
    fireEvent.change(side.getByLabelText("What was done?"), { target: { value: "Priced it" } });
    fireEvent.click(save);
    await screen.findByText("Marked as dealt with");
    expect(h.rpc).toHaveBeenCalledWith("acknowledge_attention_exception", { p_exception_id: "x1", p_job_id: "j1", p_org_id: "o2", p_note: "Priced it", p_snoozed_until: undefined });
  });
  it("does not offer it when there is nothing to save it against", async () => {
    h.attention = { ...h.attention, data: { exceptions: [alert({ jobId: undefined, orgId: undefined, orgName: undefined })], acknowledgedExceptions: [], acknowledgedCount: 0, incomplete: false } };
    open("/super-admin/attention");
    await table("Urgent");
    expect(panel("Selected alert").queryByRole("button")).toBeNull();
  });
});

describe("changes", () => {
  it("shows what it was and what it is now, and narrows to one organisation", async () => {
    open("/super-admin/audit?org=o2");
    const list = await table("1 change");
    expect(list.getByText("Made Bea Lunt an admin")).toBeTruthy();
    expect(panel("Selected change").getByText("Was").nextSibling!.textContent).toBe("Driver");
    expect(panel("Selected change").getByText("Now").nextSibling!.textContent).toBe("Admin");
  });
});

describe("job corrections", () => {
  it("lists every organisation's jobs and searches on the server", async () => {
    open("/super-admin/jobs");
    const list = await table("Latest jobs");
    expect(list.getAllByRole("button")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ln19fto" } });
    await waitFor(() => expect(h.calls.some((c) => c.table === "jobs" && c.op === "or" && String(c.args[0]).includes('vehicle_reg.ilike."%ln19%fto%"'))).toBe(true));
  });
  it("opens the job a link asked for, and shows its earlier corrections", async () => {
    open("/super-admin/jobs/j1/corrections");
    await table("Latest jobs");
    const side = panel("Selected job");
    expect(await side.findByText("Signed POD needs checking again")).toBeTruthy();
    expect(side.getByText("Completed to POD ready")).toBeTruthy();
  });
  it("sends an aborted job to its own reopen step instead", async () => {
    h.tables.jobs = [job("j3", "DE71 CJN", "aborted")];
    open("/super-admin/jobs");
    await table("Latest jobs");
    expect(panel("Selected job").getByText(/use Reopen job/)).toBeTruthy();
  });
  it("says when the job a link asked for is gone, instead of opening another one", async () => {
    open("/super-admin/jobs/gone/corrections");
    expect(await screen.findByText("Job not found")).toBeTruthy();
  });
});

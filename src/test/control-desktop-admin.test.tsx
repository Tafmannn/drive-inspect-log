/** The desktop Admin pages: who gets them, what each shows and changes, what a locked account allows, and what they say when something did not load. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({
  desktop: true, folded: false, superAdmin: false, me: "u1", people: [] as Record<string, unknown>[], drivers: [] as Record<string, unknown>[], forms: [] as Record<string, unknown>[], orgs: [] as Record<string, unknown>[], fail: new Set<string>(),
  api: Object.fromEntries(["updateProfile", "updateDriverProfile", "setUserRole", "activateUser", "suspendUser", "reactivateUser", "archiveDriver", "restoreDriver", "resendInvite", "syncProfiles", "setPermissionOverride", "createOnboarding", "updateOnboarding", "reviewOnboarding", "uploadOnboardingDoc"].map((k) => [k, vi.fn()])) as Record<string, ReturnType<typeof vi.fn>>,
  loads: vi.fn(),
}));
const load = async (what: string, value: () => unknown) => { h.loads(what); if (h.fail.has(what)) throw new Error("offline"); return structuredClone(value()); };

vi.mock("@/lib/userLifecycleApi", async (real) => ({
  ...(await real<object>()), ...h.api,
  listUsers: () => load("people", () => h.people), getUser: (id: string) => load("person", () => h.people.find((u) => u.auth_user_id === id)),
  getPermissions: () => load("permissions", () => ({ role: "driver", catalog: [{ key: "jobs.view", label: "View jobs", category: "jobs", description: null, is_sensitive: false }, { key: "pay.view", label: "View pay", category: "driver_pay", description: null, is_sensitive: true }], role_defaults: { "jobs.view": true }, overrides: {} })),
}));
vi.mock("@/lib/onboardingApi", async (real) => ({ ...(await real<object>()), ...h.api, listOnboarding: () => load("forms", () => h.forms), getOnboarding: (id: string) => load("form", () => h.forms.find((f) => f.id === id)) }));
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => load(table, () => (table === "driver_profiles" ? h.drivers : table === "organisations" ? h.orgs : [])).then((data) => ({ data, error: null }), (error) => ({ data: null, error })).then(ok, no) };
    for (const op of ["select", "order", "limit", "eq", "in", "is", "not", "range", "gte"]) chain[op] = () => chain;
    return chain;
  };
  return { supabase: { from, storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) } } };
});
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: h.superAdmin, user: { id: h.me, name: "Alex Morgan", email: "alex@example.com", roles: [h.superAdmin ? "SUPERADMIN" : "ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/features/control/desktop/useMenuRail", () => ({ useMenuRail: () => [h.folded, () => {}] }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => ({ plan: null }), useNow: () => new Date("2026-11-20T11:20:00Z") }));
vi.mock("@/features/control/components/NotificationsPopover", () => ({ NotificationsPopover: () => null }));
vi.mock("@/features/control/components/CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("@/features/users/components/CreateUserModal", () => ({ CreateUserModal: ({ open: on }: { open: boolean }) => (on ? <p>New user form</p> : null) }));

import { Toaster } from "@/components/ui/toaster";
import { BySize } from "@/features/control/desktop/BySize";
import { AdminHome, DesktopOnboarding } from "@/features/control/desktop/admin";
import { PlatformLayout } from "@/features/control/desktop/platform/PlatformLayout";
import { PlatformUsers } from "@/features/control/desktop/platform";

const TODAY = "2026-11-20";
const driver = (id: string, over = {}) => ({ id: `d-${id}`, user_id: id, is_active: true, archived_at: null, archive_reason: null, full_name: "Sam Reed", licence_expiry: "2029-05-01", licence_number: "REED123", phone: "0113 496 0002", right_to_work: "verified", home_postcode: "LS1 1AA", trade_plate_number: "12 AB", bank_captured: true, ...over });
const user = (id: string, name: string, role: string, over: Record<string, unknown> = {}, record: object | null = role === "driver" ? {} : null) => ({
  id: `p-${id}`, auth_user_id: id, email: `${id}@example.com`, first_name: name.split(" ")[0], last_name: name.split(" ")[1], display_name: null, phone: "0113 496 0001", role, account_status: "active", org_id: "o1", is_protected: false, internal_notes: null,
  profile_photo_path: null, created_at: "2026-03-02T09:00:00Z", updated_at: "2026-03-02T09:00:00Z", activated_at: "2026-03-03T09:00:00Z", suspended_at: null, suspension_reason: null, driver_profiles: record ? [driver(id, record)] : [], ...over,
});
const form = (id: string, full_name: string, status: string, over = {}) => ({
  id, org_id: "o1", linked_user_id: null, full_name, display_name: null, phone: null, email: `${id}@example.com`, employment_type: "contractor", trade_plate_number: null, licence_expiry: null, notes: null, status, reviewed_by: null, reviewed_at: null, review_notes: null,
  headshot_url: "https://img/face.png", licence_front_url: "https://img/front.png", licence_back_url: null, created_at: "2026-11-10T09:00:00Z", updated_at: "2026-11-10T09:00:00Z", ...over,
});

const Where = () => { const l = useLocation(); return <output>{l.pathname + l.search}</output>; };
function open(path: string | { pathname: string; state: unknown }) {
  const page = (at: string, desktop: React.ReactNode) => <Route path={at} element={<BySize touch={<p>Touch page</p>} desktop={desktop} />} />;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Where /><Toaster />
        <Routes>
          <Route element={<PlatformLayout />}>{page("/control/admin", <AdminHome />)}{page("/admin/onboarding", <DesktopOnboarding />)}{page("/super-admin/users", <PlatformUsers />)}</Route>
          <Route path="*" element={<p>Elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const title = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });
const table = (name: string) => screen.findByRole("region", { name }).then(within);
const panel = (name: string) => within(screen.getByRole("complementary", { name }));
const where = () => document.querySelector("output")!.textContent;
const names = (t: ReturnType<typeof within>) => t.getAllByRole("link").map((l) => l.getAttribute("aria-label")).filter(Boolean);
const press = (name: string | RegExp, within_: Pick<typeof screen, "getByRole"> = screen) => fireEvent.click(within_.getByRole("button", { name }));
/** Presses a button, then the one in the question it asks. */
const agree = async (name: string, confirm: string, note?: string) => {
  press(name);
  const ask = within(await screen.findByRole("alertdialog"));
  if (note) fireEvent.change(ask.getByRole("textbox"), { target: { value: note } });
  press(confirm, ask);
};

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${TODAY}T11:20:00Z`)); });
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.assign(h, { desktop: true, folded: false, superAdmin: false, me: "u1", fail: new Set(), orgs: [{ id: "o1", name: "Axentra" }, { id: "o2", name: "Test Movers" }] });
  for (const fn of Object.values(h.api)) fn.mockResolvedValue({});
  h.people = [user("u1", "Alex Morgan", "admin"), user("u2", "Sam Reed", "driver", {}, { licence_expiry: "2026-11-01" }), user("u3", "Bea Lunt", "driver", { account_status: "pending_activation" }), user("u4", "Pat Owen", "super_admin", { is_protected: true }), user("u5", "Kit Snow", "driver", { account_status: "suspended" }, { archived_at: "2026-10-01T09:00:00Z", archive_reason: "Moved away" })];
  h.drivers = h.people.flatMap((p) => p.driver_profiles as Record<string, unknown>[]);
  h.forms = [form("f1", "Nia Frost", "pending_review"), form("f2", "Oz Field", "draft", { headshot_url: null }), form("f3", "Ray Lamb", "rejected", { review_notes: "Licence did not cover vans." })];
});

describe("who gets the desktop pages", () => {
  it("puts the Admin pages in the menu, with what is waiting", async () => {
    open("/control/admin");
    await title("Two of four people need something from you.");
    const pages = within(await screen.findByRole("list", { name: "Admin pages" }));
    expect(pages.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([["Users4", "/control/admin"], ["Driver onboarding1", "/admin/onboarding"]]);
    expect(pages.getByRole("link", { name: /^Users/ }).getAttribute("aria-current")).toBe("true");
  });
  it("lists them along the top while the menu is folded", async () => {
    h.folded = true;
    open("/admin/onboarding");
    const row = within(await screen.findByRole("navigation", { name: "Admin pages" }));
    expect(row.getByRole("link", { name: /^Driver onboarding/ }).getAttribute("aria-current")).toBe("true");
  });
  it.each(["/control/admin", "/admin/onboarding", "/super-admin/users"])("leaves phones and small tablets on the touch page at %s, with nothing loaded", (path) => {
    h.desktop = false;
    open(path);
    expect(screen.getByText("Touch page")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(h.loads).not.toHaveBeenCalled();
  });
});

describe("users", () => {
  it("lists the most urgent first, and leaves archived drivers out until asked", async () => {
    open("/control/admin");
    const list = await table("Users");
    expect(names(list)).toEqual(["Open Sam Reed", "Open Bea Lunt", "Open Pat Owen", "Open Alex Morgan"]);
    expect(panel("Selected person").getByRole("heading", { name: "Their driving licence ended on Sun 1 Nov" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Which people"), { target: { value: "archived" } });
    await waitFor(() => expect(names(list)).toEqual(["Open Kit Snow"]));
    expect(where()).toBe("/control/admin?show=archived");
  });
  it("lets someone in only after asking", async () => {
    open("/control/admin");
    fireEvent.click(await screen.findByRole("link", { name: "Open Bea Lunt" }), { detail: 1 });
    const side = panel("Selected person");
    press("Activate", side);
    expect(h.api.activateUser).not.toHaveBeenCalled();
    press("Activate", within(await screen.findByRole("alertdialog")));
    await waitFor(() => expect(h.api.activateUser).toHaveBeenCalledWith("u3"));
    expect(h.api.resendInvite).not.toHaveBeenCalled();
  });
  it("doesn't email a new invite until it is confirmed", async () => {
    open("/control/admin");
    fireEvent.click(await screen.findByRole("link", { name: "Open Bea Lunt" }), { detail: 1 });
    await agree("Send a new invite", "Cancel");
    expect(h.api.resendInvite).not.toHaveBeenCalled();
    await agree("Send a new invite", "Send invite");
    await waitFor(() => expect(h.api.resendInvite).toHaveBeenCalledWith("u3"));
  });
  it("gives the owner every organisation and the sync, and an admin neither", async () => {
    open("/control/admin");
    await table("Users");
    expect(screen.queryByLabelText("Organisation")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add them to this list" })).toBeNull();
    expect(h.loads).not.toHaveBeenCalledWith("organisations");
  });
  it("shows the same page to the owner under Super Admin, with the extras", async () => {
    h.superAdmin = true;
    open("/super-admin/users");
    await title("Users");
    const list = await table("Users");
    expect(await list.findByRole("columnheader", { name: "Organisation" })).toBeTruthy();
    expect(names(list)[0]).toBe("Open Sam Reed");
    expect(within(screen.getByRole("list", { name: "Super Admin pages" })).getByRole("link", { name: /^Users/ }).getAttribute("aria-current")).toBe("true");
    press("Add them to this list");
    await waitFor(() => expect(h.api.syncProfiles).toHaveBeenCalled());
  });
  it("doesn't offer an admin a change the server would refuse", async () => {
    h.people = [user("u1", "Alex Morgan", "admin"), user("u4", "Pat Owen", "super_admin", { is_protected: true, account_status: "pending_activation" })];
    open("/control/admin");
    fireEvent.click(await screen.findByRole("link", { name: "Open Pat Owen" }), { detail: 1 });
    const side = panel("Selected person");
    expect(side.getByText("Waiting for a super admin to let them in")).toBeTruthy();
    expect(side.queryByRole("button", { name: "Activate" })).toBeNull();
    expect(side.queryByRole("button", { name: "Send a new invite" })).toBeNull();
  });
  it("opens the new user form from the button", async () => {
    open("/control/admin");
    await table("Users");
    expect(screen.queryByText("New user form")).toBeNull();
    press("New user");
    expect(screen.getByText("New user form")).toBeTruthy();
  });
  it("opens the new user form when a link asks for it", async () => {
    open({ pathname: "/super-admin/users", state: { openCreate: true } });
    expect(await screen.findByText("New user form")).toBeTruthy();
  });
  it("says the list failed, and doesn't call it empty", async () => {
    h.fail = new Set(["people"]);
    open("/control/admin");
    expect(await screen.findByText("Unable to load users")).toBeTruthy();
    expect(screen.queryByText(/Nothing needs you|Nobody/)).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Selected person" })).toBeNull();
  });
  it("won't say all is well when onboarding didn't load", async () => {
    h.people = [user("u1", "Alex Morgan", "admin"), user("u2", "Sam Reed", "driver")];
    h.fail = new Set(["forms"]);
    open("/control/admin");
    await title("Nothing found so far.");
    expect(screen.getByText(/Onboarding couldn't be loaded/)).toBeTruthy();
    expect((await table("Users")).getByText("Not fully checked")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Admin pages" })).getByRole("link", { name: /onboarding/ }).textContent).toBe("Driver onboarding");
  });
});

describe("one person", () => {
  const visit = async (id: string, name: string) => { open(`/control/admin?person=${id}`); await title(name); };
  it("saves only what was changed, one part at a time", async () => {
    await visit("u2", "Sam Reed");
    const save = screen.getByRole("button", { name: "Save details" });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Samuel" } });
    fireEvent.change(screen.getByLabelText("Licence ends"), { target: { value: "2031-01-01" } });
    fireEvent.click(save);
    await waitFor(() => expect(h.api.updateProfile).toHaveBeenCalled());
    expect(h.api.updateProfile.mock.calls[0]).toEqual(["u2", expect.objectContaining({ first_name: "Samuel", last_name: "Reed" })]);
    expect(h.api.updateDriverProfile).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Licence ends")).toHaveProperty("value", "2031-01-01");
    press("Save driver details");
    await waitFor(() => expect(h.api.updateDriverProfile).toHaveBeenCalledWith("u2", expect.objectContaining({ licence_expiry: "2031-01-01", full_name: "Sam Reed" })));
  });
  it("puts back what was there with Undo", async () => {
    await visit("u2", "Sam Reed");
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "x" } });
    press("Undo changes");
    expect(screen.getByLabelText("First name")).toHaveProperty("value", "Sam");
  });
  it("asks before suspending, archiving or changing a role, and passes the reason on", async () => {
    await visit("u2", "Sam Reed");
    await agree("Suspend", "Suspend", "New insurance needed");
    await waitFor(() => expect(h.api.suspendUser).toHaveBeenCalledWith("u2", "New insurance needed"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Archive driver" })).toHaveProperty("disabled", false));
    await agree("Archive driver", "Archive", "Moved away");
    await waitFor(() => expect(h.api.archiveDriver).toHaveBeenCalledWith("u2", "Moved away"));
    fireEvent.change(screen.getByLabelText("What they are"), { target: { value: "admin" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Change role" })).toHaveProperty("disabled", false));
    expect(h.api.setUserRole).not.toHaveBeenCalled();
    await agree("Change role", "Change role");
    await waitFor(() => expect(h.api.setUserRole).toHaveBeenCalledWith("u2", "admin"));
  });
  it("only lets a super admin make another one", async () => {
    await visit("u2", "Sam Reed");
    expect(within(screen.getByLabelText("What they are")).queryByRole("option", { name: "Super admin" })).toBeNull();
  });
  it("brings an archived driver back, and lets them sign in only if ticked", async () => {
    await visit("u5", "Kit Snow");
    expect(screen.queryByRole("button", { name: "Let them back in" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Let them sign in again too" }));
    await agree("Bring driver back", "Bring back");
    await waitFor(() => expect(h.api.restoreDriver).toHaveBeenCalledWith("u5", false, undefined));
  });
  it("shows a super admin to an admin, with nothing they can change", async () => {
    await visit("u4", "Pat Owen");
    expect(screen.getByText("Only a super admin can change this account.")).toBeTruthy();
    expect(screen.getByLabelText("First name")).toHaveProperty("disabled", true);
    expect(await screen.findByLabelText("View jobs")).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
    expect(screen.queryByLabelText("View pay")).toBeNull();
  });
  it("won't offer to suspend yourself or change your own role", async () => {
    await visit("u1", "Alex Morgan");
    expect(screen.getByText(/This is your own account/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
    expect(screen.getByLabelText("What they are")).toHaveProperty("disabled", true);
  });
  it("changes one permission at a time", async () => {
    await visit("u2", "Sam Reed");
    fireEvent.change(await screen.findByLabelText("View jobs"), { target: { value: "deny" } });
    await waitFor(() => expect(h.api.setPermissionOverride).toHaveBeenCalledWith("u2", "jobs.view", "deny", undefined));
  });
  it("goes back to the same list", async () => {
    open("/control/admin?role=driver&person=u2");
    await title("Sam Reed");
    press("All users");
    await table("Users");
    expect(where()).toBe("/control/admin?role=driver");
  });
  it("says when the person didn't load", async () => {
    h.fail = new Set(["person"]);
    open("/control/admin?person=u2");
    expect(await screen.findByText("Unable to load this person")).toBeTruthy();
  });
});

describe("driver onboarding", () => {
  it("puts the one to check first and approves it with a note, after asking", async () => {
    open("/admin/onboarding");
    await title("One driver is waiting for you to check.");
    expect(names(await table("Driver onboarding"))).toEqual(["Open Nia Frost", "Open Oz Field", "Open Ray Lamb"]);
    await agree("Approve", "Approve", "All good");
    await waitFor(() => expect(h.api.reviewOnboarding).toHaveBeenCalledWith("f1", "approved", "All good"));
  });
  it("starts a form, sending blanks as none so the date is accepted", async () => {
    h.api.createOnboarding.mockResolvedValue({ id: "f1" });
    open("/admin/onboarding?record=new");
    await title("New driver form");
    expect(screen.getByRole("button", { name: "Start this form" })).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText(/^Full name/), { target: { value: " Nia Frost " } });
    press("Start this form");
    await waitFor(() => expect(h.api.createOnboarding).toHaveBeenCalledWith(expect.objectContaining({ full_name: "Nia Frost", licence_expiry: null, email: null, employment_type: "contractor" })));
    await waitFor(() => expect(where()).toBe("/admin/onboarding?record=f1"));
    await title("Nia Frost");
  });
  it("adds a photo without losing what is being typed", async () => {
    open("/admin/onboarding?record=f2");
    await title("Oz Field");
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "0113 496 0009" } });
    press("Add photo of them");
    const file = new File(["x"], "face.png", { type: "image/png" });
    h.forms[1].headshot_url = "https://img/new.png";
    fireEvent.change(screen.getByLabelText("Choose a photo"), { target: { files: [file] } });
    await waitFor(() => expect(h.api.uploadOnboardingDoc).toHaveBeenCalledWith("f2", "headshot", file));
    expect(await screen.findByRole("button", { name: "Replace photo of them" })).toBeTruthy();
    expect(screen.getByLabelText("Phone")).toHaveProperty("value", "0113 496 0009");
    expect(screen.getByRole("button", { name: "Send for checking" })).toHaveProperty("disabled", true);
  });
  it("sends a finished form for checking", async () => {
    open("/admin/onboarding?record=f2");
    await title("Oz Field");
    press("Send for checking");
    await waitFor(() => expect(h.api.updateOnboarding).toHaveBeenCalledWith("f2", { status: "pending_review" }));
  });
  it("shows a decided form with its note, and nothing to save", async () => {
    open("/admin/onboarding?record=f3");
    await title("Ray Lamb");
    expect(screen.getByText("Licence did not cover vans.")).toBeTruthy();
    expect(screen.getByLabelText(/^Full name/)).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "Save details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
  it("says there are none yet", async () => {
    h.forms = [];
    open("/admin/onboarding");
    await title("No driver onboarding yet.");
    expect(screen.queryByRole("complementary", { name: "Selected form" })).toBeNull();
  });
  it("says when the forms didn't load", async () => {
    h.fail = new Set(["forms"]);
    open("/admin/onboarding");
    expect(await screen.findByText("Unable to load onboarding")).toBeTruthy();
    expect(screen.queryByText(/No driver onboarding yet|Nobody/)).toBeNull();
  });
});

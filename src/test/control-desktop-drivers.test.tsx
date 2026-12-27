/** The desktop Drivers pages: what each driver needs, who gets which design, what the form saves, and what they say when something did not load. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DriverControlRow } from "@/features/control/hooks/useControlDriversData";
import type { UserProfile } from "@/lib/userLifecycleApi";
import type { DriverPerformance } from "@/lib/driverPerformance";

const h = vi.hoisted(() => ({ desktop: true, fail: new Set<string>(), rows: [] as unknown[], users: [] as unknown[], record: null as Record<string, unknown> | null, saved: vi.fn(), perfIds: vi.fn(), signed: vi.fn(), docs: [] as unknown[] }));
const load = async (what: string, value: unknown) => { if (h.fail.has(what)) throw new Error("offline"); return structuredClone(value); };
vi.mock("@/lib/userLifecycleApi", async (real) => ({ ...(await real<object>()), listUsers: () => load("users", h.users) }));
vi.mock("@/lib/onboardingApi", async (real) => ({ ...(await real<object>()), listOnboarding: () => load("forms", []) }));
vi.mock("@/hooks/useDriverPerformance", () => ({ useDriverPerformance: (ids: string[]) => { h.perfIds(ids); return { data: {}, isError: false, isLoading: false }; } }));
vi.mock("@/lib/driverPayLegacyTerms", async (real) => ({ ...(await real<object>()), fetchLegacyPayTerms: async () => { if (h.fail.has("terms")) throw new Error("no"); return new Map(); }, fetchLegacyPayTermsOrUnknown: async () => new Map() }));
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    let one = false;
    const value = () => (table === "driver_profiles" ? (one ? h.record : h.rows) : table === "user_profiles" ? { org_id: "o1" } : table === "onboarding_documents" ? h.docs : []);
    const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => load(table, value()).then((data) => ({ data, count: Array.isArray(data) ? data.length : null, error: null }), (error) => ({ data: null, error })).then(ok) };
    for (const op of ["select", "order", "limit", "eq", "in", "is", "not", "range", "gte", "update"]) chain[op] = () => chain;
    chain.maybeSingle = () => { one = true; return chain; };
    chain.upsert = (row: unknown) => { h.saved(row); return { select: () => ({ single: async () => ({ data: { id: "d1" }, error: null }) }) }; };
    return chain;
  };
  return { supabase: { from, storage: { from: () => ({ createSignedUrl: async (path: string) => { h.signed(path); return { data: { signedUrl: "https://files/one" }, error: null }; }, getPublicUrl: () => ({ data: { publicUrl: "" } }) }) } } };
});
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me", name: "Alex Morgan", email: "a@example.com", roles: ["ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => ({ plan: null }), useNow: () => new Date("2026-11-20T11:20:00Z") }));
vi.mock("@/features/control/components/NotificationsPopover", () => ({ NotificationsPopover: () => null }));
vi.mock("@/features/control/components/CommandPalette", () => ({ CommandPalette: () => null }));

import { Toaster } from "@/components/ui/toaster";
import { BySize } from "@/features/control/desktop/BySize";
import { DriverList, DriverPage, DriverSetUp } from "@/features/control/desktop/drivers";
import { driverLines, driversHeadline, findDrivers, headingOf, recentFacts } from "@/features/control/desktop/drivers/drivers";
import { menuPath } from "@/features/control/desktop/menuPath";
import { storedPath } from "@/features/control/desktop/records/openDocument";
import { PlatformLayout } from "@/features/control/desktop/platform/PlatformLayout";

const TODAY = "2026-11-20";
const row = (n: number, full_name: string, over: Partial<DriverControlRow> = {}): DriverControlRow => ({
  id: `d${n}`, user_id: `u${n}`, full_name, display_name: null, phone: "0113 496 0002", is_active: true, licence_expiry: "2029-05-01", trade_plate_number: "12 AB", employment_type: "contractor", created_at: "2026-03-02T09:00:00Z",
  licence_number: "REED123", right_to_work: "british_citizen", home_postcode: "LS1 1AA", payout_terms: null, bank_captured: true, activeJobCount: 0, latestJobReg: null, latestJobStatus: null, hasStaleJob: false, workloadLinkType: null, missingPhone: false, missingTradePlate: false, ...over,
});
const user = (n: number, name: string, over: Record<string, unknown> = {}) => ({ id: `p${n}`, auth_user_id: `u${n}`, email: `u${n}@example.com`, first_name: name.split(" ")[0], last_name: name.split(" ")[1], display_name: null, phone: null, role: "driver", account_status: "active", org_id: "o1", is_protected: false, profile_photo_path: null, created_at: "2026-03-02T09:00:00Z", updated_at: "2026-03-02T09:00:00Z", activated_at: null, suspended_at: null, suspension_reason: null, driver_profiles: [], ...over }) as unknown as UserProfile;
const lines = (rows: DriverControlRow[], users: UserProfile[] | null = rows.map((r, i) => user(i + 1, r.full_name))) => driverLines({ rows, users, onboarding: [], superAdmin: false }, TODAY);

describe("what each driver needs", () => {
  it("puts whoever can't work first, then a job that has stopped moving, then the rest", () => {
    const all = lines([row(1, "Amy Ash"), row(2, "Ben Bay", { hasStaleJob: true, activeJobCount: 1, latestJobReg: "AB12 CDE", latestJobStatus: "in_transit" }), row(3, "Cy Cox", { licence_expiry: "2026-11-01" })]);
    expect(all.map((l) => l.name)).toEqual(["Cy Cox", "Ben Bay", "Amy Ash"]);
    expect(all[1].need?.text).toBe("Check their job");
    expect(headingOf(all[1])).toBe("One of their jobs has had no update for a day");
    expect(driversHeadline(all, true)).toEqual({ title: "Two of three drivers need something from you.", detail: "Start with Cy Cox, whose driving licence ended on Sun 1 Nov." });
  });
  it("lists a driver who has no details yet, and an admin who also drives", () => {
    const all = lines([row(1, "Amy Ash")], [user(1, "Amy Ash", { role: "admin" }), user(2, "Ola Finch"), user(3, "Bo Admin", { role: "admin" })]);
    expect(all.map((l) => [l.name, l.need?.text ?? null])).toEqual([["Ola Finch", "Add their driver details"], ["Amy Ash", null]]);
  });
  it("never says a driver can sign in, or that all is clear, when accounts did not load", () => {
    const all = lines([row(1, "Amy Ash")], null);
    expect(all[0].person.facts.some((f) => /sign in/i.test(f.text))).toBe(false);
    expect(driversHeadline(all, false).title).toBe("Nothing found so far.");
    expect(driversHeadline(all, true).title).toBe("Every driver is ready to work.");
  });
  it("finds drivers by plate, reg or phone, and keeps inactive ones apart", () => {
    const all = lines([row(1, "Amy Ash", { latestJobReg: "AB12 CDE", activeJobCount: 2 }), row(2, "Ben Bay", { is_active: false }), row(3, "Cy Cox", { trade_plate_number: null })]);
    const names = (show: Parameters<typeof findDrivers>[1], q = "") => findDrivers(all, show, q).map((l) => l.name);
    expect([names("all"), names("all", "ab12"), names("inactive"), names("missing-plate"), names("with-workload"), names("no-workload")]).toEqual([["Amy Ash", "Cy Cox"], ["Amy Ash"], ["Ben Bay"], ["Cy Cox"], ["Amy Ash"], ["Cy Cox"]]);
  });
  it("says the last 60 days in plain facts, and nothing about a driver with no jobs", () => {
    const perf = { totalJobs: 9, completedJobs: 7, latePickupCount: 1, lateDeliveryCount: 0, missingSignatureCount: 2, cancelledJobs: 0, abortedJobs: 1 } as DriverPerformance;
    expect(recentFacts(perf).map((f) => f.text)).toEqual(["7 jobs finished in the last 60 days", "1 collection was late", "2 signatures are missing from finished jobs", "1 collection aborted, often not the driver's fault"]);
    expect(recentFacts(undefined)).toEqual([{ tone: "none", text: "No jobs in the last 60 days" }]);
  });
  it("finds a file's place in the store, and which menu item a page belongs to", () => {
    expect(storedPath("https://x/storage/v1/object/public/onboarding-docs/o1/driver/d1/1-a%20b.jpg?t=1")).toBe("o1/driver/d1/1-a b.jpg");
    expect([storedPath("o1/a.pdf"), storedPath("https://elsewhere/a.pdf")]).toEqual(["o1/a.pdf", null]);
    expect(["/admin/drivers/u1/id", "/jobs/1", "/jobs/1/pod", "/admin/onboarding", "/control/drivers"].map(menuPath)).toEqual(["/control/drivers", "/control/jobs/one", "/control/pod-review", "/control/admin", "/control/drivers"]);
  });
});

const Where = () => { const l = useLocation(); return <output>{l.pathname + l.search + l.hash}</output>; };
const at = () => document.querySelector("output")!.textContent;
function open(path: string) {
  const page = (p: string, el: React.ReactNode) => <Route path={p} element={<BySize touch={<p>Touch page</p>} desktop={el} />} />;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Where /><Toaster />
        <Routes><Route element={<PlatformLayout />}>{page("/control/drivers", <DriverList />)}{page("/admin/drivers/:userId", <DriverPage />)}{page("/admin/drivers/:userId/complete", <DriverSetUp />)}</Route></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
beforeEach(() => {
  h.desktop = true; h.fail.clear(); h.saved.mockClear(); h.signed.mockClear(); h.docs = [];
  h.rows = [row(1, "Amy Ash"), row(2, "Ben Bay", { licence_expiry: "2026-11-01" })];
  h.users = [user(1, "Amy Ash"), user(2, "Ben Bay")];
  h.record = { ...row(1, "Amy Ash"), org_id: "o1", licence_categories: ["B"], preferred_regions: ["Wales"], unavailable_regions: [], manual_capable: true, automatic_capable: true, notes: "Quiet type" };
});

describe("the desktop Drivers pages", () => {
  it("keeps the phone design on a phone", async () => {
    h.desktop = false; open("/control/drivers");
    expect(await screen.findByText("Touch page")).toBeInTheDocument();
  });
  it("shows the most urgent driver, and looks up recent work by driver record, not by account", async () => {
    open("/control/drivers");
    expect(await screen.findByRole("heading", { level: 1, name: "One of two drivers needs something from you." })).toBeInTheDocument();
    const panel = screen.getByRole("complementary", { name: "Selected driver" });
    expect(within(panel).getByRole("heading", { name: "Their driving licence ended on Sun 1 Nov" })).toBeInTheDocument();
    expect(h.perfIds).toHaveBeenLastCalledWith(["d1", "d2"]);
    fireEvent.click(within(panel).getByRole("button", { name: "Update it" }));
    expect(at()).toBe("/admin/drivers/u2/complete#licence");
  });
  it("says what is missing instead of calling everyone ready", async () => {
    h.fail.add("users"); h.rows = [row(1, "Amy Ash")]; open("/control/drivers");
    expect(await screen.findByText(/Accounts couldn't be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing found so far.");
  });
  it("offers a retry when drivers don't load", async () => {
    h.fail.add("driver_profiles"); open("/control/drivers");
    expect(await screen.findByText("Unable to load drivers")).toBeInTheDocument();
  });
  it("shows one driver, says when pay terms couldn't be read, and opens a file with a fresh link", async () => {
    h.fail.add("terms"); h.docs = [{ id: "x", document_type: "licence_front", file_name: "front.jpg", file_url: "https://x/onboarding-docs/o1/front.jpg", expires_at: null }];
    const tab = { location: { href: "" }, opener: {}, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as never);
    open("/admin/drivers/u1?from=/control/drivers");
    expect(await screen.findByRole("heading", { level: 1, name: "Amy Ash" })).toBeInTheDocument();
    expect(screen.getByText("Couldn't be checked")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "front.jpg" }));
    await waitFor(() => expect(tab.location.href).toBe("https://files/one"));
    expect(h.signed).toHaveBeenCalledWith("o1/front.jpg");
  });
  it("saves the whole form once, and asks for what is needed first", async () => {
    open("/admin/drivers/u1/complete");
    const phone = await screen.findByLabelText("Phone *");
    expect(screen.getByRole("button", { name: "Save details" })).toBeDisabled();
    fireEvent.change(phone, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("Add their phone first.")).toBeInTheDocument();
    expect(h.saved).not.toHaveBeenCalled();
    fireEvent.change(phone, { target: { value: "0113 496 0009" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Won't work in" })).getByRole("button", { name: "Scotland" }));
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(h.saved).toHaveBeenCalledTimes(1));
    expect(h.saved.mock.calls[0][0]).toMatchObject({ user_id: "u1", org_id: "o1", phone: "0113 496 0009", unavailable_regions: ["Scotland"], notes: "Quiet type", licence_expiry: "2029-05-01" });
    await waitFor(() => expect(at()).toBe("/admin/drivers/u1"));
  });
  it("never offers an empty form when the details didn't load", async () => {
    h.fail.add("driver_profiles"); open("/admin/drivers/u1/complete");
    expect(await screen.findByText("Unable to load this driver's details")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });
});

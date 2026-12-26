/** The desktop Compliance page: each of its four lists, what the panel says, and what it admits when something did not load. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";

const h = vi.hoisted(() => ({ alerts: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me", name: "Alex", email: "a@example.com", roles: ["ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/features/attention/hooks/useAttentionData", () => ({ useAttentionData: () => h.alerts }));

import { Compliance } from "@/features/control/desktop/checks";
import { db } from "./helpers/deskDb";
import { address, openDesk } from "./helpers/openDesk";

const alert = (id: string, title: string, severity: string, actionRoute: string, detail = "") => ({ id, title, detail, severity, actionRoute, category: "compliance" }) as unknown as AttentionException;
const ALERTS = [
  alert("1", "Driving licence expired", "critical", "/admin/drivers/u2", "Ben Bay — licence"),
  alert("2", "Expires in 12d: insurance_cert", "medium", "/control/clients/c1"),
  alert("3", "Right to work not captured", "low", "/admin/drivers/u2", "Ben Bay — rtw"),
];
const loaded = (exceptions: AttentionException[] | undefined, over = {}) => ({ data: exceptions && { exceptions, incomplete: false }, isLoading: false, isError: false, refetch: vi.fn(), ...over });
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const vehicle = { vehicle_reg: "AB10 CDE", vehicle_make: "Ford", vehicle_model: "Focus", external_job_number: "AX-1" };
const finished = (id: string, reg: string, pickup: boolean, delivery: boolean) => ({ ...vehicle, id, vehicle_reg: reg, status: "completed", is_hidden: false, completed_at: ago(3), has_pickup_inspection: pickup, has_delivery_inspection: delivery });
const open = (query = "") => openDesk(`/control/compliance${query}`, { "/control/compliance": <Compliance /> });
const panel = () => within(screen.getByRole("complementary", { name: "Selected item" }));

beforeEach(() => { db.reset(); h.alerts = loaded(ALERTS); });

describe("records to put right", () => {
  it("starts with the most serious record and goes straight to the thing to change", async () => {
    db.tables = { clients: [{ id: "c1", name: "Demo", company: "Demo Motors" }] };
    open();
    expect(await screen.findByText("Demo Motors")).toBeInTheDocument();
    expect(panel().getByRole("heading", { name: "Ben Bay" })).toBeInTheDocument();
    expect(panel().getByText("The driving licence has ended")).toBeInTheDocument();
    expect(panel().getByText("Put these right on their record")).toBeInTheDocument();
    expect(panel().getByRole("link", { name: "Update their licence" }).getAttribute("href")).toBe("/admin/drivers/u2/complete#licence");
    expect(panel().getByRole("link", { name: "Open record" })).toBeInTheDocument();
    expect(screen.getByText("and 1 more thing")).toBeInTheDocument();
  });
  it("shows whichever row is chosen", async () => {
    db.tables = { clients: [{ id: "c1", name: "Demo", company: null }] };
    open();
    const row = await screen.findByRole("link", { name: "Open Demo" });
    fireEvent.focus(row);
    expect(await panel().findByRole("heading", { name: "Demo" })).toBeInTheDocument();
    expect(panel().getByText("Put this right on their record")).toBeInTheDocument();
  });
  it("says so when nothing is wrong", async () => {
    h.alerts = loaded([]);
    open();
    expect(await screen.findByText("Nothing is missing, ended or ending in the next 60 days.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Every record and document is in date.");
  });
  it("never calls it clear when some checks didn't load", async () => {
    h.alerts = loaded([], { data: { exceptions: [], incomplete: true } });
    open();
    expect(await screen.findByText("Nothing found, but some checks didn't load.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing found so far.");
    expect(screen.getByText(/Some of the checks couldn't be loaded/)).toBeInTheDocument();
  });
  it("waits while the checks run, and offers a retry when they fail", () => {
    h.alerts = loaded(undefined, { isLoading: true });
    const { unmount } = open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Checking every record");
    unmount();
    h.alerts = loaded(undefined, { isError: true });
    open();
    expect(screen.getByText("Unable to load records to check")).toBeInTheDocument();
  });
});

describe("the other lists", () => {
  it("lists finished jobs that are short of an inspection, and says which", async () => {
    db.tables = { jobs: [finished("j1", "AB10 CDE", false, true), finished("j2", "AB20 CDE", false, false), finished("j3", "AB30 CDE", true, false)] };
    open("?show=jobs");
    expect(await screen.findByRole("link", { name: "Open AB20 CDE" })).toBeInTheDocument();
    expect(panel().getByRole("heading", { name: /without (the|a)?\s?collection/i })).toBeInTheDocument();
    expect(panel().getByText("The collection inspection is missing")).toBeInTheDocument();
    expect(panel().getByText("The delivery inspection is in")).toBeInTheDocument();
    fireEvent.focus(screen.getByRole("link", { name: "Open AB20 CDE" }));
    expect(await panel().findByRole("heading", { name: /without either inspection/ })).toBeInTheDocument();
  });
  it("keeps the period in the address, and leaves out the usual one", async () => {
    open("?show=jobs");
    expect(await screen.findByText("Every job finished in the last 12 months has both inspections.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Period" }), { target: { value: "all" } });
    await waitFor(() => expect(address()).toBe("/control/compliance?show=jobs&period=all"));
    expect(await screen.findByText("Every finished job has both inspections.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Period" }), { target: { value: "12m" } });
    await waitFor(() => expect(address()).toBe("/control/compliance?show=jobs"));
  });
  it("shows the latest inspections with where they were taken and any damage", async () => {
    const at = (id: string, type: string, has_damage: boolean) => ({ id, type, has_damage, created_at: ago(1), job_id: `j${id}`, archived_at: null, jobs: { ...vehicle, vehicle_reg: `AB${id}0 CDE` } });
    db.tables = { inspections: [at("1", "pickup", true), at("2", "delivery", false)] };
    open("?show=inspections");
    expect(await panel().findByText("Damage was noted")).toBeInTheDocument();
    expect(panel().getByRole("heading", { name: /^Inspected at collection/ })).toBeInTheDocument();
    expect(panel().getByRole("link", { name: "See photos and POD" }).getAttribute("href")).toMatch(/^\/jobs\/j1\/pod/);
    fireEvent.focus(screen.getByRole("link", { name: "Open AB20 CDE" }));
    expect(await panel().findByText("No damage was noted")).toBeInTheDocument();
  });
  it("shows the latest damage, and says what was never recorded", async () => {
    db.tables = { damage_items: [
      { id: "1", area: "front_bumper", item: null, damage_types: ["scratch"], notes: "Long and deep", created_at: ago(1), archived_at: null, inspections: { type: "delivery", job_id: "j1", jobs: vehicle } },
      { id: "2", area: null, item: null, damage_types: null, notes: null, created_at: ago(2), archived_at: null, inspections: null },
    ] };
    open("?show=damage");
    expect(await panel().findByText("Long and deep")).toBeInTheDocument();
    expect(panel().getByText(/^Noted at delivery/)).toBeInTheDocument();
    expect(panel().getByRole("link", { name: "See the photos" }).getAttribute("href")).toMatch(/^\/jobs\/j1\/pod/);
    fireEvent.focus(screen.getByRole("link", { name: "Open the POD for —" }));
    expect(await panel().findByRole("heading", { name: "Place not recorded" })).toBeInTheDocument();
    expect(panel().queryByRole("link", { name: "See the photos" })).toBeNull();
  });
  it("changes list from the buttons at the top", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Damage" }));
    await waitFor(() => expect(address()).toBe("/control/compliance?show=damage"));
    expect(await screen.findByText("No damage has been noted.")).toBeInTheDocument();
  });
  it("offers a retry for a list that failed, and still says records weren't checked", async () => {
    db.fail.add("damage_items"); h.alerts = loaded(undefined, { isError: true });
    open("?show=damage");
    expect(await screen.findByText("Unable to load damage")).toBeInTheDocument();
    expect(screen.getByText(/Records couldn't be checked/)).toBeInTheDocument();
    expect(await screen.findByText("The inspection figures couldn't be loaded.")).toBeInTheDocument();
  });
});

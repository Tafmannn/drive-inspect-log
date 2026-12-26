/** A driver's company ID on a desktop: what each status says, how its photo is changed, and the version shown while the new ID is off. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ id: {} as Record<string, unknown>, admin: {} as Record<string, unknown>, record: {} as Record<string, unknown>, lines: [] as unknown[] }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me", name: "Alex", email: "a@example.com", roles: ["ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/features/onboarding/hooks/useDigitalCredential", () => ({ useDigitalCredential: () => h.id }));
vi.mock("@/features/onboarding/hooks/useDigitalIdAdmin", () => ({ useDigitalIdAdmin: () => h.admin }));
vi.mock("@/features/onboarding/hooks/useDigitalIdPhotoUrl", () => ({ useDigitalIdPhotoUrl: () => null }));
vi.mock("@/features/control/desktop/drivers/useDrivers", () => ({ useDriverRecord: () => h.record, useDrivers: () => ({ lines: h.lines }) }));

import { BasicDriverId, DriverId } from "@/features/control/desktop/drivers/DriverId";
import { openDesk } from "./helpers/openDesk";

const credential = {
  driver_id: "AX-0042", credential_id: "c1", user_id: "u1", org_id: "o1", full_name: "Amy Ash", employment_type: "contractor", role_label: "Driver", photo_path: "o1/u1/a.jpg", credential_version: 2,
  status: "active", checked_at: new Date().toISOString(), valid_until: null, company_name: "Demo Motors", company_website: "example.com", company_phone: "0113 496 0002", issued_by: "Demo Motors",
};
const show = (status: string, over = {}) => { h.id = { credential: { ...credential, ...over }, status, refresh: vi.fn(async () => undefined) }; };
const open = (basic = false) => openDesk("/admin/drivers/u1/id", { "/admin/drivers/:userId/id": basic ? <BasicDriverId /> : <DriverId /> });
const panel = () => within(screen.getByRole("complementary", { name: "Company ID" }));

beforeEach(() => {
  show("active");
  h.admin = { busy: false, candidate: null, setCandidate: vi.fn(), events: [], historyError: null, upload: vi.fn(async () => undefined), reviewProfilePhoto: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) };
  h.record = { data: { record: { full_name: "Amy Ash", user_id: "u1", employment_type: "contractor" } }, isError: false, refetch: vi.fn() };
  h.lines = [];
});

describe("the company ID", () => {
  it("shows a working ID with its facts and history", () => {
    h.admin.events = [{ id: 1, event_type: "issued", credential_version: 1, created_at: new Date().toISOString() }, { id: 2, event_type: "made_up_kind", credential_version: 2, created_at: new Date().toISOString() }];
    open();
    expect(screen.getByRole("heading", { level: 1, name: "Amy Ash's Digital ID" })).toBeInTheDocument();
    expect(panel().getByRole("heading", { name: "Working, and shown as authorised" })).toBeInTheDocument();
    for (const text of ["Driver number AX-0042", "Has a photo", "Shows your company phone number", "Issued", "Made up kind"]) expect(panel().getByText(text)).toBeInTheDocument();
  });
  it("says a stopped or unconfirmed ID is just that", () => {
    show("revoked");
    const { unmount } = open();
    expect(panel().getByRole("heading", { name: "Stopped, so customers can't be shown it" })).toBeInTheDocument();
    expect(screen.getByText(/This ID is not valid any more/)).toBeInTheDocument();
    unmount(); show("grace");
    open();
    expect(panel().getByRole("heading", { name: "Last known to be working" })).toBeInTheDocument();
    expect(screen.getByText(/The connection dropped/)).toBeInTheDocument();
  });
  it("shows no ID while loading, when there is none, and when it can't be confirmed", () => {
    h.id = { credential: null, status: "loading", refresh: vi.fn() };
    const first = open();
    expect(screen.queryByText(/isn't proof of identity/)).toBeNull();
    first.unmount(); h.id = { credential: null, status: "missing", refresh: vi.fn() };
    const second = open();
    expect(screen.getByText("No Digital ID yet")).toBeInTheDocument();
    second.unmount(); show("unavailable");
    open();
    expect(screen.getByText("Unable to load this Digital ID")).toBeInTheDocument();
    expect(screen.queryByText("AX-0042")).toBeNull();
  });
  it("asks for a photo when there is none, and flags a missing phone number", () => {
    show("active", { photo_path: null, company_phone: null });
    open();
    expect(panel().getByText("Add a photo")).toBeInTheDocument();
    expect(panel().getByText(/Your company phone number is missing/)).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Use their profile photo" }));
    expect(h.admin.reviewProfilePhoto).toHaveBeenCalledTimes(1);
  });
  it("uses a profile photo only once it has been looked at", () => {
    const file = new File(["x"], "face.jpg", { type: "image/jpeg" });
    h.admin.candidate = { file, preview: "blob:face" };
    open();
    fireEvent.click(panel().getByRole("button", { name: "Not this one" }));
    expect(h.admin.upload).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole("button", { name: "Use this photo" }));
    expect(h.admin.upload).toHaveBeenCalledWith(file);
  });
  it("uploads a chosen file, and does nothing when none was chosen", () => {
    open();
    const picker = panel().getByLabelText("Choose an ID photo");
    fireEvent.change(picker, { target: { files: [] } });
    expect(h.admin.upload).not.toHaveBeenCalled();
    const file = new File(["x"], "face.jpg", { type: "image/jpeg" });
    fireEvent.change(picker, { target: { files: [file] } });
    expect(h.admin.upload).toHaveBeenCalledWith(file);
  });
  it("removes the photo only after asking", async () => {
    open();
    fireEvent.click(panel().getByRole("button", { name: "Remove photo" }));
    const ask = await screen.findByRole("alertdialog");
    expect(h.admin.remove).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.admin.remove).toHaveBeenCalledTimes(1));
  });
  it("says when the history didn't load, and can't change a photo for a driver with no organisation", () => {
    h.admin.historyError = "offline"; show("active", { org_id: null });
    open();
    expect(panel().getByText("The history couldn't be loaded.")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Choose a photo" })).toBeDisabled();
  });
});

describe("the ID shown while the new one is off", () => {
  it("is made from the driver's details", () => {
    open(true);
    expect(screen.getByRole("heading", { level: 1, name: "Amy Ash's Digital ID" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit their details" })).toBeInTheDocument();
  });
  it("asks for details when there are none, and offers a retry when they didn't load", () => {
    h.record = { data: { record: null }, isError: false, refetch: vi.fn() };
    const first = open(true);
    expect(screen.getByRole("link", { name: "Add their details" })).toBeInTheDocument();
    first.unmount(); h.record = { data: undefined, isError: true, refetch: vi.fn() };
    const second = open(true);
    expect(screen.getByText("Unable to load this Digital ID")).toBeInTheDocument();
    second.unmount(); h.record = { data: undefined, isError: false, refetch: vi.fn() };
    open(true);
    expect(screen.queryByText(/Unable to load/)).toBeNull();
  });
});

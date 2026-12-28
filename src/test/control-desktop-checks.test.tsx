/** The desktop POD Review and Compliance pages: what comes first, what closing a job says, and what they say when something did not load. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import type { ClosureReviewRow } from "@/features/control/hooks/useClosureReview";

const h = vi.hoisted(() => ({ desktop: true, close: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/lib/api", async (real) => ({ ...(await real<object>()), completeJobRpc: (...a: unknown[]) => h.close(...a) }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me", name: "Alex", email: "a@example.com", roles: ["ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));

import { PodReview } from "@/features/control/desktop/checks";
import { byPodNeed, podHeadline, podLine } from "@/features/control/desktop/checks/pod";
import { checkLines, complianceHeadline, damageText, inspectionSentence } from "@/features/control/desktop/checks/compliance";
import { db } from "./helpers/deskDb";
import { address, openDesk } from "./helpers/openDesk";

const NOW = Date.parse("2026-11-20T11:20:00Z");
const pod = (id: string, over: Partial<ClosureReviewRow> = {}): ClosureReviewRow => ({
  id, external_job_number: id, vehicle_reg: `${id} AAA`, vehicle_make: "Ford", vehicle_model: "Focus", status: "pod_ready", driver_id: "d1", driver_name: "Amy Ash", resolvedDriverName: "Amy Ash", delivery_city: "York", delivery_postcode: "YO1 1AA",
  updated_at: "2026-11-20T09:20:00Z", completed_at: null, has_pickup_inspection: true, has_delivery_inspection: true, client_company: "Demo", client_name: null, pickup_postcode: "LS1 1AA", pickup_city: "Leeds",
  missingPickupInspection: false, missingDeliveryInspection: false, isStale: false, band: "review_queue", hasCustomerSignature: true, hasDriverSignature: true, evidence: "complete", ...over,
}) as ClosureReviewRow;
const line = (r: ClosureReviewRow, unknown = false) => podLine(r, "2026-11-20", NOW, unknown);

describe("what each delivered job needs", () => {
  it("puts a missing inspection first, then signatures, then whichever has waited longest", () => {
    const all = [
      line(pod("A")), line(pod("B", { updated_at: "2026-11-19T09:20:00Z" })),
      line(pod("C", { hasCustomerSignature: false, evidence: "missing_signatures" })), line(pod("D", { missingDeliveryInspection: true, evidence: "missing_inspection" })),
    ].sort(byPodNeed);
    expect(all.map((l) => [l.id, l.title])).toEqual([["D", "Get the delivery inspection"], ["C", "Get a signature"], ["B", "Review and close it"], ["A", "Review and close it"]]);
    expect(all.map((l) => l.lacking)).toEqual(["a delivery inspection", "the customer's signature", null, null]);
  });
  it("never says a signature is missing when signatures couldn't be read", () => {
    const l = line(pod("A", { hasCustomerSignature: false, hasDriverSignature: false }), true);
    expect([l.kind, l.lacking]).toEqual(["unknown", null]);
    expect(l.facts.map((f) => f.text)).toContain("Signatures couldn't be checked");
    expect(podHeadline({ queue: [l.row], recentlyCompleted: [], signaturesUnknown: true }).detail).toMatch(/couldn't be checked/);
  });
  it("keeps a missing collection out of the ready count", () => {
    const row = pod("A", { missingPickupInspection: true });
    expect(line(row).kind).toBe("collection");
    expect(podHeadline({ queue: [row], recentlyCompleted: [] }).detail).toMatch(/missing evidence/);
  });
  it("counts what can be closed and what is short", () => {
    expect(podHeadline({ queue: [pod("A"), pod("B", { evidence: "missing_signatures" })], recentlyCompleted: [] })).toEqual({ title: "Two delivered jobs are waiting for your review.", detail: "1 is missing evidence and 1 can be closed." });
    expect(podHeadline({ queue: [], recentlyCompleted: [pod("A")] }).title).toBe("Every delivered job has been reviewed.");
  });
});

const alert = (id: string, title: string, severity: string, actionRoute: string, detail = "", over = {}) => ({ id, title, detail, severity, actionRoute, category: "compliance", ...over }) as unknown as AttentionException;
describe("compliance in plain words", () => {
  it("groups by who it is about, most serious first, and names customers", () => {
    const lines = checkLines([
      alert("1", "Expires in 12d: insurance_cert", "medium", "/control/clients/c1"), alert("2", "Missing licence expiry", "medium", "/admin/drivers/u1", "Amy Ash — no licence"),
      alert("3", "Driving licence expired", "critical", "/admin/drivers/u2", "Ben Bay — licence"), alert("4", "Right to work not captured", "low", "/admin/drivers/u1", "Amy Ash — rtw"), alert("5", "Late", "critical", "/jobs/1", "x", { category: "timing" }),
    ], new Map([["c1", "Demo Motors"]]));
    expect(lines.map((l) => [l.name, l.items.map((i) => i.text)])).toEqual([
      ["Ben Bay", ["The driving licence has ended"]], ["Amy Ash", ["No end date for the driving licence", "Right to work isn't recorded"]], ["Demo Motors", ["Insurance certificate ends in 13 days"]],
    ]);
    expect(lines[0].items[0].to).toBe("/admin/drivers/u2/complete#licence");
    expect([complianceHeadline(lines), complianceHeadline([]), complianceHeadline(null)]).toEqual(["One record needs putting right now.", "Every record and document is in date.", "Compliance"]);
  });
  it("says how many jobs had both inspections, and nothing it doesn't know", () => {
    expect(inspectionSentence({ completedCount: 63, nonCompliantCount: 9 }, "last 12 months")).toBe("In the last 12 months, 54 of 63 finished jobs had both inspections.");
    expect([inspectionSentence(undefined, "all"), inspectionSentence({ completedCount: 0, nonCompliantCount: 0 }, "all")]).toEqual(["", "So far, no jobs have finished."]);
    expect(damageText({ area: null, item: null, damage_types: null })).toEqual({ where: "Place not recorded", what: "Kind not recorded" });
  });
});

const job = (n: number, over = {}) => ({ id: `j${n}`, external_job_number: `AX-${n}`, vehicle_reg: `AB${n}0 CDE`, vehicle_make: "Ford", vehicle_model: "Focus", status: "pod_ready", driver_id: "d1", driver_name: "Amy Ash", driver_profiles: null, delivery_city: "York", delivery_postcode: "YO1 1AA", updated_at: new Date(Date.now() - 3_600_000).toISOString(), completed_at: null, has_pickup_inspection: true, has_delivery_inspection: true, client_company: "Demo", client_name: null, is_hidden: false, ...over });
const signed = (n: number, customer: string | null = "x") => ({ id: `inspection-${n}`, job_id: `j${n}`, type: "delivery", archived_at: null, customer_signature_url: customer, driver_signature_url: "x", inspected_at: "2026-11-20T09:00:00Z", created_at: null });
const PAGES = { "/control/pod-review": <PodReview /> };
const panel = () => screen.getByRole("complementary", { name: "Selected job" });
beforeEach(() => { db.reset(); h.desktop = true; h.close.mockReset().mockResolvedValue(undefined); });

describe("the desktop POD Review page", () => {
  it("keeps the phone design on a phone", async () => {
    h.desktop = false; openDesk("/control/pod-review", PAGES);
    expect(await screen.findByText("Touch page")).toBeInTheDocument();
  });
  it("says what is missing before closing a job, and closes nothing until told to", async () => {
    db.tables = { jobs: [job(1), job(2)], inspections: [signed(1), signed(2, null)] };
    openDesk("/control/pod-review", PAGES);
    expect(await within(await screen.findByRole("complementary", { name: "Selected job" })).findByRole("heading", { name: "The customer hasn't signed for AB20 CDE" })).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole("button", { name: "Close it anyway" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("no record of the customer's signature");
    expect(h.close).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Close job" }));
    await waitFor(() => expect(h.close).toHaveBeenCalledTimes(1));
    expect(h.close.mock.calls[0][0]).toBe("j2");
  });
  it("still opens old links, and keeps the choice in the address", async () => {
    db.tables = { jobs: [job(1), job(2)], inspections: [signed(1), signed(2, null)] };
    openDesk("/control/pod-review?filter=missing_signatures", PAGES);
    await waitFor(() => expect(address()).toBe("/control/pod-review?view=missing_signatures"));
    expect(await screen.findAllByRole("link", { name: /Review the POD for/ })).toHaveLength(1);
  });
  it("offers a retry when jobs don't load, and says so when signatures don't", async () => {
    db.fail.add("jobs"); const { unmount } = openDesk("/control/pod-review", PAGES);
    expect(await screen.findByText("Unable to load delivered jobs")).toBeInTheDocument();
    unmount(); db.fail.clear(); db.fail.add("inspections"); db.tables = { jobs: [job(1)] };
    openDesk("/control/pod-review", PAGES);
    expect(await screen.findByText(/Signatures couldn't be checked, so/)).toBeInTheDocument();
  });
});

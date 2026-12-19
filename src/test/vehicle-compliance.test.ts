import { describe, expect, it } from "vitest";
import { complianceNotices, resolveMot, todayInUk } from "@/lib/vehicleCompliance";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";
const now = new Date("2026-11-25T12:00:00Z");
const base: VehicleLookupResult = { success: true, registration: "AB21CDE", motStatus: "Valid", motExpiryDate: "2027-01-01", taxStatus: "Taxed", taxDueDate: "2027-02-01", checkedAt: now.toISOString() };
// These fixtures are DVLA-only (no DVSA history). The DVLA-fallback warning is asserted once below
// and filtered here so each test checks the notice it is about.
const checkAll = (patch: Partial<VehicleLookupResult> = {}, delivery?: string) => complianceNotices({ ...base, ...patch }, "AB21 CDE", delivery, now);
const check = (patch: Partial<VehicleLookupResult> = {}, delivery?: string) => checkAll(patch, delivery).filter(n => n.code !== "DVLA_FALLBACK");
describe("DVLA compliance notices", () => {
  it("warns that a DVLA-only MOT record is supporting evidence, never a plain clearance", () =>
    expect(checkAll().find(n => n.code === "DVLA_FALLBACK")).toMatchObject({ area: "mot", severity: "warn" }));
  it("never treats successful status as legal clearance", () => {
    const dvsaPass = { status: "available", registration: "AB21CDE", checkedAt: now.toISOString(),
      tests: [{ completedDate: "2026-11-01", result: "PASSED", expiryDate: "2027-11-01", mileage: null, unit: null, defects: [] }] } as VehicleLookupResult["motHistory"];
    expect(checkAll({ motHistory: dvsaPass })[0].message).toContain("not roadworthiness");
  });
  it("stops invalid MOT", () => expect(check({ motStatus: "Not valid" }).some(n => n.severity === "stop")).toBe(true));
  it("stops expired date even when status is valid", () => expect(check({ motExpiryDate: "2026-11-24" }).some(n => n.severity === "stop")).toBe(true));
  it("treats ordinary untaxed vehicles as informational for authorised trade plate movements", () => {
    expect(check({ taxStatus: "Untaxed" }).map(n => n.severity)).toEqual(["info"]);
    expect(check({ taxStatus: "Not taxed for on road use" })[0].message).toContain("valid trade plates");
  });
  it("never lets an untaxed vehicle hide an invalid or expired MOT", () => {
    expect(check({ taxStatus: "Untaxed", motStatus: "Not valid" }).map(n => n.severity)).toEqual(["stop", "info"]);
    expect(check({ taxStatus: "Untaxed", motExpiryDate: "2026-11-24" })[0].severity).toBe("stop");
  });
  it("keeps an unknown tax status and SORN as review states", () => {
    expect(check({ taxStatus: null })[0].severity).toBe("review");
    expect(check({ taxStatus: "SORN" })[0].severity).toBe("review");
  });
  it("reviews SORN and no results", () => expect(check({ motStatus: "No results returned", taxStatus: "SORN" }).map(n => n.severity)).toEqual(["review", "review"]));
  it("does not infer exemption from a missing expiry", () => expect(check({ motExpiryDate: null })[0].severity).toBe("review"));
  it("rejects an impossible expiry", () => expect(check({ motExpiryDate: "2027-02-30" })[0].severity).toBe("review"));
  it("rejects wrong registration", () => expect(check({ registration: "ZZ99ZZZ" })[0].message).toContain("unverified"));
  it("rejects missing response", () => expect(complianceNotices(null, "AB21CDE", null, now)[0].severity).toBe("review"));
  // Brief §10: approaching expiry is "allowed with warning", not a review or stop.
  it("warns before expiry", () => expect(check({ motExpiryDate: "2026-11-30" })[0]).toMatchObject({ severity: "warn", code: "COVER_ENDS_WITHIN_7_DAYS" }));
  // Brief §6.8: a planned delivery beyond cover must be flagged and resolved, and stay
  // distinguishable from confirmed current non-compliance (review, never "allowed").
  it("flags expiry before earliest delivery", () => expect(check({}, "2027-01-02")[0]).toMatchObject({ severity: "review", code: "PLANNED_MOVEMENT_BEYOND_COVER" }));
  it("flags scrapped and export markers", () => expect(check({ markedAsScrapped: true, markedForExport: true }).map(n => n.severity)).toEqual(["stop","review"]));
  it("warns when timestamp is stale", () => expect(check({ checkedAt: "2026-11-23T12:00:00Z" })[0].severity).toBe("review"));
  it("uses UK local date at summer midnight", () => expect(todayInUk(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02"));
});

describe("DVSA-first MOT compliance", () => {
  const passed = { completedDate: "2026-11-01", result: "PASSED", expiryDate: "2027-11-01", mileage: null, unit: null, defects: [] };
  const dvsa: VehicleLookupResult = { success: false, registration: "AB21CDE", dvlaStatus: "unavailable",
    motHistory: { status: "available", registration: "AB21CDE", checkedAt: now.toISOString(), tests: [passed] } };
  it("uses fresh matching DVSA certificate even without DVLA", () => {
    expect(resolveMot(dvsa, "AB21 CDE", now)).toMatchObject({ status: "valid", source: "DVSA", expiry: "2027-11-01" });
    expect(complianceNotices(dvsa, "AB21CDE", null, now)).toEqual([expect.objectContaining({ area: "tax", severity: "review" })]);
  });
  it("uses DVSA rather than contradictory DVLA MOT data", () => {
    const result = { ...base, motStatus: "Not valid", motExpiryDate: "2025-01-01", motHistory: dvsa.motHistory };
    expect(resolveMot(result, "AB21CDE", now)).toMatchObject({ status: "valid", source: "DVSA" });
    expect(complianceNotices(result, "AB21CDE", null, now).some(n => n.severity === "stop" || n.severity === "review")).toBe(false);
  });
  it("does not treat stale, missing, or mismatched DVSA data as valid", () => {
    for (const history of [{ ...dvsa.motHistory!, checkedAt: "2026-11-22T00:00:00Z" }, { ...dvsa.motHistory!, registration: "ZZ99ZZZ" }, { ...dvsa.motHistory!, tests: [] }]) {
      expect(resolveMot({ ...dvsa, motHistory: history }, "AB21CDE", now).status).toBe("unverified");
    }
  });
  it("preserves a known negative DVLA result when DVSA is inconclusive", () => {
    const result = { ...base, motStatus: "Not valid", motHistory: { ...dvsa.motHistory!, tests: [] } };
    expect(complianceNotices(result, "AB21CDE", null, now).some(n => n.severity === "stop")).toBe(true);
  });
  it("stops when the DVSA expiry is past or before permitted delivery", () => {
    const expired = { ...dvsa, motHistory: { ...dvsa.motHistory!, tests: [{ ...passed, expiryDate: "2026-11-24" }] } };
    expect(complianceNotices(expired, "AB21CDE", null, now).some(n => n.severity === "stop")).toBe(true);
    expect(complianceNotices(dvsa, "AB21CDE", "2027-11-02", now).some(n => n.severity === "review" && n.code === "PLANNED_MOVEMENT_BEYOND_COVER")).toBe(true);
  });
  it("does not hide a later failed test or dangerous defects", () => {
    const failed = { ...passed, completedDate: "2026-11-24", result: "FAILED", expiryDate: null, defects: [{ type: "DANGEROUS", text: "Brake defect", dangerous: true }] };
    const result = { ...dvsa, motHistory: { ...dvsa.motHistory!, tests: [failed, passed] } };
    expect(complianceNotices(result, "AB21CDE", null, now).some(n => n.severity === "stop" && /dangerous/.test(n.message))).toBe(true);
  });
});

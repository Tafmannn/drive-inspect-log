import { describe, expect, it } from "vitest";
import {
  evaluateMotCompliance, addYears, endOfUkDay, todayInUk, motStatusLabel, movementLabel, EXEMPT_LABEL,
  MOT_RULE_VERSION, type EngineLookup, type EngineInput, type MotUseCategory,
} from "../../supabase/functions/_shared/motComplianceEngine";
import { parseMotHistory } from "../../supabase/functions/_shared/dvsaMot";
import { parseDvlaVehicle } from "../../supabase/functions/_shared/dvlaVes";

// Server "now": 19 Dec 2026 12:00 UTC (UK date 2026-12-19).
const NOW = new Date("2026-12-19T12:00:00Z");
const REG = "AB76CDE";
const iso = (d: Date) => d.toISOString();
const hoursAgo = (h: number) => iso(new Date(NOW.getTime() - h * 3_600_000));

/** DVSA NewRegVehicleResponse (OpenAPI v1.10): no motTests, has motTestDueDate. */
const newReg = (patch: Record<string, unknown> = {}, checkedAt = iso(NOW)) => parseMotHistory({
  registration: REG, make: "FORD", model: "PUMA", manufactureYear: "2026", manufactureDate: "2026-10-01",
  registrationDate: "2026-12-01", motTestDueDate: "2029-12-01", hasOutstandingRecall: "Unknown", ...patch,
}, REG, checkedAt);
const tested = (tests: unknown[], checkedAt = iso(NOW)) => parseMotHistory({ registration: REG, hasOutstandingRecall: "No", motTests: tests }, REG, checkedAt);
const pass = (completed: string, expiry: string, dataSource = "DVSA") => ({ completedDate: `${completed}T10:00:00.000Z`, testResult: "PASSED", expiryDate: expiry, odometerResultType: "READ", odometerValue: "1000", odometerUnit: "MI", dataSource, defects: [] });
const fail = (completed: string, defects: unknown[] | null = [{ type: "MAJOR", text: "Brake", dangerous: false }]) => ({ completedDate: `${completed}T10:00:00.000Z`, testResult: "FAILED", expiryDate: null, odometerResultType: "READ", odometerValue: "1000", odometerUnit: "MI", dataSource: "DVSA", defects });
const dvla = (patch: Record<string, unknown> = {}) => parseDvlaVehicle({ registrationNumber: REG, taxStatus: "Untaxed", motStatus: "No details held by DVLA", monthOfFirstRegistration: "2026-12", monthOfFirstDvlaRegistration: "2026-12", typeApproval: "M1", revenueWeight: 1600, yearOfManufacture: 2026, ...patch }, REG, iso(NOW));
const lookup = (parts: { dvla?: ReturnType<typeof dvla> | { success: false; dvlaStatus: string }; history?: ReturnType<typeof newReg> | { status: string; checkedAt?: string } }): EngineLookup => ({
  registration: REG, ...(parts.dvla ?? { success: false, dvlaStatus: "unavailable" }), motHistory: (parts.history ?? { status: "unavailable" }) as EngineLookup["motHistory"],
});
const run = (l: EngineLookup | null, extra: Partial<EngineInput> = {}) => evaluateMotCompliance({ registration: "AB76 CDE", lookup: l, now: NOW, ...extra });

describe("new vehicle exemption (R1)", () => {
  it("allows a verified new vehicle with an official first MOT due date and uses the approved wording", () => {
    const d = run(lookup({ history: newReg(), dvla: dvla() }));
    expect(d).toMatchObject({ motStatus: "exempt", movementDecision: "allowed", exemptionType: "new_vehicle_first_test", source: "DVSA",
      firstMotDueDate: "2029-12-01", firstRegistrationDate: "2026-12-01", coverUntil: "2029-11-30", ruleVersion: MOT_RULE_VERSION });
    expect(d.reasons).toEqual([]);
    expect(motStatusLabel(d.motStatus)).toBe("Exempt — MOT not yet required");
    expect(EXEMPT_LABEL).toBe("Exempt — MOT not yet required");
    expect(movementLabel(d.movementDecision, "driver")).toBe("MOT requirement satisfied");
  });
  it("does not create a DVLA MOT review when DVLA holds no MOT details for a new vehicle", () => {
    const d = run(lookup({ history: newReg(), dvla: dvla({ motStatus: "No details held by DVLA" }) }));
    expect(d.movementDecision).toBe("allowed");
    expect(d.reasons).not.toContain("PROVIDERS_CONTRADICT");
  });
  it("never infers exemption from missing history, missing expiry or manufacture year", () => {
    // DVSA unavailable, DVLA has no MOT details, vehicle is "new" by year: still unverified.
    const d = run(lookup({ dvla: dvla() }));
    expect(d).toMatchObject({ motStatus: "unverified", movementDecision: "review_required" });
    // Tested-vehicle shape with an empty tests array is not a new-registration record.
    expect(run(lookup({ history: tested([]) })).motStatus).toBe("unverified");
  });
  it("requires review when the first registration date or due date is missing", () => {
    expect(run(lookup({ history: newReg({ registrationDate: null }) })).reasons).toContain("FIRST_REGISTRATION_UNVERIFIED");
    expect(run(lookup({ history: newReg({ motTestDueDate: null }) })).reasons).toContain("FIRST_REGISTRATION_UNVERIFIED");
    expect(run(lookup({ history: newReg({ registrationDate: "2026-02-30" }) })).reasons).toContain("FIRST_REGISTRATION_UNVERIFIED");
  });
  it("rejects future, contradictory and over-statutory dates", () => {
    expect(run(lookup({ history: newReg({ registrationDate: "2026-12-20" }) })).reasons).toContain("DATES_INCONSISTENT");
    expect(run(lookup({ history: newReg({ motTestDueDate: "2026-11-30" }) })).reasons).toContain("DATES_INCONSISTENT");
    // DVSA due date later than the statutory third anniversary is not trusted.
    expect(run(lookup({ history: newReg({ motTestDueDate: "2030-12-01" }) })).reasons).toContain("DATES_INCONSISTENT");
    // DVLA month of first registration contradicts DVSA's registration date.
    expect(run(lookup({ history: newReg(), dvla: dvla({ monthOfFirstRegistration: "2025-06", monthOfFirstDvlaRegistration: "2025-06" }) })).reasons).toContain("DATES_INCONSISTENT");
  });
  it("uses the earlier of DVSA's due date and the statutory anniversary", () => {
    const d = run(lookup({ history: newReg({ motTestDueDate: "2027-12-01" }), dvla: dvla() }));
    expect(d.coverUntil).toBe("2027-11-30");
  });
  it("handles the day before, on and after the first MOT deadline (s47 'not less than three years')", () => {
    const h = newReg({ registrationDate: "2023-12-20", motTestDueDate: "2026-12-20", manufactureYear: "2023", manufactureDate: "2023-11-01" });
    const before = run(lookup({ history: h, dvla: dvla({ monthOfFirstRegistration: "2023-12", monthOfFirstDvlaRegistration: "2023-12" }) }));
    expect(before).toMatchObject({ motStatus: "exempt", movementDecision: "allowed_with_warning", coverUntil: "2026-12-19" });
    expect(before.warnings).toContain("COVER_ENDS_WITHIN_1_DAY");
    const onDay = newReg({ registrationDate: "2023-12-19", motTestDueDate: "2026-12-19", manufactureYear: "2023" });
    expect(run(lookup({ history: onDay, dvla: dvla({ monthOfFirstRegistration: "2023-12", monthOfFirstDvlaRegistration: "2023-12" }) })))
      .toMatchObject({ motStatus: "required_not_found", movementDecision: "blocked" });
    const after = newReg({ registrationDate: "2023-12-01", motTestDueDate: "2026-12-01", manufactureYear: "2023" });
    expect(run(lookup({ history: after, dvla: dvla({ monthOfFirstRegistration: "2023-12", monthOfFirstDvlaRegistration: "2023-12" }) })).reasons).toContain("FIRST_MOT_DEADLINE_REACHED");
  });
  it("treats the third anniversary of a leap-day registration as 28 February", () => {
    expect(addYears("2024-02-29", 3)).toBe("2027-02-28");
    expect(addYears("2024-02-29", 4)).toBe("2028-02-29");
    const d = run(lookup({ history: newReg({ registrationDate: "2024-02-29", motTestDueDate: "2027-03-01", manufactureYear: "2024" }), dvla: dvla({ monthOfFirstRegistration: "2024-02", monthOfFirstDvlaRegistration: "2024-02" }) }));
    expect(d.reasons).toContain("DATES_INCONSISTENT"); // DVSA date after the conservative anniversary
    const ok = run(lookup({ history: newReg({ registrationDate: "2024-02-29", motTestDueDate: "2027-02-28", manufactureYear: "2024" }), dvla: dvla({ monthOfFirstRegistration: "2024-02", monthOfFirstDvlaRegistration: "2024-02" }) }));
    expect(ok.coverUntil).toBe("2027-02-27");
  });
  it("uses UK calendar dates across midnight and daylight saving", () => {
    expect(todayInUk(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
    expect(todayInUk(new Date("2026-12-31T23:30:00Z"))).toBe("2026-12-31");
    expect(endOfUkDay("2026-07-01").toISOString()).toBe("2026-07-01T23:00:00.000Z");
    expect(endOfUkDay("2026-12-01").toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(endOfUkDay("2026-03-28").toISOString()).toBe("2026-03-29T00:00:00.000Z"); // night clocks go forward
    expect(endOfUkDay("2026-10-24").toISOString()).toBe("2026-10-24T23:00:00.000Z"); // still BST
  });
});

describe("jurisdiction, category and imports (R2–R9)", () => {
  it("requires review for one-year, heavy and unknown categories", () => {
    for (const useCategory of ["one_year", "heavy_annual_test", "unknown"] as MotUseCategory[]) {
      const d = run(lookup({ history: newReg(), dvla: dvla() }), { useCategory });
      expect(d.movementDecision).toBe("review_required");
      expect(d.reasons).toContain("CATEGORY_REQUIRES_REVIEW");
    }
  });
  it("requires review when DVLA classifies a heavy vehicle", () => {
    expect(run(lookup({ history: newReg(), dvla: dvla({ typeApproval: "N2" }) })).reasons).toContain("CATEGORY_REQUIRES_REVIEW");
    expect(run(lookup({ history: newReg(), dvla: dvla({ revenueWeight: 3600 }) })).reasons).toContain("CATEGORY_REQUIRES_REVIEW");
    expect(run(lookup({ history: newReg(), dvla: dvla({ typeApproval: "N1", revenueWeight: 3500 }) })).movementDecision).toBe("allowed");
    expect(run(lookup({ history: newReg(), dvla: dvla({ typeApproval: "L3e" }) })).movementDecision).toBe("allowed"); // motorcycle
  });
  it("applies the date-of-manufacture clock to suspected imports (s47(2)(b), (8))", () => {
    // First registered abroad (months differ) and built in 2023 (year only): test required from 31 Dec 2026.
    const h = newReg({ registrationDate: "2026-11-01", motTestDueDate: "2029-11-01", manufactureYear: "2023", manufactureDate: null });
    const d = run(lookup({ history: h, dvla: dvla({ monthOfFirstRegistration: "2026-11", monthOfFirstDvlaRegistration: "2026-11", yearOfManufacture: 2023 }) }));
    expect(d.coverUntil).toBe("2029-10-31"); // domestic: DVLA confirms first registration was DVLA's
    const imported = run(lookup({ history: h, dvla: dvla({ monthOfFirstRegistration: "2026-11", monthOfFirstDvlaRegistration: "2026-12", yearOfManufacture: 2023 }) }));
    expect(imported).toMatchObject({ coverUntil: "2026-12-30", motStatus: "exempt" });
    expect(imported.warnings).toContain("IMPORT_MANUFACTURE_CLOCK_APPLIED");
  });
  it("uses the exact manufacture date when DVSA gives one", () => {
    // Built 10 Feb 2023: the first test was due 10 Feb 2026, not 31 Dec 2026.
    const h = newReg({ registrationDate: "2026-11-01", motTestDueDate: "2029-11-01", manufactureYear: "2023", manufactureDate: "2023-02-10" });
    const imported = run(lookup({ history: h, dvla: dvla({ monthOfFirstRegistration: "2026-11", monthOfFirstDvlaRegistration: "2026-12", yearOfManufacture: 2023 }) }));
    expect(imported).toMatchObject({ motStatus: "required_not_found", movementDecision: "blocked" });
    expect(imported.reasons).toContain("FIRST_MOT_DEADLINE_REACHED");
  });
  it("sends a reached manufacture clock to admin review, not a block, when import status is unknown", () => {
    // DVLA unavailable: domestic or import cannot be confirmed. Never exempt, never an unresolvable block.
    const h = newReg({ registrationDate: "2026-11-01", motTestDueDate: "2029-11-01", manufactureYear: "2023", manufactureDate: "2023-02-10" });
    const unknown = run(lookup({ history: h }));
    expect(unknown).toMatchObject({ motStatus: "unverified", movementDecision: "review_required" });
    expect(unknown.reasons).toEqual(["IMPORT_UNVERIFIED"]);
    // Clock not yet reached: the earlier clock still caps cover.
    const future = run(lookup({ history: newReg({ registrationDate: "2026-11-01", motTestDueDate: "2029-11-01", manufactureYear: "2025", manufactureDate: "2025-06-01" }) }));
    expect(future).toMatchObject({ motStatus: "exempt", coverUntil: "2028-05-31" });
  });
  it("does not assume recent UK registration means new when the import status and build year are unknown", () => {
    const h = newReg({ manufactureYear: null, manufactureDate: null });
    const d = run(lookup({ history: h })); // DVLA unavailable: cannot confirm domestic first registration
    expect(d.reasons).toContain("IMPORT_UNVERIFIED");
    expect(d.movementDecision).toBe("review_required");
  });
  it("applies the GB rule conservatively, never the more lenient NI four-year rule", () => {
    const d = run(lookup({ history: newReg(), dvla: dvla() }));
    expect(d.warnings).toContain("CONSERVATIVE_GB_RULE");
    expect(d.movementDecision).toBe("allowed"); // informational only
  });
  it("identifies NI and commercial test records from DVSA dataSource", () => {
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31", "DVA NI")]) })).jurisdiction).toBe("NI");
    const cvs = run(lookup({ history: tested([pass("2026-06-01", "2027-05-31", "CVS")]) }));
    expect(cvs.jurisdiction).toBe("GB");
    expect(cvs.warnings).toContain("HEAVY_ANNUAL_TEST_RECORD");
  });
});

describe("existing certificates (R10–R12)", () => {
  it("allows a fresh valid certificate and blocks the day after expiry", () => {
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]) }))).toMatchObject({ motStatus: "valid", movementDecision: "allowed", coverUntil: "2027-05-31" });
    const today = run(lookup({ history: tested([pass("2025-12-10", "2026-12-19")]) }));
    expect(today).toMatchObject({ motStatus: "valid", movementDecision: "allowed_with_warning" }); // valid to end of expiry day
    expect(run(lookup({ history: tested([pass("2025-12-10", "2026-12-18")]) }))).toMatchObject({ motStatus: "expired", movementDecision: "blocked" });
  });
  it("warns at 30, 7 and 1 days", () => {
    expect(run(lookup({ history: tested([pass("2026-01-10", "2027-01-10")]) })).warnings).toContain("COVER_ENDS_WITHIN_30_DAYS");
    expect(run(lookup({ history: tested([pass("2026-01-10", "2026-12-25")]) })).warnings).toContain("COVER_ENDS_WITHIN_7_DAYS");
    expect(run(lookup({ history: tested([pass("2026-01-10", "2026-12-20")]) })).warnings).toContain("COVER_ENDS_WITHIN_1_DAY");
  });
  it("requires review for a later failed test and blocks dangerous defects", () => {
    const failed = run(lookup({ history: tested([fail("2026-12-01"), pass("2026-06-01", "2027-05-31")]) }));
    expect(failed).toMatchObject({ motStatus: "valid", movementDecision: "review_required" });
    expect(failed.reasons).toContain("FAILED_LATEST_TEST");
    const dangerous = run(lookup({ history: tested([fail("2026-12-01", [{ type: "DANGEROUS", text: null, dangerous: true }]), pass("2026-06-01", "2027-05-31")]) }));
    expect(dangerous.movementDecision).toBe("blocked");
    expect(dangerous.reasons).toContain("DANGEROUS_DEFECT");
  });
  it("keeps a dangerous flag when defect text is missing and flags incomplete defects", () => {
    const h = tested([fail("2026-12-01", [{ type: null, text: null, dangerous: true }]), pass("2026-06-01", "2027-05-31")]);
    expect(h.status).toBe("available");
    expect(run(lookup({ history: h })).reasons).toContain("DANGEROUS_DEFECT");
    const unknown = run(lookup({ history: tested([fail("2026-12-01", null), pass("2026-06-01", "2027-05-31")]) }));
    expect(unknown.reasons).toEqual(expect.arrayContaining(["FAILED_LATEST_TEST", "DEFECTS_UNKNOWN"]));
  });
  it("is not fooled by a dangerous failure that was followed by a pass", () => {
    const d = run(lookup({ history: tested([pass("2026-12-02", "2027-12-01"), fail("2026-12-01", [{ type: "DANGEROUS", text: "x", dangerous: true }])]) }));
    expect(d.movementDecision).toBe("allowed");
  });
  it("rejects invalid certificate dates and tests with no pass", () => {
    expect(run(lookup({ history: tested([pass("2026-06-01", "2026-05-01")]) })).reasons).toContain("DATES_INCONSISTENT");
    expect(run(lookup({ history: tested([pass("2026-12-25", "2027-12-24")]) })).reasons).toContain("DATES_INCONSISTENT"); // future test
    expect(run(lookup({ history: tested([fail("2026-06-01")]) }))).toMatchObject({ motStatus: "required_not_found", movementDecision: "review_required" });
  });
  it("prioritises DVSA over a contradictory DVLA record but preserves adverse DVLA data when DVSA is inconclusive", () => {
    const d = run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]), dvla: dvla({ motStatus: "Not valid" }) }));
    expect(d).toMatchObject({ motStatus: "valid", movementDecision: "allowed_with_warning" });
    expect(d.warnings).toContain("DVLA_CONTRADICTS_DVSA");
    const inconclusive = run(lookup({ history: tested([]), dvla: dvla({ motStatus: "Not valid" }) }));
    expect(inconclusive.movementDecision).toBe("blocked");
    const exemptButDvlaExpired = run(lookup({ history: newReg(), dvla: dvla({ motStatus: "Not valid" }) }));
    expect(exemptButDvlaExpired.reasons).toContain("PROVIDERS_CONTRADICT");
  });
});

describe("providers, evidence age and identity", () => {
  it("differentiates provider failures from not found", () => {
    expect(run(lookup({ history: { status: "auth_failed" } })).reasons).toContain("PROVIDER_AUTH_FAILED");
    expect(run(lookup({ history: { status: "rate_limited" } })).reasons).toContain("PROVIDER_RATE_LIMITED");
    expect(run(lookup({ history: { status: "invalid_response" } })).reasons).toContain("PROVIDER_INVALID_RESPONSE");
    expect(run(lookup({ history: { status: "not_found" } })).reasons).toContain("VEHICLE_NOT_FOUND");
    expect(run(lookup({ history: { status: "unavailable" } })).reasons).toContain("PROVIDER_UNAVAILABLE");
  });
  it("uses DVSA when DVLA fails and DVLA's MOT record when only DVSA fails", () => {
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]) })).movementDecision).toBe("allowed");
    const fallback = run(lookup({ dvla: dvla({ motStatus: "Valid", motExpiryDate: "2027-05-31" }) }));
    // DVSA is the primary authority (R10): a DVLA-only record is never a plain "allowed".
    expect(fallback).toMatchObject({ source: "DVLA", motStatus: "valid", movementDecision: "allowed_with_warning" });
    expect(fallback.warnings).toContain("DVLA_FALLBACK");
  });
  it("records a definite DVSA not-found as evidence", () => {
    const d = run(lookup({ history: { status: "not_found", checkedAt: hoursAgo(1) }, dvla: dvla({ motStatus: "Not valid" }) }));
    expect(d).toMatchObject({ source: "DVSA", movementDecision: "blocked" });
    expect(d.verifiedAt).toBe(hoursAgo(1));
    expect(d.reasons).not.toContain("EVIDENCE_TIMESTAMP_INVALID");
  });
  it("blocks reliance when both providers are unavailable", () => {
    expect(run(lookup({}))).toMatchObject({ movementDecision: "review_required", motStatus: "unverified" });
  });
  it("relies on evidence up to, but not at, 24 hours", () => {
    const at = (h: number) => run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")], hoursAgo(h)) }));
    const almost = run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")], iso(new Date(NOW.getTime() - (24 * 60 - 1) * 60_000))) }));
    expect(almost.movementDecision).toBe("allowed");
    expect(at(24).reasons).toContain("EVIDENCE_STALE");
    expect(at(30).movementDecision).toBe("review_required");
  });
  it("caps reliance at the end of MOT cover", () => {
    const d = run(lookup({ history: tested([pass("2025-12-20", "2026-12-19")], hoursAgo(2)) }));
    expect(d.relianceUntil).toBe("2026-12-20T00:00:00.000Z"); // end of 19 Dec UK, earlier than +24h
    const normal = run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")], hoursAgo(2)) }));
    expect(normal.relianceUntil).toBe(iso(new Date(NOW.getTime() + 22 * 3_600_000)));
  });
  it("rejects future-dated or missing verification timestamps", () => {
    const future = run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")], iso(new Date(NOW.getTime() + 5 * 60_000))) }));
    expect(future.reasons).toContain("EVIDENCE_TIMESTAMP_INVALID");
  });
  it("never relies on another vehicle's evidence", () => {
    expect(run({ ...lookup({ history: tested([pass("2026-06-01", "2027-05-31")]) }), registration: "ZZ99ZZZ" }).reasons).toContain("REGISTRATION_MISMATCH");
    expect(run(null).reasons).toContain("NO_LOOKUP");
    const otherHistory = { ...lookup({ dvla: dvla({ motStatus: "Valid", motExpiryDate: "2027-05-31" }) }), motHistory: { status: "available", registration: "ZZ99ZZZ", tests: [] } };
    expect(run(otherHistory).movementDecision).toBe("review_required");
  });
  it("flags planned movement after cover without calling the vehicle currently non-compliant", () => {
    const d = run(lookup({ history: tested([pass("2026-06-01", "2027-01-05")]) }), { plannedMovementDate: "2027-01-06" });
    expect(d).toMatchObject({ motStatus: "valid", movementDecision: "review_required" });
    expect(d.reasons).toEqual(["PLANNED_MOVEMENT_BEYOND_COVER"]);
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-01-05")]) }), { plannedMovementDate: "2027-01-05" }).reasons).toEqual([]);
  });
  it("blocks scrapped and reviews export markers", () => {
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]), dvla: { ...dvla(), markedAsScrapped: true } as ReturnType<typeof dvla> })).movementDecision).toBe("blocked");
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]), dvla: dvla({ markedForExport: true }) })).reasons).toContain("EXPORT_MARKER");
  });
  it("keeps MOT separate from tax and trade plates", () => {
    // Untaxed vehicles on trade plates are assessed only on MOT here.
    expect(run(lookup({ history: tested([pass("2026-06-01", "2027-05-31")]), dvla: dvla({ taxStatus: "Untaxed" }) })).movementDecision).toBe("allowed");
  });
});

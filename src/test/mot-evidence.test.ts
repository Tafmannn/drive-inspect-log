import { describe, expect, it } from "vitest";
import {
  recordLookup, driverMayLookup, redactForDriver, evidenceFromDecision,
  type EvidenceDb, type EvidenceRow, type AttemptRow, type StoredEvidence, type Caller,
} from "../../supabase/functions/_shared/motEvidence";
import { evaluateMotCompliance } from "../../supabase/functions/_shared/motComplianceEngine";
import { parseMotHistory } from "../../supabase/functions/_shared/dvsaMot";

const NOW = new Date("2026-12-19T12:00:00Z");
const REG = "AB76CDE";
const ORG = "org-1";
const admin: Caller = { userId: "admin-1", role: "admin", orgId: ORG };
const driver: Caller = { userId: "driver-1", role: "driver", orgId: ORG };
const newReg = (checkedAt = NOW.toISOString()) => parseMotHistory({ registration: REG, manufactureYear: "2026", registrationDate: "2026-12-01", motTestDueDate: "2029-12-01", hasOutstandingRecall: "Unknown" }, REG, checkedAt);
const okLookup = () => ({ success: false, dvlaStatus: "unavailable", registration: REG, motHistory: newReg() });
const failedLookup = () => ({ success: false, dvlaStatus: "unavailable", registration: REG, motHistory: { status: "unavailable" as const } });

function fakeDb(seed: Partial<{ evidence: StoredEvidence[]; jobs: Record<string, { orgId: string; registration: string; driverUserId: string | null }>; driverRegs: string[] }> = {}) {
  const evidence: (EvidenceRow | StoredEvidence)[] = [...(seed.evidence ?? [])];
  const attempts: AttemptRow[] = [];
  const db: EvidenceDb = {
    async insertEvidence(row) { if (!evidence.some(e => e.verified_at === row.verified_at && e.registration === row.registration)) evidence.push(row); },
    async insertAttempt(row) { attempts.push(row); },
    async latestEvidence(orgId, registration) {
      const rows = evidence.filter(e => e.org_id === orgId && e.registration === registration).sort((a, b) => b.verified_at.localeCompare(a.verified_at));
      return (rows[0] as StoredEvidence) ?? null;
    },
    async driverActiveRegistrations() { return seed.driverRegs ?? []; },
    async jobOrg(id) { return seed.jobs?.[id] ?? null; },
    async jobDecision() { return { movement_decision: "allowed", mot_status: "exempt", first_mot_due_date: "2029-12-01", reasons: [] }; },
  };
  return { db, evidence, attempts };
}
const stored = (hoursOld: number, patch: Partial<StoredEvidence> = {}): StoredEvidence => {
  const lookup = { ...okLookup(), motHistory: newReg(new Date(NOW.getTime() - hoursOld * 3_600_000).toISOString()) };
  const d = evaluateMotCompliance({ registration: REG, lookup, now: new Date(NOW.getTime() - hoursOld * 3_600_000) });
  const { facts: _facts, requested_by: _by, ...row } = evidenceFromDecision(lookup, d, ORG, "x")!;
  return { id: "ev-" + hoursOld, ...row, ...patch };
};

describe("MOT evidence recording", () => {
  it("appends server-evaluated evidence and an attempt for a successful lookup", async () => {
    const { db, evidence, attempts } = fakeDb();
    const out = await recordLookup(db, admin, okLookup(), "ab76 cde", null, NOW);
    expect(out.complianceSource).toBe("live");
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({ registration: REG, mot_status: "exempt", movement_decision: "allowed", verified_at: NOW.toISOString(), first_mot_due_date: "2029-12-01", requested_by: "admin-1" });
    expect(attempts.map(a => a.outcome)).toEqual(["evidence_recorded"]);
  });
  it("does not overwrite evidence or reset its timestamp when a refresh fails, and uses reliable cached evidence", async () => {
    const { db, evidence, attempts } = fakeDb({ evidence: [stored(3)] });
    const out = await recordLookup(db, admin, failedLookup(), REG, null, NOW);
    expect(evidence).toHaveLength(1);
    expect(attempts.map(a => a.outcome)).toEqual(["cached_evidence_used"]);
    expect(out.complianceSource).toBe("cached_evidence");
    expect(out.compliance).toMatchObject({ movementDecision: "allowed", verifiedAt: new Date(NOW.getTime() - 3 * 3_600_000).toISOString() });
  });
  it("refuses cached evidence that is 24 hours old or past its reliance deadline", async () => {
    for (const ev of [stored(24), stored(2, { reliance_until: new Date(NOW.getTime() - 1000).toISOString() })]) {
      const { db, attempts } = fakeDb({ evidence: [ev] });
      const out = await recordLookup(db, admin, failedLookup(), REG, null, NOW);
      expect(attempts.map(a => a.outcome)).toEqual(["failed"]);
      expect(out.complianceSource).toBe("none");
      expect((out.compliance as { movementDecision: string }).movementDecision).toBe("review_required");
    }
  });
  it("does not let a DVLA-only positive check supersede recent adverse DVSA evidence", async () => {
    const adverse = stored(1, { mot_status: "not_valid", movement_decision: "blocked", reason_codes: ["MOT_NOT_VALID"], warning_codes: [], cover_until: null, source: "DVSA" });
    const { db, evidence } = fakeDb({ evidence: [adverse] });
    const dvlaOnly = { success: true, registration: REG, motStatus: "Valid", motExpiryDate: "2027-06-01", checkedAt: NOW.toISOString(), motHistory: { status: "rate_limited" as const } };
    const out = await recordLookup(db, admin, dvlaOnly, REG, null, NOW);
    expect(evidence).toHaveLength(2); // the DVLA row is still recorded (append-only)
    expect(out.complianceSource).toBe("cached_evidence");
    expect(out.compliance).toMatchObject({ movementDecision: "blocked", source: "DVSA" });
  });
  it("recomputes cover warnings for cached evidence at the current time", async () => {
    const soon = stored(3, { mot_status: "valid", cover_until: "2026-12-20", warning_codes: [], reliance_until: new Date(NOW.getTime() + 3_600_000).toISOString() });
    const { db } = fakeDb({ evidence: [soon] });
    const out = await recordLookup(db, admin, failedLookup(), REG, null, NOW);
    expect((out.compliance as { warnings: string[] }).warnings).toContain("COVER_ENDS_WITHIN_1_DAY");
    expect(out.compliance).toMatchObject({ movementDecision: "allowed_with_warning" });
  });
  it("never records evidence for another vehicle's response", async () => {
    const { db, evidence, attempts } = fakeDb();
    await recordLookup(db, admin, { ...okLookup(), registration: "ZZ99ZZZ" }, REG, null, NOW);
    expect(evidence).toHaveLength(0);
    expect(attempts[0].outcome).toBe("failed");
  });
  it("binds to a job only when the caller may see it and it is the same vehicle", async () => {
    const jobs = { j1: { orgId: ORG, registration: "AB76 CDE", driverUserId: "driver-1" }, j2: { orgId: "org-2", registration: REG, driverUserId: null }, j3: { orgId: ORG, registration: "XX11XXX", driverUserId: "driver-1" } };
    const { db } = fakeDb({ jobs, driverRegs: [REG] });
    expect((await recordLookup(db, admin, okLookup(), REG, "j1", NOW)).jobCompliance).toMatchObject({ first_mot_due_date: "2029-12-01" });
    expect((await recordLookup(db, admin, okLookup(), REG, "j2", NOW)).jobCompliance).toBeUndefined();
    expect((await recordLookup(db, admin, okLookup(), REG, "j3", NOW)).jobCompliance).toBeUndefined();
    expect((await recordLookup(db, { ...driver, userId: "driver-2" }, okLookup(), REG, "j1", NOW)).jobCompliance).toBeUndefined();
  });
  it("gives drivers only the operational status", async () => {
    const { db } = fakeDb({ jobs: { j1: { orgId: ORG, registration: REG, driverUserId: "driver-1" } }, driverRegs: [REG] });
    const out = await recordLookup(db, driver, okLookup(), REG, "j1", NOW);
    expect(out.compliance).toEqual({ motStatus: "exempt", movementDecision: "allowed", verifiedAt: NOW.toISOString(), needsRefresh: false });
    expect(out.jobCompliance).toEqual({ audience: "driver", movement_decision: "allowed", mot_status: "exempt" });
    expect(out.jobCompliance).not.toHaveProperty("first_mot_due_date");
    const redacted = redactForDriver({ ...okLookup(), monthOfFirstRegistration: "2026-12", typeApproval: "M1", compliance: out.compliance });
    expect(redacted.motHistory).not.toHaveProperty("firstMotDueDate");
    expect(redacted.motHistory).not.toHaveProperty("registrationDate");
    expect(redacted).not.toHaveProperty("monthOfFirstRegistration");
  });
  it("lets drivers check only vehicles on their own active jobs", async () => {
    const { db } = fakeDb({ driverRegs: [REG] });
    expect(await driverMayLookup(db, driver, "ab76 cde")).toBe(true);
    expect(await driverMayLookup(db, driver, "ZZ99ZZZ")).toBe(false);
    expect(await driverMayLookup(db, admin, "ZZ99ZZZ")).toBe(true);
  });
  it("does not persist when the caller has no organisation (super admin without a job)", async () => {
    const { db, evidence, attempts } = fakeDb();
    const out = await recordLookup(db, { userId: "s", role: "super_admin", orgId: null }, okLookup(), REG, null, NOW);
    expect(evidence).toHaveLength(0);
    expect(attempts).toHaveLength(0);
    expect(out.complianceSource).toBe("live");
  });
});

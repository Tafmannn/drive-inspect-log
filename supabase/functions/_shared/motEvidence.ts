// MOT Compliance V2: evidence persistence and role-filtered responses for vehicle-lookup.
// Pure apart from the injected `db`, so it is unit-tested under vitest. Never logs
// registrations, vehicle data or credentials.

import {
  evaluateMotCompliance, normalizeRegistration, reassessStoredDecision, MAX_EVIDENCE_AGE_MS,
  type MotDecision, type EngineLookup,
} from "./motComplianceEngine.ts";

export type StaffRole = "driver" | "admin" | "super_admin";
export type Caller = { userId: string; role: StaffRole; orgId: string | null };

export const ACTIVE_DRIVER_STATUSES = ["ready_for_pickup", "assigned", "pickup_in_progress", "pickup_complete", "in_transit", "delivery_in_progress"];

/** Minimal persistence surface; implemented over supabase-js in the Edge Function. */
export interface EvidenceDb {
  insertEvidence(row: EvidenceRow): Promise<void>;
  insertAttempt(row: AttemptRow): Promise<void>;
  latestEvidence(orgId: string, registration: string): Promise<StoredEvidence | null>;
  /** Normalised registrations of the driver's active jobs, or [] if none. */
  driverActiveRegistrations(userId: string, orgId: string | null): Promise<string[]>;
  jobOrg(jobId: string): Promise<{ orgId: string; registration: string; driverUserId: string | null } | null>;
  jobDecision(jobId: string): Promise<Record<string, unknown> | null>;
}
export type EvidenceRow = {
  org_id: string; registration: string; verified_at: string; source: "DVSA" | "DVLA";
  dvsa_status: string | null; dvla_status: string | null; mot_status: string; movement_decision: string;
  exemption_type: string | null; cover_until: string | null; certificate_expiry: string | null;
  first_mot_due_date: string | null; first_registration_date: string | null; jurisdiction: string;
  reliance_until: string | null; reason_codes: string[]; warning_codes: string[]; rule_version: string;
  requested_by: string; facts: Record<string, unknown>;
};
export type AttemptRow = { org_id: string; registration: string; dvsa_status: string | null; dvla_status: string | null; outcome: "evidence_recorded" | "failed" | "cached_evidence_used"; requested_by: string };
export type StoredEvidence = Omit<EvidenceRow, "facts" | "requested_by"> & { id: string };

type LookupLike = EngineLookup & { dvlaStatus?: string; motHistory?: (EngineLookup["motHistory"] & { status: string }) | null; [k: string]: unknown };

/** Evidence the engine produced from a successful, matched provider response. */
export function evidenceFromDecision(lookup: LookupLike, decision: MotDecision, orgId: string, userId: string): EvidenceRow | null {
  if (!decision.source || !decision.verifiedAt) return null;
  if (decision.reasons.includes("REGISTRATION_MISMATCH") || decision.reasons.includes("EVIDENCE_TIMESTAMP_INVALID")) return null;
  const h = lookup.motHistory ?? null;
  const latest = h?.tests?.[0];
  return {
    org_id: orgId, registration: decision.registration, verified_at: decision.verifiedAt, source: decision.source,
    dvsa_status: h?.status ?? null, dvla_status: typeof lookup.dvlaStatus === "string" ? lookup.dvlaStatus : null,
    mot_status: decision.motStatus, movement_decision: decision.movementDecision, exemption_type: decision.exemptionType,
    cover_until: decision.coverUntil, certificate_expiry: decision.certificateExpiry, first_mot_due_date: decision.firstMotDueDate,
    first_registration_date: decision.firstRegistrationDate, jurisdiction: decision.jurisdiction, reliance_until: decision.relianceUntil,
    reason_codes: decision.reasons, warning_codes: decision.warnings, rule_version: decision.ruleVersion, requested_by: userId,
    facts: {
      dvsaResponseKind: h?.responseKind ?? null, manufactureYear: h?.manufactureYear ?? null, manufactureDate: h?.manufactureDate ?? null,
      latestTest: latest ? { completedDate: latest.completedDate, result: latest.result, expiryDate: latest.expiryDate, dataSource: latest.dataSource ?? null } : null,
      testCount: h?.tests?.length ?? null, dvlaMotStatus: lookup.success ? lookup.motStatus ?? null : null,
      dvlaMotExpiryDate: lookup.success ? lookup.motExpiryDate ?? null : null,
      monthOfFirstRegistration: lookup.success ? lookup.monthOfFirstRegistration ?? null : null,
      monthOfFirstDvlaRegistration: lookup.success ? lookup.monthOfFirstDvlaRegistration ?? null : null,
      typeApproval: lookup.success ? lookup.typeApproval ?? null : null, revenueWeight: lookup.success ? lookup.revenueWeight ?? null : null,
    },
  };
}

/** Converts a stored evidence row back to the decision shape (for cached-evidence fallback). */
export function decisionFromStored(e: StoredEvidence): MotDecision {
  return {
    ruleVersion: e.rule_version, registration: e.registration, motStatus: e.mot_status as MotDecision["motStatus"],
    movementDecision: e.movement_decision as MotDecision["movementDecision"], exemptionType: e.exemption_type as MotDecision["exemptionType"],
    source: e.source, coverUntil: e.cover_until, certificateExpiry: e.certificate_expiry, firstMotDueDate: e.first_mot_due_date,
    firstRegistrationDate: e.first_registration_date, jurisdiction: e.jurisdiction as MotDecision["jurisdiction"], useCategory: "standard",
    verifiedAt: e.verified_at, relianceUntil: e.reliance_until, reasons: e.reason_codes as MotDecision["reasons"], warnings: e.warning_codes as MotDecision["warnings"],
  };
}

/** Driver-safe view: operational status only (brief §6.11). */
export function driverCompliance(d: MotDecision | null) {
  if (!d) return null;
  return { motStatus: d.motStatus, movementDecision: d.movementDecision, verifiedAt: d.verifiedAt,
    needsRefresh: d.reasons.some(r => r === "EVIDENCE_STALE" || r === "NO_LOOKUP" || r === "EVIDENCE_TIMESTAMP_INVALID") };
}

/** Removes administrative evidence (first registration and first MOT due dates etc.) for drivers. */
export function redactForDriver<T extends Record<string, unknown>>(result: T): T {
  const copy: Record<string, unknown> = { ...result };
  for (const k of ["monthOfFirstRegistration", "monthOfFirstDvlaRegistration", "typeApproval", "revenueWeight"]) delete copy[k];
  const h = copy.motHistory as Record<string, unknown> | undefined;
  if (h && typeof h === "object") {
    const hc = { ...h };
    for (const k of ["firstMotDueDate", "registrationDate", "firstUsedDate", "manufactureDate", "manufactureYear"]) delete hc[k];
    copy.motHistory = hc;
  }
  return copy as T;
}

export type LookupOutcome = {
  compliance: MotDecision | ReturnType<typeof driverCompliance> | null;
  complianceSource: "live" | "cached_evidence" | "none";
  jobCompliance?: Record<string, unknown> | null;
};

/**
 * After a provider lookup: authorise the caller for the vehicle, evaluate at server time, append
 * evidence or a failed attempt (never overwriting evidence), and fall back to still-reliable
 * stored evidence when providers fail. `now` is the server clock.
 */
export async function recordLookup(db: EvidenceDb, caller: Caller, lookup: LookupLike, registration: string, jobId: string | null, now: Date): Promise<LookupOutcome> {
  const reg = normalizeRegistration(registration);
  let orgId = caller.orgId;
  if (jobId) {
    const job = await db.jobOrg(jobId);
    const allowed = !!job && normalizeRegistration(job.registration) === reg
      && (caller.role === "super_admin" || job.orgId === caller.orgId)
      && (caller.role !== "driver" || job.driverUserId === caller.userId);
    if (allowed) orgId = job!.orgId;
    else jobId = null; // never bind evidence to a job the caller cannot see or a different vehicle
  }
  const live = evaluateMotCompliance({ registration: reg, lookup, now, useCategory: "standard" });
  let decision: MotDecision | null = live;
  let source: LookupOutcome["complianceSource"] = "live";
  if (orgId) {
    const row = evidenceFromDecision(lookup, live, orgId, caller.userId);
    const h = lookup.motHistory ?? null;
    const statuses = { dvsa_status: h?.status ?? null, dvla_status: typeof lookup.dvlaStatus === "string" ? lookup.dvlaStatus : null };
    if (row) {
      // Adverse DVSA evidence is not superseded by DVLA-only positive evidence (DVLA is supporting
      // evidence, R10). The DVLA row is still recorded; the database applies the same rule.
      const prior = row.source === "DVLA" && isPositive(row) ? await db.latestEvidence(orgId, reg) : null;
      await db.insertEvidence(row);
      await db.insertAttempt({ org_id: orgId, registration: reg, ...statuses, outcome: "evidence_recorded", requested_by: caller.userId });
      if (prior && prior.source === "DVSA" && !isPositive(prior) && isReliable(prior, now)) {
        decision = reassessStoredDecision(decisionFromStored(prior), now); source = "cached_evidence";
      }
    } else {
      const stored = await db.latestEvidence(orgId, reg);
      const reliable = !!stored && isReliable(stored, now);
      await db.insertAttempt({ org_id: orgId, registration: reg, ...statuses, outcome: reliable ? "cached_evidence_used" : "failed", requested_by: caller.userId });
      if (reliable) { decision = reassessStoredDecision(decisionFromStored(stored!), now); source = "cached_evidence"; }
      else source = live.source ? "live" : "none";
    }
  }
  const jobCompliance = jobId ? await db.jobDecision(jobId) : undefined;
  if (caller.role === "driver") {
    return { compliance: driverCompliance(decision), complianceSource: source,
      ...(jobCompliance !== undefined ? { jobCompliance: jobCompliance ? { audience: "driver", movement_decision: jobCompliance.movement_decision, mot_status: jobCompliance.mot_status, mode: jobCompliance.mode } : null } : {}) };
  }
  return { compliance: decision, complianceSource: source, ...(jobCompliance !== undefined ? { jobCompliance } : {}) };
}

function isPositive(e: Pick<EvidenceRow, "movement_decision">): boolean {
  return e.movement_decision === "allowed" || e.movement_decision === "allowed_with_warning";
}
function isReliable(e: Pick<EvidenceRow, "reliance_until" | "verified_at">, now: Date): boolean {
  return !!e.reliance_until && Date.parse(e.reliance_until) > now.getTime()
    && now.getTime() - Date.parse(e.verified_at) < MAX_EVIDENCE_AGE_MS;
}

/** Drivers may only check vehicles on their own active jobs (brief §5.4, §6.11). */
export async function driverMayLookup(db: EvidenceDb, caller: Caller, registration: string): Promise<boolean> {
  if (caller.role !== "driver") return true;
  const regs = await db.driverActiveRegistrations(caller.userId, caller.orgId);
  return regs.includes(normalizeRegistration(registration));
}

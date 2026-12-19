import type { VehicleLookupResult } from "./vehicleLookupApi";
import {
  evaluateMotCompliance, normalizeRegistration, ukDate, todayInUk, dateOnly,
  BLOCKING_REASONS, INFORMATIONAL_WARNINGS, REASON_TEXT, WARNING_TEXT,
  type MotDecision, type MotUseCategory,
} from "../../supabase/functions/_shared/motComplianceEngine";

// MOT interpretation lives only in the shared engine. This module adapts it for the UI and keeps
// the road tax notices, which are separate from MOT compliance (trade plate use is assessed
// independently, brief §10).
export { normalizeRegistration, ukDate, todayInUk, dateOnly };
export type { MotDecision };

export type ComplianceSeverity = "stop" | "review" | "warn" | "info";
export type ComplianceNotice = { severity: ComplianceSeverity; message: string; area?: "mot" | "tax" | "vehicle"; code?: string };

/** Display-side evaluation of a lookup. The backend's persisted decision is authoritative. */
export function evaluateLookup(result: VehicleLookupResult | null, registration: string, options: { now?: Date; plannedMovementDate?: string | null; useCategory?: MotUseCategory } = {}): MotDecision {
  return evaluateMotCompliance({ registration, lookup: result, now: options.now ?? new Date(), plannedMovementDate: options.plannedMovementDate, useCategory: options.useCategory });
}

const EVIDENCE_PROBLEMS = new Set(["EVIDENCE_STALE", "EVIDENCE_TIMESTAMP_INVALID", "REGISTRATION_MISMATCH", "NO_LOOKUP"]);

/** Backward-compatible summary for older callers. */
export function resolveMot(result: VehicleLookupResult | null, registration: string, now = new Date()): {
  status: "valid" | "exempt" | "expired" | "not valid" | "unverified"; expiry: string | null; source: "DVSA" | "DVLA" | null;
  checkedAt?: string | null; failedLatest?: boolean; dangerousLatest?: boolean; decision: MotDecision;
} {
  const decision = evaluateLookup(result, registration, { now });
  const usable = !decision.reasons.some(r => EVIDENCE_PROBLEMS.has(r));
  const status = decision.motStatus === "expired" ? "expired"
    : decision.motStatus === "not_valid" ? "not valid"
    : usable && (decision.motStatus === "valid" || decision.motStatus === "exempt") ? decision.motStatus
    : "unverified";
  return {
    status, expiry: decision.certificateExpiry, source: decision.source, checkedAt: decision.verifiedAt,
    failedLatest: decision.reasons.includes("FAILED_LATEST_TEST") || decision.reasons.includes("DANGEROUS_DEFECT"),
    dangerousLatest: decision.reasons.includes("DANGEROUS_DEFECT"), decision,
  };
}

/** Notices derived from the engine's structured reason codes (no message parsing). */
export function motDecisionNotices(decision: MotDecision): ComplianceNotice[] {
  const notices: ComplianceNotice[] = [];
  for (const code of decision.reasons) {
    const area = code === "SCRAPPED_MARKER" || code === "EXPORT_MARKER" ? "vehicle" as const : "mot" as const;
    if (BLOCKING_REASONS.has(code)) notices.push({ area, code, severity: "stop", message: `${REASON_TEXT[code]} Do not drive; contact admin.` });
    else notices.push({ area, code, severity: "review", message: REASON_TEXT[code] });
  }
  for (const code of decision.warnings) {
    if (INFORMATIONAL_WARNINGS.has(code)) continue;
    notices.push({ area: "mot", code, severity: "warn", message: WARNING_TEXT[code] });
  }
  return notices;
}

/** `motNotices` lets a caller supply notices from an authoritative (server) decision. */
export function complianceNotices(result: VehicleLookupResult | null, registration: string, earliestDelivery?: string | null, now = new Date(), motNotices?: ComplianceNotice[]): ComplianceNotice[] {
  const same = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
  const dvla = same && result?.success ? result : null;
  const decision = evaluateLookup(result, registration, { now, plannedMovementDate: earliestDelivery });
  const notices = motNotices ? [...motNotices] : motDecisionNotices(decision);
  const today = todayInUk(now);
  const earliest = dateOnly(earliestDelivery);
  const tax = dvla?.taxStatus?.trim().toLowerCase();
  notices.push(...taxNotices(tax, dvla?.taxDueDate, today).map(n => ({ ...n, area: "tax" as const })));
  if (earliest && tax === "taxed" && dateOnly(dvla?.taxDueDate) && dateOnly(dvla?.taxDueDate)! < earliest)
    notices.push({ area: "tax", severity: "info", message: "Tax is due before the earliest permitted delivery date. Use valid trade plates for the authorised journey if the vehicle is untaxed." });
  if (dvla && decision.source !== "DVLA") {
    const at = dvla.checkedAt ? Date.parse(dvla.checkedAt) : NaN;
    if (!Number.isFinite(at) || at > now.getTime() + 60_000 || now.getTime() - at > 86_400_000)
      notices.push({ area: "tax", severity: "review", message: "DVLA tax check timestamp missing or stale. Refresh before relying on these details." });
  }
  if (!notices.length) notices.push({ severity: "info", message: "No MOT or tax warning identified from this response. This is not roadworthiness, insurance or legal clearance." });
  return notices;
}

function taxNotices(tax: string | undefined, taxDueDate: string | null | undefined, today: string): ComplianceNotice[] {
  const notices: ComplianceNotice[] = [];
  if (tax === "untaxed" || tax === "not taxed for on road use") notices.push({ severity: "info", message: "Trade plate movement: use valid trade plates for the authorised journey." });
  else if (tax === "sorn") notices.push({ severity: "review", message: "SORN: confirm lawful road use and trade plate eligibility with admin." });
  else if (tax !== "taxed") notices.push({ severity: "review", message: "Tax status unverified. Confirm lawful taxation or trade plate use." });
  else if (dateOnly(taxDueDate) && dateOnly(taxDueDate)! <= today) notices.push({ severity: "info", message: "Tax due date reached. Use valid trade plates if the vehicle is untaxed; recheck current taxation." });
  return notices;
}

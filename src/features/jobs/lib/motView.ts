// One presentation model for MOT compliance across lookup, job details, collection and admin views.
// It never re-derives regulatory rules: it maps an engine/server decision to wording and tone.
import {
  motStatusLabel, movementLabel, REASON_TEXT, WARNING_TEXT, BLOCKING_REASONS, INFORMATIONAL_WARNINGS, RESOLVABLE_REASONS,
  type MotDecision, type MotStatus, type MovementDecision, type ReasonCode, type WarningCode,
} from "../../../../supabase/functions/_shared/motComplianceEngine";
import { evaluateLookup, normalizeRegistration, type ComplianceNotice } from "@/lib/vehicleCompliance";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";

export type MotAudience = "admin" | "driver";
export type MotView = {
  audience: MotAudience;
  motStatus: MotStatus;
  movementDecision: MovementDecision;
  source: "DVSA" | "DVLA" | null;
  coverUntil: string | null;
  certificateExpiry: string | null;
  firstMotDueDate: string | null;
  firstRegistrationDate: string | null;
  verifiedAt: string | null;
  reasons: ReasonCode[];
  warnings: WarningCode[];
  jurisdiction: string | null;
  useCategory: string | null;
  evidenceStatus: "live" | "cached_evidence" | "stored" | "local" | null;
  resolved: boolean;
  needsRefresh: boolean;
  mode: "enforce" | "shadow" | null;
};

const MOT_STATUSES: MotStatus[] = ["valid", "exempt", "expired", "required_not_found", "unverified", "not_valid"];
const DECISIONS: MovementDecision[] = ["allowed", "allowed_with_warning", "review_required", "blocked"];
const asStatus = (v: unknown): MotStatus => (MOT_STATUSES.includes(v as MotStatus) ? v as MotStatus : "unverified");
const asDecision = (v: unknown): MovementDecision => (DECISIONS.includes(v as MovementDecision) ? v as MovementDecision : "review_required");
const asList = <T extends string>(v: unknown): T[] => (Array.isArray(v) ? v.filter((x): x is T => typeof x === "string") : []);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export function viewFromEngine(d: MotDecision, evidenceStatus: MotView["evidenceStatus"] = "local"): MotView {
  return { audience: "admin", motStatus: d.motStatus, movementDecision: d.movementDecision, source: d.source,
    coverUntil: d.coverUntil, certificateExpiry: d.certificateExpiry, firstMotDueDate: d.firstMotDueDate,
    firstRegistrationDate: d.firstRegistrationDate, verifiedAt: d.verifiedAt, reasons: d.reasons, warnings: d.warnings,
    jurisdiction: d.jurisdiction, useCategory: d.useCategory, evidenceStatus, resolved: false,
    needsRefresh: d.reasons.some(r => r === "EVIDENCE_STALE" || r === "NO_LOOKUP"), mode: null };
}

/** Lookup response `compliance`: a full decision for admins, operational fields for drivers. */
export function viewFromLookupCompliance(c: unknown, source: unknown): MotView | null {
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  const evidenceStatus = source === "cached_evidence" ? "cached_evidence" : "live";
  if (Array.isArray(o.reasons)) return viewFromEngine(o as unknown as MotDecision, evidenceStatus);
  return { audience: "driver", motStatus: asStatus(o.motStatus), movementDecision: asDecision(o.movementDecision), source: null,
    coverUntil: null, certificateExpiry: null, firstMotDueDate: null, firstRegistrationDate: null, verifiedAt: str(o.verifiedAt),
    reasons: [], warnings: [], jurisdiction: null, useCategory: null, evidenceStatus, resolved: false,
    needsRefresh: o.needsRefresh === true, mode: null };
}

/** Database job decision (get_job_mot_compliance / job_mot_decision_internal, snake_case). */
export function viewFromJobDecision(d: unknown): MotView | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const audience: MotAudience = o.audience === "driver" ? "driver" : "admin";
  return { audience, motStatus: asStatus(o.mot_status), movementDecision: asDecision(o.movement_decision),
    source: o.source === "DVSA" || o.source === "DVLA" ? o.source : null, coverUntil: str(o.cover_until),
    certificateExpiry: str(o.certificate_expiry), firstMotDueDate: str(o.first_mot_due_date),
    firstRegistrationDate: str(o.first_registration_date), verifiedAt: str(o.verified_at),
    reasons: asList<ReasonCode>(o.reasons), warnings: asList<WarningCode>(o.warnings), jurisdiction: str(o.jurisdiction),
    useCategory: str(o.use_category), evidenceStatus: "stored", resolved: !!o.resolution_id,
    needsRefresh: o.needs_refresh === true || asList<string>(o.reasons).some(r => r === "EVIDENCE_STALE" || r === "NO_LOOKUP"),
    mode: o.mode === "enforce" ? "enforce" : o.mode === "shadow" ? "shadow" : null };
}

export type Tone = "good" | "warn" | "bad" | "neutral";
export function statusTone(v: MotView): Tone {
  if (v.movementDecision === "blocked" || ["expired", "not_valid", "required_not_found"].includes(v.motStatus)) return "bad";
  if (v.motStatus === "valid" || v.motStatus === "exempt") {
    return v.warnings.some(w => w === "COVER_ENDS_WITHIN_1_DAY" || w === "COVER_ENDS_WITHIN_7_DAYS") ? "warn" : "good";
  }
  return v.resolved ? "good" : "neutral";
}
export function decisionTone(v: MotView): Tone {
  return v.movementDecision === "blocked" ? "bad" : v.movementDecision === "review_required" ? "warn"
    : v.movementDecision === "allowed_with_warning" ? "warn" : "good";
}
export const statusText = (v: MotView) => motStatusLabel(v.motStatus);
export const decisionText = (v: MotView) => (v.resolved && v.movementDecision.startsWith("allowed") ? "MOT requirement satisfied (admin-verified evidence)" : movementLabel(v.movementDecision, v.audience));
export const isMovementAllowed = (v: MotView | null) => !!v && (v.movementDecision === "allowed" || v.movementDecision === "allowed_with_warning");

/** Structured notices for the view. Drivers get one operational instruction, never codes. */
export function viewNotices(v: MotView): ComplianceNotice[] {
  if (v.audience === "driver") {
    if (v.movementDecision === "blocked" || v.movementDecision === "review_required")
      return [{ area: "mot", severity: v.movementDecision === "blocked" ? "stop" : "review", message: "Do not drive — contact admin." }];
    return [];
  }
  const out: ComplianceNotice[] = v.reasons.map(code => ({
    area: code === "SCRAPPED_MARKER" || code === "EXPORT_MARKER" ? "vehicle" as const : "mot" as const, code,
    severity: BLOCKING_REASONS.has(code) ? "stop" as const : "review" as const,
    message: BLOCKING_REASONS.has(code) ? `${REASON_TEXT[code] ?? code} Do not drive; contact admin.` : REASON_TEXT[code] ?? code,
  }));
  for (const code of v.warnings) if (!INFORMATIONAL_WARNINGS.has(code)) out.push({ area: "mot", code, severity: "warn", message: WARNING_TEXT[code] ?? code });
  return out;
}

export function ukDisplayDate(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
export function ukLongDate(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  return new Date(value.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
export const ukTime = (iso?: string | null) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " UK"
  : null;
export const CATEGORY_LABEL: Record<string, string> = {
  standard: "Standard (car, van ≤3,500 kg, motorcycle)", one_year: "Taxi, ambulance or 9+ passenger seats",
  heavy_annual_test: "Heavy vehicle (annual test)", unknown: "Not confirmed",
};
export const JURISDICTION_LABEL: Record<string, string> = { GB: "Great Britain", NI: "Northern Ireland", unknown: "Not established (GB rule applied — never more lenient)" };

/** Mirrors the database rule: only review results whose every reason is resolvable may be resolved. */
export function canResolve(view: MotView | null): boolean {
  return !!view && view.movementDecision === "review_required" && view.reasons.length > 0
    && view.reasons.every(r => RESOLVABLE_REASONS.has(r));
}


const sameReg = (a?: string | null, b?: string | null) => !!a && !!b && normalizeRegistration(a) === normalizeRegistration(b);

/**
 * The MOT decision to display, most authoritative first: the job's stored decision (server time,
 * evidence, admin resolution), the server's decision for this lookup (needed for drivers, whose
 * response is redacted, and for cached evidence after a failed refresh), then the shared engine on
 * the lookup itself. Rules are never re-derived here.
 */
export function lookupMotView(result: VehicleLookupResult | null, registration: string, earliestDelivery?: string | null): MotView {
  const same = sameReg(result?.registration, registration);
  if (same && result?.jobCompliance) {
    const job = viewFromJobDecision(result.jobCompliance);
    if (job) return job;
  }
  const server = same ? viewFromLookupCompliance(result?.compliance, result?.complianceSource) : null;
  if (server && (server.audience === "driver" || server.evidenceStatus === "cached_evidence")) return server;
  return viewFromEngine(evaluateLookup(result, registration, { plannedMovementDate: earliestDelivery }));
}


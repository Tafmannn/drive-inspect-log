// MOT Compliance V2: the single deterministic MOT decision.
//
// Pure TypeScript with no I/O, no clock reads (callers pass `now`) and no Deno/Vite APIs. It
// runs in the vehicle-lookup Edge Function, which is authoritative and persists the result, and in
// the browser, which only displays it. The database gate (supabase/migrations/*_mot_compliance_v2*)
// enforces the persisted result against server time. Every rule cites docs/mot-compliance-v2/
// REGULATORY_RULES_MATRIX.md (R1–R13). Never infer an exemption from missing data: an
// exemption is granted only from a positive DVSA new-registration record (R1).

export const MOT_RULE_VERSION = "mot-v2.2026-12-19";
/** Approved wording (brief §6.15). */
export const EXEMPT_LABEL = "Exempt — MOT not yet required";
/** Maximum reliance on verified evidence (brief §6.6). */
export const MAX_EVIDENCE_AGE_MS = 24 * 60 * 60 * 1000;
/** Clock skew tolerated for a provider timestamp slightly ahead of the server. */
const FUTURE_SKEW_MS = 60_000;
export const EXPIRY_WARNING_DAYS = [30, 7, 1] as const;

export type MotStatus = "valid" | "exempt" | "expired" | "required_not_found" | "unverified" | "not_valid";
export type MovementDecision = "allowed" | "allowed_with_warning" | "review_required" | "blocked";
/** Operator-declared MOT use category for the vehicle (the APIs cannot tell taxi/ambulance use). */
export type MotUseCategory = "standard" | "one_year" | "heavy_annual_test" | "unknown";
export type Jurisdiction = "GB" | "NI" | "unknown";

export type ReasonCode =
  // blocked
  | "MOT_EXPIRED" | "MOT_NOT_VALID" | "FIRST_MOT_DEADLINE_REACHED" | "DANGEROUS_DEFECT" | "SCRAPPED_MARKER"
  // review_required
  | "NO_LOOKUP" | "REGISTRATION_MISMATCH" | "VEHICLE_NOT_FOUND" | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_AUTH_FAILED" | "PROVIDER_RATE_LIMITED" | "PROVIDER_INVALID_RESPONSE" | "PROVIDER_NOT_CONFIGURED"
  | "MOT_REQUIRED_NOT_FOUND" | "FIRST_REGISTRATION_UNVERIFIED" | "DATES_INCONSISTENT" | "IMPORT_UNVERIFIED"
  | "CATEGORY_REQUIRES_REVIEW" | "FAILED_LATEST_TEST" | "DEFECTS_UNKNOWN" | "EVIDENCE_STALE"
  | "EVIDENCE_TIMESTAMP_INVALID" | "EXPORT_MARKER" | "PLANNED_MOVEMENT_BEYOND_COVER" | "PROVIDERS_CONTRADICT";
export type WarningCode =
  | "COVER_ENDS_WITHIN_30_DAYS" | "COVER_ENDS_WITHIN_7_DAYS" | "COVER_ENDS_WITHIN_1_DAY"
  | "OUTSTANDING_RECALL" | "DVLA_FALLBACK" | "DVLA_CONTRADICTS_DVSA" | "IMPORT_MANUFACTURE_CLOCK_APPLIED"
  | "CONSERVATIVE_GB_RULE" | "HEAVY_ANNUAL_TEST_RECORD";

/** Context shown with the evidence, never a reason to warn or to change the decision. */
export const INFORMATIONAL_WARNINGS: ReadonlySet<WarningCode> = new Set<WarningCode>(["CONSERVATIVE_GB_RULE"]);
export const BLOCKING_REASONS: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  "MOT_EXPIRED", "MOT_NOT_VALID", "FIRST_MOT_DEADLINE_REACHED", "DANGEROUS_DEFECT", "SCRAPPED_MARKER",
]);
/** Review reasons an admin may resolve with supporting evidence (brief §6.10). Freshness,
 *  registration and planned-date reasons are resolved by a fresh lookup or by changing the job, so
 *  they are not resolvable. */
export const RESOLVABLE_REASONS: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  "VEHICLE_NOT_FOUND", "MOT_REQUIRED_NOT_FOUND", "FIRST_REGISTRATION_UNVERIFIED", "DATES_INCONSISTENT",
  "IMPORT_UNVERIFIED", "CATEGORY_REQUIRES_REVIEW", "FAILED_LATEST_TEST", "DEFECTS_UNKNOWN", "EXPORT_MARKER",
  "PROVIDERS_CONTRADICT",
]);

// ── Input shapes (structural subsets of the lookup contract; both sides satisfy them) ──
export type EngineDefect = { type?: string | null; dangerous?: boolean | null };
export type EngineTest = {
  completedDate: string; result: string | null; expiryDate: string | null;
  defects: EngineDefect[] | null; defectsIncomplete?: boolean; dataSource?: string | null;
};
export type EngineHistory = {
  status: string; checkedAt?: string | null; registration?: string | null;
  responseKind?: "new_registration" | "with_tests";
  firstMotDueDate?: string | null; registrationDate?: string | null; firstUsedDate?: string | null;
  manufactureDate?: string | null; manufactureYear?: string | null;
  outstandingRecall?: string | null; tests?: EngineTest[] | null;
};
export type EngineLookup = {
  success?: boolean; dvlaStatus?: string; registration?: string | null; checkedAt?: string | null;
  motStatus?: string | null; motExpiryDate?: string | null; year?: string | null;
  monthOfFirstRegistration?: string | null; monthOfFirstDvlaRegistration?: string | null;
  typeApproval?: string | null; revenueWeight?: number | null;
  markedAsScrapped?: boolean | null; markedForExport?: boolean | null;
  motHistory?: EngineHistory | null;
};
export type EngineInput = {
  registration: string;
  lookup: EngineLookup | null;
  now: Date;
  /** Latest planned road-movement date (UK calendar date), e.g. the planned delivery date. */
  plannedMovementDate?: string | null;
  useCategory?: MotUseCategory;
};

export type MotDecision = {
  ruleVersion: string;
  registration: string;
  motStatus: MotStatus;
  movementDecision: MovementDecision;
  exemptionType: "new_vehicle_first_test" | null;
  source: "DVSA" | "DVLA" | null;
  /** Last UK calendar day on which MOT cover permits road movement (inclusive). */
  coverUntil: string | null;
  certificateExpiry: string | null;
  firstMotDueDate: string | null;
  firstRegistrationDate: string | null;
  jurisdiction: Jurisdiction;
  useCategory: MotUseCategory;
  /** Server/provider retrieval time of the evidence relied on. Never "now" for cached reads. */
  verifiedAt: string | null;
  /** min(verifiedAt + 24h, end of coverUntil in UK time). */
  relianceUntil: string | null;
  reasons: ReasonCode[];
  warnings: WarningCode[];
};

// ── Dates ────────────────────────────────────────────────────────────
export const normalizeRegistration = (value: string) => value.replace(/\s+/g, "").toUpperCase();
export function ukDate(now = new Date()): Record<string, string> {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now).filter(p => ["year", "month", "day"].includes(p.type))
    .reduce<Record<string, string>>((a, p) => ({ ...a, [p.type]: p.value }), {});
}
export function todayInUk(now = new Date()): string {
  const p = ukDate(now);
  return `${p.year}-${p.month}-${p.day}`;
}
/** Strict ISO calendar date (YYYY-MM-DD, real day) or null. */
export function dateOnly(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
}
export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Anniversary; 29 Feb in a non-leap target year falls on 28 Feb (the earlier reading). */
export function addYears(date: string, years: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = y + years;
  const leap = (target % 4 === 0 && target % 100 !== 0) || target % 400 === 0;
  const day = m === 2 && d === 29 && !leap ? 28 : d;
  return `${target}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}
/** The UTC instant at which a UK calendar day ends (start of the next UK day). */
export function endOfUkDay(date: string): Date {
  const next = addDays(date, 1);
  // Europe/London is UTC+0 or UTC+1. Pick the candidate that the UK zone reads as `next` 00:00.
  for (const offsetHours of [0, 1]) {
    const candidate = new Date(Date.parse(next + "T00:00:00Z") - offsetHours * 3_600_000);
    if (todayInUk(candidate) === next && todayInUk(new Date(candidate.getTime() - 1)) === date) return candidate;
  }
  return new Date(Date.parse(next + "T00:00:00Z"));
}
const minDate = (...dates: (string | null | undefined)[]) =>
  dates.filter((d): d is string => !!d).sort()[0] ?? null;

// ── Engine ───────────────────────────────────────────────────────────
const PROVIDER_REASON: Record<string, ReasonCode> = {
  unavailable: "PROVIDER_UNAVAILABLE", auth_failed: "PROVIDER_AUTH_FAILED", rate_limited: "PROVIDER_RATE_LIMITED",
  invalid_response: "PROVIDER_INVALID_RESPONSE", not_configured: "PROVIDER_NOT_CONFIGURED", bad_request: "PROVIDER_INVALID_RESPONSE",
};
const HEAVY_TYPE_APPROVAL = /^(N2|N3|M2|M3|O[1-4])/i;

function isDangerous(test: EngineTest): boolean {
  return !!test.defects?.some(d => d.dangerous === true || String(d.type ?? "").toUpperCase() === "DANGEROUS");
}
function manufactureYearOf(h: EngineHistory | null, dvla: EngineLookup | null): number | null {
  const candidates = [h?.manufactureDate?.slice(0, 4), h?.manufactureYear, dvla?.year];
  for (const c of candidates) if (c && /^\d{4}$/.test(c)) return Number(c);
  return null;
}
/** s47(2)(b): three years from manufacture. A full DVSA manufacture date gives the exact day;
 *  a year alone is read conservatively as the last day of that year. */
function manufactureClockOf(h: EngineHistory | null, dvla: EngineLookup | null): string | null {
  const exact = dateOnly(h?.manufactureDate?.slice(0, 10));
  if (exact) return addYears(exact, 3);
  const year = manufactureYearOf(h, dvla);
  return year === null ? null : `${year + 3}-12-31`;
}

export function evaluateMotCompliance(input: EngineInput): MotDecision {
  const { now } = input;
  const registration = normalizeRegistration(input.registration ?? "");
  const useCategory: MotUseCategory = input.useCategory ?? "standard";
  const today = todayInUk(now);
  const reasons = new Set<ReasonCode>();
  const warnings = new Set<WarningCode>();
  const out: MotDecision = {
    ruleVersion: MOT_RULE_VERSION, registration, motStatus: "unverified", movementDecision: "review_required",
    exemptionType: null, source: null, coverUntil: null, certificateExpiry: null, firstMotDueDate: null,
    firstRegistrationDate: null, jurisdiction: "unknown", useCategory, verifiedAt: null, relianceUntil: null,
    reasons: [], warnings: [],
  };
  const lookup = input.lookup;
  if (!registration || !lookup) { reasons.add("NO_LOOKUP"); return finish(out, reasons, warnings, input); }
  const matched = !!lookup.registration && normalizeRegistration(lookup.registration) === registration;
  if (!matched) { reasons.add("REGISTRATION_MISMATCH"); return finish(out, reasons, warnings, input); }

  const dvla = lookup.success === true ? lookup : null;
  const h = lookup.motHistory ?? null;
  const history = h?.status === "available" && !!h.registration && normalizeRegistration(h.registration) === registration ? h : null;
  const dvlaMot = dvla?.motStatus?.trim().toLowerCase() ?? null;
  const dvlaExpiry = dateOnly(dvla?.motExpiryDate);

  // Vehicle markers (independent of MOT source).
  if (dvla?.markedAsScrapped === true) reasons.add("SCRAPPED_MARKER");
  if (dvla?.markedForExport === true) reasons.add("EXPORT_MARKER");
  if (history?.outstandingRecall === "yes") warnings.add("OUTSTANDING_RECALL");

  if (history) {
    out.source = "DVSA";
    out.verifiedAt = history.checkedAt ?? null;
    const isNewReg = history.responseKind === "new_registration" || (history.responseKind === undefined && history.tests == null && !!history.firstMotDueDate);
    if (isNewReg) evaluateNewRegistration(out, history, dvla, useCategory, today, reasons, warnings);
    else evaluateTestedVehicle(out, history, today, reasons, warnings);
    if (dvlaMot === "not valid" || (dvlaExpiry && dvlaExpiry < today)) {
      if (out.motStatus === "valid") warnings.add("DVLA_CONTRADICTS_DVSA");
      else if (out.motStatus === "exempt") reasons.add("PROVIDERS_CONTRADICT");
      else if (out.motStatus === "unverified") { out.motStatus = "not_valid"; reasons.add("MOT_NOT_VALID"); }
    }
  } else if (h?.status === "not_found") {
    // A definite DVSA "not found" is evidence in its own right: record it so it supersedes older evidence.
    out.source = "DVSA";
    out.verifiedAt = h.checkedAt ?? dvla?.checkedAt ?? null;
    reasons.add("VEHICLE_NOT_FOUND");
    if (dvlaMot === "valid") reasons.add("PROVIDERS_CONTRADICT");
    if (dvlaMot === "not valid" || (dvlaExpiry && dvlaExpiry < today)) { out.motStatus = "not_valid"; reasons.add("MOT_NOT_VALID"); }
  } else {
    if (h?.status === "available") reasons.add("REGISTRATION_MISMATCH"); // DVSA returned another vehicle
    // DVSA could not answer. DVLA's MOT record is supporting evidence only (R10, §6.3).
    const dvsaReason = PROVIDER_REASON[h?.status ?? "unavailable"] ?? "PROVIDER_UNAVAILABLE";
    if (dvla) {
      out.source = "DVLA";
      out.verifiedAt = dvla.checkedAt ?? null;
      if (dvlaMot === "not valid") { out.motStatus = "not_valid"; reasons.add("MOT_NOT_VALID"); }
      else if (dvlaExpiry && dvlaExpiry < today) { out.motStatus = "expired"; out.certificateExpiry = dvlaExpiry; reasons.add("MOT_EXPIRED"); }
      else if (dvlaMot === "valid" && dvlaExpiry) {
        out.motStatus = "valid"; out.certificateExpiry = dvlaExpiry; out.coverUntil = dvlaExpiry; warnings.add("DVLA_FALLBACK");
      } else reasons.add(dvsaReason);
    } else {
      reasons.add(dvsaReason);
      if (lookup.dvlaStatus === "not_found") reasons.add("VEHICLE_NOT_FOUND");
    }
  }
  return finish(out, reasons, warnings, input);
}

function evaluateNewRegistration(out: MotDecision, h: EngineHistory, dvla: EngineLookup | null, useCategory: MotUseCategory,
  today: string, reasons: Set<ReasonCode>, warnings: Set<WarningCode>) {
  const due = dateOnly(h.firstMotDueDate);
  const registered = dateOnly(h.registrationDate);
  out.firstMotDueDate = due;
  out.firstRegistrationDate = registered;
  if (!due || !registered) { reasons.add("FIRST_REGISTRATION_UNVERIFIED"); return; }
  const statutory = addYears(registered, 3); // R1: s47(2)(a)
  if (registered > today || due <= registered || due > statutory) { reasons.add("DATES_INCONSISTENT"); return; }
  // DVLA monthOfFirstRegistration must agree with DVSA's registration date when DVLA supplies it.
  const firstMonth = dvla?.monthOfFirstRegistration?.slice(0, 7);
  if (firstMonth && /^\d{4}-\d{2}$/.test(firstMonth) && firstMonth !== registered.slice(0, 7)) { reasons.add("DATES_INCONSISTENT"); return; }
  // Category (R3, R4): the APIs cannot see taxi/ambulance licensing; the operator must declare it.
  if (useCategory !== "standard") reasons.add("CATEGORY_REQUIRES_REVIEW");
  if ((dvla?.typeApproval && HEAVY_TYPE_APPROVAL.test(dvla.typeApproval)) || (typeof dvla?.revenueWeight === "number" && dvla.revenueWeight > 3500))
    reasons.add("CATEGORY_REQUIRES_REVIEW");
  let firstTestDue = minDate(due, statutory)!;
  // R2 imports: s47(2)(b) + (8). Apply the manufacture clock unless DVLA confirms the first
  // registration was a DVLA registration. Only positive import evidence (DVLA months differ) can
  // turn the manufacture clock into a blocking deadline; when the origin is merely unknown, a
  // reached manufacture clock is a resolvable review (IMPORT_UNVERIFIED), never inferred exemption.
  const dvlaFirst = dvla?.monthOfFirstDvlaRegistration?.slice(0, 7);
  const confirmedDomestic = !!firstMonth && !!dvlaFirst && firstMonth === dvlaFirst;
  const confirmedImport = !!firstMonth && !!dvlaFirst && /^\d{4}-\d{2}$/.test(dvlaFirst) && firstMonth !== dvlaFirst;
  let unverifiedImportClockReached = false;
  if (!confirmedDomestic) {
    const manufactureClock = manufactureClockOf(h, dvla); // test required from this date
    if (manufactureClock === null) { reasons.add("IMPORT_UNVERIFIED"); }
    else if (manufactureClock < firstTestDue) {
      warnings.add("IMPORT_MANUFACTURE_CLOCK_APPLIED");
      if (confirmedImport || today < manufactureClock) firstTestDue = manufactureClock;
      else unverifiedImportClockReached = true;
    }
  }
  warnings.add("CONSERVATIVE_GB_RULE"); // R5/R6: GB 3-year limit is never more lenient than NI.
  if (unverifiedImportClockReached) {
    reasons.add("IMPORT_UNVERIFIED");
    out.motStatus = "unverified";
    return;
  }
  out.coverUntil = addDays(firstTestDue, -1);
  if (today >= firstTestDue) { out.motStatus = "required_not_found"; reasons.add("FIRST_MOT_DEADLINE_REACHED"); return; }
  out.motStatus = "exempt";
  out.exemptionType = "new_vehicle_first_test";
}

function evaluateTestedVehicle(out: MotDecision, h: EngineHistory, today: string, reasons: Set<ReasonCode>, warnings: Set<WarningCode>) {
  const tests = (h.tests ?? []).filter(t => dateOnly(t.completedDate?.slice(0, 10)));
  if (!tests.length) { reasons.add("MOT_REQUIRED_NOT_FOUND"); out.motStatus = "unverified"; return; }
  const sorted = [...tests].sort((a, b) => b.completedDate.localeCompare(a.completedDate));
  const latest = sorted[0];
  const pass = sorted.find(t => t.result === "PASSED" && dateOnly(t.expiryDate));
  const latestDay = latest.completedDate.slice(0, 10);
  if (latestDay > today) { reasons.add("DATES_INCONSISTENT"); return; }
  if (latest.dataSource === "DVA NI") out.jurisdiction = "NI";
  else if (latest.dataSource === "DVSA" || latest.dataSource === "CVS") out.jurisdiction = "GB";
  if (latest.dataSource === "CVS") warnings.add("HEAVY_ANNUAL_TEST_RECORD");
  // Failures after the last pass (GOV.UK: a failed vehicle may be driven only if the current MOT is
  // valid and no dangerous problem was listed).
  const passIndex = pass ? sorted.indexOf(pass) : sorted.length;
  const laterFailures = sorted.slice(0, passIndex).filter(t => t.result === "FAILED");
  if (laterFailures.some(isDangerous)) reasons.add("DANGEROUS_DEFECT");
  else if (laterFailures.length) {
    reasons.add("FAILED_LATEST_TEST");
    if (laterFailures.some(t => t.defects == null || t.defectsIncomplete)) reasons.add("DEFECTS_UNKNOWN");
  }
  if (!pass) { out.motStatus = "required_not_found"; reasons.add("MOT_REQUIRED_NOT_FOUND"); return; }
  const expiry = dateOnly(pass.expiryDate)!;
  const passDay = pass.completedDate.slice(0, 10);
  out.certificateExpiry = expiry;
  if (expiry < passDay) { reasons.add("DATES_INCONSISTENT"); return; }
  if (expiry < today) { out.motStatus = "expired"; reasons.add("MOT_EXPIRED"); return; }
  out.motStatus = "valid";
  out.coverUntil = expiry;
}

function finish(out: MotDecision, reasons: Set<ReasonCode>, warnings: Set<WarningCode>, input: EngineInput): MotDecision {
  const { now } = input;
  const today = todayInUk(now);
  // Evidence freshness (§6.6). Stale or future-dated evidence is never relied on.
  if (out.source) {
    const at = out.verifiedAt ? Date.parse(out.verifiedAt) : NaN;
    if (!Number.isFinite(at) || at > now.getTime() + FUTURE_SKEW_MS) reasons.add("EVIDENCE_TIMESTAMP_INVALID");
    else {
      let until = at + MAX_EVIDENCE_AGE_MS;
      if (out.coverUntil) until = Math.min(until, endOfUkDay(out.coverUntil).getTime());
      out.relianceUntil = new Date(until).toISOString();
      if (now.getTime() - at >= MAX_EVIDENCE_AGE_MS) reasons.add("EVIDENCE_STALE");
    }
  }
  // Planned movement beyond cover (§6.8): distinct from current non-compliance.
  const planned = dateOnly(input.plannedMovementDate);
  if (out.coverUntil && planned && planned > out.coverUntil && (out.motStatus === "valid" || out.motStatus === "exempt"))
    reasons.add("PLANNED_MOVEMENT_BEYOND_COVER");
  if (out.coverUntil && (out.motStatus === "valid" || out.motStatus === "exempt")) {
    const left = daysBetween(today, out.coverUntil);
    if (left <= 1) warnings.add("COVER_ENDS_WITHIN_1_DAY");
    else if (left <= 7) warnings.add("COVER_ENDS_WITHIN_7_DAYS");
    else if (left <= 30) warnings.add("COVER_ENDS_WITHIN_30_DAYS");
  }
  out.reasons = [...reasons];
  out.warnings = [...warnings];
  const blocked = out.reasons.some(r => BLOCKING_REASONS.has(r));
  const review = out.reasons.length > 0;
  const actionableWarnings = out.warnings.filter(w => !INFORMATIONAL_WARNINGS.has(w));
  out.movementDecision = blocked ? "blocked" : review ? "review_required"
    : out.motStatus === "valid" || out.motStatus === "exempt"
      ? (actionableWarnings.length ? "allowed_with_warning" : "allowed")
      : "review_required";
  return out;
}

// ── Presentation vocabulary (one wording everywhere) ─────────────────
export function motStatusLabel(status: MotStatus): string {
  switch (status) {
    case "exempt": return EXEMPT_LABEL;
    case "valid": return "Valid";
    case "expired": return "Expired";
    case "not_valid": return "Not valid";
    case "required_not_found": return "MOT required — no valid MOT found";
    default: return "Unverified";
  }
}
export function movementLabel(decision: MovementDecision, audience: "admin" | "driver"): string {
  if (decision === "allowed") return "MOT requirement satisfied";
  if (decision === "allowed_with_warning") return "MOT requirement satisfied — see warning";
  if (decision === "blocked") return audience === "driver" ? "Do not drive — contact admin" : "Blocked — do not dispatch or move";
  return audience === "driver" ? "Do not drive — contact admin" : "Review required before dispatch";
}
export const REASON_TEXT: Record<ReasonCode, string> = {
  MOT_EXPIRED: "MOT certificate has expired.",
  MOT_NOT_VALID: "MOT not valid: no current certificate was verified.",
  FIRST_MOT_DEADLINE_REACHED: "First MOT deadline has been reached and no MOT is recorded.",
  DANGEROUS_DEFECT: "A test after the last pass recorded dangerous defects.",
  SCRAPPED_MARKER: "DVLA reports a scrapped marker.",
  NO_LOOKUP: "MOT or expiry unverified: no vehicle check has been recorded for this registration.",
  REGISTRATION_MISMATCH: "MOT or expiry unverified: the check is for a different registration.",
  VEHICLE_NOT_FOUND: "The registration was not found by the provider.",
  PROVIDER_UNAVAILABLE: "DVSA MOT service was unavailable.",
  PROVIDER_AUTH_FAILED: "DVSA MOT service rejected Axentra's credentials.",
  PROVIDER_RATE_LIMITED: "DVSA MOT service is limiting requests.",
  PROVIDER_INVALID_RESPONSE: "DVSA MOT service returned an unreadable response.",
  PROVIDER_NOT_CONFIGURED: "DVSA MOT service is not configured in this environment.",
  MOT_REQUIRED_NOT_FOUND: "MOT test records exist but no valid certificate was found.",
  FIRST_REGISTRATION_UNVERIFIED: "First registration or first MOT due date could not be verified.",
  DATES_INCONSISTENT: "Official dates are missing, impossible or contradictory.",
  IMPORT_UNVERIFIED: "Possible import: date of manufacture or prior use could not be verified.",
  CATEGORY_REQUIRES_REVIEW: "Vehicle category may need an earlier or different test (taxi, ambulance, 9+ seats or heavy vehicle).",
  FAILED_LATEST_TEST: "A test after the last pass failed. Confirm repairs or a retest.",
  DEFECTS_UNKNOWN: "Defect details for a failed test are incomplete.",
  EVIDENCE_STALE: "Verification is more than 24 hours old. Refresh the check.",
  EVIDENCE_TIMESTAMP_INVALID: "Verification time is missing or invalid. Refresh the check.",
  EXPORT_MARKER: "DVLA reports an export marker. Confirm UK road-use eligibility.",
  PLANNED_MOVEMENT_BEYOND_COVER: "Planned movement date is after MOT cover ends.",
  PROVIDERS_CONTRADICT: "DVSA and DVLA give contradictory MOT information.",
};
export const WARNING_TEXT: Record<WarningCode, string> = {
  COVER_ENDS_WITHIN_30_DAYS: "MOT cover ends within 30 days.",
  COVER_ENDS_WITHIN_7_DAYS: "MOT cover ends within 7 days.",
  COVER_ENDS_WITHIN_1_DAY: "MOT cover ends today or tomorrow.",
  OUTSTANDING_RECALL: "Outstanding safety recall reported.",
  DVLA_FALLBACK: "DVSA was unavailable; DVLA's MOT record was used.",
  DVLA_CONTRADICTS_DVSA: "DVLA's MOT record disagrees with DVSA; DVSA is authoritative.",
  IMPORT_MANUFACTURE_CLOCK_APPLIED: "Possible import: the date-of-manufacture deadline was applied.",
  CONSERVATIVE_GB_RULE: "Great Britain first-test rule applied (never later than Northern Ireland).",
  HEAVY_ANNUAL_TEST_RECORD: "Latest record is a commercial annual test.",
};

/**
 * Re-assesses a stored decision at `now` (cached-evidence fallback): time-dependent reasons and
 * cover warnings are recomputed, everything else is kept as recorded.
 */
export function reassessStoredDecision(d: MotDecision, now: Date): MotDecision {
  const out: MotDecision = { ...d, useCategory: "standard" };
  const reasons = new Set<ReasonCode>(d.reasons.filter(r => r !== "PLANNED_MOVEMENT_BEYOND_COVER" && r !== "EVIDENCE_STALE"));
  const warnings = new Set<WarningCode>(d.warnings.filter(w => !w.startsWith("COVER_ENDS_WITHIN_")));
  const today = todayInUk(now);
  if (out.coverUntil && today > out.coverUntil && (out.motStatus === "valid" || out.motStatus === "exempt")) {
    reasons.add(out.motStatus === "exempt" ? "FIRST_MOT_DEADLINE_REACHED" : "MOT_EXPIRED");
    out.motStatus = out.motStatus === "exempt" ? "required_not_found" : "expired";
  }
  return finish(out, reasons, warnings, { registration: d.registration, lookup: null, now });
}

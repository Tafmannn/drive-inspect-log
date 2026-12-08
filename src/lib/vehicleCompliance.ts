import type { VehicleLookupResult } from "./vehicleLookupApi";

export const normalizeRegistration = (value: string) => value.replace(/\s+/g, "").toUpperCase();
export const ukDate = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).filter(p => ["year","month","day"].includes(p.type)).reduce<Record<string,string>>((a,p) => ({ ...a, [p.type]: p.value }), {});
export function todayInUk(now = new Date()) {
  const p = ukDate(now);
  return `${p.year}-${p.month}-${p.day}`;
}
export function dateOnly(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value ? value : null;
}
export type ComplianceSeverity = "stop" | "review" | "info";
export type ComplianceNotice = { severity: ComplianceSeverity; message: string; area?: "mot" | "tax" | "vehicle" };

function freshTimestamp(value: string | null | undefined, now: Date) {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at <= now.getTime() + 60000 && now.getTime() - at <= 86400000;
}

export function resolveMot(result: VehicleLookupResult | null, registration: string, now = new Date()): {
  status: "valid" | "expired" | "not valid" | "unverified"; expiry: string | null; source: "DVSA" | "DVLA" | null;
  checkedAt?: string | null; failedLatest?: boolean; dangerousLatest?: boolean;
} {
  const reg = normalizeRegistration(registration);
  const same = !!reg && !!result?.registration && normalizeRegistration(result.registration) === reg;
  const history = same && result?.motHistory?.status === "available" &&
    normalizeRegistration(result.motHistory.registration ?? "") === reg ? result.motHistory : null;
  if (history) {
    const latest = history.tests?.[0];
    const passed = history.tests?.find(t => t.result === "PASSED");
    const expiry = dateOnly(passed?.expiryDate);
    const passedDate = dateOnly(passed?.completedDate.slice(0, 10));
    const latestDate = dateOnly(latest?.completedDate.slice(0, 10));
    const today = todayInUk(now);
    const failedLatest = latest?.result === "FAILED";
    const dangerousLatest = failedLatest && !!latest?.defects?.some(d => d.dangerous || d.type === "DANGEROUS");
    // A failed retest does not automatically cancel an existing MOT certificate,
    // but requires a separate review of the failure and any dangerous defects.
    const status = expiry && passedDate && latestDate && passedDate <= today && latestDate <= today &&
      expiry >= passedDate && freshTimestamp(history.checkedAt, now) && (latest?.result === "PASSED" || failedLatest)
      ? (expiry < today ? "expired" : "valid") : "unverified";
    return { status, expiry, source: "DVSA", checkedAt: history.checkedAt, failedLatest, dangerousLatest };
  }
  const dvla = same && result?.success ? result : null;
  const expiry = dateOnly(dvla?.motExpiryDate);
  const raw = dvla?.motStatus?.trim().toLowerCase();
  return {
    status: raw === "not valid" ? "not valid" : raw === "valid" && expiry ? "valid" : "unverified",
    expiry, source: dvla ? "DVLA" : null, checkedAt: dvla?.checkedAt,
  };
}

export function complianceNotices(result: VehicleLookupResult | null, registration: string, earliestDelivery?: string | null, now = new Date()): ComplianceNotice[] {
  const same = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
  const dvla = same && result?.success ? result : null;
  const mot = resolveMot(result, registration, now);
  const notices: ComplianceNotice[] = [];
  const today = todayInUk(now);
  const earliest = dateOnly(earliestDelivery);
  const tax = dvla?.taxStatus?.trim().toLowerCase();
  if (dvla?.markedAsScrapped === true) notices.push({ area: "vehicle", severity: "stop", message: "Scrapped marker reported. Do not drive; contact admin." });
  if (dvla?.markedForExport === true) notices.push({ area: "vehicle", severity: "review", message: "Export marker reported. Confirm UK road-use eligibility with admin." });
  notices.push(...motNotices(mot.status, mot.expiry, earliest, today).map(n => ({ ...n, area: "mot" as const })));
  // DVSA must actually establish a current certificate before it supersedes a
  // negative DVLA report. Missing or stale history is not a positive result.
  if (mot.source === "DVSA" && mot.status === "unverified" && dvla &&
    (dvla.motStatus?.trim().toLowerCase() === "not valid" || (dateOnly(dvla.motExpiryDate) && dateOnly(dvla.motExpiryDate)! < today)))
    notices.push({ area: "mot", severity: "stop", message: "DVLA reports MOT not valid or expired and DVSA could not verify a current certificate. Do not drive; contact admin." });
  if (mot.dangerousLatest) notices.push({ area: "mot", severity: "stop", message: "Latest DVSA test reports dangerous defects. Do not drive; contact admin." });
  else if (mot.failedLatest) notices.push({ area: "mot", severity: "review", message: "Latest DVSA test failed. Confirm repairs and roadworthiness before movement." });
  if (mot.source && !freshTimestamp(mot.checkedAt, now)) notices.push({ area: "mot", severity: "review", message: "MOT check timestamp missing or stale. Refresh before relying on these details." });
  notices.push(...taxNotices(tax, dvla?.taxDueDate, today).map(n => ({ ...n, area: "tax" as const })));
  if (earliest && tax === "taxed" && dateOnly(dvla?.taxDueDate) && dateOnly(dvla?.taxDueDate)! < earliest)
    notices.push({ area: "tax", severity: "info", message: "Tax is due before the earliest permitted delivery date. Use valid trade plates for the authorised journey if the vehicle is untaxed." });
  if (dvla && !freshTimestamp(dvla.checkedAt, now) && mot.source !== "DVLA") notices.push({ area: "tax", severity: "review", message: "DVLA tax check timestamp missing or stale. Refresh before relying on these details." });
  if (!notices.length) notices.push({ severity: "info", message: "No MOT or tax warning identified from this response. This is not roadworthiness, insurance or legal clearance." });
  return notices;
}

function motNotices(mot: string | undefined, expiry: string | null, earliest: string | null, today: string): ComplianceNotice[] {
  const notices: ComplianceNotice[] = [];
  if (mot === "not valid" || (expiry && expiry < today)) {
    notices.push({ severity: "stop", message: "MOT not valid or expired. Do not begin normal road movement; contact admin to verify any lawful exemption." });
  } else if (mot !== "valid" || !expiry) {
    notices.push({ severity: "review", message: "MOT or expiry unverified. Confirm a valid MOT or lawful exemption before driving." });
  } else if (earliest && expiry < earliest) {
    notices.push({ severity: "stop", message: "MOT expires before the earliest permitted delivery date. Resolve before dispatch." });
  } else if ((Date.parse(expiry) - Date.parse(today)) / 86400000 <= 7) {
    notices.push({ severity: "review", message: "MOT expires within seven days. Verify it covers the full journey." });
  }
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

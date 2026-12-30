/**
 * What each driver needs, what they are doing now, and how the last 60 days
 * went. Pure rules. Sign-in, onboarding and licence rules are the Admin ones,
 * so a driver never reads differently on two pages.
 */
import type { UserProfile } from "@/lib/userLifecycleApi";
import type { DriverPerformance } from "@/lib/driverPerformance";
import { EMPLOYMENT_TYPES } from "@/lib/driverProfileConstants";
import { getStatusStyle } from "@/lib/statusConfig";
import type { OnboardingRecord } from "@/lib/onboardingApi";
import type { DriverControlRow, DriverFilter } from "../../hooks/useControlDriversData";
import { isLicenceExpiringSoon } from "../../hooks/useControlDriversData";
import { assessPerson, personHeading, type DriverDetails, type PersonLine } from "../admin/people";
import { countWord, plural } from "../planTime";
import type { OrgFact } from "../platform/orgHealth";

export interface DriverSources {
  rows: DriverControlRow[];
  /** Null when accounts did not load, so nothing is said about signing in. */
  users: UserProfile[] | null;
  onboarding: OnboardingRecord[] | null;
  superAdmin: boolean;
}

export interface DriverNeed { tone: "danger" | "warning"; text: string; headline: string; because: string }
export interface DriverLine {
  /** The account the driver signs in with, which the record's address uses. */
  id: string;
  name: string;
  /** Null until they have driver details. */
  row: DriverControlRow | null;
  person: PersonLine;
  /** The person's own need first, then a job of theirs that has stopped moving. */
  need: DriverNeed | null;
  more: number;
  work: { text: string; detail: string | null; tone: "none" | "busy" | "stuck" };
  gone: boolean;
  employment: string;
}

const EMPLOYMENT: Record<string, string> = Object.fromEntries(EMPLOYMENT_TYPES.map((t) => [t.value, t.label]));
export const employmentText = (value: string | null | undefined) => (value ? EMPLOYMENT[value] ?? "Driver" : "Driver");
export const jobsHref = (name: string) => `/control/jobs?view=all&search=${encodeURIComponent(name)}`;

const STUCK: DriverNeed = {
  tone: "warning", text: "Check their job", headline: "One of their jobs has had no update for a day", because: "who has a job with no update for a day",
};

/** Enough of an account to judge a driver by when the account itself did not load. */
const standIn = (row: DriverControlRow): UserProfile => ({
  id: row.id, auth_user_id: row.user_id, email: "", first_name: null, last_name: null, display_name: row.display_name || row.full_name, phone: row.phone,
  role: "driver", account_status: "active", org_id: "known", is_protected: false, internal_notes: null, profile_photo_path: null,
  created_at: row.created_at, updated_at: row.created_at, activated_at: null, suspended_at: null, suspension_reason: null,
} as unknown as UserProfile);

/** Delivered but still open: the work is done, and the office has to look at it. */
const REVIEW = ["delivery_complete", "pod_ready"];
const statusText = (status: string) => (REVIEW.includes(status) ? "waiting for review" : getStatusStyle(status).label.toLowerCase());

function workOf(row: DriverControlRow | null): DriverLine["work"] {
  if (!row || !row.activeJobCount) return { text: "No open jobs", detail: null, tone: "none" };
  const latest = row.latestJobReg && row.latestJobStatus ? `${row.latestJobReg}, ${statusText(row.latestJobStatus)}` : row.latestJobReg;
  return { text: plural(row.activeJobCount, "open job"), detail: latest, tone: row.hasStaleJob ? "stuck" : "busy" };
}

function toLine(row: DriverControlRow | null, user: UserProfile | null, from: DriverSources, today: string): DriverLine {
  const account = user ?? standIn(row!);
  const record = account.driver_profiles?.[0] ?? (row && ({ id: row.id, is_active: row.is_active, archived_at: null, archive_reason: null, full_name: row.full_name, display_name: row.display_name, licence_expiry: row.licence_expiry } as never));
  const details = row && ({ ...row, user_id: account.auth_user_id } as DriverDetails);
  // An admin who also drives is judged as a driver here.
  const person = assessPerson(
    { ...account, role: "driver", driver_profiles: record ? [record] : [] } as UserProfile,
    { drivers: details ? new Map([[account.auth_user_id, details]]) : null, onboarding: from.onboarding, superAdmin: from.superAdmin }, today,
  );
  if (!user) person.facts = person.facts.filter((f) => !f.text.startsWith("Can sign in"));
  const needs: DriverNeed[] = [...person.needs, ...(row?.hasStaleJob ? [STUCK] : [])];
  return {
    id: account.auth_user_id, name: row?.display_name?.trim() || row?.full_name?.trim() || person.name, row, person,
    need: needs[0] ?? null, more: Math.max(0, needs.length - 1), work: workOf(row),
    gone: person.access === "archived" || (!!row && !row.is_active), employment: employmentText(row?.employment_type),
  };
}

const RANK = (l: DriverLine) => (l.gone ? 9 : l.need ? (l.need.tone === "danger" ? 0 : 1) : l.work.tone === "none" ? 3 : 2);

/** Everyone who drives: those with driver details, and drivers still waiting for some. */
export function driverLines(from: DriverSources, today: string): DriverLine[] {
  const users = new Map((from.users ?? []).map((u) => [u.auth_user_id, u] as const));
  const withRow = new Set(from.rows.map((r) => r.user_id));
  const lines = [
    ...from.rows.map((r) => toLine(r, users.get(r.user_id) ?? null, from, today)),
    ...(from.users ?? []).filter((u) => u.role === "driver" && !withRow.has(u.auth_user_id)).map((u) => toLine(null, u, from, today)),
  ];
  return lines.sort((a, b) => RANK(a) - RANK(b) || a.name.localeCompare(b.name));
}

export type ShowDrivers = Exclude<DriverFilter, "active"> | "needs";
export const SHOW_DRIVERS: readonly (readonly [ShowDrivers, string])[] = [
  ["all", "Current drivers"], ["needs", "Needs something"], ["with-workload", "Has open jobs"], ["no-workload", "No open jobs"],
  ["licence-expiring", "Licence ended or ending"], ["missing-plate", "No trade plate"], ["inactive", "Inactive or archived"],
];

export function findDrivers(lines: DriverLine[], show: ShowDrivers, search: string): DriverLine[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((l) => {
    const { row } = l;
    if (l.gone !== (show === "inactive")) return false;
    if (show === "needs" && !l.need) return false;
    if (show === "with-workload" && !row?.activeJobCount) return false;
    if (show === "no-workload" && row?.activeJobCount) return false;
    if (show === "licence-expiring" && !isLicenceExpiringSoon(row?.licence_expiry ?? null)) return false;
    if (show === "missing-plate" && (!row || row.trade_plate_number)) return false;
    const text = [l.name, row?.full_name, row?.phone, l.person.email, row?.trade_plate_number, row?.licence_number, row?.latestJobReg].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** `checked` is false when a list did not load, so nothing is called all clear. */
export function driversHeadline(lines: DriverLine[], checked: boolean): { title: string; detail: string } {
  const now = lines.filter((l) => !l.gone);
  if (!now.length) return { title: "No drivers yet.", detail: "Add one from Admin, and they show here." };
  const needing = now.filter((l) => l.need);
  const first = needing[0];
  const busy = now.filter((l) => l.work.tone !== "none").length;
  const working = busy ? `${countWord(busy, true)} ${busy === 1 ? "has" : "have"} open jobs.` : "Nobody has an open job.";
  if (first) {
    const n = needing.length;
    return {
      title: now.length === 1 ? `${first.name} needs something from you.` : `${countWord(n, true)} of ${countWord(now.length)} drivers ${n === 1 ? "needs" : "need"} something from you.`,
      detail: `${n === 1 ? "It's" : "Start with"} ${first.name}, ${first.need!.because}.`,
    };
  }
  return checked && now.every((l) => l.person.checked)
    ? { title: "Every driver is ready to work.", detail: `${plural(now.length, "driver")} checked. ${working}` }
    : { title: "Nothing found so far.", detail: "Some checks didn't load, so this isn't the full picture." };
}

/** The last 60 days in plain facts. A driver with no jobs gets one line saying so. */
export function recentFacts(perf: DriverPerformance | undefined): OrgFact[] {
  if (!perf || !perf.totalJobs) return [{ tone: "none", text: "No jobs in the last 60 days" }];
  const facts: OrgFact[] = [{ tone: perf.completedJobs ? "ok" : "none", text: `${plural(perf.completedJobs, "job")} finished in the last 60 days` }];
  const add = (n: number, one: string, many: string) => { if (n) facts.push({ tone: "alert", text: n === 1 ? one : many }); };
  add(perf.latePickupCount, "1 collection was late", `${perf.latePickupCount} collections were late`);
  add(perf.lateDeliveryCount, "1 delivery was late", `${perf.lateDeliveryCount} deliveries were late`);
  add(perf.missingSignatureCount, "1 signature is missing from a finished job", `${perf.missingSignatureCount} signatures are missing from finished jobs`);
  if (perf.failedJobs) facts.push({ tone: "alert", text: `${plural(perf.failedJobs, "job")} failed` });
  if (perf.cancelledJobs) facts.push({ tone: "none", text: `${plural(perf.cancelledJobs, "job")} cancelled` });
  if (perf.abortedJobs) facts.push({ tone: "none", text: `${plural(perf.abortedJobs, "collection")} aborted, often not the driver's fault` });
  return facts;
}

/** The one line over a driver's facts. */
export function headingOf(line: DriverLine): string {
  if (line.need && !line.person.needs.length) return line.need.headline;
  return line.gone && line.person.access === "in" ? "Not working at the moment" : personHeading(line.person);
}

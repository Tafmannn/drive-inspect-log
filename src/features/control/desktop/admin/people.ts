/**
 * What each person needs from an admin, most urgent first, and the facts behind
 * it. Pure rules over what was loaded: a list that did not load is null, and a
 * missing list never reads as "none" or "all clear".
 *
 * What blocks a driver follows the app itself: AccountStatusGate (account),
 * useDriverGate (driver details and onboarding) and driverEligibility (licence).
 */
import type { UserProfile } from "@/lib/userLifecycleApi";
import type { OnboardingRecord } from "@/lib/onboardingApi";
import { ATTENTION_THRESHOLDS } from "@/features/attention/config/thresholds";
import { scoreDriver } from "@/features/onboarding/lib/completion";
import { countWord, plural } from "../planTime";
import type { OrgFact, Tone } from "../platform/orgHealth";
import { inSentence } from "../jobs/jobLines";
import { dayText, listText } from "../platform/when";
import { driverSetUpHref, recordHref } from "./paths";

/** The driver details the user list does not carry. */
export interface DriverDetails {
  user_id: string; full_name: string | null; phone: string | null; licence_number: string | null; licence_expiry: string | null;
  right_to_work: string | null; home_postcode: string | null; trade_plate_number: string | null; bank_captured: boolean | null;
}
export interface PeopleSources { drivers: ReadonlyMap<string, DriverDetails> | null; onboarding: OnboardingRecord[] | null; /** Whether the person looking is a super admin, who can change every account. */ superAdmin: boolean }

export type Access = "in" | "waiting" | "suspended" | "archived";
export type PersonAdvice = { title: string; reason?: string; button: string } & ({ action: "activate" } | { action: "open"; to: string } | { action: "edit" });
export interface PersonNeed {
  key: "activate" | "driver-details" | "onboarding" | "licence-ended" | "licence-ending" | "licence-date";
  tone: "danger" | "warning";
  /** In the list, as something to do. */
  text: string;
  /** In the panel, as what is wrong. */
  headline: string;
  /** After "Start with Sam Reed, ". */
  because: string;
  advice: PersonAdvice;
}
export interface PersonLine {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  roleText: string;
  orgId: string | null;
  photoPath: string | null;
  access: Access;
  accessText: string;
  accessTone: Tone;
  needs: PersonNeed[];
  /** Whether there is a driver record to open. */
  hasRecord: boolean;
  /** False when a list this person depends on did not load, so "nothing" cannot be claimed. */
  checked: boolean;
  facts: OrgFact[];
}

export const ROLE_TEXT: Record<string, string> = { driver: "Driver", admin: "Admin", super_admin: "Super admin", client: "Customer" };
export const ROLE_CAN: Record<string, string> = {
  driver: "Sees and works on the jobs given to them.",
  admin: "Runs their own organisation: its jobs, drivers, customers and invoices.",
  super_admin: "Sees every organisation, and can change access, settings and job statuses.",
};
const ACCESS: Record<Access, { text: string; tone: Tone }> = {
  in: { text: "Can sign in", tone: "success" }, waiting: { text: "Waiting for you", tone: "warning" },
  suspended: { text: "Suspended", tone: "danger" }, archived: { text: "Archived", tone: "muted" },
};

export const personName = (u: Pick<UserProfile, "display_name" | "first_name" | "last_name" | "email">) =>
  u.display_name?.trim() || [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.email.split("@")[0] || "Someone";

/** A super admin's account, or a protected one, can only be changed by a super admin. The server refuses anyone else. */
export const lockedFor = (u: Pick<UserProfile, "role" | "is_protected">, superAdmin: boolean) => !superAdmin && (u.is_protected || u.role === "super_admin");

export const GUARDED = "Only a super admin can change this account";
const DAY_MS = 86_400_000;
const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
/** "today" or "on Thu 3 Dec". */
const on = (day: string, today: string) => `on ${inSentence(dayText(day, today))}`.replace(/^on (?=today|tomorrow|yesterday)/, "");

/** The same record the app checks when a driver opens it: by their account, otherwise by email. Two matches on an email count as none there too. */
export function onboardingFor(u: Pick<UserProfile, "auth_user_id" | "email">, records: OnboardingRecord[]): OnboardingRecord | undefined {
  const linked = records.filter((r) => r.linked_user_id === u.auth_user_id);
  const found = linked.length === 1 ? linked : records.filter((r) => !!u.email && r.email === u.email);
  return found.length === 1 ? found[0] : undefined;
}

/** What is still blank on a driver's record. Payout terms are kept apart and were not loaded, so they are not mentioned. */
export const missingDetails = (d: DriverDetails) => scoreDriver(d).missing.filter((m) => m !== "Payout terms");

export function assessPerson(u: UserProfile, from: PeopleSources, today: string): PersonLine {
  const record = u.driver_profiles?.[0];
  const driver = u.role === "driver";
  const access: Access = driver && record?.archived_at ? "archived" : u.account_status === "suspended" ? "suspended" : u.account_status === "pending_activation" ? "waiting" : "in";
  const needs: PersonNeed[] = [];
  const facts: OrgFact[] = [];
  const staff = u.role !== "client";

  if (access === "waiting") {
    needs.push({
      key: "activate", tone: "warning", text: "Let them in", headline: "Waiting for you to let them in", because: "who can't get in until you activate their account",
      advice: { title: "Activate their account", reason: "They choose a password from the invite email, but the app stays closed to them until you do this.", button: "Activate", action: "activate" },
    });
  }

  if (driver && access === "in") {
    if (!record) {
      needs.push({
        key: "driver-details", tone: "danger", text: "Add their driver details", headline: "The app is holding them at a set-up screen", because: "who has no driver details yet",
        advice: { title: "Add their driver details", reason: "Until they have some, they can't see jobs or be given one.", button: "Add details", action: "open", to: driverSetUpHref(u.auth_user_id) },
      });
    }
    const form = from.onboarding && onboardingFor(u, from.onboarding);
    if (form && (form.status === "pending_review" || form.status === "draft")) {
      const ready = form.status === "pending_review";
      needs.push({
        key: "onboarding", tone: "danger", text: ready ? "Check their onboarding" : "Finish their onboarding", headline: "They can't see jobs until their onboarding is approved", because: "whose onboarding isn't approved yet",
        advice: { title: ready ? "Check and approve their onboarding" : "Finish their onboarding form", reason: "The app keeps them at a waiting screen until it is approved.", button: "Open onboarding", action: "open", to: recordHref(form.id) },
      });
    } else if (form?.status === "rejected") facts.push({ tone: "alert", text: "Their onboarding was turned down, so the app doesn't show them jobs" });

    const ends = record?.licence_expiry?.slice(0, 10);
    const days = ends ? Math.round((Date.parse(ends) - Date.parse(today)) / DAY_MS) : null;
    if (record && days == null) {
      needs.push({
        key: "licence-date", tone: "warning", text: "Add the licence end date", headline: "No end date is saved for their licence", because: "whose licence has no end date saved",
        advice: { title: "Add the date their licence ends", reason: "Without it, the app can't warn you before it runs out.", button: "Add the date", action: "edit" },
      });
    } else if (days != null && days <= ATTENTION_THRESHOLDS.documentExpiryWarnDays) {
      const ended = days < 0;
      const when = `${ended ? "ended" : "ends"} ${on(ends!, today)}`;
      needs.push({
        key: ended ? "licence-ended" : "licence-ending", tone: ended ? "danger" : "warning",
        text: "Renew the driving licence", headline: `Their driving licence ${when}`, because: `whose driving licence ${when}`,
        advice: { title: "Add the new licence date", reason: ended ? "They can't be given jobs until it is updated." : "Ask for the new one before then. Once it ends, they can't be given jobs.", button: "Update it", action: "edit" },
      });
    } else if (ends) facts.push({ tone: "ok", text: `Driving licence runs to ${dayText(ends, today)}` });

    if (record && !record.is_active) facts.push({ tone: "alert", text: "Marked inactive, so they can't be given jobs" });
    const details = record && from.drivers?.get(u.auth_user_id);
    if (details) {
      // The licence date has its own line above.
      const blank = missingDetails(details).filter((m) => m !== "Licence expiry");
      facts.push(blank.length ? { tone: "none", text: `Still to add: ${listText(blank.map(lower), 4)}` } : { tone: "ok", text: "Driver details are filled in" });
    }
  }

  if (staff && !u.org_id) facts.push({ tone: "alert", text: "Not in an organisation" });
  if (access === "in") facts.unshift({ tone: "ok", text: u.activated_at ? `Can sign in, since ${on(u.activated_at, today).replace(/^on /, "")}` : "Can sign in" });
  if (access === "waiting") facts.push({ tone: "none", text: `Added ${on(u.created_at, today)}. An invite link works for 24 hours, so they may need a new one` });
  if (access === "suspended") facts.unshift({ tone: "alert", text: `Suspended${u.suspended_at ? ` ${on(u.suspended_at, today)}` : ""}${u.suspension_reason ? `: ${u.suspension_reason}` : ""}` });
  if (access === "archived") facts.unshift({ tone: "none", text: `Archived ${on(record!.archived_at!, today)}${record!.archive_reason ? `: ${record!.archive_reason}` : ""}` });
  if (u.is_protected || u.role === "super_admin") facts.push({ tone: "none", text: GUARDED });
  // The server refuses an admin here, so nothing is asked of them.
  const locked = lockedFor(u, from.superAdmin);
  if (locked && access === "waiting") facts.unshift({ tone: "none", text: "Waiting for a super admin to let them in" });
  if (locked) needs.length = 0;

  needs.sort((a, b) => Number(a.tone === "warning") - Number(b.tone === "warning"));
  return {
    id: u.auth_user_id, name: personName(u), email: u.email, phone: u.phone?.trim() || (record && from.drivers?.get(u.auth_user_id)?.phone?.trim()) || null,
    role: u.role, roleText: ROLE_TEXT[u.role] ?? "Role not recognised", orgId: u.org_id, photoPath: u.profile_photo_path,
    access, accessText: locked && access === "waiting" ? "Waiting" : ACCESS[access].text, accessTone: ACCESS[access].tone, needs,
    hasRecord: driver && !!record,
    checked: !(driver && access === "in") || !!from.onboarding,
    // The first need is the panel's heading, so only the others are listed under it.
    facts: [...needs.slice(1).map((n) => ({ tone: "alert" as const, text: n.headline })), ...facts],
  };
}

const RANK: Record<PersonNeed["key"], number> = { "driver-details": 0, onboarding: 1, "licence-ended": 2, activate: 3, "licence-ending": 4, "licence-date": 5 };
const ROLE_ORDER = ["super_admin", "admin", "driver", "client"];
const rank = (l: PersonLine) => (l.needs[0] ? RANK[l.needs[0].key] : 10 + { in: 0, waiting: 1, suspended: 2, archived: 3 }[l.access]);
/** Whoever needs something first, then the people who can sign in, then everyone else. */
export const byNeed = (a: PersonLine, b: PersonLine) => rank(a) - rank(b) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name);

export type Show = "current" | "needs" | "waiting" | "suspended" | "archived" | "all";
export const SHOW: readonly (readonly [Show, string])[] = [["current", "Current people"], ["needs", "Needs something"], ["waiting", "Waiting for you"], ["suspended", "Suspended"], ["archived", "Archived drivers"], ["all", "Include archived"]];

export interface PeopleFilter { show: Show; role: string; org: string; search: string }
export function findPeople(lines: PersonLine[], { show, role, org, search }: PeopleFilter): PersonLine[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((l) =>
    (show === "all" || (show === "current" ? l.access !== "archived" : show === "needs" ? l.needs.length > 0 : l.access === show))
    && (!role || l.role === role) && (!org || l.orgId === org)
    && words.every((w) => `${l.name} ${l.email} ${l.phone ?? ""}`.toLowerCase().includes(w)));
}

/** The one line at the top of Admin. `toCheck` is how many onboarding forms are waiting, or null when that isn't known. */
export function peopleHeadline(lines: PersonLine[], toCheck: number | null): { title: string; detail: string } {
  const now = lines.filter((l) => l.access !== "archived");
  const needing = now.filter((l) => l.needs.length);
  const first = needing[0];
  if (first) {
    const n = needing.length;
    return {
      title: n === now.length && n === 1 ? `${first.name} needs something from you.` : `${now.length > 10 ? n : countWord(n, true)} of ${countWord(now.length)} people ${n === 1 ? "needs" : "need"} something from you.`,
      detail: `${n === 1 ? "It's" : "Start with"} ${first.name}, ${first.needs[0].because}.`,
    };
  }
  if (toCheck) return { title: `${countWord(toCheck, true)} ${toCheck === 1 ? "driver is" : "drivers are"} waiting to be checked.`, detail: "Their onboarding is filled in and ready for you." };
  if (toCheck == null || !now.every((l) => l.checked)) return { title: "Nothing found so far.", detail: "Some checks didn't load, so this isn't the full picture." };
  return { title: "Nothing needs you right now.", detail: `${plural(now.length, "person", "people")} checked, and nobody is stuck.` };
}

/** The one line over a person's facts, whether or not something is wrong. */
export function personHeading(l: PersonLine): string {
  if (l.needs[0]) return l.needs[0].headline;
  if (l.access === "archived") return "No longer working with you";
  if (l.access !== "in") return "They can't get in";
  return l.checked ? "Nothing needs you here" : "Nothing found so far";
}

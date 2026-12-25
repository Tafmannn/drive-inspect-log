/**
 * The alerts the app raises on jobs, drivers and documents, in plain words. The
 * rules that raise them are shared with every other screen and are not changed here.
 */
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { CLIENT_DOC_SLOTS } from "@/features/onboarding/lib/clientDocuments";
import { DRIVER_DOC_SLOTS } from "@/features/onboarding/lib/driverSetUp";
import { ORG_DOCUMENT_SLOTS } from "@/features/onboarding/lib/orgDocuments";
import { overrideStatusLabel } from "@/lib/jobStatusOverride";
import { duration, plural } from "../planTime";

const KINDS: Record<string, string> = { timing: "Running late", evidence: "Photos and signatures", sync: "Imports", state: "Refused changes", compliance: "Documents and licences", billing: "Prices and invoices" };
export const alertKinds = Object.entries(KINDS) as [string, string][];

const SLOTS = [...DRIVER_DOC_SLOTS, ...CLIENT_DOC_SLOTS, ...ORG_DOCUMENT_SLOTS];
export const documentName = (type: string) => {
  const known = SLOTS.find((s) => s.documentType === type)?.label;
  const text = known ?? type.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
// The alert counts whole days left from this minute, so it is one short of the days on a calendar.
export const ends = (counted: string) => (counted === "0" ? "ends tomorrow" : `ends in ${plural(Number(counted) + 1, "day")}`);
const status = (s: string) => overrideStatusLabel(s).toLowerCase().replace(/\bpod\b/, "POD");

const TITLES: Record<string, string> = {
  "Pickup taking too long": "Collection is taking a long time",
  "Delivery taking too long": "Delivery is taking a long time",
  "POD generation delayed": "POD is waiting to be reviewed",
  "Missing driver signature": "No driver signature",
  "Missing customer signature": "No customer signature",
  "Signature resolution failed": "Signature couldn't be loaded for a POD",
  "Repeated upload failures": "Photos keep failing to upload",
  "Duplicate row skipped": "Duplicate import row skipped",
  "Blocked status transition": "Status change refused",
  "Blocked inspection resubmission": "Second copy of an inspection refused",
  "Missing licence expiry": "No end date for a driving licence",
  "Driving licence expired": "Driving licence has ended",
  "Right to work not captured": "Right to work isn't recorded",
  "Bank details not captured": "Bank details aren't recorded",
};

/** [what the shared rules write, the same thing in plain words] */
const DETAILS: [RegExp, (...parts: string[]) => string][] = [
  [/^(\d+)m in (pickup|delivery) — threshold (\d+)m$/, (_, min, part, limit) => `The ${part === "pickup" ? "collection" : "delivery"} was last updated ${duration(Number(min))} ago. This shows after ${duration(Number(limit))}.`],
  [/^(\d+)m since POD_READY — threshold (\d+)m$/, (_, min, limit) => `Ready for ${duration(Number(min))}. This shows after ${duration(Number(limit))}.`],
  [/^All \d+ inspection\(s\) lack (driver|customer) signature$/, (_, who) => `None of the job's inspections has a ${who} signature.`],
  [/^(\d+) upload failures in last 24h$/, (_, n) => `${plural(Number(n), "upload")} failed in the last 24 hours.`],
  [/^Attempted: (.+) → (.+)$/, (_, from, to) => (from === "?" || to === "?" ? "Someone tried to move it out of order, and the app stopped it." : `Someone tried to move it from ${status(from)} to ${status(to)}, and the app stopped it.`)],
  [/^Organisation — .+$/, () => "The organisation's own document."],
  [/^(.+) — no licence expiry on file$/, (_, name) => name],
  [/^(.+) — (licence (overdue|renewal due)|RTW status missing|payout details missing)$/, (_, name) => name],
];

/** The alert in plain words, and where its button goes. */
export function alertWords(e: Pick<AttentionException, "title" | "detail">): { title: string; detail: string } {
  const ended = /^Expired: (.+)$/.exec(e.title);
  const ending = /^Expires in (\d+)d: (.+)$/.exec(e.title);
  const licence = /^Licence expires in (\d+)d$/.exec(e.title);
  const title = ended ? `${documentName(ended[1])} has ended` : ending ? `${documentName(ending[2])} ${ends(ending[1])}` : licence ? `Driving licence ${ends(licence[1])}` : TITLES[e.title] ?? e.title;

  const known = DETAILS.find(([shape]) => shape.test(e.detail));
  if (known) return { title, detail: e.detail.replace(known[0], known[1]) };
  // Someone's document: "Sam Okoro — driving_licence (overdue)". The title already says which.
  if (ended || ending) return { title, detail: e.detail.replace(/ — .*$/, "") };
  // The import alert carries only the raw record.
  if (e.title === "Duplicate row skipped") return { title, detail: "The job was already in the app, so it was not added again." };
  if (e.title === "Signature resolution failed") return { title, detail: "One of its signature pictures couldn't be found when the POD was made." };
  return { title, detail: e.detail.replace(/ — (.)/g, (_, c: string) => `. ${c.toUpperCase()}`).replace(/_/g, " ") };
}

export function alertAction(e: Pick<AttentionException, "actionRoute" | "actionLabel">): { to: string; button: string } {
  // Two of the rules point at a page that was never built. The records are under Problems.
  if (e.actionRoute === "/admin/logs" || e.actionRoute === "/super-admin/errors") return { to: "/super-admin/errors", button: "See problems in the app" };
  return { to: e.actionRoute, button: e.actionLabel === "View job" ? "Open job" : e.actionLabel };
}
/** Marking one as dealt with is saved against its job or organisation, so it needs to have one. */
export const canDealWith = (e: AttentionException) => !!(e.jobId || e.orgId);
/** The job's own reference. Some alerts carry only the start of its id, which means nothing to a person. */
export const jobReference = (e: AttentionException) => (e.jobNumber && e.jobNumber !== e.jobId?.slice(0, 8) ? e.jobNumber : null);

export const isUrgent = (e: AttentionException) => e.severity === "critical" || e.severity === "high";
/** Licence and document alerts are worked out fresh each time, so they carry no real start time. */
export const hasStart = (e: AttentionException) => e.category !== "compliance" || !!e.jobId;

export type Since = "any" | "today" | "week" | "older";
export function findAlerts(alerts: AttentionException[], by: { orgId: string; kind: string; since: Since; search: string }, nowMs: number, regs: ReadonlyMap<string, string> = new Map()): AttentionException[] {
  const words = by.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return alerts.filter((e) => {
    const hours = (nowMs - Date.parse(e.createdAt)) / 3_600_000;
    if (by.orgId && e.orgId !== by.orgId) return false;
    if (by.kind && e.category !== by.kind) return false;
    if (by.since !== "any" && (!hasStart(e) || (by.since === "today" ? hours >= 24 : by.since === "week" ? hours >= 168 : hours < 168))) return false;
    const w = alertWords(e);
    const all = `${w.title} ${w.detail} ${e.orgName ?? ""} ${jobReference(e) ?? ""} ${(e.jobId && regs.get(e.jobId)) ?? ""}`.toLowerCase();
    return words.every((x) => all.includes(x));
  });
}

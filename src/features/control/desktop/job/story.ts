/**
 * The words on the desktop Job page: the headline, the five steps, and the
 * checks before a job can close. Pure.
 *
 * Nothing here decides whether a job may close. That is evidenceHealth and the
 * POD page; this says in plain words what they found. A time nobody recorded is
 * called not recorded.
 */
import { dayLabel, ukToday } from "@/lib/collectionDate";
import type { EvidenceBlocker } from "@/lib/evidenceHealth";
import { findMissingPhotos } from "@/features/jobs/lib/missingPhotos";
import { overrideStatusLabel } from "@/lib/jobStatusOverride";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { JobActivityLog } from "@/lib/types";
import { againstPlan, collectText, minutesPastCollection } from "../dayPlan";
import { age, inSentence, momentText } from "../jobs/jobLines";
import { clock, countWord, dayMinutes, duration, parseClock } from "../planTime";
import { compareMileage, routeMilesOf } from "./handover";
import { isDelivered, type JobFacts, type NotLoaded } from "./jobFacts";
import type { Mark } from "./marks";

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const list = (items: string[]) => items.join(", ").replace(/, ([^,]*)$/, " and $1");
/** "In transit", "POD ready": the app's own status name, written as part of a sentence. */
export const statusWords = (status: string) => overrideStatusLabel(status).toLowerCase().replace(/\bpod\b/, "POD");
/** "today at 10:04" for a recorded moment, inside a sentence. */
export const inWords = (iso: string, today: string) => inSentence(momentText(iso, today)).replace(/^(Today|Yesterday|Tomorrow)/, lower).replace(/ (\d\d:\d\d)$/, " at $1");

type Code = EvidenceBlocker["code"];
const BLOCKER: Record<Code, { title: string; missing: string; detail: string }> = {
  missing_pickup_inspection: { title: "Pickup inspection", missing: "The pickup inspection is missing.", detail: "Nobody recorded the vehicle at pickup" },
  missing_delivery_inspection: { title: "Delivery inspection", missing: "The delivery inspection is missing.", detail: "Nobody recorded the vehicle at delivery" },
  missing_pickup_photos: { title: "Pickup photos", missing: "There are no pickup photos.", detail: "None saved" },
  missing_delivery_photos: { title: "Delivery photos", missing: "There are no delivery photos.", detail: "None saved" },
  missing_driver_signature: { title: "Driver signature", missing: "The driver signature is missing.", detail: "Missing" },
  missing_customer_signature: { title: "Customer signature", missing: "The customer signature is missing.", detail: "Missing" },
  failed_uploads: { title: "Uploads", missing: "Some photos failed to upload.", detail: "Some photos failed to upload" },
  stale_run_evidence: { title: "Older photos", missing: "Some photos are from an earlier attempt at this job.", detail: "Some photos are from an earlier attempt at this job" },
  evidence_mismatch: { title: "Older inspection", missing: "An inspection is from an earlier attempt at this job.", detail: "It is from an earlier attempt at this job" },
  duplicate_flood: { title: "Repeated photos", missing: "The same photos were saved many times over.", detail: "The same photos were saved many times over" },
};

const UNREAD: Record<NotLoaded, { name: string; title: string; codes: Code[] }> = {
  pickup: { name: "the pickup inspection", title: "Pickup inspection", codes: ["missing_pickup_inspection"] },
  delivery: { name: "the delivery inspection", title: "Delivery inspection", codes: ["missing_delivery_inspection"] },
  photos: { name: "the photos", title: "Photos", codes: ["missing_pickup_photos", "missing_delivery_photos"] },
  damage: { name: "the damage details", title: "Vehicle condition", codes: [] },
  history: { name: "the history", title: "History", codes: [] },
};
/** "The photos and the history couldn't be loaded." Null when everything did. */
export const unreadText = (parts: NotLoaded[]) => (parts.length ? `${sentence(list(parts.map((p) => UNREAD[p].name)))} couldn't be loaded.` : null);
/** The parts that did not load and that closing depends on. */
export const unreadChecks = ({ notLoaded }: Pick<JobFacts, "notLoaded">) => notLoaded.filter((p) => p !== "history");

/** Missing evidence, leaving out anything that is only missing because it did not load. */
export function realBlockers({ health, notLoaded }: JobFacts): Code[] {
  const unread = new Set<Code>(notLoaded.flatMap((p) => UNREAD[p].codes));
  return health.blockers.map((b) => b.code).filter((c) => !unread.has(c));
}

// ── Checks ───────────────────────────────────────────────────────────

/** "fail" stops the job closing, "look" does not, "none" could not be judged, "accepted" was acknowledged by an admin. */
export type CheckState = "fail" | "accepted" | "look" | "pass" | "none";
export interface Check { key: string; state: CheckState; title: string; detail: string; code?: Code }

const ORDER: CheckState[] = ["fail", "look", "accepted", "none", "pass"];

function condition({ job, pickup, delivery }: JobFacts, marks: Mark[]): Pick<Check, "state" | "detail"> {
  if (!delivery) return { state: "none", detail: "There is no delivery inspection to go by" };
  const fresh = marks.filter((m) => m.kind === "new");
  const worse = marks.filter((m) => m.worse);
  if (fresh.length) return { state: "look", detail: fresh.length === 1 ? `One new mark: ${lower(fresh[0].title)}, ${lower(fresh[0].place)}` : `${countWord(fresh.length, true)} new marks since pickup` };
  if (worse.length) return { state: "look", detail: worse.length === 1 ? `A mark is worse than at pickup: ${lower(worse[0].place)}` : `${countWord(worse.length, true)} marks are worse than at pickup` };
  if (!pickup) return { state: "none", detail: "There is no pickup inspection to compare with" };
  if (delivery.has_damage && !job.damage_items.some((d) => d.inspection_id === delivery.id)) return { state: "look", detail: "The driver reported damage but saved no details" };
  return { state: "pass", detail: marks.length ? "No new marks since pickup" : "No marks recorded" };
}

function deliveryTime({ job, deliveredAt, today }: JobFacts): Pick<Check, "state" | "detail"> {
  if (!deliveredAt) return { state: "none", detail: "Not recorded" };
  const day = ukToday(new Date(deliveredAt));
  const said = momentText(deliveredAt, today);
  if (job.earliest_delivery_date && day < job.earliest_delivery_date.slice(0, 10)) return { state: "look", detail: `${said}, before the earliest day allowed` };
  const due = parseClock(job.promise_by_time ?? job.delivery_time_to ?? job.delivery_time_from);
  if (due == null) return { state: "none", detail: `${said}. No time was agreed` };
  // The agreed time has no date of its own, so it only means something on the job's day.
  if (job.job_date && job.job_date.slice(0, 10) !== day) return { state: "none", detail: `${said}. Agreed for ${clock(due)}, on a different day` };
  const late = (dayMinutes(deliveredAt, day) ?? 0) - due;
  if (late > 0) return { state: "look", detail: `${duration(late)} after the agreed ${clock(due)}` };
  return { state: "pass", detail: late < 0 ? `On time, ${duration(-late)} early` : "On time" };
}

function photos(facts: JobFacts): Check {
  const { pickupCount, deliveryCount } = facts.health.photoSummary;
  const gaps = findMissingPhotos(facts.job);
  const named = gaps.slice(0, 3).map((g) => `${g.label.toLowerCase()} at ${g.stage}`);
  return {
    key: "photos", title: "Photos", state: gaps.length ? "look" : "pass",
    detail: `${pickupCount} at pickup and ${deliveryCount} at delivery${gaps.length ? `. Not taken: ${gaps.length > 3 ? `${named.slice(0, 2).join(", ")} and ${gaps.length - 2} more` : list(named)}` : ""}`,
  };
}

const missing = (code: Code, acknowledged: string[] = []): Check => ({
  key: code, code, title: BLOCKER[code].title, ...(acknowledged.includes(code)
    ? { state: "accepted" as const, detail: `${BLOCKER[code].detail}. You acknowledged this` }
    : { state: "fail" as const, detail: BLOCKER[code].detail }),
});
const unread = (facts: JobFacts) => unreadChecks(facts).map((p): Check => ({ key: `unread:${p}`, state: "none", title: UNREAD[p].title, detail: "Couldn't be loaded" }));
const ordered = (checks: Check[]) => [...checks].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));

/** On the road: is the pickup recorded well enough to compare the delivery with? */
export function pickupChecks(facts: JobFacts): Check[] {
  const { pickup, collectedAt, today, job, health } = facts;
  const codes = realBlockers(facts);
  const gaps = findMissingPhotos(job).filter((g) => g.stage === "pickup");
  return ordered([
    ...unread(facts),
    ...(pickup ? [{ key: "inspection", state: "pass" as const, title: "Pickup inspection", detail: `Submitted ${inWords(collectedAt!, today)}` }] : []),
    ...(codes.includes("missing_pickup_photos") || facts.notLoaded.includes("photos") ? [] : [{
      key: "photos", title: "Pickup photos", state: gaps.length ? "look" as const : "pass" as const,
      detail: `${health.photoSummary.pickupCount} saved${gaps.length ? `. Not taken: ${list(gaps.map((g) => g.label.toLowerCase()))}` : ""}`,
    }]),
    ...codes.map((c) => missing(c)),
  ]);
}

export function closingChecks(facts: JobFacts, marks: Mark[], acknowledged: string[] = []): Check[] {
  const { job, pickup, delivery } = facts;
  const codes = realBlockers(facts);
  const lost = (...parts: NotLoaded[]) => parts.some((p) => facts.notLoaded.includes(p));
  const failed = (code: Code) => missing(code, acknowledged);
  const signature = (code: Code, by: string | null | undefined): Check => {
    if (codes.includes(code)) return failed(code);
    const title = BLOCKER[code].title;
    return delivery ? { key: code, state: "pass", title, detail: by?.trim() ? `Signed by ${by.trim()}` : "Signed" } : { key: code, state: "none", title, detail: "There is no delivery inspection to go by" };
  };
  const read = compareMileage(pickup?.odometer, delivery?.odometer, routeMilesOf(job));
  const checks: Check[] = [
    ...unread(facts),
    // A check that rests on something that did not load is left out: the lines above already say so.
    ...(lost("delivery") ? [] : [
      signature("missing_customer_signature", delivery?.customer_name),
      signature("missing_driver_signature", delivery?.inspected_by_name ?? facts.driver),
      { key: "time", title: "Delivery time", ...deliveryTime(facts) },
    ]),
    ...(lost("pickup", "delivery", "damage") ? [] : [{ key: "condition", title: "Vehicle condition", ...condition(facts, marks) }]),
    ...(lost("photos") || codes.some((c) => /_photos$/.test(c)) ? [] : [photos(facts)]),
    ...(lost("pickup", "delivery") ? [] : [{ key: "mileage", title: "Mileage", state: read.tone === "ok" ? "pass" as const : read.tone, detail: read.note }]),
    ...codes.filter((c) => !/_signature$/.test(c)).map(failed),
  ];
  return ordered(checks);
}

/** "4 of 6 passed". Checks that could not be judged are left out of both numbers. */
export function checkCount(checks: Check[]): string {
  if (checks.some((c) => c.key.startsWith("unread:"))) return "Some couldn't be loaded";
  const judged = checks.filter((c) => c.state !== "none");
  return judged.length ? `${judged.filter((c) => c.state === "pass").length} of ${judged.length} passed` : "";
}

// ── Headline ─────────────────────────────────────────────────────────

/** What the office does next about a finished job. Null until it has been checked. */
export type Billing = "no-price" | "no-client" | "not-invoiced" | "their-invoice" | "invoiced" | null;

/** "today at 14:00", "by 16:00 tomorrow", "Tue 29 Dec, no time set". */
export function collectionWhen({ job, placed, today }: JobFacts): string | null {
  const day = dayLabel(job.job_date, today);
  if (!day) return null;
  const time = placed ? collectText(placed) : "";
  const old = parseClock(job.pickup_time_to ?? job.pickup_time_from); // the plan drops the time once its day has gone
  return `${inSentence(day)}${time ? ` ${time}` : old != null ? ` at ${clock(old)}` : ", no time set"}`;
}

function onTheRoad({ job, placed }: JobFacts): string {
  const city = job.delivery_city;
  const check = placed && againstPlan(placed);
  if (check?.tone === "danger" && placed?.deliverByMin != null) return `Running late. It was due in ${city} by ${clock(placed.deliverByMin)}.`;
  if (job.status === JOB_STATUS.DELIVERY_IN_PROGRESS) return `Delivering now in ${city}.`;
  if (placed?.expectedMin != null) return placed.overMin ? `On the road. ${duration(placed.overMin)} over its route time to ${city}.` : `On the road. Expected in ${city} around ${clock(placed.expectedMin)}.`;
  return `On the road to ${city}.`;
}

function review(facts: JobFacts, checks: Check[]): string {
  const lost = unreadText(unreadChecks(facts));
  if (lost) return `Not checked yet. ${lost}`;
  const fails = checks.filter((c) => c.state === "fail");
  const codes = fails.map((c) => c.code!);
  if (fails.length === 2 && codes.every((c) => /_signature$/.test(c))) return "Not ready to close. Both signatures are missing.";
  if (fails.length) return `Not ready to close. ${fails.length === 1 ? BLOCKER[codes[0]].missing : `${countWord(fails.length, true)} things are missing or wrong.`}`;
  const looks = checks.filter((c) => c.state === "look").length;
  const accepted = checks.filter((c) => c.state === "accepted").length;
  if (accepted) return `Ready to review. You acknowledged ${countWord(accepted)} missing item${accepted === 1 ? "" : "s"}.`;
  return looks ? `Ready to review. ${countWord(looks, true)} thing${looks === 1 ? " is" : "s are"} worth a look first.` : "Ready to review. Everything needed to close is on file.";
}

const NOT_PAID: Record<Exclude<Billing, "invoiced" | null>, string> = {
  "no-price": "It has no price yet.",
  "no-client": "It isn't linked to a client.",
  "not-invoiced": "It isn't on any invoice yet.",
  "their-invoice": "It is waiting for the client's own invoice.",
};

function closed(facts: JobFacts, billing: Billing): string {
  if (billing === "invoiced") return "Closed and invoiced.";
  if (billing) return `Closed. ${NOT_PAID[billing]}`;
  return facts.job.completed_at ? `Closed ${inWords(facts.job.completed_at, facts.today)}.` : "Closed.";
}

function stopped({ job }: JobFacts): string {
  const why = job.cancellation_reason?.trim();
  if (job.status === JOB_STATUS.ABORTED) return "Aborted. The collection did not go ahead.";
  return `${sentence(job.status)}.${why ? ` ${sentence(why).replace(/\.?$/, ".")}` : ""}`;
}

export function headline(facts: JobFacts, checks: Check[], billing: Billing): string {
  const { stage, job, placed, driver, today, now } = facts;
  const nowMin = dayMinutes(now.toISOString(), today) ?? 0;
  const at = collectionWhen(facts);
  const missed = !!placed && ((!!job.job_date && job.job_date.slice(0, 10) < today) || minutesPastCollection(placed, { today, nowMin }) > 0);
  switch (stage) {
    case "draft": return "Not ready to run. Some booking details are still needed.";
    case "unassigned": return `No driver yet. ${at ? `Collection ${missed ? "was" : "is"} due ${at}.` : "It has no collection date either."}`;
    case "planned": return !at ? "Booked in, with no collection date." : missed ? `Not collected yet. It was due ${at}.` : `Booked in. ${driver ?? "The driver"} collects ${at}.`;
    case "collecting": return `Collecting now in ${job.pickup_city}.`;
    case "road": return onTheRoad(facts);
    case "review": return review(facts, checks);
    case "closed": return closed(facts, billing);
    case "stopped": return stopped(facts);
  }
}

/** "Ford Transit for Example Rentals, Bristol to Cardiff, driven by Priya Shah" */
export function subline({ job, driver, stage }: JobFacts): string {
  const vehicle = [job.vehicle_make, job.vehicle_model].filter(Boolean).join(" ") || "Vehicle";
  const client = job.client_company?.trim() || job.client_name?.trim();
  const drives = isDelivered(stage) ? "driven by" : stage === "road" || stage === "collecting" ? "with" : "assigned to";
  return [`${vehicle}${client ? ` for ${client}` : ""}`, `${job.pickup_city} to ${job.delivery_city}`, driver ? `${drives} ${driver}` : ""].filter(Boolean).join(", ");
}

// ── Steps ────────────────────────────────────────────────────────────

export type StepState = "done" | "now" | "next" | "stopped";
export interface TimelineStep { key: string; label: string; when: string; state: StepState }

const POSITION = { draft: 0, unassigned: 0, planned: 1, collecting: 1, road: 2, review: 3, closed: 5 } as const;

export function timeline(facts: JobFacts): TimelineStep[] {
  const { job, stage, placed, driver, collectedAt, deliveredAt, notLoaded, today, now } = facts;
  const recorded = (iso: string | null, from: NotLoaded = "history") => (iso ? momentText(iso, today) : notLoaded.includes(from) ? "Time not loaded" : "Time not recorded");
  const log = (action: string) => [...job.activity_log].reverse().find((e) => e.action === action)?.created_at ?? null;
  const at = collectionWhen(facts);
  if (stage === "stopped") {
    return [
      ...(driver ? [{ key: "assigned", label: "Assigned", when: driver, state: "done" as const }] : []),
      ...(collectedAt ? [{ key: "collected", label: "Collected", when: recorded(collectedAt), state: "done" as const }] : []),
      ...(deliveredAt ? [{ key: "delivered", label: "Delivered", when: recorded(deliveredAt), state: "done" as const }] : []),
      { key: "stopped", label: sentence(job.status), when: recorded(log(`job_${job.status}`) ?? log("admin_status_change")), state: "stopped" },
    ];
  }
  const position = POSITION[stage];
  const state = (i: number): StepState => (i < position ? "done" : i === position ? "now" : "next");
  const due = placed?.deliverByMin != null ? `Due by ${clock(placed.deliverByMin)}` : null;
  const arriving = stage === "road" && placed?.expectedMin != null && !placed.overMin ? `Expected ${clock(placed.expectedMin)}` : null;
  const waitingSince = deliveredAt ?? job.updated_at;
  const waited = Math.max(0, Math.floor((now.getTime() - Date.parse(waitingSince)) / 60_000));
  return [
    { key: "assigned", label: position > 0 ? "Assigned" : "Driver", when: driver ?? (position > 0 ? "Driver not recorded" : "Nobody yet"), state: state(0) },
    { key: "collected", label: position > 1 ? "Collected" : "Collection", when: position > 1 ? recorded(collectedAt, "pickup") : stage === "collecting" ? "Happening now" : at ? sentence(at) : "No date set", state: state(1) },
    { key: "delivered", label: position > 2 ? "Delivered" : "Delivery", when: position > 2 ? recorded(deliveredAt, "delivery") : job.status === JOB_STATUS.DELIVERY_IN_PROGRESS ? "Happening now" : arriving ?? due ?? "No time agreed", state: state(2) },
    { key: "review", label: "POD review", when: stage === "review" ? `Waiting ${waited < 48 * 60 ? duration(waited) : age(waitingSince, now.getTime())}` : position > 3 ? (log("job_completed") ? "Approved" : notLoaded.includes("history") ? "Not loaded" : "Not recorded") : "Not yet", state: state(3) },
    { key: "closed", label: "Closed", when: position > 4 ? recorded(job.completed_at) : "Not yet", state: state(4) },
  ];
}

// ── History ──────────────────────────────────────────────────────────

const ACTIONS: Record<string, string> = {
  job_created: "Booked", job_completed: "Closed", job_reopened: "Reopened", job_aborted: "Aborted", job_deleted: "Deleted", admin_status_change: "Status changed",
  super_admin_status_override: "Status corrected", photo_added_by_admin: "Photo added by the office", damage_added_by_admin: "Damage added by the office", damage_removed_by_admin: "Damage removed by the office",
};
export function eventTitle(action: string): string {
  const text = action.replace(/_/g, " ").trim();
  return ACTIONS[action] ?? text.charAt(0).toUpperCase() + text.slice(1);
}
/** Notes a person wrote. The app's own records and its repeat of the status change say nothing extra. */
export function eventNote({ notes }: Pick<JobActivityLog, "notes">): string | null {
  const text = notes?.trim();
  return !text || /^[{[]/.test(text) || /^Admin changed status from /.test(text) ? null : text;
}

/** What was written down at pickup set beside what was written down at delivery. Pure; a blank is never read as zero or as "no change". */
import { CHECKLIST_FIELDS } from "@/lib/inspectionFields";
import { FUEL_PERCENT_TO_LABEL, type Inspection } from "@/lib/types";
import { dayMinutes, duration } from "../planTime";
import { momentText } from "../jobs/jobLines";
import type { JobFacts } from "./jobFacts";

export interface HandoverRow {
  key: string;
  label: string;
  pickup: string | null;
  delivery: string | null;
  note: string;
  /** "look" is worth a person's eye. It never stops the job closing. */
  tone: "ok" | "look" | "none";
}

const number = (n: number) => n.toLocaleString("en-GB");
const miles = (n: number) => `${number(n)} mile${n === 1 ? "" : "s"}`;

/** Over the route by both of these is worth asking about: a detour, not a wrong turn. */
const EXTRA_MILES = 10;
const EXTRA_SHARE = 0.25;

export function compareMileage(from: number | null | undefined, to: number | null | undefined, route: number | null): Pick<HandoverRow, "note" | "tone"> {
  if (from == null || to == null) return { note: from == null && to == null ? "Not recorded" : `Not recorded at ${from == null ? "pickup" : "delivery"}`, tone: "none" };
  const driven = to - from;
  if (driven < 0) return { note: `${miles(-driven)} lower at delivery`, tone: "look" };
  if (route == null || route <= 0) return { note: miles(driven), tone: "ok" };
  const extra = Math.abs(driven - route);
  return { note: `${miles(driven)}, route is ${number(Math.round(route))}`, tone: extra > EXTRA_MILES && extra > route * EXTRA_SHARE ? "look" : "ok" };
}

export const routeMilesOf = (job: JobFacts["job"]) => job.route_distance_miles ?? job.distance_miles ?? null;

const fuelText = (pct: number | null | undefined) => (pct == null ? null : FUEL_PERCENT_TO_LABEL[pct] ?? `${pct}%`);
const SHARES: Record<number, string> = { 25: "a quarter", 50: "half a tank", 75: "three quarters", 100: "a full tank" };
function fuelNote(from: number, to: number): string {
  if (from === to) return "Same";
  const by = Math.abs(to - from);
  return `${to < from ? "Down" : "Up"} ${SHARES[by] ?? `${by}%`}`;
}

const say = (value: unknown) => (value == null || String(value).trim() === "" ? null : String(value).trim());

function plain(key: string, label: string, a: string | null, b: string | null, bothIn: boolean): HandoverRow {
  const same = a != null && b != null && a.toLowerCase() === b.toLowerCase();
  if (!bothIn) return { key, label, pickup: a, delivery: b, note: "", tone: "none" };
  if (a == null || b == null) return { key, label, pickup: a, delivery: b, note: a == null && b == null ? "Not recorded" : `Not recorded at ${a == null ? "pickup" : "delivery"}`, tone: "none" };
  return { key, label, pickup: a, delivery: b, note: same ? "Same" : "Changed", tone: same ? "ok" : "look" };
}

/** The main readings, then the checklist: anything that changed first. `rest` matched or was left blank on one side. */
export function handoverRows({ job, pickup, delivery, collectedAt, deliveredAt, today }: JobFacts): { main: HandoverRow[]; rest: HandoverRow[] } {
  if (!pickup && !delivery) return { main: [], rest: [] };
  const both = !!pickup && !!delivery;
  const blank = { note: "", tone: "none" as const };
  const took = collectedAt && deliveredAt ? (dayMinutes(deliveredAt, today) ?? 0) - (dayMinutes(collectedAt, today) ?? 0) : null;
  const reading = (i: Inspection | null) => (i?.odometer == null ? null : number(i.odometer));
  const [f0, f1] = [pickup?.fuel_level_percent, delivery?.fuel_level_percent];
  const fuel = plain("fuel", "Fuel", fuelText(f0), fuelText(f1), both);
  const main: HandoverRow[] = [
    { key: "time", label: "Time", pickup: collectedAt && momentText(collectedAt, today), delivery: deliveredAt && momentText(deliveredAt, today), ...blank,
      ...(took == null ? {} : took >= 0 ? { note: `${duration(took)} on the road`, tone: "ok" as const } : { note: "Delivery was recorded first", tone: "look" as const }) },
    { key: "mileage", label: "Mileage", pickup: reading(pickup), delivery: reading(delivery), ...(both ? compareMileage(pickup.odometer, delivery.odometer, routeMilesOf(job)) : blank) },
    // Fuel goes down on any drive, so a change is stated and not flagged.
    f0 != null && f1 != null ? { ...fuel, note: fuelNote(f0, f1), tone: "ok" } : fuel,
    plain("number_of_keys", "Keys", say(pickup?.number_of_keys), say(delivery?.number_of_keys), both),
  ];
  const list = CHECKLIST_FIELDS.filter((f) => f.key !== "number_of_keys")
    .map((f) => plain(f.key, f.label.charAt(0) + f.label.slice(1).toLowerCase().replace(/\bmot\b/, "MOT").replace(/\bev\b/, "EV"), say(pickup?.[f.key]), say(delivery?.[f.key]), both))
    .filter((r) => r.pickup != null || r.delivery != null);
  return { main: [...main, ...list.filter((r) => r.tone === "look")], rest: list.filter((r) => r.tone !== "look") };
}

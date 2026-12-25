/**
 * The compliance alerts in plain words, one line for each driver, customer,
 * organisation or job they are about. Pure. The alerts themselves, and how
 * serious each one is, come from the shared alerts engine.
 */
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { CLIENT_DOC_SLOTS } from "@/features/onboarding/lib/clientDocuments";
import { DRIVER_DOC_SLOTS } from "@/features/onboarding/lib/driverSetUp";
import { ORG_DOCUMENT_SLOTS } from "@/features/onboarding/lib/orgDocuments";
import { countWord, plural } from "../planTime";

export type About = "driver" | "client" | "organisation" | "job" | "other";
export interface CheckItem { id: string; text: string; detail: string | null; tone: "danger" | "warning" | "muted"; to: string }
export interface CheckLine { id: string; about: About; name: string; items: CheckItem[]; to: string }

const DOC = new Map([...DRIVER_DOC_SLOTS, ...CLIENT_DOC_SLOTS, ...ORG_DOCUMENT_SLOTS].map((s) => [s.documentType, s.label]));
const docName = (type: string) => DOC.get(type) ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const inDays = (n: number) => (n <= 0 ? "ends today" : n === 1 ? "ends tomorrow" : `ends in ${n} days`);

const SAID: Record<string, string> = {
  "Missing licence expiry": "No end date for the driving licence",
  "Driving licence expired": "The driving licence has ended",
  "Right to work not captured": "Right to work isn't recorded",
  "Bank details not captured": "Bank details aren't marked as held",
};

/** What the alert is about, and whose it is. */
function subject(e: AttentionException): { about: About; key: string; name: string } {
  const route = e.actionRoute || "";
  const id = /^\/admin\/drivers\/([^/?#]+)/.exec(route)?.[1];
  const name = e.detail.split(" — ")[0].trim();
  if (id) return { about: "driver", key: `driver:${id}`, name: name || "A driver" };
  const client = /^\/control\/clients\/([^/?#]+)/.exec(route)?.[1];
  if (client) return { about: "client", key: client, name: "A customer" };
  const org = /^\/super-admin\/orgs\/([^/?#]+)/.exec(route)?.[1];
  if (org) return { about: "organisation", key: `org:${org}`, name: e.orgName ?? "Your organisation" };
  if (e.jobId) return { about: "job", key: `job:${e.jobId}`, name: /^(.+?)(?::| was )/.exec(e.detail)?.[1] ?? e.jobNumber ?? "A job" };
  return { about: "other", key: e.id, name: name || e.title };
}

function say(e: AttentionException): Pick<CheckItem, "text" | "detail"> {
  if (SAID[e.title]) return { text: SAID[e.title], detail: null };
  const licence = /^Licence expires in (-?\d+)d$/.exec(e.title);
  if (licence) return { text: `The driving licence ${inDays(Number(licence[1]))}`, detail: null };
  const ended = /^Expired: (.+)$/.exec(e.title);
  if (ended) return { text: `${docName(ended[1])} has ended`, detail: null };
  const ending = /^Expires in (-?\d+)d: (.+)$/.exec(e.title);
  if (ending) return { text: `${docName(ending[2])} ${inDays(Number(ending[1]))}`, detail: null };
  return { text: e.title, detail: e.detail };
}

const TONES = { critical: "danger", high: "danger", medium: "warning", low: "muted" } as const;
const ORDER = { danger: 0, warning: 1, muted: 2 } as const;

/** Most serious first. `clients` gives customers their names. */
export function checkLines(exceptions: AttentionException[], clients: ReadonlyMap<string, string> = new Map()): CheckLine[] {
  const lines = new Map<string, CheckLine>();
  for (const e of exceptions) {
    if (e.category !== "compliance") continue;
    const s = subject(e);
    const line = lines.get(s.key) ?? { id: s.key, about: s.about, name: s.about === "client" ? clients.get(s.key) ?? s.name : s.name, items: [], to: e.actionRoute };
    line.items.push({ id: e.id, ...say(e), tone: TONES[e.severity], to: /licence/i.test(e.title) && s.about === "driver" && !/^(Expired|Expires in)/.test(e.title) ? `${e.actionRoute}/complete#licence` : e.actionRoute });
    lines.set(s.key, line);
  }
  const out = [...lines.values()];
  for (const l of out) l.items.sort((a, b) => ORDER[a.tone] - ORDER[b.tone]);
  return out.sort((a, b) => ORDER[a.items[0].tone] - ORDER[b.items[0].tone] || b.items.length - a.items.length || a.name.localeCompare(b.name));
}

export const ABOUT: Record<About, string> = { driver: "Driver", client: "Customer", organisation: "Organisation", job: "Job", other: "Record" };

export function complianceHeadline(lines: CheckLine[] | null): string {
  if (!lines) return "Compliance";
  if (!lines.length) return "Every record and document is in date.";
  const urgent = lines.filter((l) => l.items[0].tone === "danger").length;
  if (urgent) return `${countWord(urgent, true)} ${urgent === 1 ? "record needs" : "records need"} putting right now.`;
  return `${countWord(lines.length, true)} ${lines.length === 1 ? "record has" : "records have"} something missing or ending soon.`;
}

/** "In the last 12 months, 54 of 63 finished jobs had both inspections." */
export function inspectionSentence(k: { completedCount: number; nonCompliantCount: number } | undefined, period: string): string {
  if (!k) return "";
  const when = period === "all" ? "So far" : `In the ${period}`;
  if (!k.completedCount) return `${when}, no jobs have finished.`;
  const good = k.completedCount - k.nonCompliantCount;
  return good === k.completedCount ? `${when}, every finished job had both inspections.` : `${when}, ${good} of ${plural(k.completedCount, "finished job")} had both inspections.`;
}

export const missingText = (r: { missing_pickup: boolean; missing_delivery: boolean }) =>
  r.missing_pickup && r.missing_delivery ? "Both inspections" : r.missing_pickup ? "The collection inspection" : "The delivery inspection";

/** "Scratch and dent on the front bumper". */
export function damageText(d: { area: string | null; item: string | null; damage_types: string[] | null }): { where: string; what: string } {
  const where = [d.area, d.item].filter(Boolean).join(", ");
  const kinds = (d.damage_types ?? []).filter(Boolean).map((t, i) => (i ? t.toLowerCase() : t));
  return { where: where || "Place not recorded", what: kinds.length ? kinds.join(", ") : "Kind not recorded" };
}

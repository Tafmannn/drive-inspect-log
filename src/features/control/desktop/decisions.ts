/**
 * Turns the day plan, the POD queue and the alert rules into a short list of
 * decisions, most urgent first, plus the two sentences at the top of the
 * Command Center. Pure: the alert rules themselves stay in the attention engine.
 */
import type { AttentionException, ExceptionSeverity } from "@/features/attention/types/exceptionTypes";
import { dayLabel } from "@/lib/collectionDate";
import { againstPlan, minutesPastCollection, nextAtRisk, OVERRUN_MINUTES, type DayPlan, type PlacedJob } from "./dayPlan";
import { alertWords } from "./platform/alerts";
import { clock, countWord, plural } from "./planTime";

export type DecisionTone = "danger" | "warning" | "info";

export interface DecisionItem {
  key: string;
  label: string;
  detail: string;
  href: string;
}

export interface Decision {
  id: string;
  kind: "assign" | "road" | "overdue" | "pods" | "alerts" | "stale";
  tone: DecisionTone;
  rank: number;
  title: string;
  detail: string;
  when: string;
  job?: PlacedJob;
  /** The driver's next collection that this move puts at risk. */
  nextJob?: PlacedJob;
  items?: DecisionItem[];
}

export interface PodRow {
  id: string;
  external_job_number: string | null;
  vehicle_reg: string;
  updated_at: string;
  resolvedDriverName: string | null;
}

const HOME = "/control";
/** Where Back goes. The Command Center itself needs no escaping; a page with its own filters does. */
const back = (from: string) => `from=${from === HOME ? from : encodeURIComponent(from)}`;
const FROM = back(HOME);
export const jobHref = (id: string, from = HOME) => `/jobs/${id}?${back(from)}`;
export const jobEditHref = (id: string, from = HOME) => `/jobs/${id}/edit?${back(from)}`;
export const routeText = (job: PlacedJob) => `${job.pickupCity} to ${job.deliveryCity}`;

/** How long after an agreed collection time an unstarted job is worth raising. */
const MISSED_MINUTES = 30;

export const isPast = (job: PlacedJob, today: string) => !!job.jobDate && job.jobDate.slice(0, 10) < today;

function assignDecision(job: PlacedJob, plan: DayPlan): Decision {
  const past = isPast(job, plan.today) || minutesPastCollection(job, plan) > 0;
  const future = !!job.jobDate && job.jobDate.slice(0, 10) > plan.today;
  return {
    id: `assign:${job.id}`, kind: "assign", tone: past ? "danger" : future ? "info" : "warning",
    rank: past ? 0 : future ? 50 : 10,
    title: `${job.reg} has no driver`, detail: routeText(job),
    when: minutesPastCollection(job, plan) ? `Due ${clock(job.collectByMin ?? 0)}`
      : [dayLabel(job.jobDate, plan.today) ?? "No date", job.collectByMin != null ? clock(job.collectByMin) : ""].filter(Boolean).join(" "), job,
  };
}

function roadDecision(job: PlacedJob, plan: DayPlan): Decision | null {
  const check = againstPlan(job);
  const next = nextAtRisk(job, plan) ?? undefined;
  const late = check.tone === "danger";
  if (!late && !next && job.overMin < OVERRUN_MINUTES) return null;
  return {
    id: `road:${job.id}`, kind: "road", tone: late || next ? "danger" : "warning", rank: late || next ? 5 : 15,
    title: late ? `${job.reg} is running late` : `${job.reg} is taking longer than its route`,
    detail: `${job.driverName ?? "No driver"}, ${routeText(job)}`, when: check.text.replace(" route time", ""), job, nextJob: next,
  };
}

/** Past its day, or well past today's agreed time. A driver who has arrived may still be a few minutes from starting. */
const isOverdue = (job: PlacedJob, plan: DayPlan) =>
  job.stage === "planned" && (isPast(job, plan.today) || minutesPastCollection(job, plan) >= MISSED_MINUTES);

function overdueDecision(job: PlacedJob, plan: DayPlan): Decision {
  return {
    id: `overdue:${job.id}`, kind: "overdue", tone: "warning", rank: 12,
    title: `${job.reg} has not been collected`, detail: `${job.driverName ?? "No driver"}, ${routeText(job)}`,
    when: `Due ${isPast(job, plan.today) ? (dayLabel(job.jobDate, plan.today) ?? "").replace(/^(Yesterday)$/, "yesterday") : clock(job.collectByMin ?? 0)}`, job,
  };
}

/** What needs a person about one job, or null when it is on track. */
export function jobDecision(job: PlacedJob, plan: DayPlan): Decision | null {
  if (job.stage === "unassigned") return assignDecision(job, plan);
  if (job.stage === "road") return roadDecision(job, plan);
  return isOverdue(job, plan) ? overdueDecision(job, plan) : null;
}

const TONE: Record<ExceptionSeverity, DecisionTone> = { critical: "danger", high: "danger", medium: "warning", low: "info" };
const RANK: Record<ExceptionSeverity, number> = { critical: 2, high: 20, medium: 40, low: 60 };

/** Titles for several alerts of one kind. Anything not listed keeps the rule's own title with a count. */
const GROUP_TITLES: Record<string, (n: number) => string> = {
  "Bank details not captured": (n) => `${n} drivers have no bank details`,
  "Missing licence expiry": (n) => `${n} drivers have no licence expiry date`,
  "Right to work not captured": (n) => `${n} drivers have no right to work record`,
  "Driving licence expired": (n) => `${n} driving licences have expired`,
  "Licence expires": (n) => `${n} driving licences expire soon`,
  Expired: (n) => `${n} documents have expired`,
  Expires: (n) => `${n} documents expire soon`,
  "Completed job has no price": (n) => `${n} completed jobs have no price`,
  "Completed job not linked to a client": (n) => `${n} completed jobs are not linked to a client`,
  "Completed job not invoiced": (n) => `${n} completed jobs are not invoiced`,
  "Missing driver signature": (n) => `${n} jobs have no driver signature`,
  "Missing customer signature": (n) => `${n} jobs have no customer signature`,
  "Repeated upload failures": (n) => `Photos keep failing to upload on ${n} jobs`,
  "Waiting for the client's own invoice": (n) => `${n} jobs are waiting for the client's own invoice`,
};

/** "Expires in 12d: insurance" and "Expires in 3d: V5C" are the same kind of problem. */
export function alertKind(title: string): string {
  return title.replace(/:.*$/, "").replace(/\s+in\s+\d+d$/, "").replace(/^\d+\s+/, "").trim();
}

export function withFrom(route: string, from = HOME): string {
  if (!route.startsWith("/jobs/") || route.includes("from=")) return route;
  return `${route}${route.includes("?") ? "&" : "?"}${back(from)}`;
}

function alertDecisions(exceptions: AttentionException[]): Decision[] {
  const groups = new Map<string, AttentionException[]>();
  for (const e of exceptions) {
    const key = `${e.category}:${alertKind(e.title)}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups].map(([key, list]) => {
    const worst = list.reduce((a, b) => (RANK[b.severity] < RANK[a.severity] ? b : a), list[0]);
    const kind = alertKind(worst.title);
    const many = list.length > 1;
    // Records and documents: the rule's title can hold a stored code, so say it in plain words, and whose it is.
    const record = worst.category === "compliance";
    const [who, about] = worst.jobNumber ? [] : worst.detail.split(" — ");
    return {
      id: `alerts:${key}`, kind: "alerts" as const, tone: TONE[worst.severity], rank: RANK[worst.severity],
      title: many ? GROUP_TITLES[kind]?.(list.length) ?? `${worst.title} (${list.length})` : record ? alertWords(worst).title : worst.title,
      detail: many ? "" : worst.jobNumber ?? (record && about ? who : ""), when: "",
      items: list.map((e) => {
        // Alerts about a person read "Name — what is missing".
        const [name, rest] = e.jobNumber ? [] : e.detail.split(" — ");
        return { key: e.id, label: e.jobNumber ?? (rest ? name : e.actionLabel), detail: rest ? (e.category === "compliance" ? alertWords(e).title : capital(rest)) : e.detail, href: withFrom(e.actionRoute) };
      }),
    };
  });
}

function podDecision(pods: PodRow[], total: number, nowMs: number): Decision {
  const oldest = Math.min(...pods.map((p) => Date.parse(p.updated_at)).filter(Number.isFinite), nowMs);
  const days = Math.floor((nowMs - oldest) / 86_400_000);
  return {
    id: "pods", kind: "pods", tone: days >= 1 ? "warning" : "info", rank: days >= 1 ? 25 : 45,
    title: total === 1 ? "One POD is waiting for review" : `${countWord(total, true)} PODs are waiting for review`,
    detail: `Needed before the ${total === 1 ? "job" : "jobs"} can be invoiced`, when: days >= 1 ? `${plural(days, "day")} old` : "",
    items: pods.map((p) => ({
      key: p.id, label: p.vehicle_reg, detail: p.resolvedDriverName ?? "No driver", href: `/jobs/${p.id}/pod?${FROM}`,
    })),
  };
}

export interface DecisionInput {
  plan: DayPlan;
  pods: PodRow[];
  podTotal: number;
  exceptions: AttentionException[];
  /** Jobs with no update for over a day, by the app's own stale rule. */
  staleIds: ReadonlySet<string>;
  nowMs: number;
}

export function buildDecisions({ plan, pods, podTotal, exceptions, staleIds, nowMs }: DecisionInput): Decision[] {
  const road = plan.jobs.map((j) => (j.stage === "road" ? roadDecision(j, plan) : null)).filter((d): d is Decision => !!d);
  // A collection that a late driver is about to miss is already part of that driver's decision.
  const explained = new Set(road.map((d) => d.nextJob?.id));
  const overdue = plan.jobs.filter((j) => isOverdue(j, plan) && !explained.has(j.id)).map((j) => overdueDecision(j, plan));
  const tomorrow = new Date(Date.parse(`${plan.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const toAssign = [
    ...plan.jobs.filter((j) => j.stage === "unassigned"),
    ...plan.upcoming.filter((j) => j.stage === "unassigned" && (j.jobDate ?? "").slice(0, 10) <= tomorrow),
  ].map((j) => assignDecision(j, plan));
  const covered = new Set([...road, ...overdue, ...toAssign].map((d) => d.job?.id));
  const stale = plan.jobs.filter((j) => staleIds.has(j.id) && !covered.has(j.id));
  // The timing alerts say the same thing as a decision already listed for that job, or as the POD line.
  const alerts = exceptions.filter((e) => !(e.category === "timing" && (covered.has(e.jobId) || (podTotal > 0 && e.id.endsWith(":pod-delayed")))));
  const out: Decision[] = [...road, ...overdue, ...toAssign, ...alertDecisions(alerts)];
  if (podTotal > 0) out.push(podDecision(pods, podTotal, nowMs));
  if (stale.length) {
    out.push({
      id: "stale", kind: "stale", tone: "warning", rank: 30, when: "",
      title: stale.length === 1 ? `${stale[0].reg} has had no update for a day` : `${stale.length} jobs have had no update for a day`,
      detail: stale.length === 1 ? routeText(stale[0]) : "",
      items: stale.map((j) => ({ key: j.id, label: j.reg, detail: `${j.driverName ?? "No driver"}, ${routeText(j)}`, href: jobHref(j.id) })),
    });
  }
  // Same urgency: earliest collection first, and jobs with no time after those with one.
  const start = (d: Decision) => d.job?.startMin ?? Number.MAX_SAFE_INTEGER;
  return out.sort((a, b) => a.rank - b.rank || start(a) - start(b) || a.title.localeCompare(b.title));
}

const joinWords = (parts: string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const verb = (n: number, one: string, many: string) => `${countWord(n)} ${n === 1 ? one : many}`;

/** Two plain sentences about the day, from counts that are on the page. */
export function briefing(plan: DayPlan, podTotal: number | null, overdueInvoices: number | null): { headline: string; detail: string } {
  const c = plan.counts;
  const parts: string[] = [];
  if (c.road) parts.push(verb(c.road, "is on the road", "are on the road"));
  const assigned = c.toCollect - c.unassigned;
  if (assigned) parts.push(verb(assigned, "is still to collect", "are still to collect"));
  if (c.unassigned) parts.push(verb(c.unassigned, "needs a driver", "need a driver"));
  if (c.delivered) parts.push(verb(c.delivered, "is delivered", "are delivered"));
  const headline = c.moves
    ? `${countWord(c.moves, true)} ${c.moves === 1 ? "move" : "moves"} today. ${c.moves === 1 ? parts[0].replace(/^one/, "It") : c.delivered === c.moves ? "All delivered" : capital(joinWords(parts))}.`
    : "No moves today.";
  const next = plan.upcoming[0];
  const later = plan.upcoming.length
    ? `${capital(countWord(plan.upcoming.length))} ${plan.upcoming.length === 1 ? "move is" : "moves are"} booked ahead, ${plan.upcoming.length === 1 ? "for" : "the next"} ${(dayLabel(next.jobDate, plan.today) ?? "").replace("Tomorrow", "tomorrow")}.`
    : "";
  const money: string[] = [];
  if (podTotal) money.push(verb(podTotal, "POD is waiting for review", "PODs are waiting for review"));
  if (overdueInvoices) money.push(verb(overdueInvoices, "completed job is overdue for invoicing", "completed jobs are overdue for invoicing"));
  const detail = [later, money.length ? `${capital(joinWords(money))}.` : ""].filter(Boolean).join(" ");
  return { headline, detail };
}

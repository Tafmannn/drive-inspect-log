/**
 * Answers short plain-English questions from the plan already on screen:
 * "unassigned after 2pm", "who is free", "late", "Sam", "to Leeds". Pure, and it
 * only answers what it understands: anything else returns null and the normal
 * page and job search carries on.
 */
import { againstPlan, type DayPlan, type PlacedJob } from "./dayPlan";
import { clock, parseClock, plural } from "./planTime";
import { dayLabel } from "@/lib/collectionDate";

export interface PlanAnswer {
  title: string;
  /** Said when some jobs could not be checked, for example because they have no time. */
  note: string;
  jobs: PlacedJob[];
  drivers: { id: string; name: string; note: string }[];
}

const answer = (title: string, jobs: PlacedJob[], note = ""): PlanAnswer => ({ title, jobs, note, drivers: [] });
const wants = (text: string, words: RegExp) => words.test(text);

function timeFilter(text: string): { keep: (min: number) => boolean; words: string } | null {
  const m = /\b(after|before|from|by)\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\b/.exec(text);
  const at = m ? parseClock(/[:.]|am|pm/.test(m[2]) ? m[2] : `${m[2]}:00`) : null;
  if (!m || at == null) return null;
  const later = m[1] === "after" || m[1] === "from";
  return { keep: (min) => (later ? min >= at : min <= at), words: `${later ? "after" : "before"} ${clock(at)}` };
}

function pickJobs(text: string, plan: DayPlan): { jobs: PlacedJob[]; words: string } | null {
  const all = [...plan.jobs, ...plan.upcoming];
  if (wants(text, /\b(unassigned|no driver|needs? a driver|without a driver)\b/)) return { jobs: all.filter((j) => j.stage === "unassigned"), words: "with no driver" };
  if (wants(text, /\b(late|behind|overdue|delayed)\b/)) {
    return { jobs: plan.jobs.filter((j) => j.stage === "road" && ["danger", "warning"].includes(againstPlan(j).tone)), words: "late or well over route time" };
  }
  if (wants(text, /\b(on the road|in transit|moving|out now)\b/)) return { jobs: plan.jobs.filter((j) => j.stage === "road" || j.stage === "collecting"), words: "on the road" };
  if (wants(text, /\b(delivered|finished|done)\b/)) return { jobs: plan.jobs.filter((j) => j.stage === "delivered"), words: "delivered today" };
  if (wants(text, /\btomorrow\b/)) return { jobs: plan.upcoming.filter((j) => dayLabel(j.jobDate, plan.today) === "Tomorrow"), words: "for tomorrow" };
  if (wants(text, /\b(to collect|collections?|not collected)\b/)) return { jobs: plan.jobs.filter((j) => j.stage === "planned" || j.stage === "unassigned"), words: "still to collect" };
  if (wants(text, /^\s*(today|jobs today|today's jobs)\s*$/)) return { jobs: plan.jobs, words: "today" };
  const place = /\b(to|from)\s+([a-z][a-z\s'-]{2,})$/.exec(text);
  if (place) {
    const city = place[2].trim();
    const key = place[1] === "to" ? "deliveryCity" : "pickupCity";
    const jobs = all.filter((j) => j[key].toLowerCase().includes(city));
    if (jobs.length) return { jobs, words: `${place[1]} ${jobs[0][key]}` };
  }
  return null;
}

function driverAnswer(text: string, plan: DayPlan): PlanAnswer | null {
  const people = plan.lanes.filter((l) => l.driver);
  if (wants(text, /\b(free|available|who can)\b/)) {
    const free = people.filter((l) => !l.driver?.blockedReason && ![...l.timed, ...l.untimed].some((j) => j.stage !== "delivered"));
    return {
      title: free.length ? `${plural(free.length, "driver")} with nothing left to do today` : "Every driver has work today",
      note: "", jobs: [], drivers: free.map((l) => ({ id: l.id, name: l.name, note: l.note })),
    };
  }
  const named = people.filter((l) => text.length >= 3 && l.name.toLowerCase().split(/\s+/).some((part) => part === text || l.name.toLowerCase() === text));
  if (named.length !== 1) return null;
  const jobs = [...plan.jobs, ...plan.upcoming].filter((j) => j.driverId === named[0].id);
  return answer(jobs.length ? `${named[0].name}: ${plural(jobs.length, "move")}` : `${named[0].name} has no moves booked`, jobs, named[0].note);
}

export function askPlan(query: string, plan: DayPlan): PlanAnswer | null {
  const text = query.toLowerCase().replace(/[?!]/g, "").replace(/\s+/g, " ").trim();
  if (text.length < 3) return null;
  const picked = pickJobs(text, plan);
  if (!picked) return driverAnswer(text, plan);
  const time = timeFilter(text);
  if (!time) return answer(picked.jobs.length ? `${plural(picked.jobs.length, "move")} ${picked.words}` : `No moves ${picked.words}`, picked.jobs);
  const untimed = picked.jobs.filter((j) => j.startMin == null).length;
  const jobs = picked.jobs.filter((j) => j.startMin != null && time.keep(j.startMin));
  return answer(
    `${jobs.length ? plural(jobs.length, "move") : "No moves"} ${picked.words} ${time.words}`, jobs,
    untimed ? `${plural(untimed, "more has", "more have")} no collection time set.` : "",
  );
}

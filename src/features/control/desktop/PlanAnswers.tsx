/** Answers from today's plan, shown first in the desktop search. */
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { dayLabel } from "@/lib/collectionDate";
import { askPlan } from "./askPlan";
import type { DayPlan, PlacedJob } from "./dayPlan";
import { jobHref, routeText } from "./decisions";
import { clock } from "./planTime";
import { useDayPlan } from "./useDayPlan";

const EXAMPLES = ["Unassigned", "Who is free", "On the road", "Late", "Tomorrow"];
const MAX_ROWS = 8;

function when(job: PlacedJob, plan: DayPlan): string {
  if (job.stage === "delivered") return job.endMin != null ? `Delivered ${clock(job.endMin)}` : "Delivered";
  if (job.stage === "road") return job.expectedMin != null && !job.overMin ? `Due about ${clock(job.expectedMin)}` : "On the road";
  if (job.stage === "collecting") return "Collecting now";
  const day = dayLabel(job.jobDate, plan.today) ?? "No date";
  return job.startMin != null ? `${day} ${clock(job.startMin)}` : day;
}

export function PlanAnswers({ query, go }: { query: string; go: (path: string) => void }) {
  const { plan } = useDayPlan();
  if (!plan) return null;
  const answer = query ? askPlan(query, plan) : null;
  if (!answer) {
    if (query) return null;
    return <p className="px-3 pb-1 pt-3 text-xs text-muted-foreground">You can ask: {EXAMPLES.join(", ")}, a driver's name, or “to Leeds”.</p>;
  }
  const extra = answer.jobs.length - MAX_ROWS;
  // Each row's value holds the question, so the list keeps it whatever was typed.
  return (
    <CommandGroup heading={answer.title} forceMount data-plan-answer="">
      {answer.jobs.slice(0, MAX_ROWS).map((job) => (
        <CommandItem key={job.id} value={`${query} ${job.id}`} onSelect={() => go(jobHref(job.id))}>
          <span className="w-20 shrink-0 font-semibold tabular-nums">{job.reg}</span>
          <span className="min-w-0 flex-1 truncate">{routeText(job)}</span>
          <span className="ml-3 shrink-0 text-xs text-muted-foreground">{job.driverName ? `${job.driverName}, ` : ""}{when(job, plan)}</span>
        </CommandItem>
      ))}
      {answer.drivers.map((driver) => (
        <CommandItem key={driver.id} value={`${query} ${driver.id}`} onSelect={() => go("/control/drivers")}>
          <span className="min-w-0 flex-1 truncate font-semibold">{driver.name}</span>
          <span className="ml-3 shrink-0 text-xs text-muted-foreground">{driver.note}</span>
        </CommandItem>
      ))}
      {(answer.note || extra > 0) && (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{[extra > 0 ? `Showing ${MAX_ROWS} of ${answer.jobs.length}.` : "", answer.note].filter(Boolean).join(" ")}</p>
      )}
    </CommandGroup>
  );
}

/** Under the plan: moves on the road, what is booked ahead, and the latest finished jobs. */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ListLoadError } from "@/components/ListLoadError";
import { UKPlate } from "@/components/UKPlate";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import type { DispatchBoardRow } from "../hooks/useAdminControlData";
import { againstPlan, type DayPlan, type PlacedJob, type PlanCheck } from "./dayPlan";
import { jobHref, routeText } from "./decisions";
import { clock } from "./planTime";

type Tab = "road" | "ahead" | "done";
const ROWS = 8;
const CHECK: Record<PlanCheck["tone"], string> = {
  danger: "font-semibold text-destructive", warning: "font-semibold text-warning", success: "font-semibold text-success", neutral: "text-muted-foreground",
};
const TH = "px-3 py-2 text-left text-xs font-medium text-muted-foreground first:pl-4 last:pr-4";
const TD = "px-3 py-2.5 align-middle first:pl-4 last:pr-4";

function Row({ id, reg, children }: { id: string; reg: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <tr className="cursor-pointer border-t transition-colors hover:bg-muted/50" onClick={() => navigate(jobHref(id))}>
      <td className={cn(TD, "w-[148px]")}>
        <Link to={jobHref(id)} onClick={(e) => e.stopPropagation()} className="block w-fit rounded-md" aria-label={`Open ${reg}`}><UKPlate reg={reg} size="table" /></Link>
      </td>
      {children}
    </tr>
  );
}

function Journey({ job }: { job: PlacedJob }) {
  const tone = againstPlan(job).tone;
  return (
    <span className="grid grid-cols-[minmax(0,1fr)_minmax(32px,72px)_minmax(0,1fr)] items-center gap-2.5">
      <span className="truncate" title={job.pickupCity}>{job.pickupCity}</span>
      <span className="h-1 overflow-hidden rounded-full bg-border">
        {job.progress != null && <span className={cn("block h-full rounded-full", tone === "danger" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-primary")} style={{ width: `${Math.round(job.progress * 100)}%` }} />}
      </span>
      <span className="truncate" title={job.deliveryCity}>{job.deliveryCity}</span>
    </span>
  );
}

function Table({ heads, children }: { heads: [label: string, width?: string][]; children: React.ReactNode }) {
  return (
    <table className="w-full table-fixed text-[13px] leading-[18px]">
      <thead><tr>{heads.map(([label, width]) => <th key={label} scope="col" className={cn(TH, width)}>{label}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="border-t px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
const finishedOn = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function WorkTable({ plan, done, doneLoading, onRetryDone }: { plan: DayPlan; done: DispatchBoardRow[] | undefined; doneLoading: boolean; onRetryDone: () => void }) {
  const road = plan.jobs.filter((j) => j.stage === "road" || j.stage === "collecting")
    .sort((a, b) => (a.expectedMin ?? 1e6) - (b.expectedMin ?? 1e6));
  const ahead = plan.upcoming;
  const [picked, setPicked] = useState<Tab | null>(null);
  // Opens on whatever has something in it, until the person chooses.
  const tab: Tab = picked ?? (road.length ? "road" : ahead.length ? "ahead" : "done");
  const tabs: [Tab, string, number | null][] = [["road", "On the road", road.length], ["ahead", "Booked ahead", ahead.length], ["done", "Recently finished", null]];
  const seeAll = tab === "done" ? "/control/jobs?view=completed" : "/control/jobs?view=active";
  return (
    <section aria-label="Moves" className="overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
      <header className="flex min-h-[50px] items-center gap-1 px-1.5 py-2">
        {tabs.map(([key, label, count]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setPicked(key)}
            className={cn("rounded-md px-2.5 py-1.5 text-[13px] font-semibold leading-[18px] transition-colors", tab === key ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            {label}{count != null && <span className="ml-1.5 tabular-nums">{count}</span>}
          </button>
        ))}
        <Link to={seeAll} className="ml-auto rounded-md px-2.5 py-1.5 text-[13px] font-semibold leading-[18px] text-primary hover:underline">See all jobs</Link>
      </header>
      {tab === "road" && (road.length ? (
        <Table heads={[["Vehicle", "w-[148px]"], ["Driver", "w-[17%]"], ["Journey"], ["Expected", "w-[12%]"], ["Against plan", "w-[21%]"]]}>
          {road.slice(0, ROWS).map((job) => {
            const check = againstPlan(job);
            return (
              <Row key={job.id} id={job.id} reg={job.reg}>
                <td className={cn(TD, "truncate")}>{job.driverName ?? "No driver"}</td>
                <td className={TD}><Journey job={job} /></td>
                <td className={cn(TD, "tabular-nums")}>{job.expectedMin != null ? <span className="font-semibold">{clock(job.expectedMin)}</span> : <span className="text-muted-foreground">Not known</span>}</td>
                <td className={cn(TD, CHECK[check.tone])}>{check.text.replace("over route time", "over route")}</td>
              </Row>
            );
          })}
        </Table>
      ) : <Empty>Nothing is on the road right now.</Empty>)}
      {tab === "ahead" && (ahead.length ? (
        <Table heads={[["Vehicle", "w-[148px]"], ["Collection", "w-[20%]"], ["Route"], ["Driver", "w-[22%]"]]}>
          {ahead.slice(0, ROWS).map((job) => (
            <Row key={job.id} id={job.id} reg={job.reg}>
              <td className={cn(TD, "tabular-nums")}>{dayLabel(job.jobDate, plan.today)}{job.startMin != null && ` ${clock(job.startMin)}`}</td>
              <td className={cn(TD, "truncate")} title={routeText(job)}>{routeText(job)}</td>
              <td className={cn(TD, "truncate", !job.driverName && "font-semibold text-warning")}>{job.driverName ?? "No driver yet"}</td>
            </Row>
          ))}
        </Table>
      ) : <Empty>Nothing is booked for a later day.</Empty>)}
      {tab === "done" && (doneLoading ? <div className="space-y-2 border-t p-4"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div> : !done ? <div className="border-t"><ListLoadError noun="finished jobs" onRetry={onRetryDone} /></div> : done.length ? (
        <Table heads={[["Vehicle", "w-[148px]"], ["Driver", "w-[22%]"], ["Route"], ["Last updated", "w-[20%]"]]}>
          {done.slice(0, ROWS).map((job) => (
            <Row key={job.id} id={job.id} reg={job.vehicle_reg}>
              <td className={cn(TD, "truncate")}>{job.resolvedDriverName ?? "No driver"}</td>
              <td className={cn(TD, "truncate")}>{job.pickup_city} to {job.delivery_city}</td>
              <td className={cn(TD, "tabular-nums text-muted-foreground")}>{finishedOn.format(new Date(job.updated_at))}</td>
            </Row>
          ))}
        </Table>
      ) : <Empty>No finished jobs yet.</Empty>)}
    </section>
  );
}

/**
 * Today's plan: one line per driver across the day. A move sits on the clock
 * only when a real time is recorded; the rest wait in "No time set".
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { Axis, DayPlan, Lane, PlacedJob } from "./dayPlan";
import { UNASSIGNED_LANE } from "./dayPlan";
import { jobHref, routeText } from "./decisions";
import { buttonName, type DriverFit } from "./driverFit";
import type { DriverFits } from "./useDriverFits";
import { clock, duration } from "./planTime";

const BAR = 38;
const GAP = 8;
/** Free drivers shown before "Show more". */
const FREE_SHOWN = 6;

interface BoardProps {
  plan: DayPlan;
  /** The unassigned move being looked at, when it belongs to today. */
  target: PlacedJob | null;
  fits: DriverFits;
  onPick: (job: PlacedJob) => void;
  /** Jobs that open their decision beside the board instead of the job page. */
  hasDecision: (job: PlacedJob) => boolean;
  onAssign: (fit: DriverFit) => void;
  assigning: boolean;
}

const outward = (postcode: string) => postcode.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
const pct = (min: number, axis: Axis) => (100 * (min - axis.startMin)) / (axis.endMin - axis.startMin);
const clamp = (min: number, axis: Axis) => Math.min(axis.endMin, Math.max(axis.startMin, min));
const STAGE_TEXT: Record<PlacedJob["stage"], string> = {
  unassigned: "No driver", planned: "Planned", collecting: "Collecting now", road: "On the road", delivered: "Delivered",
};

function describe(job: PlacedJob): string {
  const parts = [job.reg, routeText(job), STAGE_TEXT[job.stage]];
  if (job.stage === "road" && job.startMin != null) parts.push(`collected ${clock(job.startMin)}`);
  if (job.stage === "road" && job.expectedMin != null) parts.push(job.overMin ? `${duration(job.overMin)} over route time` : `expected about ${clock(job.expectedMin)}`);
  if (job.stage === "delivered" && job.endMin != null) parts.push(clock(job.endMin));
  if ((job.stage === "planned" || job.stage === "unassigned") && job.startMin != null) parts.push(`collects ${clock(job.startMin)}`);
  return parts.join(", ");
}

type Opening = Pick<BoardProps, "onPick" | "hasDecision"> & { job: PlacedJob; selected: boolean };

/** A move on the board: opens its decision when there is one, otherwise the job. */
function JobShape({ job, selected, onPick, hasDecision, className, style, children }: Opening & {
  className?: string; style?: React.CSSProperties; children: React.ReactNode;
}) {
  const shared = {
    className: cn("group block text-left", selected && "rounded-[9px] outline outline-2 outline-offset-2 outline-foreground", className),
    style, title: describe(job), "aria-label": describe(job),
  };
  return hasDecision(job)
    ? <button type="button" aria-pressed={selected} onClick={() => onPick(job)} {...shared}>{children}</button>
    : <Link to={jobHref(job.id)} {...shared}>{children}</Link>;
}

function BarText({ job }: { job: PlacedJob }) {
  return (
    <span className="block min-w-0 overflow-hidden whitespace-nowrap px-2 text-xs">
      <span className="block font-semibold leading-[15px]">{job.reg}</span>
      <span className="cc-bar__route block leading-[14px] opacity-90">{outward(job.pickupPostcode)} to {outward(job.deliveryPostcode)}</span>
    </span>
  );
}

function TimedBar({ job, axis, ...rest }: Opening & { job: PlacedJob & { row: number }; axis: Axis }) {
  const start = clamp(job.startMin ?? 0, axis);
  const end = clamp(job.endMin ?? start, axis);
  const over = job.stage === "road" && job.expectedMin != null ? Math.max(0, end - clamp(job.expectedMin, axis)) : 0;
  const left = pct(start, axis);
  return (
    <JobShape
      job={job} {...rest} className="absolute"
      // Never narrower than its registration, and never pushed off the right edge.
      style={{ left: `min(${left}%, calc(100% - 84px))`, width: `max(${pct(end, axis) - left}%, 84px)`, top: job.row * (BAR + GAP), height: BAR }}
    >
      <span className="cc-bar flex h-full overflow-hidden rounded-l-[7px] transition-[filter] group-hover:brightness-95">
        <span className="cc-tone flex min-w-[72px] items-center" data-stage={job.stage} style={{ flexGrow: Math.max(1, end - start - over), flexBasis: 0 }}><BarText job={job} /></span>
        {over > 0 && (
          <span className="cc-tone flex items-center overflow-hidden whitespace-nowrap pl-2 text-xs font-semibold" data-stage="over" style={{ flexGrow: over, flexBasis: 0 }}>
            {over / (axis.endMin - axis.startMin) >= 0.09 ? duration(job.overMin) : ""}
          </span>
        )}
      </span>
    </JobShape>
  );
}

function AssignGhost({ fit, plan, target, onAssign, assigning, className, style }: {
  fit: DriverFit; plan: DayPlan; target: PlacedJob; onAssign: (f: DriverFit) => void; assigning: boolean; className?: string; style?: React.CSSProperties;
}) {
  return (
    <button
      type="button" disabled={assigning} onClick={() => onAssign(fit)} style={style}
      title={`Give ${target.reg} to ${fit.driver.name}`}
      className={cn("truncate rounded-[7px] border border-dashed border-primary bg-card px-1 text-xs font-semibold text-primary transition-colors hover:bg-primary-soft disabled:opacity-60", className)}
    >
      Assign {buttonName(fit.driver, plan.drivers)}
    </button>
  );
}

const initials = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

function LaneRow({ lane, fit, isBest, untimedColumn, ...p }: BoardProps & { lane: Lane; fit: DriverFit | undefined; isBest: boolean; untimedColumn: boolean }) {
  const open = lane.id === UNASSIGNED_LANE;
  const { plan, target } = p;
  const ghostTimed = isBest && !!target && target.startMin != null;
  const ghostRow = ghostTimed && lane.timed.some((j) => (j.startMin ?? 0) < (target.endMin ?? 0) && (j.endMin ?? 0) > (target.startMin ?? 0)) ? lane.rows : 0;
  const rows = Math.max(lane.rows, ghostTimed ? ghostRow + 1 : 1);
  const shape = (job: PlacedJob) => ({ onPick: p.onPick, hasDecision: p.hasDecision, selected: target?.id === job.id });
  const note = open ? lane.note : fit ? (isBest ? `Best fit, ${fit.short.replace(" away", "")}` : fit.short) : lane.note;
  return (
    <li className={cn("cc-lane relative border-b last:border-b-0", open && "bg-warning-soft/60")}>
      <div className="flex min-w-0 items-center gap-2.5 py-2.5 pl-4 pr-2">
        <span aria-hidden className={cn("flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          open ? "bg-warning-soft text-warning ring-1 ring-warning-border" : isBest ? "bg-primary text-primary-foreground" : "bg-primary-soft text-primary")}>
          {open ? "?" : initials(lane.name)}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold leading-[18px] text-foreground">{lane.name}</span>
          <span className={cn("block truncate text-xs", open ? "font-semibold text-warning" : isBest ? "font-semibold text-primary" : "text-muted-foreground")} title={note}>{note}</span>
        </span>
      </div>
      <div className={cn("min-w-0 space-y-1.5 py-2.5", untimedColumn ? "pr-3" : "overflow-hidden")}>
        {lane.untimed.map((job) => (
          <JobShape key={job.id} job={job} {...shape(job)} className="w-full">
            <span className="cc-bar cc-tone flex items-center rounded-l-[7px] transition-[filter] group-hover:brightness-95" data-stage={job.stage} style={{ height: BAR }}><BarText job={job} /></span>
          </JobShape>
        ))}
        {isBest && target && target.startMin == null && (
          <AssignGhost fit={fit!} {...p} target={target} className="block w-full" style={{ height: BAR }} />
        )}
      </div>
      <div className="relative my-2.5" style={{ minHeight: rows * BAR + (rows - 1) * GAP }}>
        {lane.timed.map((job) => <TimedBar key={job.id} job={job} axis={plan.axis} {...shape(job)} />)}
        {ghostTimed && (
          <AssignGhost
            fit={fit!} {...p} target={target} className="absolute"
            style={{ left: `min(${pct(clamp(target.startMin!, plan.axis), plan.axis)}%, calc(100% - 84px))`, width: `max(${pct(clamp(target.endMin!, plan.axis), plan.axis) - pct(clamp(target.startMin!, plan.axis), plan.axis)}%, 84px)`, top: ghostRow * (BAR + GAP), height: BAR }}
          />
        )}
      </div>
    </li>
  );
}

function Hours({ axis, nowMin }: { axis: Axis; nowMin: number }) {
  return (
    <div className="relative h-8">
      {axis.ticks.map((tick, i) => {
        // The clock label replaces any hour it would sit on.
        const hidden = Math.abs(tick - nowMin) < 0.07 * (axis.endMin - axis.startMin) || (axis.ticks.length > 9 && i % 2 === 1);
        const last = tick === axis.endMin;
        return hidden ? null : (
          <span key={tick} className={cn("absolute top-1/2 -translate-y-1/2 text-xs tabular-nums text-muted-foreground", last && "-translate-x-full pr-1")} style={{ left: `${pct(tick, axis)}%` }}>
            {clock(tick).slice(0, 5)}
          </span>
        );
      })}
      <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md bg-foreground px-1.5 py-0.5 text-xs font-semibold tabular-nums text-background" style={{ left: `clamp(20px, ${pct(nowMin, axis)}%, calc(100% - 20px))` }}>
        {clock(nowMin).slice(0, 5)}
      </span>
    </div>
  );
}

const LEGEND: [string, string][] = [["road", "On the road"], ["planned", "Planned"], ["delivered", "Delivered"], ["over", "Over route time"]];

export function PlanBoard(props: BoardProps) {
  const { plan, target, fits } = props;
  const [showAll, setShowAll] = useState(false);
  const untimed = plan.lanes.some((l) => l.untimed.length > 0);
  const fitByDriver = new Map(target ? fits.ranked.map((f) => [f.driver.id, f]) : []);
  const bestId = target ? fits.best?.driver.id : undefined;
  let free = 0;
  const lanes = plan.lanes.filter((lane) => {
    if (lane.timed.length || lane.untimed.length || lane.id === bestId || showAll) return true;
    free += 1;
    return free <= FREE_SHOWN;
  });
  const hidden = plan.lanes.length - lanes.length;
  const { axis } = plan;
  return (
    <section aria-labelledby="plan-title" className="cc-board overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]" data-untimed={untimed}>
      <header className="flex min-h-[50px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
        <h2 id="plan-title" className="mr-auto text-[15px] font-semibold leading-[22px] tracking-[-0.01em]">Today's plan</h2>
        {LEGEND.map(([stage, label]) => (
          <span key={stage} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="cc-tone h-3 w-3 rounded-[3px]" data-stage={stage} />{label}
          </span>
        ))}
      </header>
      <div className="relative border-t">
        <div className="cc-lane border-b">
          <span />
          <span className="self-center truncate text-xs text-muted-foreground">{untimed ? "No time set" : ""}</span>
          <Hours axis={axis} nowMin={plan.nowMin} />
        </div>
        <div className="relative">
          <div aria-hidden className="cc-hours pointer-events-none absolute inset-y-0 right-0">
            {axis.ticks.map((t) => <span key={t} className="absolute inset-y-0 w-px bg-border/70" style={{ left: `${pct(t, axis)}%` }} />)}
            {target?.startMin != null && target.endMin != null && (
              <span className="absolute inset-y-0 bg-primary/5" style={{ left: `${pct(clamp(target.startMin, axis), axis)}%`, width: `${pct(clamp(target.endMin, axis), axis) - pct(clamp(target.startMin, axis), axis)}%` }} />
            )}
            <span className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${pct(plan.nowMin, axis)}%` }} />
          </div>
          <ul className="relative">
            {lanes.map((lane) => (
              <LaneRow key={lane.id} {...props} lane={lane} untimedColumn={untimed} fit={fitByDriver.get(lane.id)} isBest={!!bestId && lane.id === bestId} />
            ))}
          </ul>
          {!lanes.length && <p className="px-4 py-10 text-center text-sm text-muted-foreground">No drivers or moves to show yet.</p>}
        </div>
        {(hidden > 0 || showAll) && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="w-full border-t px-4 py-2.5 text-left text-[13px] font-semibold leading-[18px] text-primary hover:bg-muted/60">
            {showAll ? "Show fewer drivers" : `Show ${hidden} more free ${hidden === 1 ? "driver" : "drivers"}`}
          </button>
        )}
      </div>
    </section>
  );
}

import { EtaAlerts } from "../components/EtaAlerts";
import { EtaUpdate } from "./EtaUpdate";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Expand, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ListLoadError } from "@/components/ListLoadError";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { useDayPlan } from "../desktop/useDayPlan";
import { buildDecisions, jobHref, type Decision, type PodRow } from "../desktop/decisions";
import { clock } from "../desktop/planTime";
import type { DayPlan, PlacedJob } from "../desktop/dayPlan";

const stages = { unassigned: "Unassigned", planned: "Planned", collecting: "Collecting", road: "On road", delivered: "Delivered" };
const action = "flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-primary bg-primary/10 motion-safe:transition-colors active:bg-primary/20";
const time = (stamp: number) => new Date(stamp).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

type Inputs = Readonly<{
  exceptions: AttentionException[];
  pods: PodRow[];
  podTotal: number;
  incomplete: boolean;
  refresh: () => void;
  assign: (job: PlacedJob) => void;
}>;

function DecisionRow({ item, onAssign }: Readonly<{ item: Decision; onAssign?: Inputs["assign"] }>) {
  const job = item.job;
  return (
    <details className="border-b last:border-0">
      <summary className="min-h-12 cursor-pointer py-3 text-sm font-semibold">
        <span className={item.tone === "danger" ? "text-destructive" : ""}>{item.title}</span>
        {item.when && <span className="ml-2 text-xs font-medium text-muted-foreground">{item.when}</span>}
      </summary>
      <div className="space-y-2 pb-3 text-sm">
        {item.detail && <p>{item.detail}</p>}
        {job && <Link className={action} to={jobHref(job.id)}>{job.ref} · {job.reg} · Open job</Link>}
        {item.nextJob && <Link className={action} to={jobHref(item.nextJob.id)}>Next collection · {item.nextJob.ref}</Link>}
        {job && item.kind === "assign" && onAssign && <Button className="min-h-11 w-full" onClick={() => onAssign(job)}>Review assignment</Button>}
        {item.items?.map(i => <Link className={action} key={i.key} to={i.href}>{i.label} · {i.detail}</Link>)}
        {item.kind === "pods" && <Link className={action} to="/control/pod-review">All PODs</Link>}
      </div>
    </details>
  );
}

export function PlanLanes({ plan, refresh, disabled }: Readonly<{ plan: DayPlan; refresh: () => void; disabled: boolean }>) {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("all");
  const needle = query.toLowerCase().replace(/\s/g, "");
  const groups = useMemo(() => plan.lanes.map(lane => ({
    ...lane,
    moves: [...lane.timed, ...lane.untimed].filter(job =>
      (stage === "all" || job.stage === stage) && (!needle ||
        [lane.name, job.ref, job.reg, job.pickupCity, job.pickupPostcode, job.deliveryCity, job.deliveryPostcode]
          .some(field => field?.toLowerCase().replace(/\s/g, "").includes(needle)))),
  })).filter(group => group.moves.length), [plan, stage, needle]);
  return (
    <div className="min-w-0 space-y-3">
      <div className="sticky top-0 z-10 flex gap-2 bg-card pb-2">
        <input aria-label="Search plan" type="search" placeholder="Find move" className="min-h-11 min-w-0 flex-1 rounded-xl border bg-background px-3 text-base" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Stage" className="min-h-11 max-w-[46%] rounded-xl border bg-background px-2 text-base" value={stage} onChange={e => setStage(e.target.value)}>
          <option value="all">All stages</option>
          {Object.entries(stages).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      {!groups.length && <output>{plan.jobs.length ? "No moves match these filters." : "No moves scheduled for today."}</output>}
      {groups.map(group => <section key={group.id} className="rounded-xl border">
        <h4 className="rounded-t-xl bg-muted px-3 py-2 text-sm font-semibold">{group.name} · {group.moves.length}</h4>
        {group.moves.map(job => <div key={job.id}><Link className="block border-t p-3 motion-safe:transition-colors active:bg-primary/10" to={jobHref(job.id)}>
          <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold">
            <span>{job.startMin == null ? "Time unset" : clock(job.startMin)}</span>
            <span className={job.stage === "delivered" ? "text-success" : "text-primary"}>{stages[job.stage]}</span>
          </div>
          <div className="my-1 text-sm font-semibold">{job.pickupCity || job.pickupPostcode} → {job.deliveryCity || job.deliveryPostcode}</div>
          <div className="text-xs text-muted-foreground">{job.ref} · {job.reg}</div>
          {job.stage === "road" && job.expectedMin != null && <p className="mt-1 text-xs">Route estimate {clock(job.expectedMin)}</p>}
        </Link>
        <EtaUpdate key={[job.updatedAt, job.report?.event_id, plan.today].join(":")} plan={plan} job={job} refresh={refresh} disabled={disabled} />
        </div>)}
      </section>)}
    </div>
  );
}

export function MobilePlan({ exceptions, pods, podTotal, incomplete, refresh, assign }: Inputs) {
  const heading = useRef<HTMLHeadingElement>(null);
  const day = useDayPlan();
  const { plan, now, staleIds } = day;
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const retry = () => { void day.refetch(); refresh(); };
  const decisions = useMemo(() => plan ? buildDecisions({ plan, pods, podTotal, exceptions, staleIds, nowMs: now.getTime() }) : [],
    [plan, pods, podTotal, exceptions, staleIds, now]);
  if (!plan) return day.isError || day.failing ? <ListLoadError noun="today’s plan" onRetry={retry} /> :
    <Skeleton className="h-28 rounded-2xl motion-reduce:animate-none" role="status" aria-label="Loading today’s plan" />;
  const stale = day.isError || now.getTime() - day.updatedAt > 120000;
  let warning = "";
  if (stale) warning = "Plan may be out of date. Refresh before assigning.";
  else if (incomplete || day.driversFailed || !day.driversChecked) warning = "Some checks are pending or unavailable. Decisions may be incomplete.";
  const summary = plan.counts.moves + " moves · " + plan.counts.road + " on road · " + plan.counts.unassigned + " unassigned";
  const updated = "Updated " + time(day.updatedAt) + " UK";
  const refreshButton = <Button variant="ghost" size="icon" className="h-11 w-11" aria-label="Refresh plan and decisions" disabled={day.isFetching} onClick={retry}>
    <RefreshCw className={day.isFetching ? "h-4 w-4 motion-safe:animate-spin" : "h-4 w-4"} />
  </Button>;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <section className="rounded-2xl border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div><h2 className="font-semibold">Today’s plan</h2><p className="text-xs text-muted-foreground">{updated}</p></div>
          {refreshButton}
        </div>
        <p className="my-3 text-sm tabular-nums">{summary}</p>
        {warning && <output className="mb-2 block text-sm text-warning">{warning}</output>}
        {decisions[0] && <p className="mb-3 text-sm font-medium">{decisions[0].title}</p>}
        <DialogTrigger asChild><Button className="min-h-12 w-full gap-2"><Expand className="h-4 w-4" />Planning board · {decisions.length} decisions</Button></DialogTrigger>
      </section>
      <DialogContent
        onOpenAutoFocus={event => {
          event.preventDefault();
          heading.current?.focus();
        }}
        className="flex h-dvh max-h-dvh w-full max-w-none flex-col gap-2 overflow-hidden rounded-none border-0 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:rounded-none motion-reduce:!animate-none [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center [&>button]:right-[max(1rem,env(safe-area-inset-right))] [&>button]:top-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex shrink-0 items-center justify-between gap-2 pr-12">
          <div><DialogTitle className="outline-none" tabIndex={-1} ref={heading}>Planning board</DialogTitle>
            <DialogDescription className="text-xs">{updated} · {plan.counts.moves} moves</DialogDescription></div>
          {refreshButton}
        </div>
        {warning && <output className="text-sm text-warning">{warning}</output>}
        <div className="grid min-h-0 flex-1 content-start gap-4 sm:content-stretch overflow-y-auto break-words sm:grid-cols-2 sm:overflow-hidden">
          <section className="min-w-0 sm:order-last sm:overflow-y-auto">
            <div>
              <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
                className="flex min-h-11 w-full items-center justify-between rounded-xl bg-muted px-3 text-sm font-semibold sm:hidden">
                Decisions ({decisions.length}) <span className="text-primary">{expanded ? "Hide" : "Show"}</span>
              </button>
              <h3 className="sticky top-0 z-10 hidden min-h-11 items-center rounded-xl bg-muted px-3 text-sm font-semibold sm:flex">Decisions ({decisions.length})</h3>
            <EtaAlerts plan={plan} />
              <div className={expanded ? "block" : "hidden sm:block"}>
              {!decisions.length && !warning && <p className="py-3 text-sm">No decisions pending.</p>}
              {decisions.map(item => <DecisionRow key={item.id} item={item} onAssign={warning ? undefined : job => { setOpen(false); assign(job); }} />)}
              </div>
            </div>
          </section>
          <div className="min-w-0 sm:overflow-y-auto"><PlanLanes plan={plan} refresh={retry} disabled={!!warning || day.isFetching} /></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

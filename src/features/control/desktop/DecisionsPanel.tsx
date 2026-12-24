/**
 * What needs a person today, most urgent first. Each one shows the facts, a
 * suggestion where the app has grounds for one, and why. Nothing happens until
 * a button is pressed.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Minus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import type { DayPlan, PlacedJob } from "./dayPlan";
import { againstPlan, collectText, minutesPastCollection } from "./dayPlan";
import { isPast, jobEditHref, jobHref, type Decision } from "./decisions";
import { buttonName, findRunPair, fitReason, type DriverFit } from "./driverFit";
import type { DriverFits } from "./useDriverFits";
import { clock, countWord, duration, parseClock, plural } from "./planTime";

const SHOWN = 5;
const DOT = { danger: "bg-destructive", warning: "bg-warning", info: "bg-info" } as const;

export interface PanelActions {
  assign: (jobs: PlacedJob[], fit: DriverFit) => void;
  assigning: boolean;
  chooseDriver: (job: PlacedJob) => void;
  showAlerts: (decision: Decision | "all" | "handled") => void;
}

type FactTone = "ok" | "alert" | "none";

function Fact({ tone, children }: { tone: FactTone; children: ReactNode }) {
  const Icon = tone === "ok" ? Check : tone === "alert" ? TriangleAlert : Minus;
  return (
    <li className="flex gap-2">
      <Icon aria-hidden strokeWidth={2.25} className={cn("mt-px h-4 w-4 shrink-0", tone === "ok" ? "text-success" : tone === "alert" ? "text-destructive" : "text-muted-foreground")} />
      <span>{children}</span>
    </li>
  );
}
const Facts = ({ children }: { children: ReactNode }) => <ul className="space-y-1.5 text-[13px] leading-[18px] text-foreground/85">{children}</ul>;

/** The chevron from the Axentra mark: the app's own suggestion. */
function Suggestion({ title, reason, children }: { title: string; reason?: string; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-[10px] bg-primary-soft p-3.5">
      <div className="flex gap-2.5">
        <svg aria-hidden viewBox="0 0 20 20" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary"><path fill="currentColor" d="M2 2h9.5L19 10l-7.5 8H2l3.2-3.6h4.5L13.8 10 9.7 5.6H5.2z" /></svg>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Suggested</p>
          <p className="text-sm font-semibold leading-[19px]">{title}</p>
          {reason && <p className="mt-1 text-xs text-foreground/80">{reason}</p>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

const small = "h-[34px] min-h-0 max-w-full rounded-lg px-3 text-[13px] font-semibold";
const quiet = `${small} hover:bg-muted hover:text-foreground`;

function AssignBody({ job, plan, fits, actions }: { job: PlacedJob; plan: DayPlan; fits: DriverFits; actions: PanelActions }) {
  const { best, ranked, loading, mapsOff, driversFailed } = fits;
  const missed = isPast(job, plan.today) || minutesPastCollection(job, plan) > 0;
  // The plan drops the time once its day has gone, but the job still has it.
  const oldTime = parseClock(job.collectTo ?? job.collectFrom);
  const time = collectText(job) || (oldTime != null ? `at ${clock(oldTime)}` : "");
  const pair = findRunPair(job, plan);
  const others = ranked.filter((f) => f !== best);
  const label = dayLabel(job.jobDate, plan.today);
  const day = label && /^(Today|Tomorrow|Yesterday)$/.test(label) ? label.toLowerCase() : label;
  const choose = <Button variant="outline" size="sm" className={quiet} onClick={() => actions.chooseDriver(job)}>{best ? "Choose someone else" : "Choose a driver"}</Button>;
  return (
    <>
      <Facts>
        <Fact tone={missed ? "alert" : time && day ? "ok" : "none"}>
          {day ? `${missed ? "Was due" : "Collects"} ${day}${time ? ` ${time}` : ", no time set"}` : "No collection date set"}
          {(missed || !time || !day) && <>. <Link to={jobEditHref(job.id)} className="font-semibold text-primary hover:underline">{!day ? "Add a date" : missed ? "Change it" : "Add a time"}</Link></>}
        </Fact>
        {job.routeMinutes != null || job.routeMiles != null
          ? <Fact tone="ok">{[job.routeMiles != null ? plural(Math.round(job.routeMiles), "mile") : "", job.routeMinutes != null ? `about ${duration(job.routeMinutes)} on the road` : ""].filter(Boolean).join(", ")}</Fact>
          : <Fact tone="none">Route length not known</Fact>}
        {pair && <Fact tone="ok">{pair.second.reg} starts in {pair.district}, where {pair.first.reg} ends. One driver could do both.</Fact>}
        {best?.overDailyLimit && <Fact tone="alert">Further than {best.driver.name}'s usual daily limit</Fact>}
        {!!best?.otherUntimed && <Fact tone="none">{best.driver.name} has {plural(best.otherUntimed, "other collection")} that day with no time set</Fact>}
      </Facts>
      {loading ? <Skeleton className="h-[104px] w-full rounded-[10px]" /> : best ? (
        <Suggestion title={`Give ${job.reg} to ${best.driver.name}`} reason={fitReason(best, job)}>
          <Button size="sm" className={small} disabled={actions.assigning} onClick={() => actions.assign([job], best)}><span className="truncate">Assign {buttonName(best.driver, plan.drivers)}</span></Button>
          {/* Only from the first leg: the distance shown is to this job's collection. */}
          {pair?.first === job && <Button variant="outline" size="sm" className={quiet} disabled={actions.assigning} onClick={() => actions.assign([pair.first, pair.second], best)}>Assign both</Button>}
          {choose}
        </Suggestion>
      ) : (
        <div className="space-y-2.5">
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            {driversFailed ? "Driver records couldn't be loaded, so there is no suggestion."
              : mapsOff ? "Distances are switched off in settings, so there is no suggestion."
              : ranked.some((f) => f.verdict === "fits" || f.verdict === "unchecked") ? "No driver has a known distance to this collection, so there is no suggestion."
              : ranked.some((f) => f.verdict === "late") ? `Nobody who is free would get there ${collectText(job).replace(/^at /, "for ")}.`
              : "No driver is free and cleared for this one."}
          </p>
          {choose}
        </div>
      )}
      {!loading && others.length > 0 && (
        <details className="group text-[13px] leading-[18px]">
          <summary className="cursor-pointer list-none font-semibold text-primary [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">{best ? "Why not another driver?" : "See every driver"}</span><span className="hidden group-open:inline">Hide other drivers</span>
          </summary>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            {others.slice(0, 12).map((f) => (
              <div key={f.driver.id} className="contents"><dt className="font-semibold">{f.driver.name}</dt><dd className="text-muted-foreground">{f.short}{f.overDailyLimit ? ", over their daily limit" : ""}</dd></div>
            ))}
          </dl>
        </details>
      )}
      {best && !loading && <p className="text-xs text-muted-foreground">Assigning sends {best.driver.name} the usual new job notification.</p>}
    </>
  );
}

function RoadBody({ decision, plan }: { decision: Decision; plan: DayPlan }) {
  const job = decision.job!;
  const phone = plan.drivers.find((d) => d.id === job.driverId)?.phone;
  const check = againstPlan(job);
  return (
    <>
      <Facts>
        {job.startMin != null && <Fact tone="ok">Collected at {clock(job.startMin)}{job.routeMinutes != null ? `, on a route of about ${duration(job.routeMinutes)}` : ""}</Fact>}
        <Fact tone={check.tone === "danger" ? "alert" : "none"}>{check.text}{job.deliverByMin != null ? `, due by ${clock(job.deliverByMin)}` : ""}</Fact>
        {decision.nextJob && <Fact tone="alert">{job.driverName} is due to collect {decision.nextJob.reg} {collectText(decision.nextJob)}</Fact>}
        {job.deliverByMin == null && <Fact tone="none">No delivery time was agreed, so this may only be a break or a wait</Fact>}
      </Facts>
      <Suggestion title={`Ask ${job.driverName ?? "the driver"} for an update`} reason={phone ? `Phone ${phone}` : "No phone number on file"}>
        {phone && <Button asChild size="sm" className={small}><a href={`tel:${phone.replace(/\s/g, "")}`}>Call</a></Button>}
        <Button asChild variant={phone ? "outline" : "default"} size="sm" className={phone ? quiet : small}><Link to={jobHref(job.id)}>Open job</Link></Button>
      </Suggestion>
    </>
  );
}

function ListBody({ decision, actions }: { decision: Decision; actions: PanelActions }) {
  const items = decision.items ?? [];
  const single = items.length === 1 ? items[0] : null;
  const review = decision.kind === "pods" ? { to: "/control/pod-review", label: "Review PODs" } : decision.kind === "stale" ? { to: "/control/jobs?view=stale", label: "See these jobs" } : null;
  return (
    <>
      {single && decision.kind !== "pods" ? (
        <p className="text-[13px] leading-[18px] text-foreground/85">{single.detail}</p>
      ) : (
        <ul className="-mx-2">
          {items.slice(0, SHOWN).map((item) => (
            <li key={item.key}>
              <Link to={item.href} className="block rounded-lg px-2 py-1.5 text-[13px] leading-[18px] hover:bg-muted">
                <span className="font-semibold text-primary">{item.label}</span>
                <span className="block text-xs text-muted-foreground">{item.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {review && <Button asChild size="sm" className={small}><Link to={review.to}>{review.label}</Link></Button>}
        {decision.kind === "alerts" && single && <Button asChild size="sm" className={small}><Link to={single.href}>Open</Link></Button>}
        {decision.kind === "alerts" && (
          <Button variant="outline" size="sm" className={quiet} onClick={() => actions.showAlerts(decision)}>
            {single ? "Mark as handled" : items.length > SHOWN ? `See all ${items.length}` : "Mark as handled"}
          </Button>
        )}
      </div>
    </>
  );
}

function OverdueBody({ decision, plan, actions }: { decision: Decision; plan: DayPlan; actions: PanelActions }) {
  const job = decision.job!;
  const past = isPast(job, plan.today);
  return (
    <>
      <Facts>
        <Fact tone="alert">{past ? "The collection day has passed" : `It was due ${collectText(job)}`} and the collection has not been started</Fact>
        <Fact tone="none">If it is going ahead later, <Link to={jobEditHref(job.id)} className="font-semibold text-primary hover:underline">change the collection {past ? "date" : "time"}</Link></Fact>
      </Facts>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" className={small}><Link to={jobHref(job.id)}>Open job</Link></Button>
        <Button variant="outline" size="sm" className={quiet} onClick={() => actions.chooseDriver(job)}>Change driver</Button>
      </div>
    </>
  );
}

function DecisionBody({ decision, plan, fits, actions }: { decision: Decision; plan: DayPlan; fits: DriverFits; actions: PanelActions }) {
  if (decision.kind === "assign" && decision.job) return <AssignBody job={decision.job} plan={plan} fits={fits} actions={actions} />;
  if (decision.kind === "road") return <RoadBody decision={decision} plan={plan} />;
  if (decision.kind === "overdue") return <OverdueBody decision={decision} plan={plan} actions={actions} />;
  return <ListBody decision={decision} actions={actions} />;
}

interface PanelProps {
  decisions: Decision[];
  openId: string | null;
  onOpen: (id: string | null) => void;
  plan: DayPlan | null;
  fits: DriverFits;
  actions: PanelActions;
  loading: boolean;
  /** Set when alerts or PODs could not be read: the list may be missing items. */
  alertsFailed: boolean;
  onRetryAlerts: () => void;
  handledCount: number;
  alertCount: number;
}

export function DecisionsPanel(p: PanelProps) {
  const n = p.decisions.length;
  // Without a plan nothing has been checked, so it must never read as all clear.
  const unknown = !p.loading && !p.plan;
  const heading = p.loading ? "Checking today" : unknown ? "Decisions" : n ? `${countWord(n, true)} ${n === 1 ? "decision" : "decisions"} for you` : p.alertsFailed ? "Decisions" : "All clear";
  return (
    <section aria-labelledby="decisions-title" className="flex min-h-full flex-col">
      <header className="flex min-h-[60px] items-center justify-between gap-3 border-b px-5">
        <h2 id="decisions-title" className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{heading}</h2>
        {n > 1 && <span className="hidden shrink-0 text-xs text-muted-foreground min-[1380px]:block">Most urgent first</span>}
      </header>
      {p.alertsFailed && (
        <div role="alert" className="border-b bg-warning-soft px-5 py-3 text-[13px] leading-[18px]">
          Some checks couldn't be loaded, so something may be missing here.{" "}
          <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={p.onRetryAlerts}>Try again</button>
        </div>
      )}
      {p.loading ? (
        <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : unknown ? (
        <p className="px-5 py-8 text-sm text-muted-foreground">Decisions will show here once today's plan loads.</p>
      ) : n === 0 ? (
        !p.alertsFailed && <p className="px-5 py-8 text-sm text-muted-foreground">Every move has a driver, nothing is running over and no alerts are open.</p>
      ) : (
        <ul>
          {p.decisions.map((d) => {
            const open = d.id === p.openId;
            return (
              <li key={d.id} className={cn("border-b", open && "bg-background/60")}>
                <h3>
                  <button type="button" aria-expanded={open} onClick={() => p.onOpen(open ? null : d.id)} className="flex w-full gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/60">
                    <span aria-hidden className={cn("mt-[7px] h-2 w-2 shrink-0 rounded-full", DOT[d.tone])} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-5">{d.title}</span>
                      {d.detail && <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">{d.detail}</span>}
                    </span>
                    {d.when && <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{d.when}</span>}
                  </button>
                </h3>
                {open && p.plan && <div className="space-y-3.5 pb-4 pl-10 pr-5"><DecisionBody decision={d} plan={p.plan} fits={p.fits} actions={p.actions} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="mt-auto space-y-2 px-5 py-4 text-xs text-muted-foreground">
        <p>Suggestions use today's jobs, routes and driver records. Nothing changes until you approve it.</p>
        <p className="flex gap-4">
          {p.alertCount > 0 && <button type="button" className="font-semibold text-primary hover:underline" onClick={() => p.actions.showAlerts("all")}>All alerts ({p.alertCount})</button>}
          {p.handledCount > 0 && <button type="button" className="font-semibold text-primary hover:underline" onClick={() => p.actions.showAlerts("handled")}>Handled alerts ({p.handledCount})</button>}
        </p>
      </footer>
    </section>
  );
}

/**
 * The facts and suggestion for one job that needs a person: no driver, running
 * late, or not collected. Shared by the Command Center and the Jobs page, so
 * both give the same advice. Nothing happens until a button is pressed.
 *
 * `from` is where Back returns to from the job.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Minus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import { againstPlan, collectText, minutesPastCollection, type DayPlan, type PlacedJob } from "./dayPlan";
import { isPast, jobEditHref, jobHref, type Decision } from "./decisions";
import { buttonName, findRunPair, fitReason, type DriverFit } from "./driverFit";
import type { DriverFits } from "./useDriverFits";
import { clock, duration, parseClock, plural } from "./planTime";

export interface AssignActions {
  assign: (jobs: PlacedJob[], fit: DriverFit) => void;
  assigning: boolean;
  chooseDriver: (job: PlacedJob) => void;
}

export type FactTone = "ok" | "alert" | "none";

export function Fact({ tone, children }: { tone: FactTone; children: ReactNode }) {
  const Icon = tone === "ok" ? Check : tone === "alert" ? TriangleAlert : Minus;
  return (
    <li className="flex gap-2">
      <Icon aria-hidden strokeWidth={2.25} className={cn("mt-px h-4 w-4 shrink-0", tone === "ok" ? "text-success" : tone === "alert" ? "text-destructive" : "text-muted-foreground")} />
      <span>{children}</span>
    </li>
  );
}
export const Facts = ({ children }: { children: ReactNode }) => <ul className="space-y-1.5 text-[13px] leading-[18px] text-foreground/85">{children}</ul>;

/** The chevron from the Axentra mark: the app's own suggestion. */
export function Suggestion({ title, reason, children }: { title: string; reason?: string; children?: ReactNode }) {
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
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export const small = "h-[34px] min-h-0 max-w-full rounded-md px-3 text-[13px] font-semibold";
export const quiet = `${small} hover:bg-muted hover:text-foreground`;

export function AssignBody({ job, plan, fits, actions, from }: { job: PlacedJob; plan: DayPlan; fits: DriverFits; actions: AssignActions; from?: string }) {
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
          {(missed || !time || !day) && <>. <Link to={jobEditHref(job.id, from)} className="font-semibold text-primary hover:underline">{!day ? "Add a date" : missed ? "Change it" : "Add a time"}</Link></>}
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

/** `here`: already on the job's own page, so there is nothing to open. */
export function RoadBody({ decision, plan, from, here }: { decision: Decision; plan: DayPlan; from?: string; here?: boolean }) {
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
        {!here && <Button asChild variant={phone ? "outline" : "default"} size="sm" className={phone ? quiet : small}><Link to={jobHref(job.id, from)}>Open job</Link></Button>}
      </Suggestion>
    </>
  );
}

export function OverdueBody({ decision, plan, actions, from, here }: { decision: Decision; plan: DayPlan; actions: AssignActions; from?: string; here?: boolean }) {
  const job = decision.job!;
  const past = isPast(job, plan.today);
  return (
    <>
      <Facts>
        <Fact tone="alert">{past ? "The collection day has passed" : `It was due ${collectText(job)}`} and the collection has not been started</Fact>
        <Fact tone="none">If it is going ahead later, <Link to={jobEditHref(job.id, from)} className="font-semibold text-primary hover:underline">change the collection {past ? "date" : "time"}</Link></Fact>
      </Facts>
      <div className="flex flex-wrap gap-2">
        {!here && <Button asChild size="sm" className={small}><Link to={jobHref(job.id, from)}>Open job</Link></Button>}
        <Button variant="outline" size="sm" className={quiet} onClick={() => actions.chooseDriver(job)}>Change driver</Button>
      </div>
    </>
  );
}

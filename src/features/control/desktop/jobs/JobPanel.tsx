/**
 * The selected job at the side of the list: what needs doing and the buttons
 * to do it, when it is collected and delivered, and its price beside the guide.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UKPlate } from "@/components/UKPlate";
import { isActive } from "@/features/jobs/selectors";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import { canAddExpense, canReviewPod } from "../../pages/jobs/jobsUtils";
import { againstPlan, collectText, stageOf, type DayPlan } from "../dayPlan";
import { jobEditHref, jobHref, withFrom } from "../decisions";
import { AssignBody, Fact, Facts, OverdueBody, quiet, RoadBody, small, Suggestion, type AssignActions } from "../JobAdvice";
import { clock, plural } from "../planTime";
import type { DriverFits } from "../useDriverFits";
import { age, billingStep, liveAlerts, momentText, type JobLine } from "./jobLines";
import { useJobGlance, type JobGlance } from "./useJobGlance";
import { MakeLogo } from "../records/MakeLogo";

export interface JobPanelProps {
  line: JobLine;
  plan: DayPlan | null;
  today: string;
  nowMs: number;
  fits: DriverFits;
  actions: AssignActions;
  /** For any active job, including one the plan does not have. */
  onChooseDriver: (line: JobLine) => void;
  onResolve: (line: JobLine) => void;
  resolving: boolean;
  from: string;
  /** False while the person is still moving through the list, so passing over a job loads nothing. */
  settled: boolean;
}

type Glance = ReturnType<typeof useJobGlance>;

function headline({ row, step, driver, alerts, decision }: JobLine, nowMs: number): string {
  const reg = row.vehicle_reg;
  switch (step.kind) {
    case "assign": return `${reg} has no driver`;
    case "late": case "overdue": return decision?.title ?? step.title;
    case "alert": return liveAlerts(alerts)[0]?.title ?? step.title;
    case "stale": return `${reg} has had no update for ${age(row.updated_at, nowMs)}`;
    case "collecting": return `${driver} is collecting ${reg}`;
    case "road": return `${reg} is on its way to ${row.delivery_city}`;
    case "ahead": return step.tone === "muted" ? `${reg} is booked in` : `${reg} may be collected late`;
    case "undated": return `${reg} has no collection date`;
    case "review": return `${reg} is delivered and waiting for review`;
    case "evidence": return `${reg} is finished with evidence missing`;
    case "billing": return `${reg} ${billingStep(alerts)?.says ?? "is finished"}`;
    case "finished": return `${reg} is finished`;
    default: return `${reg} is ${/^(Cancelled|Aborted)$/.test(step.title) ? "" : "marked as "}${step.title.toLowerCase()}`;
  }
}

/** What is on file for a delivered job. Signatures are only judged once they have loaded. */
function EvidenceFacts({ line, glance }: { line: JobLine; glance: Glance }) {
  const { row } = line;
  const signed = glance.data?.signed;
  return (
    <Facts>
      <Fact tone={row.has_pickup_inspection ? "ok" : "alert"}>The collection inspection is {row.has_pickup_inspection ? "in" : "missing"}</Fact>
      <Fact tone={row.has_delivery_inspection ? "ok" : "alert"}>The delivery inspection is {row.has_delivery_inspection ? "in" : "missing"}</Fact>
      {glance.isError && <Fact tone="none">Signatures couldn't be checked</Fact>}
      {signed && <Fact tone={signed.driver ? "ok" : "alert"}>{signed.driver ? "The driver has signed" : "The driver hasn't signed at delivery"}</Fact>}
      {signed && <Fact tone={signed.customer ? "ok" : "alert"}>{signed.customer ? "The customer has signed" : "The customer hasn't signed at delivery"}</Fact>}
    </Facts>
  );
}

const Go = ({ to, main, children }: { to: string; main?: boolean; children: ReactNode }) => (
  <Button asChild size="sm" variant={main ? "default" : "outline"} className={main ? small : quiet}><Link to={to}>{children}</Link></Button>
);

function AskDriver({ line, plan, from }: { line: JobLine; plan: DayPlan | null; from: string }) {
  const phone = plan?.drivers.find((d) => d.id === line.row.driver_id)?.phone;
  return (
    <Suggestion title={`Ask ${line.driver ?? "the driver"} for an update`} reason={phone ? `Phone ${phone}` : plan ? "No phone number on file" : undefined}>
      {phone && <Button asChild size="sm" className={small}><a href={`tel:${phone.replace(/\s/g, "")}`}>Call</a></Button>}
      <Go to={jobHref(line.id, from)} main={!phone}>Open job</Go>
    </Suggestion>
  );
}

function Advice(props: JobPanelProps & { glance: Glance }) {
  const { line, plan, fits, actions, onChooseDriver, onResolve, resolving, from, glance } = props;
  const { row, step, decision, placed } = line;
  const changeDriver = <Button size="sm" variant="outline" className={quiet} onClick={() => onChooseDriver(line)}>{line.driver ? "Change driver" : "Choose a driver"}</Button>;

  if (decision?.kind === "assign" && placed && plan) return <AssignBody job={placed} plan={plan} fits={fits} actions={actions} from={from} />;
  if (decision?.kind === "road" && plan) return <RoadBody decision={decision} plan={plan} from={from} />;
  if (decision?.kind === "overdue" && plan) return <OverdueBody decision={decision} plan={plan} actions={actions} from={from} />;
  if (step.kind === "assign") {
    return <><p className="text-[13px] leading-[18px] text-muted-foreground">{plan ? "This job isn't in the current plan, so there is no suggestion." : "Today's plan hasn't loaded, so there is no suggestion."}</p>{changeDriver}</>;
  }
  if (step.kind === "stale") return <AskDriver line={line} plan={plan} from={from} />;
  if (canReviewPod(row)) {
    return (
      <>
        <EvidenceFacts line={line} glance={glance} />
        <Suggestion title="Review the POD" reason="It has to be approved before the job is finished">
          <Go to={`/jobs/${line.id}/pod?from=${encodeURIComponent(from)}`} main>Review POD</Go>
        </Suggestion>
      </>
    );
  }
  if (step.kind === "evidence") {
    return (
      <>
        <EvidenceFacts line={line} glance={glance} />
        <div className="flex flex-wrap gap-2">
          <Go to={jobHref(line.id, from)} main>Open job</Go>
          <Button size="sm" variant="outline" className={quiet} disabled={resolving} onClick={() => onResolve(line)}>{resolving ? "Removing" : "Mark as resolved"}</Button>
        </div>
      </>
    );
  }
  if (step.kind === "billing") {
    const alert = line.alerts.find((a) => a.category === "billing");
    return alert ? (
      <>
        <EvidenceFacts line={line} glance={glance} />
        <Suggestion title={step.title} reason={alert.detail}><Go to={withFrom(alert.actionRoute, from)} main>{alert.actionLabel}</Go></Suggestion>
      </>
    ) : null;
  }
  if (step.kind === "finished") return <EvidenceFacts line={line} glance={glance} />;
  if (step.kind === "closed") return null;

  // Active and on track, or with an alert above that says what is wrong.
  const check = placed && placed.stage === "road" ? againstPlan(placed) : null;
  const waiting = !placed || placed.stage === "planned";
  const time = placed ? collectText(placed) : "";
  return (
    <>
      <Facts>
        <Fact tone="ok">{line.driver} has this job</Fact>
        {check && <Fact tone={check.tone === "success" ? "ok" : "none"}>{check.text}{placed?.deliverByMin != null ? `, due by ${clock(placed.deliverByMin)}` : ""}</Fact>}
        {waiting && placed && (!time || !row.job_date) && (
          <Fact tone="none">{row.job_date ? "No collection time set" : "No collection date set"}. <Link to={jobEditHref(line.id, from)} className="font-semibold text-primary hover:underline">{row.job_date ? "Add a time" : "Add a date"}</Link></Fact>
        )}
        {step.kind === "ahead" && step.tone !== "muted" ? <Fact tone="alert">{step.title}. {step.sub}</Fact>
          : waiting && time && row.job_date && <Fact tone="ok">{step.title}</Fact>}
      </Facts>
      {waiting && <div className="flex flex-wrap gap-2">{changeDriver}</div>}
    </>
  );
}

function Stop({ done, last, when, title, sub }: { done: boolean; last?: boolean; when: string; title: string; sub: string }) {
  return (
    <li className="relative grid grid-cols-[12px_104px_minmax(0,1fr)] gap-x-3 pb-4 text-[13px] leading-[18px] last:pb-0">
      <span aria-hidden className={cn("relative z-10 mt-1 h-2.5 w-2.5 rounded-full border-2 border-primary", done ? "bg-primary" : "bg-card")} />
      {!last && <span aria-hidden className="absolute bottom-0 left-1 top-2.5 w-0.5 bg-border" />}
      <span className={cn("tabular-nums", /^(Not set|Time not known)$/.test(when) ? "text-muted-foreground" : "font-semibold")}>{when}</span>
      <span className="min-w-0"><span className="block">{title}</span>{sub && <span className="block text-muted-foreground">{sub}</span>}</span>
    </li>
  );
}

function Stops({ line, today, glance, failed }: { line: JobLine; today: string; glance: JobGlance | undefined; failed: boolean }) {
  const { row, placed } = line;
  // The status says what has happened even when the time of it isn't known.
  const stage = stageOf({ status: row.status, driverId: row.driver_id, driverName: row.driver_name });
  const delivered = stage === "delivered";
  const collected = delivered || stage === "road";
  const unknown = glance || failed ? "Time not known" : "";
  const collectedAt = glance?.collectedAt ?? placed?.collectedAt ?? null;
  const deliveredAt = glance?.deliveredAt ?? placed?.deliveredAt ?? null;
  const day = dayLabel(row.job_date, today);
  const time = placed && !collected ? collectText(placed) : "";
  const expected = !delivered && placed?.expectedMin != null && !placed.overMin ? `About ${clock(placed.expectedMin)}` : "";
  const dueBy = placed?.deliverByMin != null && !delivered ? `By ${clock(placed.deliverByMin)}` : "";
  const miles = glance?.routeMiles ?? placed?.routeMiles;
  return (
    <ol>
      <Stop done={collected} when={collected ? (collectedAt ? momentText(collectedAt, today) : unknown) : day ? `${day} ${time.replace(/^at /, "")}`.trim() : "Not set"}
        title={collected ? `Collected in ${row.pickup_city}` : `Collect in ${row.pickup_city}`} sub={row.pickup_postcode} />
      <Stop last done={delivered} when={delivered ? (deliveredAt ? momentText(deliveredAt, today) : unknown) : expected || dueBy || "Not set"}
        title={delivered ? `Delivered to ${row.delivery_city}` : `Deliver to ${row.delivery_city}`}
        sub={[row.delivery_postcode, miles != null ? plural(Math.round(miles), "mile") : ""].filter(Boolean).join(", ")} />
    </ol>
  );
}

const pounds = (n: number) => `£${n.toFixed(2)}`;

function PriceCheck({ glance, href }: { glance: Glance; href: string }) {
  const { data } = glance;
  const gap = data?.price != null && data.guide != null ? data.price - data.guide : null;
  return (
    <section aria-label="Price check" className="space-y-2 border-t px-5 py-[18px] text-[13px] leading-[18px]">
      <h3 className="text-sm font-semibold">Price check</h3>
      {glance.isError ? (
        <p role="alert" className="text-muted-foreground">The price couldn't be loaded. <button type="button" className="font-semibold text-primary hover:underline" onClick={() => void glance.refetch()}>Try again</button></p>
      ) : !data ? <Skeleton className="h-10 w-full" /> : (
        <>
          <dl className="space-y-1.5">
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Agreed price</dt><dd className="font-semibold tabular-nums">{data.price != null ? pounds(data.price) : <Link to={href} className="font-semibold text-warning hover:underline">Not set</Link>}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Guide price</dt><dd className="tabular-nums">{data.guide != null ? pounds(data.guide) : "Not known"}</dd></div>
          </dl>
          <p className="text-muted-foreground">
            {gap != null && <span className={cn("font-semibold", gap < 0 ? "text-warning" : "text-success")}>{Math.abs(gap) < 0.005 ? "Same as the guide. " : `${pounds(Math.abs(gap))} ${gap < 0 ? "below" : "above"} the guide. `}</span>}
            {data.guide == null ? "A guide needs the route length." : "Clean air zone charges aren't included in the guide."}
          </p>
        </>
      )}
    </section>
  );
}

export function JobPanel(props: JobPanelProps) {
  const { line, today, nowMs, from, settled } = props;
  const { row, step } = line;
  const glance = useJobGlance(settled ? line.id : null);
  const active = isActive(row.status);
  const client = row.client_company || row.client_name;
  const ref = row.external_job_number;
  const vehicle = [row.vehicle_make, row.vehicle_model].filter(Boolean).join(" ");
  const alerts = active ? liveAlerts(line.alerts) : line.alerts.filter((a) => a.category === "compliance");
  const from_ = encodeURIComponent(from);
  const more: [string, string][] = [
    ...(active ? [["Edit job", jobEditHref(line.id, from)] as [string, string]] : []),
    ...(canAddExpense(row) ? [["Add expense", `/expenses/new?jobId=${line.id}&from=${from_}`] as [string, string]] : []),
  ];
  return (
    <div>
      <section className="space-y-2.5 border-b px-5 py-[18px]">
        <div className="flex items-center justify-between gap-3">
          <UKPlate reg={row.vehicle_reg} size="standard" className="!w-[176px]" />
          <Go to={jobHref(line.id, from)}>Open</Go>
        </div>
        <div className="flex items-center gap-2.5">
          <MakeLogo make={row.vehicle_make} />
          <div className="min-w-0 text-[13px] leading-[18px]">
            {vehicle && <p className="text-sm font-semibold">{vehicle}</p>}
            <p className="text-muted-foreground">{ref ? `Job ${ref}` : "No job number"}{client ? ` for ${client}` : ", no client set"}</p>
          </div>
        </div>
      </section>
      <section aria-label="What's next" className="space-y-3.5 px-5 py-[18px]">
        <h2 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{headline(line, nowMs)}</h2>
        {alerts.length > 0 && (
          <Facts>{alerts.slice(0, 4).map((a) => <Fact key={a.id} tone="alert">{a.title === headline(line, nowMs) ? a.detail : `${a.title}. ${a.detail}`}</Fact>)}</Facts>
        )}
        <Advice {...props} glance={glance} />
        {step.kind === "alert" && <div className="flex flex-wrap gap-2"><Go to={jobHref(line.id, from)}>Open job</Go></div>}
      </section>
      <section aria-label="Journey" className="border-t px-5 py-[18px]"><Stops line={line} today={today} glance={glance.data} failed={glance.isError} /></section>
      {step.kind !== "closed" && <PriceCheck glance={glance} href={jobHref(line.id, from)} />}
      {more.length > 0 && (
        <nav aria-label="More for this job" className="flex gap-4 border-t px-5 py-3.5 text-[13px] font-semibold leading-[18px] text-primary">
          {more.map(([label, to]) => <Link key={label} to={to} className="hover:underline">{label}</Link>)}
        </nav>
      )}
    </div>
  );
}

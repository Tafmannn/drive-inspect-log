/**
 * What this job needs while it is still running. Same advice, drivers and
 * buttons as the Command Center, so the two can never disagree.
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AssignDriverModal } from "../../components/AssignDriverModal";
import { useAssignJobs } from "../../hooks/useAssignJobs";
import { againstPlan } from "../dayPlan";
import { jobDecision } from "../decisions";
import { AssignBody, Fact, Facts, OverdueBody, quiet, RoadBody, type AssignActions } from "../JobAdvice";
import { clock } from "../planTime";
import { useDayPlan } from "../useDayPlan";
import { useDriverFits } from "../useDriverFits";
import type { JobFacts } from "./jobFacts";
import { Act, Card, Go } from "./parts";
import { collectionWhen } from "./story";

const TITLES = { assign: "Needs a driver", road: "Needs a check", overdue: "Not collected" } as const;

export function NextCard({ facts, editHref }: { facts: JobFacts; editHref: string }) {
  const { job, stage, driver } = facts;
  const running = stage === "unassigned" || stage === "planned" || stage === "collecting" || stage === "road";
  const day = useDayPlan(running);
  const { plan } = day;
  const assignJobs = useAssignJobs();
  const [choosing, setChoosing] = useState(false);
  // The plan's own copy when it has one, so a run of two jobs can be spotted; the page's copy is never older than its details.
  const placed = useMemo(() => {
    const own = plan && [...plan.jobs, ...plan.upcoming].find((j) => j.id === job.id);
    return own && own.stage === facts.placed?.stage && own.driverId === job.driver_id ? own : facts.placed;
  }, [plan, job.id, job.driver_id, facts.placed]);
  const decision = plan && placed ? jobDecision(placed, plan) : null;
  const fits = useDriverFits(plan, decision?.kind === "assign" ? placed : null, day.driversChecked, day.driversFailed);
  const actions: AssignActions = {
    assign: (jobs, fit) => assignJobs.mutate({ jobs: jobs.map((j) => ({ id: j.id, reg: j.reg })), driver: { id: fit.driver.id, name: fit.driver.name } }),
    assigning: assignJobs.isPending,
    chooseDriver: () => setChoosing(true),
  };

  if (stage === "draft") {
    return <Card title="Finish the booking"><p className="mb-3 text-[13px] leading-[19px] text-muted-foreground">Add the missing details so this job can be planned and given to a driver.</p><Go to={editHref} main>Edit job</Go></Card>;
  }
  if (!running) return null;

  const phone = plan?.drivers.find((d) => d.id === job.driver_id)?.phone;
  const at = collectionWhen(facts);
  const change = <Act onClick={() => setChoosing(true)} main={!driver}>{driver ? "Change driver" : "Choose a driver"}</Act>;
  const check = placed && againstPlan(placed);
  const waiting = !plan && !day.failing && !day.isError;
  const timed = !!at && !/no time set/.test(at);
  // "On track" is a promise, so it is only said when there is a time to be on track for and it hasn't passed.
  const good = !!plan && !!driver && (stage === "planned" ? timed : stage === "collecting" || check?.tone === "success" || (check?.tone === "neutral" && placed?.expectedMin != null && !placed.overMin));

  return (
    <Card title={decision && decision.kind in TITLES ? TITLES[decision.kind as keyof typeof TITLES] : good ? "On track" : "Driver"} className="space-y-0">
      <div className="space-y-3.5">
        {waiting ? <Skeleton className="h-[120px] w-full rounded-[10px]" />
          : decision?.kind === "assign" && placed && plan ? <AssignBody job={placed} plan={plan} fits={fits} actions={actions} from={undefined} />
          : decision?.kind === "road" && plan ? <><RoadBody decision={decision} plan={plan} here />{change}</>
          : decision?.kind === "overdue" && plan ? <OverdueBody decision={decision} plan={plan} actions={actions} here />
          : (
            <>
              <Facts>
                {!plan && <Fact tone="none">Today's plan couldn't be loaded, so this may be missing something</Fact>}
                <Fact tone={driver ? "ok" : "alert"}>{driver ? `${driver} has this job` : "Nobody has this job"}</Fact>
                {stage === "planned" && <Fact tone={timed ? "ok" : "none"}>{at ? `Collection is due ${at}` : "No collection date set"}</Fact>}
                {stage === "collecting" && <Fact tone="ok">The pickup inspection has been started</Fact>}
                {stage === "road" && check && <Fact tone={good ? "ok" : "none"}>{check.text}{placed?.expectedMin != null && !placed.overMin ? `, expected ${clock(placed.expectedMin)}` : ""}</Fact>}
              </Facts>
              <div className="flex flex-wrap gap-2">
                {driver && phone && <Button asChild variant="outline" size="sm" className={quiet}><a href={`tel:${phone.replace(/\s/g, "")}`}>Call {driver.split(" ")[0]}</a></Button>}
                {change}
                {stage === "planned" && !timed && <Go to={editHref}>{at ? "Add a time" : "Add a date"}</Go>}
              </div>
            </>
          )}
      </div>
      {choosing && <AssignDriverModal open onOpenChange={(open) => { if (!open) setChoosing(false); }} jobId={job.id} jobRef={job.vehicle_reg} currentDriverId={job.driver_id} />}
    </Card>
  );
}

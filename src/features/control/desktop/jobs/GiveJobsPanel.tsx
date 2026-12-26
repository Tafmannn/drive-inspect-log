/**
 * Several ticked jobs, one driver. Drivers who can't take them are listed with
 * the reason. Nobody is chosen for you when the jobs overlap, and nothing
 * changes until the button is pressed.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UKPlate } from "@/components/UKPlate";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import { collectText, type DayPlan, type PlacedJob } from "../dayPlan";
import { assessDriver, buttonName, type DriverFit } from "../driverFit";
import { Fact, Facts, small, type AssignActions } from "../JobAdvice";
import { routeText } from "../decisions";
import { plural } from "../planTime";
import type { DriverFits } from "../useDriverFits";
import { inSentence, overlapping } from "./jobLines";

interface Choice {
  fit: DriverFit;
  note: string;
  open: boolean;
}

/** A driver's first problem with any of the jobs, or how far they are from the first one. */
function choiceFor(fit: DriverFit, jobs: PlacedJob[], plan: DayPlan): Choice {
  if (fit.verdict === "blocked") return { fit, note: fit.short, open: false };
  const clash = jobs.map((j) => assessDriver(fit.driver, plan, j, undefined)).find((f) => f.verdict === "busy");
  return { fit, note: clash?.short ?? fit.short, open: !clash };
}

export function GiveJobsPanel({ jobs, plan, fits, actions, onClear }: {
  jobs: PlacedJob[]; plan: DayPlan; fits: DriverFits; actions: AssignActions; onClear: () => void;
}) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const clash = overlapping(jobs);
  const undated = jobs.filter((j) => !j.jobDate).length;
  const untimed = jobs.filter((j) => j.jobDate && j.collectByMin == null).length;
  const choices = fits.ranked.map((f) => choiceFor(f, jobs, plan)).sort((a, b) => Number(b.open) - Number(a.open));
  const suggested = clash ? null : choices.find((c) => c.open && c.fit === fits.best) ?? null;
  const picked = choices.find((c) => c.open && c.fit.driver.id === pickedId) ?? suggested;
  const first = jobs[0];
  const count = plural(jobs.length, "job");

  return (
    <div className="space-y-4 p-5">
      <div className="flex items-start gap-3">
        <h2 className="flex-1 text-[17px] font-semibold leading-6 tracking-[-0.01em]">Give {count} to one driver</h2>
        <Button variant="ghost" size="sm" className="h-7 min-h-0 px-2 text-[13px] text-muted-foreground" onClick={onClear}>Clear</Button>
      </div>
      <ol className="space-y-2.5">
        {jobs.map((job) => {
          const day = dayLabel(job.jobDate, plan.today);
          return (
            <li key={job.id} className="grid grid-cols-[104px_minmax(0,1fr)] items-center gap-3 text-[13px] leading-[18px]">
              <UKPlate reg={job.reg} size="table" />
              <span className="min-w-0">
                <span className="block truncate" title={routeText(job)}>{routeText(job)}</span>
                <span className="block truncate text-xs text-muted-foreground">{day ? [day, collectText(job) || "no time set"].join(", ").replace(", at", " at").replace(", by", " by") : "No collection date"}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {(clash || undated > 0 || untimed > 0) && (
        <Facts>
          {clash && <Fact tone="alert">{clash[1].reg} is due to start before {clash[0].reg} would finish, so one driver can't do both on time</Fact>}
          {undated > 0 && <Fact tone="none">{plural(undated, "job")} with no collection date</Fact>}
          {untimed > 0 && <Fact tone="none">{plural(untimed, "job")} with no collection time, so a clash can't be ruled out</Fact>}
        </Facts>
      )}

      {fits.loading ? <Skeleton className="h-[180px] w-full rounded-[10px]" /> : fits.driversFailed ? (
        <p role="alert" className="text-[13px] leading-[18px] text-muted-foreground">Driver records couldn't be loaded, so there is nobody to choose from here. Refresh to try again.</p>
      ) : (
        <fieldset>
          <legend className="pb-2 text-xs text-muted-foreground">
            {fits.mapsOff ? "Distances are switched off in settings" : `Distance to the first collection, ${first.reg}${first.pickupCity ? ` in ${first.pickupCity}` : ""}${first.jobDate ? ` ${inSentence(dayLabel(first.jobDate, plan.today) ?? "")}` : ""}`}
          </legend>
          <div className="overflow-hidden rounded-[10px] border">
            {choices.map(({ fit, note, open }) => (
              <label key={fit.driver.id} className={cn("flex items-center gap-2.5 border-b px-3 py-2 text-[13px] leading-[18px] last:border-b-0", open ? "cursor-pointer hover:bg-muted/50 has-[:checked]:bg-primary-soft" : "text-muted-foreground")}>
                <input type="radio" name="give-to" className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" disabled={!open} checked={picked?.fit === fit} onChange={() => setPickedId(fit.driver.id)} />
                <span className="min-w-0 flex-1 truncate font-semibold">{fit.driver.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
              </label>
            ))}
            {choices.length === 0 && <p className="px-3 py-4 text-[13px] text-muted-foreground">There are no active drivers.</p>}
          </div>
        </fieldset>
      )}
      <Button size="sm" className={cn(small, "w-full")} disabled={!picked || fits.loading || actions.assigning} onClick={() => picked && actions.assign(jobs, picked.fit)}>
        <span className="truncate">{actions.assigning ? "Assigning" : picked ? `Give ${count} to ${buttonName(picked.fit.driver, plan.drivers)}` : "Choose a driver"}</span>
      </Button>
      {picked && <p className="text-xs text-muted-foreground">{picked.fit.driver.name} gets the usual new job notification for each one.</p>}
    </div>
  );
}

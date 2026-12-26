/** Putting a job into a different status, with a reason, when the normal steps can't. */
import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { UKPlate } from "@/components/UKPlate";
import { SuperAdminStatusOverride } from "@/features/jobs/components/SuperAdminStatusOverride";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { canOverrideFrom } from "@/lib/jobStatusOverride";
import { jobHref } from "../decisions";
import { Go } from "../job/parts";
import { plural } from "../planTime";
import { statusText } from "./changes";
import { Choice, Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, TableCard } from "./parts";
import { JOB_LIMIT, useCorrectionJob, useCorrectionJobs, type CorrectionJob, type JobsShown } from "./useCorrectionJobs";
import { useOrgNames, useOverrides, usePeople, useToday } from "./usePlatform";
import { agoText, dayText, momentIn } from "./when";

const SHOWN: readonly (readonly [JobsShown, string])[] = [["all", "All"], ["active", "Active"], ["no-driver", "No driver"], ["stale", "Needs an update"]];
const HERE = "/super-admin/jobs";
const driverOf = (j: CorrectionJob) => (j.noDriver ? "No driver" : j.resolvedDriverName ?? "Name not recorded");

function CorrectionPanel({ job }: { job: CorrectionJob }) {
  const { today } = useToday();
  const orgName = useOrgNames();
  const people = usePeople().data;
  const overrides = useOverrides();
  const past = overrides.data?.filter((o) => o.job_id === job.id) ?? [];
  const vehicle = [job.vehicle_make, job.vehicle_model].filter(Boolean).join(" ");
  return (
    <>
      <div className="space-y-3 px-5 py-[18px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><UKPlate reg={job.vehicle_reg} size="standard" />{vehicle && <p className="mt-1.5 truncate text-xs text-muted-foreground">{vehicle}</p>}</div>
          <Go to={jobHref(job.id, HERE)}>Open job</Go>
        </div>
        <dl className="space-y-2">
          <Pair label="Status">{statusText(job.status)}</Pair>
          <Pair label="Reference">{job.external_job_number || "None"}</Pair>
          <Pair label="Organisation">{orgName(job.org_id)}</Pair>
          <Pair label="Journey">{job.pickup_city} to {job.delivery_city}</Pair>
          <Pair label="Driver">{driverOf(job)}</Pair>
          <Pair label="Collection">{job.job_date ? dayText(job.job_date.slice(0, 10), today) : "No date"}</Pair>
        </dl>
      </div>
      <PanelSection>
        {canOverrideFrom(job.status)
          ? <SuperAdminStatusOverride jobId={job.id} jobStatus={job.status} />
          : <p className="text-[13px] leading-[19px]">This job was aborted. Open it and use Reopen job, which records who reopened it and keeps the fee details.</p>}
      </PanelSection>
      <PanelSection title="Corrections made">
        {overrides.isLoading ? <p className="text-[13px] text-muted-foreground">Loading</p> : overrides.isError ? <p className="text-[13px] text-muted-foreground">These couldn't be loaded.</p> : !past.length ? <p className="text-[13px] text-muted-foreground">None on this job.</p> : (
          <ul className="space-y-3 text-[13px] leading-[18px]">
            {past.map((o) => (
              <li key={o.id}>
                <span className="block font-semibold">{statusText(o.from_status)} to {statusText(o.to_status).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}</span>
                <span className="block break-words">{o.reason}</span>
                <span className="block text-xs text-muted-foreground">{people?.find((p) => p.userId === o.actor_id)?.name ?? "Not recorded"}, {momentIn(o.created_at, today)}</span>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>
    </>
  );
}

export function PlatformCorrections() {
  const { jobId } = useParams<{ jobId?: string }>();
  const { nowMs, today } = useToday();
  const orgName = useOrgNames();
  const [params, setParams] = useSearchParams();
  const saved = params.get("search") ?? "";
  const { search, setSearch } = useAddressSearch(saved, (term) => setParams(term ? { search: term } : {}, { replace: true }));
  const [shown, setShown] = useState<JobsShown>("all");
  const [picked, setPicked] = useState<string | null>(jobId ?? null);
  const list = useCorrectionJobs(shown, saved);
  const jobs = list.data?.jobs ?? [];
  const asked = useCorrectionJob(jobId);

  const listed = jobs.find((j) => j.id === picked);
  // The job a link asked for may be too old for the list, so it is loaded on its own.
  const current = listed ?? (picked && picked === jobId ? asked.data ?? undefined : jobs[0]);
  const waiting = picked === jobId && !listed && asked.isLoading;
  const lost = !!jobId && picked === jobId && !listed && !waiting && !asked.data;
  const failed = !list.data && list.isError;

  return (
    <Page
      title="Job corrections" panelLabel="Selected job"
      detail="For putting a job right when its normal steps can't. Every correction needs a reason and is recorded."
      tools={<><Filter wide label="Registration, reference or driver" value={search} onChange={setSearch} /><Choice<JobsShown> label="Which jobs" options={SHOWN} value={shown} onChange={setShown} /></>}
      missing={list.data && list.isError ? [{ text: "This list couldn't be refreshed. It shows the last version that loaded.", retry: list.refetch }] : []}
      panel={waiting || (list.isLoading && !current) ? <PanelLoading />
        : lost ? <div className="space-y-3 px-5 py-[18px]"><h2 className="text-[17px] font-semibold leading-[23px]">{asked.isError ? "This job couldn't be loaded" : "Job not found"}</h2><p className="text-[13px] leading-[19px] text-muted-foreground">{asked.isError ? "Check your connection and refresh the page." : "It has been removed, or the link is no longer valid. Pick a job from the list."}</p></div>
        : current ? <CorrectionPanel key={current.id} job={current} /> : saved || shown !== "all" ? undefined : null}
    >
      {failed ? <Failed noun="jobs" retry={list.refetch} /> : list.isLoading ? <Loading rows={8} /> : (
        <TableCard
          title={saved || shown !== "all" ? plural(jobs.length, "job") : "Latest jobs"} side="Most recently updated first" rows={jobs} rowId={(j) => j.id} name={(j) => j.vehicle_reg} selected={current?.id ?? null} onSelect={setPicked}
          empty={saved ? `No job matches “${saved}”.` : "No jobs here."}
          foot={list.data?.full && <span className="text-muted-foreground">Only the {JOB_LIMIT} most recently updated are listed. Search to find an older one.</span>}
          columns={[
            { label: "Vehicle", width: "w-[142px]", cell: (j) => <><UKPlate reg={j.vehicle_reg} size="table" />{j.external_job_number && <span className="mt-1 block truncate text-xs text-muted-foreground" title={j.external_job_number}>{j.external_job_number}</span>}</> },
            { label: "Status", cell: (j) => <span className="line-clamp-2 font-semibold">{statusText(j.status)}</span> },
            { label: "Driver", cell: (j) => <span className={j.noDriver ? "text-muted-foreground" : "line-clamp-2 break-words"}>{driverOf(j)}</span> },
            { label: "Organisation", className: "cc-plat__org", cell: (j) => <span className="line-clamp-2 break-words">{orgName(j.org_id)}</span> },
            { label: "Updated", width: "w-[104px]", cell: (j) => <span className="text-muted-foreground">{agoText(j.updated_at, nowMs, today)}</span> },
          ]}
        />
      )}
    </Page>
  );
}

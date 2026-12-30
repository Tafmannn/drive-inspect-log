import { customerCharge } from "@/lib/statusConfig";
/** Every job on record, including the archived ones, for finding an old job or putting one back. */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { UKPlate } from "@/components/UKPlate";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { useJobMaster } from "@/hooks/useJobMaster";
import { formatGbp, ukDate } from "@/lib/formatDisplay";
import type { Job } from "@/lib/types";
import { jobHref } from "../decisions";
import { Fact, Facts, quiet } from "../JobAdvice";
import { statusWords } from "../job/story";
import { plural } from "../planTime";
import { Choice, Failed, Filter, Loading, Page, PanelLoading, PanelSection, Pick, TableCard } from "../platform/parts";
import { useListAddress } from "../platform/useListAddress";
import { JobHeading } from "../records/JobHeading";

/** The database sends no more than this many at once. */
const LIMIT = 1000;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const clientOf = (j: Job) => j.client_company || j.client_name || j.pickup_company || null;
const route = (j: Job) => `${j.pickup_city || j.pickup_postcode || "Not known"} to ${j.delivery_city || j.delivery_postcode || "not known"}`;
/** Newest first, with undated jobs by the day they were added. */
const when = (j: Job) => j.job_date || j.created_at || "";

function findJobs(jobs: Job[], search: string, status: string): Job[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return jobs
    .filter((j) => !status || j.status === status)
    .filter((j) => { const text = [j.vehicle_reg, j.vehicle_reg?.replace(/\s/g, ""), j.external_job_number, j.sheet_job_id, j.client_name, j.client_company, j.pickup_company, j.pickup_city, j.delivery_city].filter(Boolean).join(" ").toLowerCase(); return words.every((w) => text.includes(w)); })
    .sort((a, b) => when(b).localeCompare(when(a)));
}

function RecordPanel({ job, archived, from, busy, onMove }: { job: Job; archived: boolean; from: string; busy: boolean; onMove: () => void }) {
  return (
    <>
      <PanelSection><JobHeading from={from} job={{ id: job.id, reg: job.vehicle_reg, make: job.vehicle_make, vehicle: [job.vehicle_make, job.vehicle_model].filter(Boolean).join(" "), number: job.external_job_number, client: clientOf(job) }} /></PanelSection>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{capital(statusWords(job.status))}</h3>
        <Facts>
          <Fact tone="none">{route(job)}</Fact>
          <Fact tone="none">{job.job_date ? `Collection ${ukDate(job.job_date)}` : "No collection date"}</Fact>
          <Fact tone="none">{customerCharge(job) == null ? (job.status === "aborted" ? "Abort fee not approved" : "No price recorded") : formatGbp(customerCharge(job)!)}</Fact>
          {archived && <Fact tone="alert">Archived, so it is left out of lists, figures and exports</Fact>}
        </Facts>
        <div className="flex flex-wrap gap-2">
          <ConfirmAction
            title={archived ? `Put ${job.vehicle_reg} back?` : `Archive ${job.vehicle_reg}?`} confirm={archived ? "Put back" : "Archive"} onConfirm={onMove}
            description={archived ? "It returns to the lists and counts in the figures again." : "It leaves the lists and the figures. Nothing is deleted, and you can put it back from here."}
            trigger={<Button type="button" size="sm" variant="outline" className={quiet} disabled={busy}>{archived ? "Put back" : "Archive"}</Button>}
          />
        </div>
      </PanelSection>
    </>
  );
}

export function JobRecords() {
  const { params, search, setSearch, put, from } = useListAddress();
  const archived = params.get("show") === "archived";
  const status = params.get("status") ?? "";
  const { query, archiveMutation, restoreMutation } = useJobMaster(archived);
  const [picked, setPicked] = useState<string | null>(null);
  const jobs = query.data;
  const rows = useMemo(() => findJobs(jobs ?? [], search, status), [jobs, search, status]);
  const statuses = useMemo(() => [...new Set((jobs ?? []).map((j) => j.status))].sort((a, b) => a.localeCompare(b)), [jobs]);
  const current = rows.find((j) => j.id === picked) ?? rows[0];
  const failed = query.isError && !jobs;
  const filtered = !!(search || status);
  return (
    <Page
      title={!jobs ? "All jobs" : archived ? jobs.length ? `${plural(jobs.length, "archived job")}` : "No archived jobs" : `${plural(jobs.length, "job")} on record`}
      detail={archived ? "Archived jobs are kept, but left out of lists and figures." : "Every job that hasn't been archived, newest first."}
      missing={query.isError && jobs ? [{ text: "This list couldn't be refreshed. It shows the last version that loaded.", retry: query.refetch }] : []}
      tools={<>
        <Filter label="Reg, job number, client or place" value={search} onChange={setSearch} wide />
        <Pick label="State" value={status} onChange={(v) => put({ status: v })} options={[["", "Any state"], ...statuses.map((s) => [s, capital(statusWords(s))] as const)]} />
        <Choice label="Show" options={[["", "Current"], ["archived", "Archived"]] as const} value={archived ? "archived" : ""} onChange={(v) => { setPicked(null); put({ show: v, status: "" }); }} />
      </>}
      panelLabel="Selected job"
      panel={failed ? null : !jobs ? <PanelLoading /> : current ? <RecordPanel key={current.id} job={current} archived={archived} from={from} busy={archiveMutation.isPending || restoreMutation.isPending} onMove={() => (archived ? restoreMutation : archiveMutation).mutate(current.id)} /> : undefined}
    >
      {failed ? <Failed noun="jobs" retry={query.refetch} /> : !jobs ? <Loading rows={8} row="h-10" /> : (
        <TableCard
          title={archived ? "Archived jobs" : "Jobs"} side={filtered ? `${rows.length} of ${jobs.length}` : undefined} rows={rows} rowId={(j) => j.id} name={(j) => `Open ${j.vehicle_reg}`} href={(j) => jobHref(j.id, from)}
          selected={current?.id ?? null} onSelect={setPicked} empty={filtered ? "No jobs match." : archived ? "Nothing has been archived." : "No jobs yet."}
          foot={jobs.length >= LIMIT ? <span className="text-muted-foreground">Only {LIMIT.toLocaleString("en-GB")} jobs can be listed here. Older ones may be missing.</span> : undefined}
          columns={[
            { label: "Vehicle", width: "w-[148px]", cell: (j) => <UKPlate reg={j.vehicle_reg} size="table" /> },
            { label: "Client and route", cell: (j) => <><span className="line-clamp-1 break-words font-semibold">{clientOf(j) ?? "No client"}</span><span className="line-clamp-1 break-words text-xs text-muted-foreground">{route(j)}</span></> },
            { label: "Collection", width: "w-[108px]", cell: (j) => j.job_date ? ukDate(j.job_date) : <span className="text-muted-foreground">No date</span> },
            { label: "State", width: "w-[19%]", cell: (j) => capital(statusWords(j.status)) },
            { label: "Price", width: "w-[96px]", className: "cc-plat__org text-right", cell: (j) => <span className="tabular-nums">{customerCharge(j) == null ? <span className="text-muted-foreground">{j.status === "aborted" ? "Not approved" : "Not set"}</span> : formatGbp(customerCharge(j)!)}</span> },
          ]}
        />
      )}
    </Page>
  );
}

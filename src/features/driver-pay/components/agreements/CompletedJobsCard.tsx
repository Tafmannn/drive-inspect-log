import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ukDate, ukLongDate, ukShortDay } from "../../agreementModel";
import { useAction } from "../../usePayAction";
import { londonDate, payRpc, readableState, type CompletedJob } from "../../workspaceApi";
import { LoadState, Notice } from "../PayShared";
import { Card } from "./AgreementUi";
import { usePayQueryKey } from "./agreementQueries";

const NO_AGREEMENT = "DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION";
const plural = (n: number) => n === 1 ? "1 job" : `${n} jobs`, count = (n: number) => n === 1 ? "1 finished job" : `${n} finished jobs`;
function stateText(job: CompletedJob): string {
  const aborted = job.status === "aborted";
  if (job.issue) return aborted ? "Aborted" : "Not added";
  return `${aborted ? "Aborted, version" : "Version"} ${job.version_no}`;
}
function JobLine({ job }: Readonly<{ job: CompletedJob }>) {
  return <><div><strong>{job.reference}</strong><p>{job.pickup_city ?? "Unknown"} to {job.delivery_city ?? "Unknown"}</p></div><div><strong>{job.started_at ? ukShortDay(job.started_at) : "No date"}</strong><p>{stateText(job)}</p></div></>;
}
/** Finished jobs with no pay plan. Adding one locks its rate; its evidence is still approved in Earnings. */
export function CompletedJobsCard({ org, driver, active, hasDraft, refresh, onBackdate }: Readonly<{ org: string; driver: string; active: boolean; hasDraft: boolean; refresh: () => void; onBackdate: (startAt: string) => void }>) {
  const key = usePayQueryKey(org), query = useQuery({ queryKey: key("completed-jobs", driver), queryFn: () => payRpc("driver_pay_completed_jobs", { p_org_id: org, p_driver_profile_id: driver }) });
  const [left, setLeft] = useState<string[]>([]), [reason, setReason] = useState(""), [result, setResult] = useState<{ added: number; refused: string[] } | null>(null), action = useAction(refresh);
  const jobs = query.data ?? [], ready = jobs.filter(j => !j.issue), chosen = ready.filter(j => !left.includes(j.id)), uncovered = jobs.filter(j => j.issue === NO_AGREEMENT), blocked = jobs.filter(j => j.issue && j.issue !== NO_AGREEMENT);
  const first = uncovered.map(j => j.started_at!).sort((a, b) => a.localeCompare(b))[0];
  const add = () => {
    const ids = chosen.map(j => j.id), names = new Map(chosen.map(j => [j.id, j.reference])); setResult(null);
    void action.run(JSON.stringify([ids, reason.trim()]), async id => {
      const rows = await payRpc("driver_pay_plan_completed_jobs", { p_org_id: org, p_driver_profile_id: driver, p_job_ids: ids, p_reason: reason.trim(), p_request_id: id });
      setResult({ added: rows.filter(r => !r.issue).length, refused: rows.filter(r => r.issue).map(r => `${names.get(r.job_id) ?? "Job"}: ${readableState(r.issue!)}`) }); setReason("");
    }, "");
  };
  if (!jobs.length && !result && !query.isLoading && !query.error) return null;
  return <Card icon={ClipboardCheck} title="Finished jobs not in pay"><LoadState loading={query.isLoading} error={query.error}/>
    {result && <><Notice>{result.added ? `${count(result.added)} added. Next, approve the evidence for each in Earnings.` : "No jobs were added."}</Notice>{!!result.refused.length && <Notice error>{result.refused.join(" ")}</Notice>}</>}
    {!!uncovered.length && <div className="ag-need ag-top"><CalendarClock aria-hidden="true"/><div><p>{count(uncovered.length)} {uncovered.length === 1 ? "was" : "were"} collected before any agreement started, the first on {ukLongDate(first)}.</p>
      {hasDraft ? <p>Finish or discard the draft first, then add an earlier start.</p> : <button type="button" disabled={!active} onClick={() => onBackdate(londonDate(new Date(first)) + "T00:00")}>Add an agreement from {ukDate(first)}</button>}</div></div>}
    {!!ready.length && <><h3 className="ag-sub">{count(ready.length)} ready to add</h3><p className="ag-say">Each takes the agreement in force when it was collected. Untick any job you have already paid.</p>
      <div className="ag-pick">{ready.map(j => <label key={j.id}><Checkbox aria-label={"Add " + j.reference} checked={!left.includes(j.id)} onCheckedChange={v => setLeft(v === true ? left.filter(x => x !== j.id) : [...left, j.id])}/><JobLine job={j}/></label>)}</div>
      <label className="ag-field ag-top"><span>Reason for adding finished jobs</span><Input maxLength={1000} placeholder="e.g. Work done before the agreement was entered" value={reason} onChange={e => setReason(e.target.value)}/></label>
      <Button type="button" className="w-full mt-3" disabled={!active || !chosen.length || !reason.trim() || action.busy} onClick={add}>{action.busy ? "Adding…" : `Add ${plural(chosen.length)} to pay`}</Button></>}
    {action.error && <Notice error>{action.error}</Notice>}
    {!!blocked.length && <><h3 className="ag-sub"><AlertTriangle aria-hidden="true"/>{count(blocked.length)} cannot be added yet</h3><div className="ag-jobs">{blocked.map(j => <div key={j.id}><JobLine job={j}/><p className="ag-why">{readableState(j.issue!)}</p></div>)}</div></>}</Card>;
}

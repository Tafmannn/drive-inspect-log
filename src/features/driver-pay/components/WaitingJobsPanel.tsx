import { PayJobLink } from "./PayJobLink";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { usePayMemory } from "../usePayMemory";
import { useAction } from "../usePayAction";
import { driverName, formatMinor, payRpc, readableState, type Driver, type JobCost, type Money, type PaidItem, type StandardReview, type UnsignedDelivery, type Cutoff } from "../workspaceApi";
import { ActionButton, ActionFeedback, Field, LoadState, Notice, selectClass, StillNeeded, TextInput, tooShort } from "./PayShared";
import { PaidOutsideForm } from "./PaidOutside";
import { CutoffForm } from "./SettlementsPanel";
import { UnsignedDeliveryForm, UnsignedNote } from "./UnsignedDelivery";

const PAGE = 50;
const finished = ["completed", "delivery_complete", "pod_ready"];
const plural = (n: number) => n === 1 ? "1 job" : `${n} jobs`;
const payee = (j: JobCost) => j.segments[0]?.driver_profile_id ?? j.driver_profile_id ?? "";

const UNSIGNED = "DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED";
const issues: Record<string, string> = {
  [UNSIGNED]: "Delivery signatures are missing.",
  "Outside settlement eligibility": "This driver has no first pay date, or the work is before it.",
};
interface Row { job: JobCost; item: PaidItem; amount?: Money; note?: string; locked: boolean; unsigned?: boolean; proof?: UnsignedDelivery | null }
/** What can be done with a waiting job from this list. `review` is undefined until its pay has been worked out. */
function toRow(job: JobCost, review?: StandardReview[], cutoffs?: Cutoff[]): Row {
  const segment = job.segments[0]?.id ?? "", found = review?.find(r => r.segment === segment);
  const bare = { job, item: { segment }, unsigned: found?.issue === UNSIGNED, proof: found?.unsigned_delivery };
  if (job.segment_count !== 1) return { ...bare, locked: true, note: "Split job. Use Evidence review below for each leg." };
  if (!review) return { ...bare, locked: true };
  if (found?.amount && found.fingerprint && !found.issue) return { ...bare, item: { segment, fingerprint: found.fingerprint, amount: found.amount }, amount: found.amount, locked: false };
  if (!job.segments[0].agreement_version_id) return { ...bare, locked: true, note: "No agreement covers this job." };
  const cutoff = cutoffs?.find(c => c.driver_profile_id === payee(job));
  const issue = found?.issue === "Outside settlement eligibility" && cutoffs ? cutoff ? `Service date is before the first pay date (${ukDate(cutoff.starts_on)}).` : "No first pay date is configured." : found?.issue ? issues[found.issue] ?? readableState(found.issue) : undefined;
  return { ...bare, locked: false, note: issue ? `Can't be approved yet. ${issue}` : "Needs its own check in Evidence review below." };
}

/** Every finished job still waiting, with one question for the ones ticked: has the driver been paid? */
export function WaitingJobsPanel({ org, drivers, jobs, refresh, isSuperAdmin = false }: Readonly<{ org: string; drivers: Driver[]; jobs: JobCost[]; refresh: () => void; isSuperAdmin?: boolean }>) {
  const [picked, setPicked] = usePayMemory("payee", ""), [turned, setTurned] = usePayMemory("page", 0), [ticked, setTicked] = usePayMemory<Record<string, string>>("ticks", {});
  const [paid, setPaid] = usePayMemory<boolean | undefined>("paid", undefined), [message, setMessage] = useState(""), question = useRef<HTMLFieldSetElement>(null);
  const payees = [...new Set(jobs.map(payee))], driver = payees.includes(picked) ? picked : payees[0] ?? "";
  const own = jobs.filter(j => payee(j) === driver);
  // Finished jobs leave the list, so the page last opened may no longer exist.
  const last = Math.max(0, Math.ceil(own.length / PAGE) - 1), page = Math.min(turned, last), shown = own.slice(page * PAGE, (page + 1) * PAGE);
  const ids = shown.filter(j => j.segment_count === 1 && finished.includes(j.status)).map(j => j.segments[0].id);
  const review = useQuery({ queryKey: ["driver-pay", org, "standard", driver, ids], enabled: !!driver && !!ids.length, retry: false, refetchOnWindowFocus: false,
    queryFn: () => payRpc("driver_pay_standard_review", { p_org_id: org, p_driver_profile_id: driver, p_segments: ids }) });
  const cutoffs = useQuery({queryKey:["driver-pay",org,"cutoffs"],enabled:!!driver,queryFn:()=>payRpc("driver_pay_workspace_cutoffs",{p_org_id:org})});
  const rows = shown.map(j => toRow(j, driver ? ids.length ? (review.isError ? undefined : review.data) : [] : undefined, cutoffs.isError ? undefined : cutoffs.data));
  const cutoffBlocked = review.data?.some(r => r.issue === "Outside settlement eligibility");
  // A tick counts only for the pay it was given for. If the amount or evidence changes, the job must be ticked again.
  const open = rows.filter(r => !r.locked), chosen = open.filter(r => ticked[r.item.segment] === JSON.stringify(r.item));
  const tick = (list: Row[], on: boolean) => { setMessage(""); setPaid(undefined); setTicked(old => ({ ...old, ...Object.fromEntries(list.map(r => [r.item.segment, on ? JSON.stringify(r.item) : ""])) })); };
  const reset = () => { setTicked({}); setPaid(undefined); setMessage(""); };
  const done = (text: string) => { reset(); setMessage(text); refresh(); };
  if (!jobs.length) return message ? <Notice>{message}</Notice> : null;
  const who = driverName(drivers, driver);
  return <ControlSection title={`Finished jobs to check (${jobs.length})`} description="Open each job and check the handover, tick it, then say whether the driver has been paid.">
    <div className="space-y-3">
      {payees.length > 1 && <Field label="Whose jobs"><select className={selectClass} value={driver} onChange={e => { setPicked(e.target.value); setTurned(0); reset(); }}>{payees.map(id => <option key={id} value={id}>{driverName(drivers, id)} ({jobs.filter(j => payee(j) === id).length})</option>)}</select></Field>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{who} · {plural(own.length)}</span>
        {open.length > 1 && <Button type="button" variant="outline" className="min-h-11" onClick={() => tick(open, chosen.length < open.length)}>{chosen.length < open.length ? `Tick all ${open.length}${open.some(r=>r.amount) ? "" : " for prior payment"}` : "Clear ticks"}</Button>}</div>
      <LoadState loading={review.isLoading} error={review.error}/>
      {cutoffBlocked && (isSuperAdmin && cutoffs.data && !cutoffs.isError ? <CutoffForm key={driver} org={org} drivers={drivers.filter(d=>d.id===driver)} refresh={refresh} cutoffs={cutoffs.data} initialDriver={driver}/> : <Notice>Ask a super admin to verify the first pay date in Settlements. Already-paid jobs may still be marked to avoid paying twice.</Notice>)}
      {open.length > 0 && !open.some(r=>r.amount) && <Notice>None of the selectable jobs can be approved yet. Tick only to record a verified prior payment.</Notice>}
      <ul className="divide-y rounded-md border">{rows.map(r => <WaitingRow key={r.job.id} row={r} org={org} checked={chosen.includes(r)} onTick={on => tick([r], on)} onDone={text => { setMessage(text); refresh(); }}/>)}</ul>
      {/* The question sits under a long list, so a tick near the top says where to go next. */}
      {!!chosen.length && paid === undefined && <Button type="button" className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 min-h-11 w-full shadow-lg" onClick={() => { question.current?.scrollIntoView({ block: "center" }); question.current?.focus({ preventScroll: true }); }}>{plural(chosen.length)} ticked · Paid or not paid?</Button>}
      {last > 0 && <div className="flex items-center gap-3 text-sm"><Button type="button" variant="outline" disabled={!page} onClick={() => setTurned(page - 1)}>Previous</Button><span>Page {page + 1} of {last + 1}</span><Button type="button" variant="outline" disabled={page === last} onClick={() => setTurned(page + 1)}>Next</Button></div>}
      {!!chosen.length && <fieldset ref={question} tabIndex={-1} className="scroll-mt-32 space-y-3 rounded-md border p-3"><legend className="float-left mb-3 w-full text-sm font-medium">Has {who} already been paid for {chosen.length === 1 ? "this job" : `these ${chosen.length} jobs`}?</legend>
        <div className="clear-both grid gap-2 sm:grid-cols-2">{([[false, "Not paid yet", "Approve the pay so it goes into the next settlement"], [true, "Already paid", "Keep it out of settlements so it isn't paid twice"]] as const).map(([value, title, text]) =>
          <label key={title} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"><input type="radio" name="already-paid" className="mt-0.5 h-5 w-5 shrink-0 accent-primary" checked={paid === value} disabled={!value && !chosen.some(r=>r.amount)} onChange={() => setPaid(value)}/><span className="font-medium">{title}<span className="block font-normal text-muted-foreground">{text}</span></span></label>)}</div>
        {paid === false && chosen.some(r=>r.amount) && <Approve org={org} driver={driver} rows={chosen} onDone={done} onRefused={() => void review.refetch()}/>}
        {paid && <AlreadyPaid org={org} driver={driver} rows={chosen} onDone={done} onRefused={() => void review.refetch()}/>}</fieldset>}
      {message && <Notice>{message}</Notice>}
    </div>
  </ControlSection>;
}

function WaitingRow({ org, row: { job, item, amount, note, locked, unsigned, proof }, checked, onTick, onDone }: Readonly<{ org: string; row: Row; checked: boolean; onTick: (on: boolean) => void; onDone: (message: string) => void }>) {
  const miles = job.planned_miles == null ? "Miles unknown" : `${Number(job.planned_miles).toLocaleString("en-GB", { maximumFractionDigits: 1 })} mi`;
  return <li className="flex items-start gap-1 pr-3">
    <label className="grid h-14 w-12 shrink-0 cursor-pointer place-items-center"><input type="checkbox" className="h-5 w-5 accent-primary" aria-label={`Tick ${job.reference}`} disabled={locked} checked={checked} onChange={e => onTick(e.target.checked)}/></label>
    <div className="min-w-0 flex-1 py-2 text-sm"><div className="flex items-baseline justify-between gap-3"><span className="min-w-0"><PayJobLink job={job.id} className="font-medium text-primary">{job.reference}</PayJobLink>{job.vehicle_reg !== job.reference && <span className="ml-2">{job.vehicle_reg}</span>}</span>{amount && <strong className="shrink-0">{formatMinor(amount)}</strong>}</div>
      <p className="text-muted-foreground">{ukDate(job.job_date) ?? "No date"} · {miles}</p>{note && <p>{note}</p>}
      {proof && <UnsignedNote value={proof}/>}
      {(unsigned || proof) && <UnsignedDeliveryForm key={proof?.id ?? "none"} org={org} segment={item.segment} reference={job.reference} confirmed={!!proof} onDone={onDone}/>}</div>
  </li>;
}

type Decision = Readonly<{ org: string; driver: string; rows: Row[]; onDone: (message: string) => void; onRefused: () => void }>;
const names = (rows: Row[]) => rows.map(r => r.job.reference).join(", ");
const total = (rows: Row[]) => moneyTotals(rows.flatMap(r => r.amount ? [r.amount] : []));

function Approve({ org, driver, rows, onDone, onRefused }: Decision) {
  const [reason, setReason] = useState(""), action = useAction();
  const ready = rows.filter(r => r.amount), blocked = rows.filter(r => !r.amount);
  const items = rows.flatMap(({ item: { segment, fingerprint, amount } }) => fingerprint && amount ? [{ segment, fingerprint, amount }] : []);
  async function approve() {
    const args = { p_org_id: org, p_driver_profile_id: driver, p_items: items, p_reason: reason.trim() };
    if (await action.run(JSON.stringify(args), id => payRpc("driver_pay_approve_standard", { ...args, p_request_id: id }), "")) onDone(`${plural(items.length)} approved. The pay is ready for a settlement.`);
    else onRefused();
  }
  return <div className="space-y-3">
    {!!blocked.length && <Notice error>{names(blocked)} can't be approved here, so {blocked.length === 1 ? "it stays" : "they stay"} on this list.</Notice>}
    {!!items.length && <><TextInput label="What did you check?" value={reason} onChange={setReason}/>
      <p className="text-sm text-muted-foreground">Only approve jobs with no extra pay due. This doesn't send any money.</p>
      <StillNeeded items={[tooShort(reason) && "a note of at least 5 characters"]}/>
      <ActionButton busy={action.busy} disabled={tooShort(reason)} onClick={() => void approve()}>Approve {plural(items.length)} · {total(ready)}</ActionButton></>}
    <ActionFeedback action={action}/>
  </div>;
}
function AlreadyPaid({ org, driver, rows, onDone, onRefused }: Decision) {
  const ready = rows.filter(r => r.amount), unpriced = rows.filter(r => !r.amount);
  return <div className="space-y-3">
    <p className="text-sm">{ready.length ? `Use this only if the driver has had the full ${total(ready)}. It approves the pay as the cost of ${ready.length === 1 ? "the job" : "these jobs"}, and nothing more is owed. Paid a different amount? Mark it, then add an adjustment to the job in the Earnings ledger.` : "Use this only if the driver has been paid in full."}</p>
    {!!unpriced.length && <p className="text-sm">{names(unpriced)}: the pay can't be approved yet, so the cost of {unpriced.length === 1 ? "this job" : "these jobs"} stays unknown in your profit figures.</p>}
    <PaidOutsideForm org={org} driver={driver} items={rows.map(r => r.item)} label={`Mark ${plural(rows.length)} as already paid`} onDone={onDone} onRefused={onRefused}/>
  </div>;
}

import { useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, CoinsIcon, Calculator, FileCheck2, Info, LockKeyhole, ReceiptText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { changesBetween, confirmRate, currencySign, cycleText, exampleTable, expenseText, priorApprovalText, headline, headlineText, londonInstant, methodText, notIncluded, sameRate, startInstant, termRows, toTerms, ukDate, ukDateTime, ukLongDate, ukShortDay, ukTime, vatText, type AgreementForm, type Terms } from "../../agreementModel";
import { earliestStart, neighbours, nextStarts, ruleFor, type LockContext } from "../../agreementLocks";
import type { UpcomingJob } from "../../workspaceApi";
import { LoadState, Notice } from "../PayShared";
import { Card, Fact, Pill, Row, Sheet } from "./AgreementUi";

export function Headline({ terms }: { terms: Terms }) {
  const parts = headline(terms);
  return <strong data-long={parts.length > 1 || parts[0]?.amount.includes("/") || undefined}>{parts.map((h, i) => <span key={h.unit}>{i > 0 && " + "}{h.amount}<small> {h.unit}</small></span>)}</strong>;
}
export function PolicyCard({ terms }: { terms: Terms }) {
  return <Card icon={ReceiptText} title="Expense policy"><dl><Row k="Can be claimed" v={expenseText(terms)}/>{priorApprovalText(terms) && <Row k="Agree first" v={priorApprovalText(terms)}/>}<Row k="Receipt" v={terms.rules.expense_policy.receipt_required ? "Required" : "Not required"}/><Row k="Admin approval" v="Always required"/></dl></Card>;
}
export interface Previous { version: number; terms: Terms }
const several = (n: number, text: string, many: string) => `${n} upcoming ${n === 1 ? text : many}`;
export function JobsCard({ terms, start, jobs, loading, error, rates, later, past, until }: { past: boolean; until?: { version: number; start: string };  later?: { count: number; label: string; apply: () => void } | null; terms: Terms; start: string | null; jobs?: UpcomingJob[]; loading: boolean; error: unknown; rates: Map<number, Terms> }) {
  const parts = headline(terms), name = parts.length === 1 && !parts[0].amount.includes("/") ? parts[0].amount : "this version";
  const locked = jobs?.filter(j => j.rate_state === "locked") ?? [], missing = jobs?.filter(j => j.rate_state === "missing").length ?? 0, open = jobs?.filter(j => j.rate_state === "open").length ?? 0;
  const held = new Set(locked.map(j => j.version_no)), only = held.size === 1 ? rates.get([...held][0]!) : undefined;
  return <Card icon={CalendarClock} title={"Which jobs get " + name}>{past && <p className="ag-say">Finished jobs collected <b>from {ukDateTime(start!)}</b>{until && <> until version {until.version} starts on {ukDateTime(until.start)}</>}. You choose which to add after activating. A job with a rate already locked keeps it.</p>}{!until && <>{!past && <p className="ag-say">Jobs assigned <b>{start ? "from " + ukDateTime(start) : "from the moment you activate"}</b>. A job with a rate already locked keeps it.</p>}
    <LoadState loading={loading} error={error}/>{!!locked.length && <><h3 className="ag-sub">{several(locked.length, "job stays", "jobs stay")} on {only ? headlineText(only) : "earlier rates"}</h3><div className="ag-jobs">{locked.slice(0, 5).map(j => <div key={j.id}><div><strong>{j.reference}</strong><p>{j.pickup_city} to {j.delivery_city}</p></div>
      <div><strong>{j.job_date ? ukShortDay(j.job_date + "T12:00:00Z") : "No date"}</strong><p>{only ? j.locked_at ? "Rate locked " + ukDate(j.locked_at) : "Rate locked" : rates.has(j.version_no!) ? headlineText(rates.get(j.version_no!)!) : "Version " + j.version_no}</p></div></div>)}</div>{locked.length > 5 && <p className="ag-say">And {locked.length - 5} more.</p>}</>}
    {later && <div className="ag-need ag-top"><AlertTriangle aria-hidden="true"/><div><p>{later.count === 1 ? "1 job on or after the start date keeps the old agreement" : `${later.count} jobs on or after the start date keep the old agreement`}. Daily or retainer pay is held for any day or period that mixes the two.</p><button type="button" onClick={later.apply}>Start on {later.label} instead</button></div></div>}
    {!!open && <p className="ag-say ag-top">{several(open, "job has", "jobs have")} no rate locked yet. {open === 1 ? "It takes" : "They take"} the rate that is current when the pay plan is made.</p>}
    {!!missing && <p className="ag-need ag-top"><AlertTriangle aria-hidden="true"/><span>{several(missing, "job was", "jobs were")} assigned with no agreement. Set the rate in Overview before work starts.</span></p>}
    {jobs && !jobs.length && <p className="ag-say ag-top">No upcoming jobs are assigned to this driver.</p>}</>}</Card>;
}
export function ReviewStep({ form, context, onStart, previous, version, driverName, jobs, clientName, rates, onEdit }: { form: AgreementForm; context: LockContext; onStart: (startAt: string) => void; previous?: Previous; version: number; driverName: string; jobs: { data?: UpcomingJob[]; isLoading: boolean; error: unknown }; clientName: (id: string) => string; rates: Map<number, Terms>; onEdit: () => void }) {
  const terms = toTerms(form), start = startInstant(form), changes = previous && changesBetween(previous.terms, terms, clientName), off = notIncluded(terms), table = exampleTable(terms), top = Math.max(...table.map(r => Number(r.minor)), 1);
  const past = !!start && new Date(start) <= context.now, until = past ? neighbours(context, start).after : undefined;
  const rule = ruleFor(form, context), mixed = rule && start ? (jobs.data ?? []).filter(j => j.rate_state === "locked" && j.job_date && j.job_date >= form.startAt.slice(0, 10)) : [];
  // The first allowed start after the last job that already holds an earlier agreement.
  const lastJob = mixed.map(j => j.job_date!).sort((a, b) => a.localeCompare(b)).pop(), clear = lastJob && rule ? nextStarts(rule.needs, new Date(Math.max(new Date(lastJob + "T12:00:00Z").getTime(), earliestStart(context).getTime())), 1)[0] : undefined;
  return <><Card><Who name={driverName} version={version} previous={previous?.version} before={until?.version}/><div className="ag-facts"><Fact k="Payment method" v={methodText(terms)}/><Fact k="Settlement cycle" v={cycleText(form.cycle)}/><Fact k="Starts" v={start ? ukDateTime(start) : "On activation"}/><Fact k="VAT" v={vatText(terms)}/></div></Card>
    <JobsCard past={past} until={until} terms={terms} start={start} jobs={jobs.data} loading={jobs.isLoading} error={jobs.error} rates={rates} later={clear ? { count: mixed.length, label: ukLongDate(londonInstant(clear)!), apply: () => onStart(clear) } : null}/>
    {changes && <Card icon={FileCheck2} title={until ? `Compared with version ${previous.version}` : "What changes from version " + previous.version}>{changes.length ? <div className="ag-diff" role="table" aria-label="Changes"><div role="row"><b role="columnheader"><span className="sr-only">Term</span></b><span role="columnheader">Version {previous.version}</span><span role="columnheader">Version {version}</span></div>
      {changes.map(c => <div role="row" key={c.label}><b role="rowheader">{c.label}</b>{c.before === null ? <span role="cell" className="none">None</span> : <s role="cell">{c.before}</s>}{c.after === null ? <span role="cell" className="none">Removed</span> : <strong role="cell">{c.after}</strong>}</div>)}</div> : <p className="ag-say">Nothing. The terms are the same as version {previous.version}.</p>}</Card>}
    <Card icon={CoinsIcon} title="Agreed payment rates" action={<button type="button" className="ag-edit" onClick={onEdit}>Edit</button>}><div className="ag-big"><Headline terms={terms}/>{!form.specials.length && <span>All customers</span>}</div>
      <dl>{termRows(terms, clientName).slice(form.bases.length === 1 && form.bases[0].unit !== "graduated_miles" ? 1 : 0).map(r => <Row key={r.key} k={r.label} v={r.value}/>)}{!!off.length && <Row k={off.join(", ")} v="Not included" off/>}</dl></Card>
    {!!table.length && <Card icon={Calculator} title="Example earnings" hint={"What this driver would earn, before expenses" + (terms.rules.components.some(c => c.kind === "per_day" || c.kind === "daily_guarantee") ? ". Includes one full day" : "") + (terms.rules.components.some(c => c.kind === "hourly") && terms.rules.components.some(c => c.kind === "per_mile") ? ". Uses 8 approved hours" : "")}>
      <div className="ag-bars">{table.map(r => <div key={r.label}><span>{r.label}</span><i aria-hidden="true"><b style={{ width: Number(r.minor) / top * 100 + "%" }}/></i><strong>{r.total}</strong>{r.note && <small>{r.note}</small>}</div>)}</div></Card>}
    <PolicyCard terms={terms}/></>;
}
function versionText(version: number, previous?: number, before?: number): string {
  if (before) return `Version ${version}, covers the time before version ${before}`;
  return previous ? `Version ${version}, replaces version ${previous}` : `First agreement, version ${version}`;
}
export function Who({ name, version, previous, before }: Readonly<{ name: string; version: number; previous?: number; before?: number }>) {
  return <div className="ag-who"><span aria-hidden="true">{name.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}</span><div><strong>{name}</strong><p>{versionText(version, previous, before)}</p></div></div>;
}
export type Checks = [boolean, boolean];
const hasPassed = (start: string | null) => !!start && new Date(start) <= new Date();
function promiseText(form: AgreementForm): string {
  if (form.starts === "now") return "I understand that this version starts immediately and cannot be edited or cancelled.";
  return hasPassed(startInstant(form)) ? "I understand that this version covers past work and cannot be edited or cancelled." : "I understand that once it starts, this version cannot be edited or cancelled.";
}
function stakesText(start: string | null): string {
  if (!start) return "It starts immediately and cannot be cancelled. A change needs a new version.";
  return hasPassed(start) ? "The start date has passed, so it cannot be cancelled. Jobs are only paid once you add and approve them." : "You can cancel it until it starts. After that, a change needs a new version.";
}
function activateText(start: string | null): string {
  if (!start) return "Activate now";
  return (hasPassed(start) ? "Activate from " : "Activate for ") + new Date(start).toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long" });
}
export function VerifyCard({ form, change, checks, setChecks, blocked, busy, error, onActivate, onBack, onSave, saving, first, saved }: { form: AgreementForm; change: (f: AgreementForm) => void; checks: Checks; setChecks: (c: Checks) => void; blocked: boolean; busy: boolean; error: string; onActivate: () => void; onBack: () => void; onSave: () => void; saving: boolean; first: boolean; saved: string }) {
  const ready = !blocked && !!form.reference.trim() && !!form.reason.trim() && checks.every(Boolean);
  const blank = [!form.reference.trim() && "reference", !form.reason.trim() && "reason"].filter(Boolean).join(" and "), tick = checks.every(Boolean) ? "" : "tick both boxes";
  const todo = [blank && "add the " + blank, tick].filter(Boolean).join(", then ").replace(/^./, c => c.toUpperCase()) + ".";
  return <div className="space-y-4"><Card icon={ShieldCheck} title="Confirm and activate"><div className="ag-form one"><div className="ag-field"><label className="ag-field"><span>Signed agreement reference</span><Input aria-describedby="agreement-reference-help" maxLength={500} placeholder={first ? "e.g. AGR-0001" : "e.g. AGR-0002"} value={form.reference} onChange={e => change({ ...form, reference: e.target.value })}/></label><small id="agreement-reference-help">Filled in for you. Write it on the driver's signed copy so the two can be matched, or replace it with your own.</small></div>
      <label className="ag-field"><span>Reason for this version</span><textarea rows={2} maxLength={1000} placeholder={first ? "e.g. New driver joining" : "e.g. Agreed rate increase"} value={form.reason} onChange={e => change({ ...form, reason: e.target.value })}/></label></div>
    <div className="ag-checks"><label><Checkbox checked={checks[0]} onCheckedChange={v => setChecks([v === true, checks[1]])}/><span>I have checked the signed agreement, rates, start date and expense policy.</span></label>
      <label><Checkbox checked={checks[1]} onCheckedChange={v => setChecks([checks[0], v === true])}/><span>{promiseText(form)}</span></label></div>
    {!ready && <p className="ag-need"><AlertTriangle aria-hidden="true"/>{blocked ? "Fix the problems listed above first." : todo}</p>}{error && <Notice error>{error}</Notice>}{saved && <Notice>{saved}</Notice>}
    <Button type="button" className="w-full" disabled={!ready || busy} onClick={onActivate}><LockKeyhole/>Activate agreement</Button><div className="ag-two"><Button type="button" variant="outline" onClick={onBack}>Back</Button><Button type="button" variant="outline" disabled={saving} onClick={onSave}>Save draft</Button></div></Card>
    <p className="ag-note"><Info aria-hidden="true"/>Drivers are paid only after the job evidence has been approved.</p></div>;
}
export function ConfirmSheet({ form, version, driverName, busy, error, onClose, onConfirm }: { form: AgreementForm; version: number; driverName: string; busy: boolean; error: string; onClose: () => void; onConfirm: () => void }) {
  const [typed, setTyped] = useState(""), terms = toTerms(form), start = startInstant(form), must = confirmRate(terms), ok = sameRate(typed, must.rate), label = `Type the ${must.name} to confirm`;
  return <Sheet open onClose={() => { if (!busy) onClose(); }} title={`Activate version ${version}?`} description={stakesText(start)}>
    <div className="ag-stake"><Headline terms={terms}/><p>{start ? <>From <b>{ukLongDate(start)}, {ukTime(start)}</b></> : <b>From the moment you activate</b>}</p><p>{driverName}, paid {form.cycle}, {form.vat === "none" ? "no VAT" : "VAT " + vatText(terms)}</p></div>
    <label className="ag-field"><span>{label}</span><div className="ag-inline full"><span>{currencySign(terms.currency)}</span><input inputMode="decimal" autoComplete="off" aria-label={label} value={typed} onChange={e => setTyped(e.target.value)}/>{ok && <CheckCircle2 aria-label="Matches"/>}</div></label>
    {error && <Notice error>{error}</Notice>}<Button type="button" className="w-full" disabled={!ok || busy} onClick={onConfirm}><LockKeyhole/>{busy ? "Activating…" : activateText(start)}</Button>
    <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={onClose}>Go back</Button></Sheet>;
}
export const DraftPill = () => <Pill tone="quiet">Draft</Pill>;

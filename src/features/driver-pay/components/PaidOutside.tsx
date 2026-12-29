import { PayJobLink } from "./PayJobLink";
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ukDate } from "@/lib/formatDisplay";
import { downloadFinanceCsv, moneyTotals } from "../financeFormat";
import { usePayMemory } from "../usePayMemory";
import { useAction } from "../usePayAction";
import { driverName, formatMinor, londonDate, monthStart, payRpc, type Driver, type PaidItem, type PaidOutside } from "../workspaceApi";
import { ActionButton, ActionFeedback, Cell, Field, LoadState, Notice, selectClass, StillNeeded, Table, TextInput, tooShort } from "./PayShared";

const methods: Record<string, string> = { bank: "Bank transfer", cash: "Cash" };

/** Record that a driver has been paid in full, outside Axentra, for the jobs given. */
export function PaidOutsideForm({ org, driver, items, label, busy, onDone, onRefused }: Readonly<{ org: string; driver: string; items: PaidItem[]; label: string; busy?: boolean; onDone: (message: string) => void; onRefused?: () => void }>) {
  const [paid, setPaid] = useState(""), [method, setMethod] = useState(""), [note, setNote] = useState("");
  const action = useAction(), count = items.length;
  const missing = [!paid && "the date paid", paid > londonDate() && "a date that isn't in the future", !method && "how it was paid", tooShort(note) && "a note of at least 5 characters"];
  const args = { p_org_id: org, p_driver_profile_id: driver, p_items: items, p_paid_on: paid, p_method: method, p_reason: note.trim() };
  async function save() {
    const saved = await action.run(JSON.stringify(args), id => payRpc("driver_pay_mark_paid_outside", { ...args, p_request_id: id }), "");
    if (saved) onDone(`${count === 1 ? "Job" : `${count} jobs`} marked as already paid. Nothing more is owed for ${count === 1 ? "it" : "them"}.`);
    else onRefused?.();
  }
  return <div className="space-y-3 text-left">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Date paid"><Input type="date" max={londonDate()} value={paid} onChange={e => setPaid(e.target.value)}/></Field>
      <Field label="How it was paid"><select className={selectClass} value={method} onChange={e => setMethod(e.target.value)}><option value="">Choose</option>{Object.entries(methods).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></Field>
    </div>
    <TextInput label="Bank reference or note" value={note} onChange={setNote}/>
    <StillNeeded items={missing}/>
    <ActionButton busy={action.busy} disabled={busy || !count || missing.some(Boolean)} onClick={() => void save()}>{label}</ActionButton>
    <ActionFeedback action={action}/>
  </div>;
}

function Undo({ org, entry, onDone }: Readonly<{ org: string; entry: PaidOutside; onDone: (message: string) => void }>) {
  const [reason, setReason] = useState(""), action = useAction(), id = useId();
  async function undo() {
    const args = { p_org_id: org, p_entry_id: entry.id, p_reason: reason.trim() };
    if (await action.run(JSON.stringify(args), request => payRpc("driver_pay_undo_paid_outside", { ...args, p_request_id: request }), ""))
      onDone(`${entry.reference} is no longer marked as already paid.`);
  }
  return <details className="space-y-2"><summary className="cursor-pointer py-2 text-sm text-primary" aria-describedby={id}>Undo</summary><span id={id} hidden>{entry.reference}</span>
    <div className="space-y-3 text-left"><TextInput label="Why is this being undone?" value={reason} onChange={setReason}/>
    <StillNeeded items={[tooShort(reason) && "a reason of at least 5 characters"]}/>
    <ActionButton busy={action.busy} disabled={tooShort(reason)} onClick={() => void undo()}>Undo already paid</ActionButton><ActionFeedback action={action}/></div></details>;
}

/** Jobs marked as already paid. They stay out of settlements until the mark is undone. */
export function PaidOutsideList({ org, drivers, refresh }: Readonly<{ org: string; drivers: Driver[]; refresh: () => void }>) {
  const [message, setMessage] = useState("");
  const list = useQuery({ queryKey: ["driver-pay", org, "paid-outside"], queryFn: () => payRpc("driver_pay_list_paid_outside", { p_org_id: org }) });
  const done = (text: string) => { setMessage(text); refresh(); };
  if (list.isError && !list.data) return <Notice error>Jobs marked as already paid couldn't be loaded. They are still kept out of settlements.</Notice>;
  if (!list.data?.length) return message ? <Notice>{message}</Notice> : null;
  return <ControlSection title={`Already paid (${list.data.length})`} description="All recorded dates. Paid outside Axentra and kept out of settlements and accounting totals. Export the separate paid-outside register in Reports; reconcile it against your bank or cash records.">
    {message && <div className="mb-3"><Notice>{message}</Notice></div>}
    <Table headers={["Job", "Driver", "Job date", "Paid", "Approved pay", "Note", "Action"]}>{list.data.map(p => <tr key={p.id}>
      <Cell><PayJobLink className="font-medium text-primary" job={p.job_id}>{p.reference}</PayJobLink></Cell>
      <Cell>{driverName(drivers, p.driver_profile_id)}</Cell><Cell>{ukDate(p.job_date) ?? "No date"}</Cell>
      <Cell>{ukDate(p.paid_on)} · {methods[p.method] ?? p.method}</Cell><Cell>{p.amount ? formatMinor(p.amount) : "Not approved yet"}</Cell>
      <Cell>{p.reason}{p.reopened && <span className="mt-1 block text-warning">Reopened since. Any new pay for this job is held until you mark it as already paid again, or undo this.</span>}</Cell><Cell><Undo org={org} entry={p} onDone={done}/></Cell></tr>)}</Table>
  </ControlSection>;
}

/** The same jobs for the accounts: what was paid outside Axentra, which no settlement or accounting total includes. */
export function PaidOutsideReport({ org, drivers }: Readonly<{ org: string; drivers: Driver[] }>) {
  const [from, setFrom] = usePayMemory("paid-from", monthStart(londonDate())), [to, setTo] = usePayMemory("paid-to", londonDate());
  const list = useQuery({ queryKey: ["driver-pay", org, "paid-outside"], queryFn: () => payRpc("driver_pay_list_paid_outside", { p_org_id: org }) });
  const validRange = !!from && !!to && from <= to;
  const rows = validRange ? (list.data ?? []).filter(p => p.paid_on >= from && p.paid_on <= to) : [];
  const known = rows.flatMap(p => p.amount ? [p.amount] : []), unknown = rows.length - known.length;
  return <ControlSection title="Paid outside Axentra" description="Jobs marked as already paid, by the date paid. The accounting export and packages do not include these amounts.">
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Paid from"><Input type="date" value={from} onChange={e => setFrom(e.target.value)}/></Field><Field label="Paid to"><Input type="date" value={to} onChange={e => setTo(e.target.value)}/></Field></div>
    <LoadState loading={list.isLoading} error={list.error}/>
    {!validRange && <Notice error>Choose a valid payment date range.</Notice>}
    {list.data && validRange && <div className="mt-3 space-y-3 text-sm"><p>{rows.length} {rows.length === 1 ? "job" : "jobs"} · <strong>{known.length ? moneyTotals(known) : "No approved amounts"}</strong>{unknown > 0 && ` · ${unknown} with no approved amount, not included in this total`}</p>
      <Button variant="outline" disabled={!rows.length} onClick={() => downloadFinanceCsv("driver-paid-outside.csv", [["Job", "Driver", "Job date", "Date paid", "Method", "Currency", "Exponent", "Approved gross minor (not verified payment amount)", "Note", "Reopened since"], ...rows.map(p => [p.reference, driverName(drivers, p.driver_profile_id), p.job_date, p.paid_on, methods[p.method] ?? p.method, p.amount?.currency ?? "", p.amount?.currency_exponent ?? "", p.amount?.gross_minor ?? "not approved", p.reason, p.reopened ? "yes" : "no"])])}>Export paid outside ({rows.length})</Button></div>}
  </ControlSection>;
}

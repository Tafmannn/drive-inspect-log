import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { ukDate } from "@/lib/formatDisplay";
import { useAction } from "../usePayAction";
import { driverName, formatMinor, londonDate, payRpc, type Driver, type PaidItem, type PaidOutside } from "../workspaceApi";
import { ActionButton, ActionFeedback, Cell, Field, Notice, selectClass, StillNeeded, Table, TextInput, tooShort } from "./PayShared";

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
  return <ControlSection title={`Already paid (${list.data.length})`} description="Paid outside Axentra and kept out of settlements. The Driver Pay accountant export leaves these out too, so keep your own payment record.">
    {message && <div className="mb-3"><Notice>{message}</Notice></div>}
    <Table headers={["Job", "Driver", "Job date", "Paid", "Approved pay", "Note", "Action"]}>{list.data.map(p => <tr key={p.id}>
      <Cell><Link className="font-medium text-primary" to={`/jobs/${p.job_id}?from=/control/driver-pay`}>{p.reference}</Link></Cell>
      <Cell>{driverName(drivers, p.driver_profile_id)}</Cell><Cell>{ukDate(p.job_date) ?? "No date"}</Cell>
      <Cell>{ukDate(p.paid_on)} · {methods[p.method] ?? p.method}</Cell><Cell>{p.amount ? formatMinor(p.amount) : "Not approved yet"}</Cell>
      <Cell>{p.reason}</Cell><Cell><Undo org={org} entry={p} onDone={done}/></Cell></tr>)}</Table>
  </ControlSection>;
}

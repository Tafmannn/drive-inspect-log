import { useState } from "react";
import { ukDate } from "@/lib/formatDisplay";
import { useAction } from "../usePayAction";
import { payRpc, type UnsignedDelivery } from "../workspaceApi";
import { ActionButton, ActionFeedback, Field, selectClass, StillNeeded, TextInput, tooShort } from "./PayShared";

const proofs: Record<string, string> = { message: "Message or email from the customer", paper: "Signed paper copy", other: "Other proof" };

/** What was accepted in place of the missing signatures, for whoever approves the pay. */
export function UnsignedNote({ value }: Readonly<{ value: UnsignedDelivery }>) {
  return <p className="text-sm">No signatures. Confirmed {ukDate(value.confirmed_at)} by: {(proofs[value.proof] ?? value.proof).toLowerCase()}. “{value.reason}”</p>;
}

type Shared = Readonly<{ org: string; segment: string; reference: string; onDone: (message: string) => void }>;

/** Accept other proof that a delivery happened when its signatures are missing, or take that back. */
export function UnsignedDeliveryForm({ org, segment, reference, confirmed, onDone }: Shared & Readonly<{ confirmed: boolean }>) {
  const [open, setOpen] = useState(false), [proof, setProof] = useState(""), [note, setNote] = useState(""), action = useAction();
  const missing = [!confirmed && !proof && "the proof you have", tooShort(note) && (confirmed ? "a reason of at least 5 characters" : "a note of at least 5 characters")];
  async function save() {
    const args = { p_org_id: org, p_segment_id: segment, p_proof: confirmed ? null : proof, p_reason: note.trim() };
    if (await action.run(JSON.stringify(args), id => payRpc("driver_pay_record_unsigned_delivery", { ...args, p_request_id: id }), ""))
      onDone(confirmed ? `The proof for ${reference} was removed. Its signatures are missing again.` : `${reference}: delivery confirmed. Now check its pay.`);
  }
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary className="cursor-pointer py-3 text-sm text-primary" aria-label={`${confirmed ? "Undo the proof" : "Confirm the delivery another way"} for ${reference}`}>{confirmed ? "Undo" : "Confirm the delivery another way"}</summary>
    {open && <div className="space-y-3 pb-2">
      {!confirmed && <><p className="text-sm text-muted-foreground">Use this only if you have other proof that the vehicle was delivered, and say in the note where it's kept. The inspection isn't changed, so its report still shows no signatures.</p>
        <Field label="What proof do you have?"><select className={selectClass} value={proof} onChange={e => setProof(e.target.value)}><option value="">Choose</option>{Object.entries(proofs).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></Field></>}
      <TextInput label={confirmed ? "Why is this being undone?" : "Who confirmed it, and when"} value={note} onChange={setNote}/>
      <StillNeeded items={missing}/>
      <ActionButton busy={action.busy} disabled={missing.some(Boolean)} onClick={() => void save()}>{confirmed ? "Remove this proof" : "Confirm delivery"}</ActionButton>
      <ActionFeedback action={action}/>
    </div>}</details>;
}

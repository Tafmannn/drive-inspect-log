import { PayJobLink } from "./PayJobLink";
import { ukDate } from "@/lib/formatDisplay";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Json } from "@/integrations/supabase/types";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { payRpc, readableState, type EarningCorrectionReview, type PartialCorrectionReview, type LockedSettlement } from "../workspaceApi";
import { factText, moneyAmount } from "../financeFormat";
import { ActionButton, ActionFeedback, Confirm, Field, Notice, selectClass, TextInput } from "./PayShared";

const QUANTITIES = [
  ["approved_hours", "Approved working hours"],
  ["approved_wait_hours", "Total waiting hours"],
  ["approved_overnights", "Overnight count"],
  ["approved_reposition_miles", "Approved repositioning miles"],
  ["agreed_abort_hours", "Agreed abort hours"],
] as const;
const FLAGS = [["bank_holiday", "Bank holiday"], ["urgent", "Urgent job"], ["abort_at_collection", "Reached collection before the abort"]] as const;

function FactComparison({ original, proposed }: { original: Record<string, Json>; proposed: Record<string, Json> }) {
  return <dl className="grid sm:grid-cols-2 gap-2 text-sm">
    {[...QUANTITIES, ...FLAGS].map(([key, label]) => <div key={key}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{factText(original[key], "Not recorded")} → <strong>{factText(proposed[key], "Not recorded")}</strong></dd>
    </div>)}
  </dl>;
}

function LinkedGuarantee({ review }: { review: PartialCorrectionReview }) {
  const day = review.linked;
  if (!day) return null;
  return <section className="rounded-md border p-3 space-y-2 text-sm">
    <h4 className="font-medium">Linked daily guarantee</h4>
    <p>Top-up {moneyAmount(review, day.original.gross_minor)} → {moneyAmount(review, day.corrected.gross_minor)}</p>
    <p>Reduction of unpaid balance {moneyAmount(review, day.reduction_minor)} · Credit created {moneyAmount(review, day.credit_minor)}</p>
    <p>Additional obligation {moneyAmount(review, day.additional_payable_minor)} · Credits applied across both entries {moneyAmount(review, review.credit_offset_minor ?? "0")}</p>
    <strong>Combined change to earnings {moneyAmount(review, review.combined_minor ?? "0")}</strong>
    <p>Approval records both entries together. No bank transfer is made.</p>
  </section>;
}

function ReviewProposal({ org, line, data, refresh }: { org: string; line: string; data: EarningCorrectionReview; refresh: () => void }) {
  const [reason, setReason] = useState(""), [reference, setReference] = useState(""), [confirmed, setConfirmed] = useState(false);
  const action = useAction(refresh);
  const { proposal, preview } = data;
  if (!proposal) return null;
  const document = data.documents.find(d => d.id === proposal.document_id);
  return <section className="space-y-3 rounded-md border p-3">
    <h3 className="font-medium">Saved recalculation</h3>
    <p className="text-sm">Evidence: {document?.filename ?? proposal.document_id} · {proposal.reason}</p>
    <FactComparison original={data.original_facts} proposed={proposal.approved_facts} />
    {data.issue && <Notice error>{readableState(data.issue)}. Refresh the review or record a new proposal if appropriate.</Notice>}
    {preview && <>
      <div className="grid sm:grid-cols-3 gap-3 text-sm">
        <div>Original gross <strong className="block">{moneyAmount(preview, preview.original.gross_minor)}</strong></div>
        <div>Recalculated gross <strong className="block">{moneyAmount(preview, preview.corrected.gross_minor)}</strong></div>
        <div>Difference <strong className="block">{moneyAmount(preview, preview.gross_minor)}</strong></div>
        <div>Unpaid balance reduction <strong className="block">{moneyAmount(preview, preview.reduction_minor)}</strong></div>
        <div>Credit carried forward <strong className="block">{moneyAmount(preview, preview.credit_minor)}</strong></div>
        <div>Additional payable <strong className="block">{moneyAmount(preview, preview.additional_payable_minor)}</strong></div>
      </div>
      <LinkedGuarantee review={preview} />
      {proposal.is_own ? <Notice>Waiting for a different administrator to independently check this document and calculation.</Notice> : <>
        <Field label="Independent review reference"><Input maxLength={500} value={reference} onChange={e => setReference(e.target.value)} /></Field>
        <Field label="Approval reason"><Input maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
        <Confirm checked={confirmed} change={setConfirmed}>I independently checked the selected operational document, corrected facts and original agreement. I approve all displayed entries together.</Confirm>
        <ActionButton busy={action.busy} disabled={!confirmed || !reason.trim() || !reference.trim()} onClick={() => void action.run(
          JSON.stringify([preview.fingerprint, reference, reason]), request => payRpc("driver_pay_approve_partial_correction", {
            p_org_id: org, p_line_id: line, p_corrected_net_minor: preview.corrected.net_minor, p_corrected_vat_minor: preview.corrected.vat_minor,
            p_fingerprint: preview.linked ? "linked:" + preview.fingerprint : preview.fingerprint, p_evidence_reference: proposal.document_id, p_review_reference: reference, p_reason: reason, p_request_id: request
          }), "Verified difference recorded; original history retained.")}>Approve recalculated difference</ActionButton>
        <ActionFeedback action={action} />
      </>}
    </>}
  </section>;
}

function ProposeFacts({ org, line, data, onSaved }: { org: string; line: string; data: EarningCorrectionReview; onSaved: (review: EarningCorrectionReview) => void }) {
  const [facts, setFacts] = useState<Record<string, Json>>(data.proposal?.approved_facts ?? data.original_facts);
  const [document, setDocument] = useState(""), [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const action = useAction();
  function setFact(key: string, value: Json | undefined) {
    setConfirmed(false);
    setFacts(previous => {
      const next = { ...previous };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  }
  return <details className="rounded-md border p-3 space-y-3">
    <summary className="cursor-pointer font-medium">Record corrected work facts</summary>
    <Field label="Supporting job document"><select className={selectClass} value={document} onChange={e => { setDocument(e.target.value); setConfirmed(false); }}>
      <option value="">Select document</option>
      {data.documents.map(d => <option key={d.id} value={d.id}>{d.filename ?? d.id} · {d.stage} · {new Date(d.captured_at).toLocaleDateString("en-GB")}</option>)}
    </select></Field>
    {!data.documents.length && <Notice>Add a supporting document to the job before proposing a recalculation.</Notice>}
    <div className="grid sm:grid-cols-2 gap-3">
      {QUANTITIES.map(([key, label]) => <TextInput key={key} label={label} inputMode="decimal" value={factText(facts[key])} onChange={v => setFact(key, v || undefined)} />)}
      {FLAGS.map(([key, label]) => <Field key={key} label={label}><select className={selectClass} value={factText(facts[key])} onChange={e => setFact(key, e.target.value === "" ? undefined : e.target.value === "true")}>
        <option value="">Not verified / not applicable</option><option value="true">Yes – verified</option><option value="false">No – verified</option>
      </select></Field>)}
    </div>
    <Field label="Reason for correction"><Input maxLength={1000} value={reason} onChange={e => { setReason(e.target.value); setConfirmed(false); }} /></Field>
    <Confirm checked={confirmed} change={setConfirmed}>I checked these revised facts against the selected job document.</Confirm>
    <ActionButton busy={action.busy} disabled={!document || !confirmed || !reason.trim()} onClick={() => void action.run(
      JSON.stringify([line, document, facts, reason]), async request => onSaved(await payRpc("driver_pay_propose_earning_correction", {
        p_org_id: org, p_line_id: line, p_document_id: document, p_approved_facts: facts, p_reason: reason, p_request_id: request
      })), "Recalculation saved for independent approval. No money posted.")}>Save verified recalculation</ActionButton>
    <ActionFeedback action={action} />
  </details>;
}

export function VerifiedEarningCorrection({ org, settlement, refresh, resolveDay }: { org: string; settlement: LockedSettlement; refresh: () => void; resolveDay?: (id: string) => void }) {
  const [line, setLine] = useState(""), [loaded, setLoaded] = useState<{ line: string; review: EarningCorrectionReview } | null>(null);
  const data = loaded?.line === line ? loaded.review : null;
  const reading = useAction();
  const lines = settlement.lines.filter(l => (l.state !== "corrected" || l.can_revise) && l.source_kind === "earning" && ["segment", "abort"].includes(l.event_kind ?? ""));
  if (!lines.length) return null;
  return <details className="rounded-md border p-3 space-y-3">
    <summary className="cursor-pointer font-medium">Recalculate locked earnings</summary>
    <p className="text-sm text-muted-foreground">Correct evidenced work facts only. Rates, planned mileage, driver and agreement stay locked. The server rechecks approved days and retainers. Any change to a locked daily guarantee is included in the same approval. Another administrator must approve the calculated difference.</p>
    <Field label="Locked earning"><select className={selectClass} value={line} disabled={reading.busy} onChange={e => { setLine(e.target.value); setLoaded(null); }}>
      <option value="">Select earning</option>{lines.map(l => <option key={l.id} value={l.id}>{ukDate(l.source_date ?? "—")} · {l.event_kind} · {moneyAmount(settlement, l.current_gross_minor ?? l.gross_minor)}</option>)}
    </select></Field>
    <ActionButton busy={reading.busy} disabled={!lines.some(l => l.id === line)} onClick={() => void reading.run(line, async () => {
      setLoaded(null);
      setLoaded({ line, review: await payRpc("driver_pay_get_earning_correction", { p_org_id: org, p_line_id: line }) });
    }, "Current recalculation review retrieved.")}>Load earning correction</ActionButton>
    <ActionFeedback action={reading} />
    {data && <>
      <PayJobLink className="text-sm text-primary underline" job={data.job_id}>Open job evidence before recording or approving</PayJobLink>
      {data.unlocked_day && <Notice>The daily amount for {ukDate(data.unlocked_day.date)} is awaiting a settlement lock. If this correction changes the top-up, review the original draft first and reload this earning after approval.
        {resolveDay && <button type="button" className="block underline min-h-11" onClick={() => { if (data.unlocked_day) resolveDay(data.unlocked_day.id); }}>Find original settlement draft</button>}
      </Notice>}
      <ReviewProposal key={data.proposal?.id} org={org} line={line} data={data} refresh={() => { setLoaded(null); refresh(); }} />
      <ProposeFacts key={line} org={org} line={line} data={data} onSaved={review => setLoaded({ line, review })} />
    </>}
  </details>;
}

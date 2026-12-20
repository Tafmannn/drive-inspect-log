import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { driverName, londonDate, payRpc, readableState, type CorrectionDetail, type Driver, type FinanceAlert, type LockedSettlement, type PartialCorrectionReview, type SplitLegStatus } from "../workspaceApi";
import { moneyAmount, parseMoneyInput } from "../financeFormat";
import { ActionButton, ActionFeedback, Cell, Confirm, Empty, Field, LoadState, Notice, selectClass, Table, TextInput } from "./PayShared";

const KIND_LABEL: Record<CorrectionDetail["correction_kind"], string> = { full_reversal: "Full reversal", partial: "Partial correction", replacement: "Replacement amount" };

/** Batch 05b: correct one locked item to an exact, evidenced amount. */
export function PartialCorrectionForm({ org, settlement, refresh }: { org: string; settlement: LockedSettlement; refresh: () => void }) {
  const [line, setLine] = useState(""), [net, setNet] = useState(""), [preview, setPreview] = useState<PartialCorrectionReview | null>(null);
  const [evidence, setEvidence] = useState(""), [reference, setReference] = useState(""), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const review = useAction(), action = useAction(refresh);
  const eligibleLines = settlement.lines.filter(l => l.state !== "corrected" && l.source_kind === "expense" && l.vat_minor === "0");
  const chosen = eligibleLines.find(l => l.id === line);
  const exp = settlement.currency_exponent;
  const netMinor = parseMoneyInput(net, exp);
  const reset = () => { setPreview(null); setConfirmed(false); };
  const args = { p_org_id: org, p_line_id: line, p_corrected_net_minor: netMinor ?? "", p_corrected_vat_minor: "0" };
  return <details className="rounded-md border p-3 space-y-3"><summary className="cursor-pointer font-medium">Correct a locked item to a new amount</summary>
    <p className="text-sm text-muted-foreground">For a locked reimbursement, update the underlying expense and receipt evidence first. The server checks the exact corrected amount against the original claimant, agreement and current receipt evidence. Earnings corrections require a verified recalculation and cannot be entered here. Only the difference is posted: a reduction lowers the unpaid balance first and any already-paid excess becomes a credit; an increase is locked as a separate obligation. The original item and any statement already issued stay as they were. To remove an item entirely, use the full reversal.</p>
    <Field label="Locked item"><select className={selectClass} value={line} onChange={e => { setLine(e.target.value); setNet(""); reset(); }}><option value="">Select item</option>{eligibleLines.map(l => <option key={l.id} value={l.id}>{l.source_date ?? "—"} · {l.event_kind ?? l.source_kind} · {moneyAmount(settlement, l.gross_minor)}</option>)}</select></Field>
    {chosen && <div className="grid sm:grid-cols-2 gap-3">
      <TextInput label={`Corrected reimbursement amount (${settlement.currency})`} inputMode="decimal" value={net} onChange={v => { setNet(v); reset(); }} />
      <p className="text-sm text-muted-foreground self-end">Receipt VAT is included in the reimbursement. No additional pay VAT is added.</p>
    </div>}
    {chosen && net !== "" && netMinor === null && <Notice error>Enter a positive exact amount with at most {exp} decimal places, for example 75.00.</Notice>}
    <ActionButton busy={review.busy} disabled={!chosen || netMinor === null} onClick={() => void review.run(JSON.stringify(args), async () => { reset(); setPreview(await payRpc("driver_pay_review_partial_correction", args)); }, "Correction reviewed.")}>Review correction</ActionButton><ActionFeedback action={review} />
    {preview && <>
      <div className="grid sm:grid-cols-3 gap-2 text-sm border rounded-md p-3">
        <div>Type <strong className="block">{KIND_LABEL[preview.correction_kind]}</strong></div>
        <div>Original <strong className="block">{moneyAmount(preview, preview.original.gross_minor)}</strong></div>
        <div>Corrected <strong className="block">{moneyAmount(preview, preview.corrected.gross_minor)}</strong></div>
        <div>Difference posted <strong className="block">{moneyAmount(preview, preview.gross_minor)}</strong></div>
        <div>Reduction of unpaid balance <strong className="block">{moneyAmount(preview, preview.reduction_minor)}</strong></div>
        <div>Carried credit <strong className="block">{moneyAmount(preview, preview.credit_minor)}</strong></div>
        <div>Additional payable <strong className="block">{moneyAmount(preview, preview.additional_payable_minor)}</strong></div>
        <div>Source now <strong className="block">{readableState(preview.source_state)}</strong></div>
      </div>
      <Field label="Corrected evidence reference"><Input maxLength={500} value={evidence} onChange={e => setEvidence(e.target.value)} /></Field>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Review reference"><Input maxLength={500} value={reference} onChange={e => setReference(e.target.value)} /></Field><Field label="Reason"><Input maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
      <Confirm checked={confirmed} change={setConfirmed}>I checked the corrected evidence and the amount above. This records a ledger correction; it does not send or take any payment.</Confirm>
      <ActionButton busy={action.busy} disabled={!confirmed || !evidence.trim() || !reference.trim() || !reason.trim()} onClick={() => void action.run(JSON.stringify([args, preview.fingerprint, evidence, reference, reason]), id => payRpc("driver_pay_approve_partial_correction", { ...args, p_fingerprint: preview.fingerprint, p_evidence_reference: evidence, p_review_reference: reference, p_reason: reason, p_request_id: id }), "Correction recorded; history retained.")}>Approve correction</ActionButton><ActionFeedback action={action} />
    </>}
  </details>;
}

/** All corrections on one locked settlement, with their type and corrected amount. */
export function CorrectionHistory({ org, settlement }: { org: string; settlement: LockedSettlement }) {
  const query = useQuery({ queryKey: ["driver-pay", org, "correction-details", settlement.id, settlement.corrections.length], enabled: settlement.corrections.length > 0, queryFn: () => payRpc("driver_pay_list_correction_details", { p_org_id: org, p_settlement_id: settlement.id }) });
  if (!settlement.corrections.length) return null;
  return <><LoadState loading={query.isLoading} error={query.error} />
    {query.data && <Table headers={["Correction date", "Type", "Original → corrected", "Difference", "Applied reduction", "Reason"]}>{query.data.map(c => <tr key={c.id}>
      <Cell>{c.created_at.slice(0, 10)}</Cell><Cell>{KIND_LABEL[c.correction_kind]}</Cell>
      <Cell>{moneyAmount(settlement, c.original_gross_minor)} → {moneyAmount(settlement, c.corrected_gross_minor ?? "0")}</Cell>
      <Cell>{moneyAmount(settlement, c.gross_delta)}</Cell><Cell>{moneyAmount(settlement, c.reduction_minor)}</Cell><Cell>{c.reason}</Cell></tr>)}</Table>}
  </>;
}

const LEG_STATUS: Record<SplitLegStatus["status"], string> = {
  not_split: "Not a split job", proof_required: "Register signed handovers first", verification_required: "Waiting for an independent check",
  disputed: "Disputed: held until a new check agrees", verified: "Independently checked",
};

/** Batch 05c: second-person check of a split leg's miles and handover proof. */
export function SplitLegCheck({ org, jobId, segmentId, refresh }: { org: string; jobId: string; segmentId: string; refresh: () => void }) {
  const legs = useQuery({ queryKey: ["driver-pay", org, "split-legs", jobId], queryFn: () => payRpc("driver_pay_list_split_legs", { p_org_id: org, p_job_id: jobId }) });
  const leg = legs.data?.find(l => l.segment_id === segmentId);
  const [miles, setMiles] = useState(""), [outcome, setOutcome] = useState<"verified" | "disputed">("verified"), [reference, setReference] = useState(""), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const action = useAction(() => { void legs.refetch(); refresh(); });
  const validMiles = /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,4})?$/.test(miles);
  const args = { p_org_id: org, p_segment_id: segmentId, p_proof_id: leg?.proof_id ?? "", p_confirmed_road_miles: miles, p_outcome: outcome, p_route_evidence_reference: reference, p_reason: reason };
  return <div className="rounded-md border p-3 space-y-3"><h3 className="text-sm font-medium">Independent leg check</h3>
    <p className="text-xs text-muted-foreground">A split leg can't be approved for pay until someone other than the person who planned it, and other than the person who registered its handovers, checks the road miles against their own route evidence. The app doesn't look the route up for you.</p>
    <LoadState loading={legs.isLoading} error={legs.error} />
    {leg && <div className="text-sm space-y-1"><p>Status: <strong className={leg.status === "verified" ? "text-success" : "text-destructive"}>{LEG_STATUS[leg.status]}</strong></p>
      {leg.planned_road_miles && <p>Planned road miles: <strong>{leg.planned_road_miles}</strong></p>}
      {leg.verification && <p className="text-muted-foreground">Last check: {readableState(leg.verification.outcome)} at {leg.verification.confirmed_road_miles} mi on {leg.verification.verified_at.slice(0, 10)}{leg.verification.current ? "" : " (for an earlier handover proof)"}</p>}
    </div>}
    {leg && (leg.status === "verification_required" || leg.status === "disputed") && <>
      <div className="grid sm:grid-cols-2 gap-3">
        <TextInput label="Road miles you confirmed" inputMode="decimal" value={miles} onChange={v => { setMiles(v); setConfirmed(false); }} />
        <Field label="Outcome"><select className={selectClass} value={outcome} onChange={e => { setOutcome(e.target.value as "verified" | "disputed"); setConfirmed(false); }}><option value="verified">Matches the plan</option><option value="disputed">Doesn't match (dispute)</option></select></Field>
      </div>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Route evidence reference"><Input maxLength={500} value={reference} onChange={e => setReference(e.target.value)} /></Field><Field label="Reason"><Input maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
      <Confirm checked={confirmed} change={setConfirmed}>I checked the route and the handover documents myself, independently of whoever planned and registered them.</Confirm>
      <ActionButton busy={action.busy} disabled={!confirmed || !validMiles || !reference.trim() || !reason.trim()} onClick={() => void action.run(JSON.stringify(args), id => payRpc("driver_pay_verify_split_leg", { ...args, p_request_id: id }), outcome === "verified" ? "Leg checked." : "Dispute recorded; leg stays on hold.")}>Record check</ActionButton><ActionFeedback action={action} />
    </>}
  </div>;
}

const ALERT_LABEL: Record<string, string> = {
  payment_reversed: "Bank transfer reversed", correction_after_payment: "Correction after cash was paid", pay_increased_after_lock: "Pay increased after approval",
  same_day_repeat_payment: "More than one transfer on the same day", unusually_large_payment: "Transfer over 3× the driver's usual",
  large_correction: "Reduction of half or more", advance_or_overpayment: "Advance or overpayment recorded",
  same_person_approved_and_paid: "Same person approved and recorded the transfer", out_of_hours_activity: "Recorded between 22:00 and 06:00",
};

/** Batch 05d: super-admin review prompts computed from the ledger. Nothing is sent or blocked. */
export function FinanceAlertsPanel({ org, drivers }: { org: string; drivers: Driver[] }) {
  const today = londonDate();
  const [from, setFrom] = useState(() => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().slice(0, 10); }), [to, setTo] = useState(today);
  const valid = !!from && !!to && from <= to;
  const alerts = useQuery({ queryKey: ["driver-pay", org, "finance-alerts", from, to], enabled: valid, queryFn: () => payRpc("driver_pay_finance_alerts", { p_org_id: org, p_from: from, p_to: to }) });
  return <ControlSection title="Unusual finance activity" description="Prompts to look again, worked out from the ledger each time you open this. Not a finding of wrongdoing; nothing is sent, blocked or changed.">
    <div className="grid sm:grid-cols-2 gap-3"><Field label="From"><Input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={to} max={today} onChange={e => setTo(e.target.value)} /></Field></div>
    {!valid && <Notice error>Choose a start date on or before the end date.</Notice>}
    <LoadState loading={valid && alerts.isLoading} error={alerts.error} />
    {alerts.data?.length ? <Table headers={["Severity", "What happened", "Driver", "Amount", "When"]}>{alerts.data.map((a: FinanceAlert, i) => <tr key={a.code + ":" + (a.entity_id ?? i)}>
      <Cell><AlertSeverity severity={a.severity} /></Cell><Cell>{ALERT_LABEL[a.code] ?? readableState(a.code)}</Cell>
      <Cell>{driverName(drivers, a.driver_profile_id)}</Cell><Cell>{moneyAmount(a, a.amount_minor)}</Cell><Cell>{a.occurred_at.slice(0, 16).replace("T", " ")}</Cell></tr>)}</Table>
      : alerts.data && <Empty>Nothing unusual in this period.</Empty>}
  </ControlSection>;
}

function AlertSeverity({ severity }: Readonly<{ severity: FinanceAlert["severity"] }>) {
  const base = "inline-flex rounded-full px-2.5 py-1 text-xs font-medium";
  if (severity === "high") return <span className={base + " bg-danger-soft text-destructive"}>High</span>;
  if (severity === "medium") return <span className={base + " bg-warning-soft text-warning"}>Medium</span>;
  return <span className={base + " bg-muted text-muted-foreground"}>Low</span>;
}

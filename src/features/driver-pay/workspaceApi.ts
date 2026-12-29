import type { StatementPresentation } from "../../../supabase/functions/_shared/driverStatementPdf";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export interface HistoricalReceipt {id:string;driver:string;minor:string;method:string;reference:string;paid_on:string;parts:{job:string;run:string;ref:string;minor:string}[];reason:string}
export interface Driver { id: string; name: string; active: boolean }
export interface Segment { id: string; segment_no: number; planned_miles: string | null; pickup_address: string; delivery_address: string; driver_profile_id: string | null; agreement_version_id: string | null }
/** Other proof that stands in for missing delivery signatures. */
export interface UnsignedDelivery { id: string; proof: string; reason: string; confirmed_at: string }
export interface StandardReview {
  unsigned_delivery?:UnsignedDelivery|null;  segment:string;job:string;ref:string|null;fingerprint?:string;work_date?:string;miles?:number;amount?:Money;issue?:string;
}
export interface Money { currency: string; currency_exponent: number; gross_minor: string }
export interface JobCost { id: string; run_id: string; reference: string; vehicle_reg: string; job_date: string | null; status: string; driver_profile_id: string | null; planned_miles: string | null; planned_source: string; odometer_miles: string | null; segment_count: number; segments: Segment[]; direct_earnings: Money[]; logged_expenses: { currency: string; amount: string }[] }
/** A leg to approve or mark as already paid, with the evidence and amount shown on screen when it has them. */
export interface PaidItem { segment: string; fingerprint?: string; amount?: Money }
export interface PaidOutside { id: string; job_id: string; reference: string; vehicle_reg: string; job_date: string | null; driver_profile_id: string; paid_on: string; method: string; reason: string; amount: Money | null; reopened?: boolean }
export interface Earning extends Money { job_reference?: string | null; segment_id?: string | null; paid_outside?: boolean; settled?: boolean; /** A settlement still has to deal with it. */ to_settle?: boolean; id: string; driver_profile_id: string; event_kind: string; period_start: string; period_end: string; eligibility: string }
export interface Work { job_reference?: string | null; id: string; job_id: string; segment_id: string; driver_profile_id: string; work_date: string; evidence_fingerprint: string; review_state: string; source_state: string; agreement_version_id: string; calculation_context: Record<string, Json> }
/** What `calculate_v1` returns. */
export interface Calculation extends Money { lines: { kind: string; amount_minor: string }[]; deferred_components?: string[]; vat_mode?: string; vat_minor?: string }
export interface Evidence { fingerprint: string; unsigned_delivery?: UnsignedDelivery | null; event: string; planned_miles: number | null; work_date: string; driver_profile_id: string; pickup_inspection_id: string | null; delivery_inspection_id: string | null; split_proof_id: string | null; abort_stage_required?: boolean; abort_from_status?: string | null; waiting_free_minutes?: string | null; collected_on?: string | null }
export interface Expense { job_reference?: string | null; review_key?: string; id: string; job_id: string; driver_profile_id: string | null; date: string; category: string; amount: string; currency: string; funded_by: string; receipt_count: number; segment_ids: string[]; state: string; approval?: (Money & { id: string; eligibility: string }) | null }
export interface ExpenseReview extends Money { fingerprint: string; expense_id: string; expense_date: string; category: string; driver_profile_id: string; receipts: { id: string }[]; claimed_minor?: string; repaid_percent?: string; prior_approval_required?: boolean }
export interface DraftItem extends Money { kind: string; source_id: string; source_date: string; event_kind: string; carried_forward: boolean }
export interface DraftSnapshot { fingerprint: string; cutoff: string; period: { starts_on: string; ends_before: string; cycle: string }; items: DraftItem[]; exceptions: { kind: string; source_id: string; exception: string }[]; reconciliation?: (Money & { kind: string; source_id: string; original_draft_id: string; state: string })[]; totals: Money[] }
export interface Draft { status?: string; locked_id?: string | null; id: string; revision: number; created_at: string; latest: boolean; period: { starts_on: string; ends_before: string; cycle: string; driver_profile_id: string }; snapshot: DraftSnapshot }
export interface Cutoff { request_id?: string; driver_profile_id: string; starts_on: string }
export interface Agreement { id: string; version_no: number; effective_from: string; settlement_cycle: string; currency: string; currency_exponent: number; vat_mode: string; vat_rate: number|string; verified_reference: string; reason: string; rules: Json; activated_at: string }
export interface AgreementRecord extends Agreement { state: "active"|"scheduled"|"ended"|"cancelled"; activated_by_name: string|null; cancelled_at?: string; cancel_reason?: string; cancelled_by_name?: string|null }
export interface AgreementDraft { revision: number; payload: Json; updated_at: string; updated_by_name: string|null }
export interface AgreementHistory { versions: AgreementRecord[]; cancelled: AgreementRecord[]; draft: AgreementDraft|null }
export interface UpcomingJob { id: string; reference: string; job_date: string|null; pickup_city: string; delivery_city: string; rate_state: "locked"|"missing"|"open"; version_no: number|null; locked_at: string|null }
export interface LegDocument { id: string; stage: string; captured_at: string; review_status: string }


export interface CreditPreview { available_minor: string; offset_minor: string }
export interface LockReview { fingerprint: string; snapshot: DraftSnapshot; total: Money; credit: CreditPreview }
export interface UrgentReview { fingerprint: string; item: DraftItem; credit: CreditPreview }
export interface LockedLine { can_revise?: boolean; current_gross_minor?: string; id: string; source_kind: string; source_date: string | null; event_kind: string | null; gross_minor: string; net_minor: string; vat_minor: string; state: string }
export interface LockedSettlement extends Money {
 id: string; driver_profile_id: string; kind: string; approved_at: string; net_minor: string; vat_minor: string; due_minor: string; cash_minor: string;
 credit_minor: string; reduction_minor: string; payment_status: string; has_hold: boolean;
 period: Draft["period"] | null; lines: LockedLine[];
 corrections: { id: string; gross_delta: string; reduction_minor: string; created_at: string; reason: string }[];
}
export interface CorrectionReview extends Money { fingerprint: string; reduction_minor: string; credit_minor: string; additional_payable_minor: string; source_state: string }
// Batch 05: reviewed partial/replacement corrections, split-leg checks and finance alerts.
export interface MinorTriple { net_minor: string; vat_minor: string; gross_minor: string }
export interface PartialCorrectionReview extends CorrectionReview {
  linked?: { original: MinorTriple; corrected: MinorTriple; gross_minor: string; reduction_minor: string; credit_minor: string; additional_payable_minor: string };
  combined_minor?: string;
  credit_offset_minor?: string;
  correction_kind: "partial"|"replacement"; original: MinorTriple; corrected: MinorTriple; net_minor: string; vat_minor: string; settlement_due_minor: string }
export interface EarningCorrectionReview {
  unlocked_day?: { id: string; date: string } | null;
  job_id: string; agreement_version_id: string; original_facts: Record<string, Json>;
  documents: { id: string; filename: string | null; stage: string; captured_at: string }[];
  proposal: { id: string; document_id: string; approved_facts: Record<string, Json>; reason: string; recorded_by: string; recorded_at: string; is_own: boolean } | null;
  preview: PartialCorrectionReview | null; issue: string | null;
}
export interface CorrectionDetail { id: string; created_at: string; reason: string; gross_delta: string; reduction_minor: string; correction_kind: "full_reversal"|"partial"|"replacement"; corrected_gross_minor: string|null; original_gross_minor: string; evidence_reference: string|null }
export interface SplitLegStatus { segment_id: string; segment_no?: number; status: "not_split"|"proof_required"|"verification_required"|"disputed"|"verified"; planned_road_miles?: string; proof_id?: string; planned_by?: string; proof_recorded_by?: string;
 verification?: { id: string; outcome: string; confirmed_road_miles: string; route_evidence_reference: string; verified_by: string; verified_at: string; current: boolean } | null }
export interface FinanceAlert { code: string; severity: "high"|"medium"|"low"; occurred_at: string; driver_profile_id: string|null; entity_type: string; entity_id: string|null; currency: string; currency_exponent: number; amount_minor: string; detail: Record<string, unknown> }
export interface Payment extends Money { id: string; driver_profile_id: string; amount_minor: string; paid_on: string; bank_reference: string; advance_minor: string; allocations: { settlement_id: string; amount_minor: string }[]; reversal: { reversed_on: string; bank_reference: string } | null }
export interface DriverCredit extends Money { id: string; driver_profile_id: string; remaining_minor: string; source_kind: string; created_at: string }
export interface OpeningBalance { id: string; driver_profile_id: string; currency: string; currency_exponent: number; signed_minor: string; cutoff: string; reference: string }
export interface StatementPayload extends Money {
 settlement_id: string; organisation: string; driver_name: string; approved_at: string; kind: string; net_minor: string; vat_minor: string; period: Draft["period"] | null;
 summary: { due_minor: string; cash_minor: string; credit_minor: string; reduction_minor: string; payment_status: string };
 items: { description: string; service_date: string | null; net_minor: string; vat_minor: string; gross_minor: string }[];
 corrections: { date: string; gross_minor: string; applied_minor: string }[];
 payments: { date: string; amount_minor: string; reversed: boolean }[];
}
export interface Statement { id: string; issued_at: string; payload: StatementPayload; presentation?: StatementPresentation | null }
export interface FinanceRow extends Money { basis: string; account: string; net_minor: string | null; vat_minor: string | null }
export interface FinanceReport { from: string; to: string; rows: FinanceRow[] }
export interface CloseReview { fingerprint: string; ends_before: string; unpaid_count: number; held_count: number; imbalance_count: number; rows: FinanceRow[] }
export interface Reconciliation { driver_profile_id: string; currency: string; currency_exponent: number; obligations_minor: string; cash_minor: string; outstanding_minor: string; available_credit_minor: string; difference_minor: string }
export interface FinanceClose { id: string; ends_before: string; closed_at: string }

export interface AdvanceReversalReview extends Money {
 fingerprint:string;reversed_on:string;blocked:boolean;cash_reopened_minor:string;credit_reopened_minor:string;unused_credit_cancelled_minor:string;
 impacts:{settlement_id:string;cash_reopened_minor:string;credit_reopened_minor:string;due_before_minor:string;due_after_minor:string;blocked:boolean}[];
}
export type AccountingDestination="xero"|"quickbooks"|"sage"|"other";
export type AccountCodes=Record<"driver_remuneration"|"driver_expense_reimbursements"|"verified_opening_balance"|"external_driver_transfers",string>;
export interface AccountingMap {id:string;revision:number;destination:AccountingDestination;codes:AccountCodes;verified_reference:string}
export interface AccountingPackageReview {finance_close_id:string;mapping_id:string;mapping_revision:number;destination:AccountingDestination;from:string;to:string;fingerprint:string;rows:(FinanceRow & {account_code:string})[]}
export interface AccountingPackage {id:string;issued_at:string;payload:AccountingPackageReview;handoff?:{handed_off_on:string;external_reference:string}|null}
export interface AutomationSetting {
 id:string; driver_profile_id:string; enabled:boolean; cycle:string; first_starts_on:string; overdue_days:number;
 health:{status:string;code:string|null;checked_at:string;period_start:string|null}|null
}
/** One of the agreements a day's or period's jobs were planned under. Listed only when there are several. */
/** A retainer approved before the driver's first pay date changed. The new approval takes its place. */
export interface ReplacedRetainer { gross_minor: string; currency: string; currency_exponent: number; adjustments_minor: string | null }
export interface PeriodAgreement { version_no: number; starts_on: string; pays_period: boolean; jobs: number; currency: string; rates: { kind: string; unit: string; rate: string }[] | null }
export interface ReviewTask {kind:string;job_id?:string|null;job_reference?:string|null;source_id:string;driver_profile_id:string|null;service_date:string|null;code:string}
export interface FinalReview {
 fingerprint:string;last_service_date:string;items:DraftItem[];exceptions:DraftSnapshot["exceptions"];totals:Money[];credit:CreditPreview|null;prior_balances:Reconciliation[];
}
export interface FinalHistory {id:string;driver_profile_id:string;last_service_date:string;approved_at:string;settlement_id:string|null}
export interface ContributionAmounts {revenue_minor:string;remuneration_minor:string;expenses_minor:string;contribution_minor:string}
export interface ContributionLine extends ContributionAmounts {job_reference?:string|null;job_id:string;driver_profile_id:string|null;issues:string[]}
export interface ContributionTotal extends ContributionAmounts {jobs:number;jobs_with_issues:number}
export interface ContributionReport {from:string;to:string;currency:"GBP";currency_exponent:2;lines:ContributionLine[];rows:(ContributionTotal & {driver_profile_id:string|null})[];totals:ContributionTotal}
export interface StatementDeliveryStatus {driver_profile_id:string;account_email:string|null;verified_recipient:{id:string;email:string}|null;files:{statement_id:string;archived:boolean;pdf_sha256:string|null;status:string|null;provider_id:string|null;error_code:string|null;current:boolean}[]}
export async function driverStatementAction(body:{action:"archive"|"send";org_id:string;statement_id:string;recipient_id?:string;confirmed?:boolean;reason?:string;request_id?:string}):Promise<{pdf_base64?:string;status?:string}> {
 const {data,error}=await supabase.functions.invoke("driver-statement",{body});
 if(error)throw new Error(error.message);
 return data;
}
/** A finished job with no pay plan. "issue" says why it cannot be added yet. */
export interface CompletedJob { id: string; reference: string; vehicle_reg: string; status: string; pickup_city: string | null; delivery_city: string | null; started_at: string | null; version_no: number | null; issue: string | null }
type Scope = { p_org_id: string };
type DriverScope = Scope & { p_driver_profile_id: string };
type Requested = { p_request_id: string; p_reason: string };
export type CreditNetting = { request_id: string; driver_profile_id: string; currency: string; currency_exponent: number; applied_minor: string };
type SegmentScope = Scope & { p_segment_id: string };
type DraftScope = DriverScope & { p_cycle: string; p_starts_on: string };
type ExpenseScope = SegmentScope & { p_expense_id: string };
interface Contracts {
  driver_pay_get_earning_correction:[Scope & {p_line_id:string},EarningCorrectionReview];
  driver_pay_propose_earning_correction:[Scope & Requested & {p_line_id:string;p_approved_facts:Record<string,Json>;p_document_id:string},EarningCorrectionReview];
  driver_pay_review_partial_correction:[Scope & {p_line_id:string;p_corrected_net_minor:string;p_corrected_vat_minor:string},PartialCorrectionReview];
  driver_pay_approve_partial_correction:[Scope & Requested & {p_line_id:string;p_corrected_net_minor:string;p_corrected_vat_minor:string;p_fingerprint:string;p_evidence_reference:string;p_review_reference:string},Json];
  driver_pay_list_correction_details:[Scope & {p_settlement_id:string},CorrectionDetail[]];
  driver_pay_list_split_legs:[Scope & {p_job_id:string},SplitLegStatus[]];
  driver_pay_verify_split_leg:[SegmentScope & Requested & {p_proof_id:string;p_confirmed_road_miles:string;p_outcome:"verified"|"disputed";p_route_evidence_reference:string},SplitLegStatus];
  driver_pay_finance_alerts:[Scope & {p_from:string;p_to:string},FinanceAlert[]];
  driver_pay_review_advance_reversal:[Scope & {p_payment_id:string;p_reversed_on:string},AdvanceReversalReview];
  driver_pay_approve_advance_reversal:[Scope & Requested & {p_payment_id:string;p_reversed_on:string;p_bank_reference:string;p_fingerprint:string},Json];
  driver_pay_current_accounting_map:[Scope,AccountingMap|null];
  driver_pay_configure_accounting_map:[Scope & Requested & {p_destination:AccountingDestination;p_codes:AccountCodes;p_verified_reference:string},AccountingMap];
  driver_pay_review_accounting_package:[Scope & {p_finance_close_id:string},AccountingPackageReview];
  driver_pay_issue_accounting_package:[Scope & Requested & {p_finance_close_id:string;p_fingerprint:string},AccountingPackage];
  driver_pay_list_accounting_packages:[Scope,AccountingPackage[]];
  driver_pay_confirm_accounting_handoff:[Scope & Requested & {p_package_id:string;p_handed_off_on:string;p_external_reference:string},Json];
  driver_pay_statement_delivery_status:[Scope & {p_settlement_id:string},StatementDeliveryStatus];
  driver_pay_verify_statement_recipient:[DriverScope & Requested & {p_email:string|null;p_verified:boolean;p_reference:string},Json];
  driver_pay_job_costs: [{p_jobs:string[]},ContributionLine[]];
  driver_pay_profitability:[Scope & {p_from:string;p_to:string},ContributionReport];
  driver_pay_review_final_settlement:[DriverScope & {p_last_service_date:string},FinalReview];
  driver_pay_approve_final_settlement:[DriverScope & Requested & {p_last_service_date:string;p_fingerprint:string;p_review_reference:string},Json];
  driver_pay_list_final_reviews:[Scope,FinalHistory[]];
  driver_pay_list_automation:[Scope,AutomationSetting[]];
  driver_pay_source_jobs:[Scope & {p_sources:{kind:string;source_id:string}[]},{kind:string;source_id:string;job_reference:string|null;segment_no:number|null}[]];
  driver_pay_review_inbox:[Scope,ReviewTask[]];
  driver_pay_configure_automation:[DriverScope & Requested & {p_enabled:boolean;p_cycle:string;p_first_starts_on:string;p_overdue_days:number},Json];
  driver_pay_review_settlement_lock: [Scope & { p_draft_id: string }, LockReview];
  driver_pay_approve_settlement: [Scope & Requested & { p_draft_id: string; p_fingerprint: string; p_acknowledge_expenses: boolean }, Json];
  driver_pay_review_urgent_reimbursement: [Scope & { p_approval_id: string }, UrgentReview];
  driver_pay_approve_urgent_reimbursement: [Scope & Requested & { p_approval_id: string; p_fingerprint: string }, Json];
  driver_pay_list_locked_settlements: [Scope & { p_driver_profile_id: string | null; p_from?: string }, LockedSettlement[]];
  driver_pay_review_correction: [Scope & { p_line_id: string }, CorrectionReview];
  driver_pay_approve_correction: [Scope & Requested & { p_line_id: string; p_fingerprint: string; p_review_reference: string }, Json];
  driver_pay_history_register:[Scope,HistoricalReceipt[]];
  driver_pay_history_review:[DriverScope & Requested & {p_method:string;p_paid_on:string;p_minor:string;p_reference:string;p_parts:Json;p_void_id:string|null;p_similar:boolean},HistoricalReceipt];
  driver_pay_list_payments: [Scope & { p_driver_profile_id: string | null }, Payment[]];
  driver_pay_list_credits: [Scope & { p_driver_profile_id: string | null }, DriverCredit[]];
  driver_pay_record_payment: [DriverScope & Requested & { p_currency: string; p_currency_exponent: number; p_amount_minor: string; p_paid_on: string; p_bank_reference: string; p_allocations: Json; p_confirm_credit: boolean; p_confirm_similar: boolean }, Json];
  driver_pay_apply_available_credits: [DriverScope & Requested & { p_currency: string; p_currency_exponent: number }, CreditNetting];
  driver_pay_reverse_payment: [Scope & Requested & { p_payment_id: string; p_reversed_on: string; p_bank_reference: string }, Json];
  driver_pay_verify_opening_balance: [DriverScope & Requested & { p_currency: string; p_currency_exponent: number; p_signed_minor: string; p_reference: string }, Json];
  driver_pay_list_opening_balances: [Scope & { p_driver_profile_id: string | null }, OpeningBalance[]];
  driver_pay_issue_statement: [Scope & { p_settlement_id: string; p_request_id: string }, Statement];
  driver_pay_list_statements: [Scope & { p_settlement_id: string }, Statement[]];
  driver_pay_reconcile_finance: [Scope & { p_driver_profile_id: string | null }, Reconciliation[]];
  driver_pay_finance_export: [Scope & { p_from: string; p_to: string }, FinanceReport];
  driver_pay_review_finance_close: [Scope & { p_ends_before: string }, CloseReview];
  driver_pay_close_finance_period: [Scope & Requested & { p_ends_before: string; p_fingerprint: string }, Json];
  driver_pay_list_finance_closes: [Scope, FinanceClose[]];
  driver_pay_workspace_drivers: [Scope, Driver[]];
  driver_pay_workspace_jobs: [Scope & { p_from: string; p_to: string }, JobCost[]];
  driver_pay_jobs_to_review: [Scope, JobCost[]];
  driver_pay_workspace_leg_documents: [SegmentScope, LegDocument[]];
  driver_pay_amend_unused_cutoff: [DriverScope & Requested & {p_expected_request:string;p_starts_on:string;p_verified_reference:string}, Json];
  driver_pay_confirm_funding: [Scope & Requested & {p_expense_id:string;p_driver_profile_id:string|null;p_funded_by:string;p_expected:string},Json];
  driver_pay_review_additions: [Scope & {p_work_record_id:string;p_expected?:string;p_reason?:string;p_request_id?:string},{fingerprint:string;photos:number;damage:number;other:number}];
  driver_pay_list_paid_outside: [Scope, PaidOutside[]];
  driver_pay_mark_paid_outside: [DriverScope & Requested & {p_items:PaidItem[];p_paid_on:string;p_method:string}, Json];
  driver_pay_undo_paid_outside: [Scope & Requested & {p_entry_id:string}, Json];
  driver_pay_record_unsigned_delivery: [SegmentScope & Requested & {p_proof:string|null}, Json];
  driver_pay_standard_review: [DriverScope & {p_segments:string[]},StandardReview[]];
  driver_pay_approve_standard: [DriverScope & Requested & {p_items:{segment:string;fingerprint:string;amount:Money}[]},Json];
  driver_pay_preview_segment: [SegmentScope & {p_evidence_fingerprint:string;p_approved_facts:Json}, Calculation];
  driver_pay_preview_agreement: [Scope & { p_agreement_version_id: string; p_context: Json }, Calculation];
  driver_pay_workspace_cutoffs: [Scope, Cutoff[]];
  driver_pay_list_earnings: [Scope & { p_driver_profile_id: string | null; p_from?: string; p_to?: string }, Earning[]];
  driver_pay_list_work_records: [Scope & { p_driver_profile_id: string | null; p_from?: string; p_to?: string }, Work[]];
  driver_pay_list_expense_reviews: [Scope & { p_driver_profile_id: string | null }, Expense[]];
  driver_pay_list_settlement_drafts: [Scope & { p_driver_profile_id: string | null }, Draft[]];
  driver_pay_review_segment_evidence: [SegmentScope, Evidence];
  driver_pay_record_segment_work: [SegmentScope & Requested & { p_evidence_fingerprint: string; p_approved_facts: Json; p_review_reference: string }, Work];
  driver_pay_approve_segment_evidence: [Scope & Requested & { p_work_record_id: string; p_evidence_fingerprint: string }, Json];
  driver_pay_register_split_evidence: [SegmentScope & Requested & { p_pickup_document_id: string; p_delivery_document_id: string; p_review_reference: string }, Json];
  driver_pay_plan_job_segments: [Scope & Requested & { p_job_id: string; p_expected_run_id: string; p_split: Json }, Json];
  driver_pay_rebind_segment: [SegmentScope & Requested & { p_driver_id: string }, Json];
  driver_pay_review_aggregate: [DriverScope & { p_period_kind: string; p_period_start: string }, { fingerprint: string; agreement_version_id: string; context: Record<string, Json>; period_start?: string; overnight_only?: boolean; agreements?: PeriodAgreement[]; replaces?: ReplacedRetainer[] }];
  driver_pay_approve_aggregate: [DriverScope & Requested & { p_period_kind: string; p_period_start: string; p_source_fingerprint: string; p_day_fraction: string | null; p_review_reference: string }, Json];
  driver_pay_approve_adjustment: [Scope & Requested & { p_earning_id: string; p_amount: string; p_review_reference: string }, Json];
  driver_pay_review_expense: [ExpenseScope, ExpenseReview];
  driver_pay_approve_expense: [ExpenseScope & Requested & { p_fingerprint: string; p_review_reference: string; p_prior_approval?: string }, Json];
  driver_pay_review_settlement_draft: [DraftScope, DraftSnapshot];
  driver_pay_prepare_settlement_draft: [DraftScope & Requested & { p_fingerprint: string }, Json];
  driver_pay_set_pilot_cutoff: [DriverScope & Requested & { p_starts_on: string; p_verified_reference: string }, Json];
  driver_pay_list_agreement_versions: [DriverScope, Agreement[]];
  driver_pay_activate_agreement_version: [DriverScope & Requested & { p_effective_from: string | null; p_verified_reference: string; p_currency: string; p_currency_exponent: number; p_vat_mode: string; p_vat_rate: number; p_settlement_cycle: string; p_rules: Json }, Agreement];
  driver_pay_agreement_history: [DriverScope, AgreementHistory];
  driver_pay_agreement_upcoming_jobs: [DriverScope, UpcomingJob[]];
  driver_pay_completed_jobs: [DriverScope, CompletedJob[]];
  driver_pay_plan_completed_jobs: [DriverScope & Requested & { p_job_ids: string[] }, { job_id: string; issue: string | null }[]];
  driver_pay_save_agreement_draft: [DriverScope & { p_payload: Json; p_expected_revision: number }, { id: string; revision: number; updated_at: string }];
  driver_pay_discard_agreement_draft: [DriverScope & { p_expected_revision: number }, Json];
  driver_pay_cancel_agreement_version: [Scope & Requested & { p_version_id: string }, Json];
}

// The API returns at most 1,000 rows and does not say when it stopped, so a long
// list needs its next pages. Read-only lists only: a paged call runs again.
const PAGE = 1000;
// The longest lists work out one page at a time in the database.
const PAGED = new Set<string>(["driver_pay_list_earnings", "driver_pay_list_work_records", "driver_pay_workspace_jobs", "driver_pay_jobs_to_review"]);
const isList = (name: string) => name.startsWith("driver_pay_list_") || PAGED.has(name);
async function restOfList<K extends keyof Contracts>(name: K, args: Contracts[K][0], first: { id?: string }[]) {
  const key = (row: { id?: string }) => row.id ?? JSON.stringify(row);
  const rows = new Map(first.map(row => [key(row), row]));
  let page = first, read = first.length;
  // A page that isn't full is the last one.
  while (page.length >= PAGE) {
    const { data, error } = PAGED.has(name)
      ? await supabase.rpc(name as never, { ...args, p_limit: PAGE, p_offset: read } as never)
      : await supabase.rpc(name as never, args as never).range(read, read + PAGE - 1);
    if (error) throw new Error(error.message);
    page = data as unknown as { id?: string }[];
    read += page.length;
    // A record added between pages moves the others down one: keep each id once.
    for (const row of page) rows.set(key(row), row);
  }
  return [...rows.values()];
}

// The checked-in generated types predate Batch 01. Keep the new isolated
// contract explicit until a real release regenerates schema types.
export async function payRpc<K extends keyof Contracts>(name: K, args: Contracts[K][0]): Promise<Contracts[K][1]> {
  const { data, error } = await supabase.rpc(name as never, (PAGED.has(name) ? { ...args, p_limit: PAGE } : args) as never);
  if (error) {
    const messages: Record<string,string> = {
      DRIVER_PAY_HISTORY_DUPLICATE:"This reference already exists in the register or payment ledger.",
      DRIVER_PAY_HISTORY_CHANGED:"The job, assignment or receipt changed. Refresh and check the match.",
      DRIVER_PAY_HISTORY_INVALID:"Check the payment date, amount and allocations.",
      DRIVER_PAY_HISTORY_SIMILAR:"A matching date and amount already exist. Check for a duplicate.",
      DRIVER_PAY_CUTOFF_EXISTS: "First pay date already set. Refresh to see the saved date.",
      DRIVER_PAY_CUTOFF_IN_USE: "This date is in use. Reconcile balances, settlements and automation before changing it.",
      DRIVER_PAY_CUTOFF_CHANGED: "The first pay date changed. Refresh and review it again.",
      DRIVER_PAY_CUTOFF_REQUIRED: "Check the first eligible service date. It must fall before the end of this period.",
      DRIVER_PAY_VERIFIED_OPENING_REQUIRED: "Verify the opening balance for this driver and currency first, including zero.",
      DRIVER_PAY_PERIOD_NOT_CLOSED: "Choose a completed week or month.",
      DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED: "The delivery signatures are missing. Under Finished jobs to check, choose “Confirm the delivery another way” on this job first.",
      DRIVER_PAY_EXPENSE_CHANGED: "The expense or job run changed. Refresh before reviewing.",
      DRIVER_PAY_CHECK_DRIVER_PLAN: "Choose a driver assigned to the current pay plan.",
      DRIVER_PAY_EVIDENCE_CHANGED: "Evidence changed. Review the current job before proceeding.",
    };
    throw new Error(messages[error.message] ?? error.message);
  }
  const list = data as unknown;
  if (isList(name) && Array.isArray(list) && list.length >= PAGE) return await restOfList(name, args, list) as unknown as Contracts[K][1];
  return data as Contracts[K][1];
}
export function londonDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value;
  return [get("year"), get("month"), get("day")].join("-");
}
export function monthStart(date: string): string { return date.slice(0, 7) + "-01"; }
export function formatMinor(value: Money): string {
  if (!/^-?\d+$/.test(value.gross_minor) || !Number.isInteger(value.currency_exponent) || value.currency_exponent < 0 || value.currency_exponent > 4) return "—";
  const n = BigInt(value.gross_minor), negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(value.currency_exponent + 1, "0");
  const whole = value.currency_exponent ? digits.slice(0, -value.currency_exponent) : digits;
  const fraction = value.currency_exponent ? "." + digits.slice(-value.currency_exponent) : "";
  return (negative ? "−" : "") + (value.currency === "GBP" ? "£" : value.currency + " ") + BigInt(whole).toLocaleString("en-GB") + fraction;
}
export function mileageVariance(planned: string | null, actual: string | null): string {
  if (planned === null || actual === null || planned.trim() === "" || actual.trim() === "") return "—";
  const a=Number(actual), p=Number(planned);
  if (!Number.isFinite(a) || !Number.isFinite(p)) return "—";
  const difference = a-p;
  return (difference>0?"+":"") + difference.toLocaleString("en-GB", { maximumFractionDigits: 2 }) + " mi";
}
// Codes whose fix is an action, not just a label, get a full sentence.
/** Facts an agreement can need before pay can be worked out, by the name the server uses. */
export const PAY_FACTS = [["approved_hours","Approved working hours"],["approved_wait_hours","Total waiting hours"],["approved_overnights","Overnight count"],["approved_reposition_miles","Approved repositioning miles"],["agreed_abort_hours","Agreed abort hours"]] as const;
export const PAY_FLAGS = [["bank_holiday","Bank holiday"],["urgent","Urgent job"]] as const;
const needed = (label: string) => `This agreement needs “${label}”. Review the evidence again, fill it in under Additional verified pay facts and record the work, then approve it.`;
const DAY_FRACTION = "Enter a day fraction above 0 and up to 1, such as 0.5. If the agreement only pays full days, enter 1.";

const OVERRIDDEN = "This job's status was changed by a super admin and it hasn't been closed since. Open the job, review its POD and close it, then approve the pay.";
const NOT_DELIVERED = "This job isn't marked as delivered. Finish the delivery, or close the job, then approve the pay.";

const explainedStates: Record<string, string> = {
  DRIVER_PAY_PAID_OUTSIDE_INVALID: "Enter the date paid, how it was paid and a note of at least 5 characters.",
  DRIVER_PAY_PAID_OUTSIDE_SPLIT: "A split job can't be marked as already paid. Review each leg instead.",
  DRIVER_PAY_PAID_OUTSIDE_TERMS: "This job has no agreement, or the driver is paid by the day, week or month. It can't be marked as already paid on its own.",
  DRIVER_PAY_PAID_OUTSIDE_ALREADY: "One of these jobs is already marked as paid. Refresh and check the list.",
  DRIVER_PAY_PAID_OUTSIDE_SETTLED: "This job is already in an approved settlement. Record the payment under Payments. If the driver was already paid another way, reverse its line under Settlements first, then mark it here.",
  DRIVER_PAY_SETTLED_BEFORE_REOPEN: "This job was paid in a settlement before it was reopened. Reverse its line in that settlement under Settlements, then settle this pay.",
  DRIVER_PAY_PAID_OUTSIDE_CHANGED: "This job's paid status has changed. Refresh and check the list.",
  DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED: OVERRIDDEN, "held:DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED": OVERRIDDEN,
  DRIVER_PAY_WORK_NOT_PERFORMED: NOT_DELIVERED, "held:DRIVER_PAY_WORK_NOT_PERFORMED": NOT_DELIVERED,
  DRIVER_PAY_UNSIGNED_INVALID: "Choose the proof you have and write a note of at least 5 characters.",
  DRIVER_PAY_UNSIGNED_NOT_FOUND: "This job has changed or has more than one leg, so its delivery can't be confirmed here. Refresh and check the job.",
  DRIVER_PAY_UNSIGNED_CHANGED: "This delivery has been signed, confirmed or undone since you opened it. Refresh and check the list.",
  DRIVER_PAY_UNSIGNED_IN_USE: "The pay for this job has already been approved. Correct it in the Earnings ledger instead.",
  DRIVER_PAY_BATCH_CHANGED: "A job or its pay changed, so nothing was saved. Check the list and try again.",
  ...Object.fromEntries(PAY_FACTS.map(([key, label]) => [`DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:${key}`, needed(label)])),
  ...Object.fromEntries(PAY_FLAGS.map(([key, label]) => [`DRIVER_PAY_CALC_MISSING_OR_INVALID_FLAG:${key}`, needed(label)])),
  "DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:planned_miles": "Route miles are missing. Check the route on the job first.",
  "DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:day_fraction": DAY_FRACTION,
  DRIVER_PAY_CALC_INVALID_DAY_FRACTION: DAY_FRACTION,
  DRIVER_PAY_CALC_NOT_APPLICABLE: "No pay in this driver's agreement covers this work. Check the agreement first.",
  "PERMISSION_DENIED: driver_pay.calculation.preview": "Your account can't preview driver pay. Ask a super admin to allow “Preview driver pay calculations”.",
  DRIVER_PAY_PRIOR_APPROVAL_REQUIRED: "This agreement repays this expense only when it was agreed first. Record who agreed it and when.",
  DRIVER_PAY_EXPENSE_POLICY_NOT_ELIGIBLE: "This driver's agreement does not repay this type of expense.",
  "DRIVER_PAY_CALC_MISSING_OR_INVALID_FLAG:abort_at_collection": "Record whether the driver reached collection. Review the evidence again, answer that question and record the work, then approve it.",
  DRIVER_PAY_DRAFT_CHANGED: "This draft was changed on another screen, so it was not overwritten. Go back to Agreements to open the latest draft.",
  DRIVER_PAY_FIXED_ABORT_FEE_REQUIRED: "Daily, guaranteed and retainer pay need a fixed fee for aborted jobs.",
  DRIVER_PAY_START_BOUNDARY_REQUIRED: "This change would mix two agreements in one day or pay period. Go back to Structure and choose one of the listed start dates.",
  DRIVER_PAY_JOB_PAY_REQUIRED: "A minimum job payment or percentage needs mileage, job or hourly pay to work from.",
  DRIVER_PAY_CANCEL_LATER_VERSION_FIRST: "Cancelling this would leave the next version starting part-way through a pay period. Cancel the later version first.",
  DRIVER_PAY_AGREEMENT_ALREADY_STARTED: "This version has already started, so it cannot be cancelled. Create a new version to change the rate.",
  DRIVER_PAY_AGREEMENT_CANCELLED: "This version was cancelled. Review the terms and activate again.",
  DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING: "Another version already starts at or after this time. Choose another start date.",
  DRIVER_PAY_EFFECTIVE_DATE_TOO_OLD: "An agreement can start up to a year ago. Choose a later date.",
  DRIVER_PAY_BACKDATE_TERMS_MISMATCH: "These terms would change part-way through a pay period when the next version starts. Keep that version's settlement cycle and currency, without daily or retainer pay.",
  DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION: "Collected before any agreement started.",
  DRIVER_PAY_COLLECTION_TIME_REQUIRED: "No collection inspection time is recorded.",
  DRIVER_PAY_ROUTE_MILES_REQUIRED: "Route miles are missing. Check the route on the job first.",
  DRIVER_PAY_PAST_SPLIT_NOT_SUPPORTED: "A split journey must be planned before work starts.",
  DRIVER_PAY_CUTOFF_TOO_OLD: "Choose a date within the last year.",
  DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE: "This driver is not active, so their agreement cannot be changed.",
  DRIVER_PAY_UNUSED_CREDIT_AVAILABLE: "This driver has unused correction or negative-period credit that can pay this settlement. Apply available credit first, then record only the remaining cash.",
  DRIVER_PAY_AGGREGATE_MIXED_MONEY: "Jobs on this day were planned under agreements with a different currency or VAT, so the daily guarantee cannot add them together. Check both agreements.",
  DRIVER_PAY_AGGREGATE_RETAINER_ENDED: "This retainer ended before the period began. A job left over from the old agreement does not bring the retainer back.",
  DRIVER_PAY_RETAINER_START_CHANGED: "The first pay date changed after this retainer was approved. Review its week or month again under Daily / retainer entitlement.",
  DRIVER_PAY_NARROW_PROFITABILITY_RANGE: "These dates have more than 10,000 jobs. Choose a shorter range.",
  DRIVER_PAY_ENTITLEMENT_REVERSED: "This line was corrected to zero after verified review. A zero entitlement is final and cannot be revised again.",
};
export function readableState(state: string): string {
  if (explainedStates[state]) return explainedStates[state];
  return state.replace(/^held:DRIVER_PAY_/, "Held: ").replace(/^DRIVER_PAY_/, "").replace(/_/g, " ").toLowerCase();
}

export const driverName = (drivers: Driver[], id: string | null) => drivers.find(d => d.id === id)?.name ?? "Unassigned";

# Batch 07: guided agreement workflow

Replaces the single agreement form with Structure, Rates, Expenses and Review steps, plus drafts,
cancel before start, readable history, copy terms and a PDF record.

## Database (`20261223210000_driver_pay_07_agreement_workflow.sql`)
- `driver_pay.agreement_drafts`: one shared draft per driver. Never payable. A stale save is refused (`DRIVER_PAY_DRAFT_CHANGED`).
- `driver_pay.cancelled_agreement_versions`: a version cancelled strictly before its start is moved here whole, with
  reason, person and time. Existing readers of `agreement_versions` need no change, because the row is gone from that table.
  Foreign keys refuse the move if anything uses the version. Version numbers are never reused.
- Activation refuses daily, guaranteed or retainer pay with the `full_agreed` abort rule (`DRIVER_PAY_FIXED_ABORT_FEE_REQUIRED`):
  such terms activated before but could not be calculated when a job was aborted.
- `driver_pay_agreement_history` and `driver_pay_agreement_upcoming_jobs` are read only.
- Rollback: `supabase/rollback/…down.sql`. It deletes drafts and keeps the cancellation table if it holds history.

## Rules the screens rely on
- A rate is locked at assignment (automation on) or when the pay plan is made. It does not follow the job date.
- Start times are entered in UK time and sent with an explicit offset.
- Example earnings use `calculationV1.ts`. Incomplete rates show as unknown, never £0.
- Money and wording rules live in `agreementModel.ts` (pure, tested).

## Release
Apply the migration before the screens: they call the new RPCs. Production needs separate owner approval.

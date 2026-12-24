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
Apply the migration before the screens: they call the new RPCs. Apply 07b straight after 07. Production needs separate owner approval.

## Clashing options (07b, `agreementLocks.ts`)
One pure module decides what is locked (`locksFor`), moves a form off a clash and says what changed (`settle`), and
restricts start dates (`startRule`). Locked options stay visible with the reason. Automatic changes can be undone.

| Choice | Effect |
| --- | --- |
| Daily, retainer or daily guarantee | Full abort fee locked; a fixed fee is required (0 is allowed) |
| No mileage, job or hourly pay | Job minimum locked; percentage premiums become fixed amounts, and the old number is cleared |
| Per job only | Job minimum locked (it would add nothing), unless a special job rate exists |
| Daily rate without job pay | Daily guarantee locked (same reason), unless a special daily rate exists |
| Top-up not above the pay it tops up | Refused |
| Daily pay in the old or new version | Starts at UK midnight |
| Retainer in the old or new version | Starts on a Monday (weekly) or the 1st (monthly) |
| Settlement cycle change | Starts on a Monday that is the 1st: settlements refuse a period with both cycles |
| Currency change | Starts at a settlement period boundary: a settlement holds one currency |
| Hybrid with two pay types | Remove locked |
| Pay type removed | Its special rates are removed. Retainers cannot vary by customer |
| GBP | Two decimal places |
| No expenses chosen | Receipt switch locked |

`20261223230000_driver_pay_07b_agreement_rule_locks.sql` enforces the parts that would break calculation or settlement
with a trigger on `agreement_versions`: job pay for minimums and percentages, and period boundaries, including when a
cancellation makes two versions adjacent. A first agreement has no start restriction. Past starts: see BATCH-09-BACKDATED-AGREEMENTS.md.

Rates lock at assignment, so a boundary alone cannot stop mixing: a job assigned before the start but dated after it keeps
the old version. Review lists those jobs and offers the first start after them. Jobs assigned later, but before the start,
can still cause it; approval then holds that day or period rather than paying it wrongly.

## Flat fee + mileage, calculator and reference
- "Flat fee + mileage" pays a fee that covers the first miles of a job, then a rate for each mile after. It is stored as
  `per_job` plus `per_mile` bands whose first band pays 0, so the pay engine and database need no change. It differs from
  a minimum job payment, which only tops short jobs up. The minimum is locked when a flat fee is used.
- The rate calculator edits the draft's own rates and prices the organisation's latest 50 jobs with a measured route
  (`jobs.route_distance_miles`, read only). It shows only where distance alone decides the pay.
- The signed agreement reference is filled in as `AGR-<first 6 of driver id>-V<version>`. A typed reference is kept.

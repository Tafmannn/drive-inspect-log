# Driver Pay Batch 06 — integration and correction safeguards

## Authority and scope

Owner approved Batch 06 and explicitly chose to block unverified earnings
corrections and retain independent second-admin split mileage verification.
Starting point: PR #225, commit `3c23febdda8d16e18b33a80b74a646d5779a9a82`,
which already includes production main `5103e190ad5c983db677a6f18f9af6b8c6935071`
and subsequent dependency hardening and SonarQube diagnostics.
This is a development-only continuation; do not merge to main: its Supabase
Git integration automatically migrates production. No real money, email or
hosted database writes are authorised by this checkpoint.

## 06a — verified correction source

- New forward-only migration `20261219033232_driver_pay_06_verified_corrections.sql`.
  Previously applied Batch 05 migrations remain unchanged.
- Earnings replacement/partial corrections are refused by the review AND
  approval path until the historical-agreement, corrected-evidence
  recalculation workflow is built. Existing exact full reversals are unchanged.
  Do not use arbitrary adjustments to bypass this gate.
- Reimbursement correction inputs are a cross-check, not an authorised amount:
  recalculate from the current eligible expense and receipt records using the
  original agreement, assignment, claimant, date, currency, job and run.
  Reimbursement VAT is not an extra wage tax. A reviewer must still inspect
  the receipt itself; neither OCR nor external verification is implied.
- Bind the current source evidence fingerprint into the review and immutable
  correction detail. If a source changes before approval, re-review is required.
  Stale evidence after approval holds the original and any additional correction
  lock; consumed correction credits also hold dependent settlements, and stale
  correction credits block future lock/credit preview. Profitability flags
  unverifiable corrected sources rather than automatically treating them as
  payable. Historical unverified partial corrections are held, not deleted.
- UI permits only uncorrected reimbursement lines and positive exact amounts;
  the independent split-mileage gate remains unmodified.
- Rollback restores prior functions only when there is no partial correction
  history. The historical Batch 05 synthetic ledger arithmetic rehearsal
  runs under its old definitions inside a rolled-back, disposable transaction;
  the new guards independently refuse arbitrary earnings and missing sources.

## Validation performed, synthetic local only

- Fresh PostgreSQL rehearsal of all 153 migration versions (baseline manifest
  plus post-baseline migrations). All 68 SQL scenario PASS markers, including
  rollback/re-apply and split verification.
- Real loopback GoTrue and PostgREST: 239 checks PASS, including mismatching
  amount, changed receipt review, concurrency/idempotency, held corrected
  settlement, and stale correction credit refusal. No hosted credentials.
- Application baseline full run exposed two POD smoke-test timeouts; a
  15-second local test budget run passed all 2,729 tests. Final correction UI
  targeted run: 45 tests pass. Production build passes. Release static checks
  including migration order, rollback coverage, dependency audit and
  committed-secret scan pass. No inference of hosted runtime or CI success.
- The POD smoke test now explicitly rejects image fetches using synthetic
  offline responses; its original fixture otherwise attempted real HTTP
  requests when the resolver returned null. No production POD code changed.

## 06b — verified direct earnings

Migration 20261219042513 adds an append-only proposal for individual segment
and abort facts. An administrator checks an operational job document. A second
administrator approves the server-calculated difference using the locked
agreement. The existing split mileage verification still applies. The system
checks document metadata and relies on human review for the contents.
A changed source holds the affected obligations. Rollback refuses to remove
proposal history. The earlier 06a earnings hold still applies to unsupported
cases. The disposable PostgreSQL and Auth/PostgREST tests use synthetic
original locks and real correction RPCs. No hosted writes.

## Remaining release gates

1. Draft PR CI on this exact head; require all database, API, release and
   build/SonarQube checks. Retest combined branch after any main movement.
2. Extend recalculation to aggregate periods and related adjustments.
   Keep those cases held until the whole period can be verified. Multiple
   corrections and downstream reversals remain design decisions, not silent
   mutations. A previously corrected source that becomes stale needs an
   authorised reconciliation workflow before any release.
3. Re-confirm staging identity, backup and migration history; apply only
   reviewed forward migrations. Separately deploy the exact reviewed
   driver-statement Edge Function to staging (not production), verify account
   scope, archive/duplicate protection, statement payload integrity and
   private delivery controls. Keep sending disabled unless a synthetic
   allowed recipient and explicit dispatch approval are available.
4. Synthetic staged browser QA with admin A/B and super admin, no live pay,
   opening balances, full settlement/payment/correction/statement/export cycle,
   plus admin-only and tenant isolation checks. Confirm alert thresholds.
5. Owner-authorised 1–2 driver pilot only after sign-off. No production merge,
   feature enablement or real payouts without separate express approval.

## 06c — period checks for direct corrections

The server rebuilds each affected approved day or retainer period from its
original work sources and agreement. It checks the planned split legs again
and includes the recalculated period in the proposal evidence. A correction
can proceed through independent review when the aggregate entitlement stays
unchanged. For example, a £15 daily guarantee allows a change from £20 to
£30 base pay. Reducing that £20 to £10 requires a linked £5 top-up and
the single-line request is refused. Period adjustments, another corrected
line in the period, missing approvals or stale evidence require reconciliation.
No new daily or retainer payment is generated by this workflow.

## 06d — linked daily guarantee corrections

This supersedes the 06c single-line restriction when both original earnings
are locked. A change to a segment can recalculate the same driver's daily
top-up under the original agreement. Independent approval binds both
amounts, current balances and evidence. Older single-line confirmations
cannot approve this review. The two corrections share a transaction and
review fingerprint. Credits are applied after both entries exist.

Synthetic SQL scenarios cover a paid offset, an unpaid increase with a
zeroed top-up, failure on the second insert, stale evidence and exact retry.
Missing period locks, unrelated adjustments, prior corrections in the same
period and unsupported changes remain blocked. No automatic payment.

## 06e — successive verified earnings revisions

A later correction starts from the last posted amount, including the current
daily top-up. Other corrected jobs in that day contribute their latest approved
base components. Historical reviews use their own immutable proposal and
evidence hashes. A pending proposal does not replace a posted review.
Fixed adjustment events remain separate and are checked under their original
agreement. Full reversals, stale proof and unsupported expense revisions stay
protected. Draft lookup identifies the latest open revision containing the
unlocked daily entitlement. Staff must still review the complete draft. When
no unique draft is found, prepare or reconcile the correct period first.

Run the disposable SQL suite and driver-pay HTTP checks before release.
Rollback refuses to discard earnings proposal history. Do not apply a
rollback to a populated ledger without a separate recovery review.

## 06f — correction credit netting, payment guard and verified zero

Independent end-to-end testing of 06e found two gaps. Migration
`20261219110000_driver_pay_06_payment_credit_guard.sql` closes them.

1. **Cash beside an unused correction credit.** A paid line revised up and
   then down left the +delta obligation unpaid beside a larger correction
   credit. The obligation could then be paid in cash, paying the driver for
   work the ledger already showed as overpaid. The ledger still reconciled, so
   nothing flagged it. Now:
   - a new correction credit is applied straight away to the driver's
     outstanding unheld settlements, oldest first;
   - a payment allocation is refused with `DRIVER_PAY_UNUSED_CREDIT_AVAILABLE`
     while an unused correction credit could pay that settlement;
   - `driver_pay_apply_available_credits` lets an admin apply all available
     credit, advances included, now. It is idempotent by request id and
     audited as `credit_netting`. The Payment History tab has an
     "Apply available credit" action.

   Advance and opening credits keep their existing behaviour: they offset
   later locks and do not block cash against an existing settlement. A held
   (stale) correction credit is never spent; netting waits until it is
   reviewed.
2. **A revised line could not be taken to zero.** Full reversal refuses a
   line that already has a revision (`LINE_ALREADY_CORRECTED`), and a zero
   revision was refused (`USE_FULL_REVERSAL`), so a job later found not done
   could not be removed. A zero revision of an earning that already has a
   correction is now allowed through the same verified, independently
   approved recalculation. The ledger constraint accepts a zero corrected
   amount only with a source evidence fingerprint or a linked parent. Zero is
   final: a later revision is refused with `DRIVER_PAY_ENTITLEMENT_REVERSED`.

Tests: `supabase/tests/driver_pay_06_payment_credit_guard.sql`, the rollback
rehearsal, and scenarios S1–S6 in `scripts/free-tier/driver-pay-http.mjs`
(revisions, payment after revision, racing approvals, zeroing, independence,
rejected evidence).

The rollback refuses if a zero, unlinked correction detail exists. The same
caution as 06e applies: no rollback on a populated ledger without a separate
recovery review.

## 06g — negative period credits netted like correction credits

Owner decision, 21 Dec 2026, after the Driver Pay audit. Migration
`20261221200000_driver_pay_06g_negative_period_credit_netting.sql`.

**The gap.** When a locked settlement nets below zero, for example when a
negative adjustment is larger than the period's work, the shortfall becomes a
`negative_settlement` credit. Until now that credit only offset the driver's
*next* lock. Cash could still be recorded in full against an older
outstanding settlement, paying the driver while the ledger already showed
money owed back. It was the same pattern 06f fixed for correction credits.

**Now**, exactly as for correction credits:
- a new negative period credit is applied straight away to the driver's
  outstanding, unheld settlements, oldest first;
- a payment allocation is refused with `DRIVER_PAY_UNUSED_CREDIT_AVAILABLE`
  while an unused negative period credit could pay that settlement. The
  admin uses "Apply available credit" (audited, idempotent), then records only
  the remaining cash.

A negative period credit whose own settlement is **held** (a source changed)
is neither spent automatically nor allowed to block cash; it waits for
review. Advance and opening credits are unchanged. The migration moves no
existing money: production held no driver credits on 21 Dec 2026, and any
unapplied credit elsewhere is surfaced by the payment guard for an admin to
apply.

Tests: `supabase/tests/driver_pay_06g_negative_period_credit.sql`, run from
the earnings chain after 06f. It covers netting through the real lock path,
the payment guard, idempotent netting, held credits, advances and
reconciliation, and fails against the 06f definitions. Both rollback
rehearsals roll 06g back first and re-apply it last. Rollback
(`supabase/rollback/20261221200000_…down.sql`) restores the 06f definitions
and moves no data: allocations already made remain valid.

Validation, disposable local only: production baseline restored on
PostgreSQL 17 with 41 post-baseline migrations replayed, full
`run-local-scenarios.sh` PASS, release validation static suites PASS. Not yet
on staging or production; release through staging first.

## SonarQube triage of PR #225 (116 open issues, none high or blocker)

CI now lists the PR's open issues on every scan (Build › SonarQube ›
"List open SonarQube issues for this PR").

Fixed:
- S6551 (7): pay facts are shown through `factText`, so a non-scalar value
  appears as JSON, never `[object Object]`, in the before/after comparison.
- S1128 (2): unused imports removed.
- S7503 (1): `saveArchivedPdf` is no longer needlessly async.

Checked and left as is:
- S2681 (4): one-line `if (error) throw …; return data;`. The second
  statement is meant to run unconditionally. False positive.
- S7758 (1): `charCodeAt` is correct when decoding base64 to bytes.
- S6767 (1): `refresh` belongs to a props type shared by three components.

Style only, deferred: S6759 read-only props (84), S3358 nested ternaries
(5), S6819/S6845 role and tabIndex markup (4), S6353 regex shorthand (4),
S6754 useState naming (2), S6582 optional chain (1), S5906 test matcher (1).
None affects money handling.

## Owner decisions, 19 Dec 2026

Batches 01–06 and 06f went to production in #225. Production is on
migration `20261219110000`, and Driver Pay is **off** (no
`DRIVER_PAY_ENABLED` row).

### 1. Finance alert thresholds: approved for the pilot

The 05d thresholds are approved as they are:

| Alert | Rule | Severity |
|---|---|---|
| Unusually large transfer | more than 3× the driver's median earlier transfer (needs 3 or more) | medium |
| Large correction | a reduction of half or more of the original item | medium |
| Out-of-hours activity | approval or transfer recorded 22:00–06:00 Europe/London | low |

They only prompt a super admin to review; they block, send and change
nothing. **Review after the first two monthly finance closes**, using the
alerts actually raised.

### 2. Driver Pay in production: stays off until a parallel pilot matches

Not switched on yet, because:
- production has no verified agreements or cutoffs, so every driver would
  be blocked (legacy rates are never used automatically);
- testing so far used synthetic data and staging only.

Switch-on criteria:
1. Record verified agreements and a pilot cutoff for 1–2 drivers.
2. Run one weekly cycle in parallel with the current manual pay.
3. Switch on (super admin: Super Admin › Settings › Feature switches,
   `/super-admin/settings`, `DRIVER_PAY_ENABLED`)
   only when the Driver Pay settlement matches the manual pay to the penny.
   Any difference is investigated first.

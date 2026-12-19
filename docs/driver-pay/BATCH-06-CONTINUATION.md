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

## Remaining release gates

1. Draft PR CI on this exact head; require all database, API, release and
   build/SonarQube checks. Retest combined branch after any main movement.
2. Implement verified revised earning evidence/recalculation, including
   aggregate periods, original locked rates, and independent split evidence.
   Until that exists, the earnings correction hold is intentional. Multiple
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

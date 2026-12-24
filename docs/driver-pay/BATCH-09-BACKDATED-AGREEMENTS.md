# Batch 09: past agreement dates and finished jobs

Owner request, 24 Dec 2026. Migration `20261224220000_driver_pay_09_backdated_agreements.sql`.

- **Agreement start:** up to 366 days back. If a version starts later, the backdated one covers only the
  time until it begins. Versions, locked rates and approved earnings are never changed.
- **Fit:** its terms must meet the versions on both sides at a pay period boundary when a cycle, currency,
  daily or retainer change is involved (`DRIVER_PAY_BACKDATE_TERMS_MISMATCH`).
- **Finished jobs:** `driver_pay_completed_jobs` lists them, `driver_pay_plan_completed_jobs` adds up to 200.
  Each takes the agreement in force at its collection inspection (or abort time), taken from evidence and not
  typed in. A rate captured at assignment still wins. Audited as `rate_locked_after_work`.
- **Refused:** no agreement then, no collection time, missing route miles for mileage pay, split journeys.
  Jobs in progress still cannot be planned.
- **First pay date:** may be up to 366 days back. Settlements ignore work before it, and it cannot be changed.
- **Unchanged:** every job's evidence is still reviewed and approved in Earnings before it is payable.

Axentra cannot know what was paid outside it. The screens ask staff to leave out jobs already paid.

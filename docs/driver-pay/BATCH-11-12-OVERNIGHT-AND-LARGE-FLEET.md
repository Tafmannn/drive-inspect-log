# Batches 11 and 12: overnight jobs and large fleets

Owner request, 27 Dec 2026, after a simulated two weeks of pay for 200 drivers.
Migrations `20261227190000_driver_pay_11_overnight_jobs.sql` and
`20261227200000_driver_pay_12_large_fleet_reads.sql`. On staging since 27 Dec 2026, not on production.

**Release order:** database first, then the app. The new screens send dates and pages that the old functions refuse.
The current app keeps working on the new database. Roll back in the opposite order.

## 11: jobs that run past midnight

- **Before:** a job collected before midnight and delivered after it was refused when the agreement had a day
  rate, daily guarantee, retainer, or a weekend or bank holiday extra. It could not be approved, so it blocked
  the driver's whole pay period.
- **Now:** it counts on the day it was **delivered**, as it already did for every other agreement, for the jobs
  list and for pay periods. One job has one work date and is never counted on two days.
- **Consequence to know:** a day-rate driver who works Monday and delivers an overnight job at 00:30 on Tuesday
  earns Tuesday's day pay as well, even with no other work that day. Each day is still approved by a person, and
  the review says when a day's only work was collected the day before (`overnight_only`).
- The job review shows the collection day when it differs (`collected_on`). Both notes sit outside the evidence
  fingerprint, so nothing already approved changes or goes on hold.
- Rollback is refused once such a job has been approved (`DRIVER_PAY_OVERNIGHT_JOBS_ALREADY_APPROVED`).

## 12: company-wide screens

- A day's completeness check read every job in the organisation; it now reads that driver's jobs.
- Balances no longer re-check evidence they do not use, and the to-do list, settlements and profitability check
  each source once.
- Earnings, work and settlement lists accept dates (`p_from`, `p_to`). Work waiting for approval and settlements
  still owed are always listed. Without dates the lists return everything, as before. Batch 16 does the same for
  approved pay not settled yet.
- The app reads long lists in pages of 1,000. Before, rows past 1,000 were dropped with no warning. Earnings, work
  and jobs work out only the page asked for (`p_limit`, `p_offset`).
- The heavy reads may run for up to 30 seconds through the API.

No pay rule, amount, hold or fingerprint changes in batch 12.

## Known limits when this was written

Batches 13 and 14 fix these, except that browser drawing time is still not measured. See
`BATCH-13-14-CHANGED-RATES-AND-LONG-HISTORY.md`.

- The to-do list re-checks every settlement ever made, so it slows down as history grows. At 200 drivers that is
  roughly 1.2 seconds for each week of pay, so it would reach the 30 second limit after about five months.
- Times below cover the database and API, not the browser drawing several thousand table rows.
- Profitability still refuses more than 2,000 jobs at once.
- The automatic draft job prepares 20 drivers an hour.
- A driver whose day-rate terms change can hold jobs from both agreements on one day
  (`DRIVER_PAY_AGGREGATE_MIXED_AGREEMENTS`). An overnight job delivered on the first day of new terms does this.

## Evidence

Local simulation, 200 drivers over two weeks (2,583 jobs, 410 settlements). See `scripts/driver-pay-sim`.

| Read | Before | After |
| --- | --- | --- |
| To-do list | 18.5 s | 4.1 s |
| Earnings, two weeks | 8.2 s, first 1,000 rows only | 2.7 s, all 3,060 |
| Settlements | 18.5 s | 1.6 s for the last four weeks and anything owed |
| Reconciliation | 9.0 s | under 0.1 s |

The API cancels ordinary calls after 8 seconds, so each of the "before" reads failed. On data with changed evidence,
corrections and reversed payments, 6,992 results from before and after batch 12 were identical, as were 8,244 list rows.

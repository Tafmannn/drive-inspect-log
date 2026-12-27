# Batches 13 and 14: changed day rates and long history

Owner request, 27 Dec 2026: fix the four known limits left by batches 11 and 12.
Migrations `20261227210000_driver_pay_13_two_agreements_one_day.sql` and
`20261227220000_driver_pay_14_long_history.sql`. Not yet applied to staging or production.

**Release order:** batches 11 to 14 in number order, then the app. The current app keeps working on the new database.
Roll back in the opposite order. All four were renumbered to run after `20261227110000_driver_pay_jobs_to_review.sql`,
which production and staging already have: batch 12 first had that same number and would have been skipped.

**Not yet combined with "already paid outside Axentra"** (`20261227183000_driver_pay_paid_outside.sql`, branch
`claude/great-wozniak-73tc69`). Both change the same functions. Batch 11 refuses to start if that rule is present
(`DRIVER_PAY_PAID_OUTSIDE_RULE_WOULD_BE_LOST`), and that update refuses to run on top of these. Whichever is released
second has to be adapted first.

## 13: one day with jobs under two agreements

A new rate starts at midnight, but a job can already be planned, or collected overnight, under the old agreement.
If its day also had a job under the new one, the day was refused and the driver's pay period could not be approved.

**Rule (a pay decision, so check it before release):**

- The day is paid **once**, on the agreement in force when that day began. A changed retainer works the same way for its
  week or month.
- Each job keeps its own mileage, job or hourly pay from the agreement it was planned under.
- If only one of the agreements pays by the day, that one pays the day.
- A daily guarantee counts the job pay from both agreements.

Example: £120 a day becomes £150 on Monday. Monday has one job planned the week before and one planned that morning.
Monday pays £150 once.

- The reviewer sees each agreement, its rate, its jobs and which one pays the day, and still approves it.
- Corrections recalculate the day on the agreement that paid it.
- A day whose jobs were **all** planned under the old agreement is still paid at the old rate, as before.
- Days on one agreement keep the same amount and fingerprint, so nothing already approved goes on hold.
- Rollback is refused once such a day has been approved (`DRIVER_PAY_TWO_AGREEMENT_DAYS_ALREADY_APPROVED`).

Still refused, for a person to sort out:

- A **retainer that has ended**, with a job left over from it in a later week or month
  (`DRIVER_PAY_AGGREGATE_RETAINER_ENDED`). This was refused before too, and nothing in the app clears it: a plain
  retainer gives the job no pay of its own, so someone has to decide what it is worth. Until there is a rule, assign
  and plan that period's jobs after the new agreement has started.
- A daily guarantee across different currencies, or VAT-inclusive pay with another VAT basis
  (`DRIVER_PAY_AGGREGATE_MIXED_MONEY`).

## 14: long history

- **To-do list.** Anything owed, unpaid or on hold is still checked live. Fully paid pay, and work already in it, uses
  its last background check (`driver_pay.evidence_checks`, repeated every two hours by `driver-pay-evidence-checks`).
- **Consequence to know:** if evidence behind an old, fully paid job changes, the to-do list shows it within about two
  hours, not at once. Opening the settlement still checks live, and so do paying, locking and correcting.
- If the background check falls more than a day behind, the to-do list says so (`paid_work_check_delayed`).
- **Jobs waiting for review** (the list added to Earnings the same day) follow the same rule, one page at a time. Work
  in locked pay, or more than 45 days old, uses its last background check.
- **Month-end close** had the same problem. It now uses a check from the last three hours for fully paid settlements
  and checks the rest live.
- **Automatic drafts.** One hourly run prepares every driver who is due, each in its own transaction. It stops after 90
  seconds and starts the next run with whoever is left.
- **Profitability** accepts 10,000 jobs, up from 2,000: about two months at 200 drivers.
- Jobs by date and duplicate receipts are found by index. Settled pay is left out of a draft before it is checked.

No pay rule, amount, hold or fingerprint changes in batch 14.

## Evidence

Local copies only. 200 drivers with six months of history: 29,423 jobs, 4,670 settlements, 34,960 earnings.

| | Before | After |
| --- | --- | --- |
| To-do list | 79 s, over the 30 s limit, so never loads | 5.5 to 6.9 s |
| Month-end close review | over the 30 s limit, never loads | 5.0 to 5.2 s |
| Jobs waiting for review | 21.8 s, over the 8 s limit, so never loads | 1.4 s |
| Jobs, one week | 6.6 to 7.1 s | 1.8 to 2.0 s |
| Profitability, one week | 7.0 to 7.5 s | 3.1 s |
| Profitability, one month (about 4,900 jobs) | refused | 11.3 to 11.9 s |
| Automatic drafts for 200 drivers | 10 hourly runs | one run, 40 s |

- **Same answers.** On that history, with about 800 records changed on purpose (photos, mileage, receipts, hidden jobs)
  and with corrections and reversed payments added, 50,154 results from before and after were identical: drafts, holds,
  balances, expense checks, profitability, month-end close, jobs waiting for review and the whole to-do list in order.
- **Pay is right.** Two simulated fortnights of 200 drivers were paid to the penny (£262,663.22 and £264,303.84),
  including 56 days, weeks or months with jobs under two agreements. Paying a changed day at the old rate on purpose
  is caught.
- Both scheduled jobs were run by pg_cron itself in a disposable database.
- Times cover the database and API on one test machine, not the browser. Hosted times will differ.

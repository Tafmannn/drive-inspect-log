# Batch 15: already-paid jobs, reopened jobs and the combined release

Owner request, 27 Dec 2026: combine the "already paid" update with batches 11 to 14, keep both sets of rules, and
prove nobody can be paid twice. Migration `20261227230000_driver_pay_15_reopened_paid_jobs.sql`.

**On staging since 27 Dec 2026** (batches 11 to 15, run 52141672232). Not on production.

## One sequence

| Order | Migration | What it does |
| --- | --- | --- |
| 1 | `20261227183000_driver_pay_paid_outside` | Records jobs paid in cash or by bank outside Axentra |
| 2 | `20261227190000` batch 11 | Overnight jobs |
| 3 | `20261227200000` batch 12 | Large fleets |
| 4 | `20261227210000` batch 13 | Two agreements on one day |
| 5 | `20261227220000` batch 14 | Long history |
| 6 | `20261227230000` batch 15 | Paid jobs that are reopened or were settled by mistake |

Guards stop the sequence, with nothing half applied, when:

- the already-paid update is missing (`DRIVER_PAY_PAID_OUTSIDE_RULE_REQUIRED`);
- any of the 24 functions being replaced has changed since (`DRIVER_PAY_FUNCTION_CHANGED`);
- a new version would lose the already-paid rule (`DRIVER_PAY_PAID_OUTSIDE_RULE_LOST`).

## What testing both together found, and batch 15 fixes

- **Paid, then reopened.** A job paid in cash, by bank or in a settlement, then reopened and driven again, was paid in
  full a second time with no warning. The new pay is now held until a person decides:
  - paid outside (`DRIVER_PAY_PAID_BEFORE_REOPEN`): mark the new run as already paid, or undo the old mark to pay it;
  - paid in a settlement (`DRIVER_PAY_SETTLED_BEFORE_REOPEN`): reverse the old line. Its credit pays for the new run.
- **Approved but not settled, then reopened.** The replaced pay blocked that driver's settlements for good. It now
  steps aside once pay for the new run is approved.
- **Settled by mistake after being paid in cash.** Once its settlement line is reversed, the job can be recorded as
  already paid. Before, it could not, so it left payment history and showed in profitability as costing nothing.

## Known limits

- **Reopening a settled job holds its settlement** until the line is reversed. While it is held, the finance export for
  those dates is refused for the whole company.
- **A reopened job that is never driven again** still blocks that week if its pay was approved and not settled.
- An **adjustment on a replaced run** stays an exception, and nothing in the app clears it.
- **Split jobs, and jobs on day, guarantee or retainer pay,** cannot be marked as already paid. A day or retainer covers
  a period, so marking one job would not stop it being paid. A period already paid outside has no way to be recorded.
- **Marked with no amount:** the job is listed as paid with its amount unknown, never as zero, and is left out of
  profitability totals until an amount is approved.
- **Undoing a mark that had no amount** puts that day's pay on hold, if the day also has approved day pay from another
  agreement.
- The **accountant's export** covers settlements and transfers made through Axentra. Cash and bank payments made
  outside it are listed separately under Reports.
- **The second driver on a split job cannot open the job,** so cannot upload their own signed handover photo. The
  office has to add it. This was already so.
- **A cut-off date part-way through a retainer's week or month.** The app asks for that retainer to be approved, then
  leaves it out of the settlement without a warning (`draft_candidate` skips pay that starts before the cut-off). This
  was already so, and what to pay for a part period is a pay decision. Until then, start a retainer driver's cut-off on
  the first day of a week or month. The simulated fleet avoids this case, so it does not test it.

## Staging, 27 Dec 2026

- Rehearsal run 52141006730, then apply run 52141672232, both from commit `0ccbd08d`. Each confirmed staging's
  identity, took a fresh backup, restored it elsewhere with all 102 tables identical, and rehearsed the five updates.
- Afterwards staging matched the tested build exactly: 223 pay functions and their access rights, 510 columns,
  157 indexes, 87 triggers, row security and both schedules.
- The test driver there was offered the same £201.40 before and after. The job already marked as paid stayed out.
- The run's backup is deleted when the run ends. Going back means the rollback scripts, in reverse order.
- The security advisor lists the two scheduled procedures as having no fixed search path. Procedures that commit as they
  go cannot have one. Only the database owner can run them, and every name in them is qualified.

## Evidence

Local copies only, cut off from staging and production, with pay functions identical to staging's.

- **Two fleets of 200 drivers** (`scripts/driver-pay-sim`), working at the same time and paid in two runs with
  corrections in between. 200 of 200 right to the penny in both, with nothing unexplained:

| | Fleet 1, repeated after staging | Fleet 2 |
| --- | --- | --- |
| Entitlement | £260,334.55 | £262,096.98 |
| Paid through the app | £204,555.76 | £201,113.18 |
| Already paid outside | £36,863.41 | £40,878.23 |
| Still owed, as intended | £18,915.38 | £20,105.57 |

  "Already paid" includes jobs marked with no amount, valued from the agreement: £11,838.85 in fleet 1. The app lists
  those as unknown.
- **The check can fail.** Ten pay rules were broken on purpose, one at a time. All ten were caught.
- **Reversible.** From staging's current functions, all five updates apply, roll back one by one to exactly the previous
  state, and apply again to exactly the same result. Each guard was triggered on purpose.
- **Speed.** On six months of history (28,896 jobs, 4,670 settlements) batch 15 leaves the pay screens within a second or
  two of where they were.

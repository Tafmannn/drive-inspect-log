# Driver Pay 17: a retainer paid from part-way through its week or month

Migration: `20261227235000_driver_pay_17_part_period_retainers.sql`, straight after batch 16.

**On staging since 28 Dec 2026** (rehearsal run 52199651050, apply run 52272768301, commit `f887b54a`).
**Live since 28 Dec 2026** (#270, commit `5690d842`): database, app and the `driver-statement` Edge Function. The live
pay functions and rights match the tested build, and the nine existing earnings did not change.

**Release order:** database first, then the app. Batches 11 to 16 are already live. Batch 18
(deliveries without signatures) edits different functions, so the two can go live in either order.

## The decision

Owner, 27 Dec 2026: when a driver's first pay date falls part-way through a retainer's week or month, the date is
allowed and the driver gets a share of the retainer for the days from that date.

The share is **calendar days**: the days from the first pay date to the end of the period, out of all the days in it,
rounded once to the penny.

| Retainer | First pay date | Share | Pay |
| --- | --- | --- | --- |
| £600 a week | Wednesday | 5 of 7 days | £428.57 |
| £2,400 a month | 15th, 30-day month | 16 of 30 days | £1,280.00 |
| £2,400 a month | 15th, 31-day month | 17 of 31 days | £1,316.13 |

Calendar days were chosen because an Axentra week is Monday to Sunday and has no working-day setting. Counting Monday
to Friday instead would make the Wednesday example 3 of 5 days, £360. The rule is one line in `calculate_v1` and one in
`aggregate_candidate`, so it can be changed before anyone is on a retainer. Nobody was on one, on staging or production, when
this was written.

## Before

The app asked for the whole retainer to be approved, then left it out of the settlement without a warning. The driver
would have been paid nothing for those days unless someone noticed.

## Now

- The approval screen says it: "This driver's first pay date is 02/12/2026, so this week pays 5 of its 7 days." The
  amount shown is the amount posted.
- Only jobs from the first pay date count. An unapproved job from before it does not hold the retainer up.
- The earning runs from the first pay date, so settlements, the ledger, reports, corrections and the final settlement
  need no special rule.
- The driver's statement says "5 of 7 days, from 2 December 2026".
- **The first pay date set or corrected after a retainer was approved.** The old amount is held and steps aside, the
  settlement asks for the period to be reviewed again, and the review says what it replaces. Moving the date back brings
  the earlier approval back. Only one can ever count. After a balance, draft or settlement exists the date cannot move.
- Whole weeks and months keep the same amounts and fingerprints.

## Known limits

- **It goes by the first pay date, not the agreement's start.** For a new starter, set the first pay date to the day they
  start. An earlier date pays the whole week or month.
- **A driver leaving part-way through.** The final settlement still waits for a whole week or month. The share only covers
  the start.
- **A retainer needs at least one finished job on its paid days.** With none, the app neither asks for it nor allows it.
  This was already so for whole weeks and months.
- **Jobs in the same week or month before the first pay date** keep "review required" in profitability. They were paid
  another way at an amount nobody has recorded, and an unknown cost is never shown as zero.
- **Adjustments on a replaced retainer** are not carried over. The review says how much they came to.
- The emailed statement shows the days only once the `driver-statement` Edge Function is deployed with this version. The
  download in the app shows them straight away.

## Evidence

- `supabase/tests/driver_pay_17_part_period_retainers.sql`, in the full regression suite: weekly and monthly shares,
  whole periods unchanged, a first pay date moved back and forth, adjustments, two agreements in one period, settlement,
  statement, corrections, final settlement and access rights. It fails when any one of nine rules is taken out.
- 13 new shared examples give the same answer in the app and the database, as do 3,000 random cases checked against exact
  fractions.
- The 200-driver simulation now gives 9 drivers a first pay date inside a retainer's week or month, with the share worked
  out separately. All 200 are paid correctly, with £0.00 unexplained. Paying the whole retainer, or one day less, is
  caught for all 9.
- Speed, on six months of history for 200 drivers (34,180 earnings): the ledger and a month's report take as long as
  before.

## Going back

`supabase/rollback/20261227235000_driver_pay_17_part_period_retainers.down.sql`, before batch 16's. It is refused once a
part-period retainer has been approved, because the older version would put that pay on hold.

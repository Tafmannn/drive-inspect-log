# Driver Pay 16: unsettled pay is listed whatever dates are chosen

Migration: `20261227233000_driver_pay_16_unsettled_earnings_any_date.sql`, straight after batch 15.

**On staging since 27 Dec 2026** (rehearsal run 52172427256, apply run 52173077586, commit `7b6ec50d`). Not on production.

**Release order:** database first, then the app, together with batches 11 to 15.

## The fault

Batch 12 made the Earnings page ask for the chosen dates only, and the page opens on the current month. On 1 January it
would have shown nothing owed while December's approved pay was still waiting. No amount was wrong, and settlements never
used this list. The live app was not affected: it does not send dates.

## Now

- Approved pay that a settlement still has to deal with is always listed. The rest of the ledger follows the dates.
- "Still to settle" is the settlement's own rule: not in a settlement, not paid outside Axentra, not replaced by a newer
  run of the same job, and not before the driver's first pay date.
- Jobs that a day rate or retainer pays for have no amount of their own, so they stay with their dates. The day or
  retainer itself is listed.
- **Payable earnings** adds up only what is still to settle. Before, it also counted pay already settled in those dates.
- The ledger says **settled** or **before first pay date** where it used to say payable.
- The database returns two new answers for each earning, `settled` and `to_settle`. Nothing else about the list changed.

## Evidence

- `supabase/tests/driver_pay_16_unsettled_earnings.sql`, in the full regression suite: the page and the settlement agree
  on every earning the earlier batches' drivers have. It fails if the cut-off, day-rate or reopened-job rule is removed.
- The 200-driver simulation now opens the ledger on dates with no work before every settlement, and compares it with what
  that settlement is about to include. All 200 drivers are still paid correctly.
- Speed, on six months of history for 200 drivers (34,307 earnings): a month's first page takes about 5 seconds with or
  without this update. Dates with no work in them take about 1.5 seconds.

- Staging matches the tested build. The test driver's £201.40, from December, is now listed when January dates are chosen.

## Going back

`supabase/rollback/20261227233000_driver_pay_16_unsettled_earnings_any_date.down.sql`, before batch 15's. No records are
lost.

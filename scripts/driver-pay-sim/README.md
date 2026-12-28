# Driver pay simulation

Runs two weeks of work for a simulated fleet through the real database code and API, pays it in two runs, puts
mistakes right in between, and compares every amount, settlement, payment and report with a separate calculation
written from the agreement terms (`oracle.py`, which shares no code with the app).

```bash
pip install aiohttp                     # needs Docker, psql, gcc and Python 3.12+
scripts/driver-pay-sim/sim.sh run       # 200 drivers, about 4 minutes; the first run also builds the database
SIM_N=40 scripts/driver-pay-sim/sim.sh run
scripts/driver-pay-sim/sim.sh mutate    # after a run: breaks the pay rules on purpose to prove the comparison notices
scripts/driver-pay-sim/sim.sh down
```

After adding a migration, run `sim.sh build` first. `SIM_SEED` changes the sample. The exit code is non-zero if any
driver is a penny out. Results go to `$TMPDIR/axentra-pay-sim/results.csv`.

- Everything is synthetic and local: throwaway containers on ports 54322 and 54324, cut off from hosted projects.
  `run.py` refuses a database without the `axentra-local-disposable` mark.
- `scenario.py` makes the fleet: 20 kinds of agreement, VAT, rate changes (including days and retainers with jobs under
  two agreements), weekly and monthly pay, aborts, expenses, overnight jobs, the clock change and bank holidays.
- `extras.py` adds what happens around the pay runs: jobs already paid in cash or by bank (with the pay shown, after
  approval, or with no amount recorded), marks undone, whole periods paid outside, part payments, advances, returned
  payments, wrong hours corrected by two people, expenses and jobs reversed after payment, jobs reopened after being
  paid, split jobs, and cut-off dates that were amended or fall part-way through a period, including the week or month a
  retainer covers.
- `run.py` works the drivers' phones and six office staff at once. It races double taps, two or three admins on one
  approval, repeated payments, and one person settling a job while another marks it as paid. It also tries what must be
  refused, as a driver, as another company's admin and signed out.
- `compare.py` is the check. It also fails if anything was paid twice, if the next settlement would offer anything
  already dealt with, if a report disagrees with payment history, or if anyone outside the office changed a pay record.
- Not covered: the screens, photo uploads and real network delay.

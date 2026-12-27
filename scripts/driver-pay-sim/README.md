# Driver pay simulation

Runs two weeks of work for a simulated fleet through the real database code and API, pays it, and compares every
amount with a separate calculation written from the agreement terms (`oracle.py`, which shares no code with the app).

```bash
pip install aiohttp                     # needs Docker, psql, gcc and Python 3.12+
scripts/driver-pay-sim/sim.sh run       # 200 drivers, about 4 minutes; the first run also builds the database
SIM_N=40 scripts/driver-pay-sim/sim.sh run
scripts/driver-pay-sim/sim.sh mutate    # breaks the calculator on purpose to prove the comparison notices
scripts/driver-pay-sim/sim.sh down
```

After adding a migration, run `sim.sh build` first. `SIM_SEED` changes the sample. The exit code is non-zero if any
driver is a penny out. Results go to `$TMPDIR/axentra-pay-sim/results.csv`.

- Everything is synthetic and local: throwaway containers on ports 54322 and 54324, cut off from hosted projects.
  `run.py` refuses a database without the `axentra-local-disposable` mark.
- Covers 20 kinds of agreement, VAT, rate changes (including days and retainers with jobs under two agreements),
  weekly and monthly pay, aborts, expenses, overnight jobs, the clock change, bank holidays, double taps, two admins
  approving at once and repeated payments.
- Not covered: the screens, photo uploads and real network delay.

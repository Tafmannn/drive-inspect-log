"""Adds what goes on around ordinary work: jobs already paid in cash or by bank, part payments, advances, returned
payments, corrections, split jobs, cut-off dates and jobs reopened after they were paid. Choices are fixed by the seed."""
import random
from datetime import date, datetime, timedelta
from oracle import LONDON, earnings, finished_job, london_day, period_of, terms_for, with_vat

PERIOD_PAY = ("day_rate", "day_guarantee", "week_retainer", "month_retainer")
# First pay dates part-way through a retainer's week (Tuesday, Wednesday, Thursday, Sunday; one on a Monday) or month.
PART_WEEK = {0: "2027-03-23", 1: "2027-03-24", 3: "2027-03-28", 4: "2027-04-01", 6: "2027-03-29", 7: "2027-03-25", 9: "2027-03-31"}
PART_MONTH = {0: "2027-03-15", 1: "2027-03-24", 3: "2027-03-31", 4: "2027-04-02", 6: "2027-04-01", 7: "2027-03-26", 9: "2027-03-02"}
SIMPLE = {"mile_rate", "mile_bands", "job_fee", "min_job", "mile_rate_by_client", "job_fee_by_vehicle", "abort", "vat", "cycle", "expenses"}
FACT_PAY = {5, 9, 17, 18, 19}          # agreements where the office types in hours, waiting or nights
at = lambda d, h, m=0: datetime(d.year, d.month, d.day, h, m, tzinfo=LONDON)
FEATURES = ["instalment", "bounced", "advance", "mistake", "recover", "wrong", "redo_outside", "redo_settled", "race", None]


def calendar(d):
    """First pay period, second pay period, and the three moments the office acts for this driver's cycle."""
    if d["cycle"] == "weekly":
        return dict(p1="2027-03-22", p2="2027-03-29", run1=at(date(2027, 3, 29), 11, 45), mid=at(date(2027, 3, 31), 15), run2=at(date(2027, 4, 5), 9), redo=date(2027, 3, 30))
    return dict(p1="2027-03-01", p2="2027-04-01", run1=at(date(2027, 4, 1), 11, 45), mid=at(date(2027, 4, 10), 15), run2=at(date(2027, 5, 1), 9), redo=date(2027, 4, 8))


def pays_by_period(d): return any(v["terms"].get(f) for v in d["versions"] for f in PERIOD_PAY)
def gross(d, j): return sum(e["gross"] for e in earnings(d) if e["key"] == j["ref"] and e["kind"] in ("segment", "abort", "adjustment"))


def splits(ds, r):
    """Two drivers share a job. Each is paid for their own leg, under their own agreement."""
    pool = [d for d in ds if d["i"] % 20 not in (10, 11)]; r.shuffle(pool); n = 0
    for a, b in zip(pool[0::2], pool[1::2]):
        if n >= max(2, len(ds) // 8): break
        day = r.choice([date(2027, 3, 23), date(2027, 3, 25), date(2027, 3, 27), date(2027, 3, 31), date(2027, 4, 2), date(2027, 4, 3)])
        n += 1; job = f"SIM-SPLIT-{n:02d}"; legs = []
        for no, d, col, dele in ((1, a, at(day, 18), at(day, 19, 10)), (2, b, at(day, 19, 25), at(day, 20, 40))):
            facts = dict(hours=f"{r.randint(4, 10) * .25:.2f}", wait_hours="0", nights=0, urgent=False, repo_miles="0")
            j = dict(ref=f"{job}/{no}", id=d_uid("job", job), run=d_uid("run", job), day=day.isoformat(), slot="S", miles=f"{r.uniform(20, 140):.1f}", client=None, vehicle="car", collected=col.isoformat(), delivered=dele.isoformat(),
                     facts=facts, work_day=day.isoformat(), bank_holiday=day in HOLIDAYS, rate_locked=at(day - timedelta(days=1), 18, 30).isoformat(), leg=no, driver=d["id"], user=d["user"])
            d["jobs"].append(j); legs.append(j)
        for j in legs: j["with"] = legs[2 - j["leg"]]["driver"]
        a["split"] = legs; a.setdefault("tags", []).append("split job"); b.setdefault("tags", []).append("split job")


def cutoffs(d, a, b):
    """Work before a driver's cut-off date was paid the old way. The app must never pay it, even once approved."""
    d["cutoff"], d["cutoff_first"], c = d["versions"][0]["from"][:10], None, (a * 3 + b) % 12
    kinds = {f for v in d["versions"] for f in PERIOD_PAY if v["terms"].get(f)}
    if "week_retainer" in kinds and b in PART_WEEK: d["cutoff"] = PART_WEEK[b]; d["tags"].append("cut-off part-way through a retainer")
    elif "month_retainer" in kinds and b in PART_MONTH: d["cutoff"] = PART_MONTH[b]; d["tags"].append("cut-off part-way through a retainer")
    elif c == 0 and not kinds & {"week_retainer", "month_retainer"}: d["cutoff"] = "2027-03-24"; d["tags"].append("cut-off part-way")
    if c in (0, 6): d["cutoff_first"] = "2027-02-22"; d["tags"].append("cut-off date amended")
    for j in d["jobs"]:
        if j["work_day"] < d["cutoff"]: j.pop("bonus", None)


def add(ds, seed, uid, holidays):
    global d_uid, HOLIDAYS
    d_uid, HOLIDAYS = uid, holidays
    for d in ds: d["tags"] = []
    splits(ds, random.Random(seed + 1))
    for d in ds:
        r = random.Random(seed * 77 + d["i"]); i = d["i"]; a, b = i % 20, i // 20; cal = calendar(d); job = {j["ref"]: j for j in d["jobs"]}
        cutoffs(d, a, b)
        simple = all(set(v["terms"]) <= SIMPLE for v in d["versions"]); markable = not pays_by_period(d)
        period = lambda j: period_of(date.fromisoformat(j["work_day"]), d["cycle"]).isoformat()
        pick = lambda p, **k: [j for j in d["jobs"] if period(j) == p and j["work_day"] >= d["cutoff"] and not j.get("leg") and not j.get("out") and datetime.fromisoformat(j.get("delivered") or j["aborted"]) < cal["run1" if p == cal["p1"] else "run2"] - timedelta(minutes=10)
                               and (k.get("any") or (j.get("delivered") and not j.get("bonus")))]
        total = lambda p: sum(e["gross"] for e in earnings(d) if period_of(e["day"], d["cycle"]).isoformat() == p and e["day"].isoformat() >= d["cutoff"] and not (job.get(e["key"]) or {}).get("out"))
        run1 = d["cutoff"] < cal["p2"] and bool(pick(cal["p1"], any=True))
        # 1. Jobs the driver has already been paid for, in cash or by bank, some of them undone later.
        if markable and b != 6:
            for p, when in ((cal["p1"], 1), (cal["p2"], 2)):
                js = pick(p, any=True)
                if not js or (when == 1 and not run1): continue
                whole = when == 2 and b == 5
                for j in js if whole else r.sample(js, min(len(js) - 1, r.choice([1, 1, 2, 3]))):
                    mode = "approved" if j.get("bonus") else r.choice(["priced", "priced", "unpriced"] if simple and j.get("delivered") else ["approved", "approved", "unpriced"])
                    j["out"] = dict(method=r.choice(["cash", "bank"]), paid_on=max(x["work_day"] for x in js) if whole else j["work_day"], mode=mode, when=when, undone=False)
                if whole:
                    for j in js: j["out"]["method"] = js[0]["out"]["method"]      # one payment covering several jobs
                    d["tags"].append("whole period paid outside")
            first = [j for j in d["jobs"] if j.get("out") and j["out"]["when"] == 1]
            if b in (2, 7) and first and pick(cal["p1"], any=True): first[0]["out"]["undone"] = True; d["tags"].append("already-paid mark undone")
        # 2. One thing that goes wrong, or is paid differently, per driver.
        f = FEATURES[(a + 3 * b) % 10]
        if a in FACT_PAY and f in ("recover", None): f = "wrong"
        if f == "wrong" and a not in FACT_PAY: f = "instalment"
        if not markable: f = {"recover": "mistake", "redo_outside": "mistake", "redo_settled": "advance", "race": "bounced"}.get(f, f)
        s1, s2 = total(cal["p1"]) if run1 else 0, total(cal["p2"])
        if f != "race" and (not run1 or s1 <= 0): f = None
        d.update(pay1="part" if f == "instalment" else "full", bounced=f == "bounced", advance=0, again=None, wrong=None, recover=None)
        ones, kept = pick(cal["p1"]), None
        if f == "advance": d["advance"] = min(6000, s2 // 2); f = f if d["advance"] > 0 else None
        if f == "mistake" and ones and s2 > 9000:
            j = ones[0]; kept = f"EXP-{i+1:03d}-M"
            d["expenses"].append(dict(ref=kept, id=uid("exp", i, "m"), job=j["ref"], date=j["work_day"], amount=f"{r.uniform(5, 40):.2f}", category="Fuel", receipt=True, declared="driver_personal", funded="driver", mistake=True))
        if f == "recover":
            kept = next((j["ref"] for j in ones if 0 < gross(d, j) <= s2 // 2), None)
            if kept: job[kept]["recovered"] = True; d["recover"] = kept
        if f == "wrong":
            for j in ones:
                t = terms_for(d, j)["terms"]; w = dict(j["facts"]); up = b % 2 == 0
                if t.get("hour_rate"): w["hours"] = f"{float(w['hours']) + 1.5:.4f}" if up else f"{float(w['hours']) / 2:.4f}"
                elif t.get("night_rate"): w["nights"] = w["nights"] + 1 if up else max(w["nights"] - 1, 0)
                elif t.get("wait_rate"): w["wait_hours"] = f"{float(w['wait_hours']) + 1.25:.2f}" if up else "0"
                x, y = (with_vat(sum(finished_job(t, {**j, "facts": z}).values()), t["vat"])[2] for z in (j["facts"], w))
                if x != y and y - x <= s2 // 2: j["wrong_facts"] = w; d["wrong"] = kept = j["ref"]; break
        if f in ("redo_outside", "redo_settled"):
            day = cal["redo"]; new = dict(collected=at(day, 18).isoformat(), delivered=at(day, 20, 30).isoformat(), work_day=day.isoformat(), bank_holiday=day in HOLIDAYS)
            # Driven again under the same terms for the same money, so what is owed for the job does not change.
            js = [j for j in (d["jobs"] if f == "redo_outside" else ones) if j.get("delivered") and not j.get("leg") and not j.get("bonus") and not j.get("recovered") and j["work_day"] >= d["cutoff"]
                  and (f == "redo_settled" or (j.get("out") and j["out"]["when"] == 1 and not j["out"]["undone"]))]
            for j in js:
                n = {**j, **new}; n.pop("rate_locked", None); n.pop("out", None)
                same = lambda x: with_vat(sum(finished_job(terms_for(d, x)["terms"], x).values()), terms_for(d, x)["terms"]["vat"])
                if same(n) == same(j) and (f == "redo_outside" or same(j)[2] <= s2):
                    n.update(ref=j["ref"] + "#2", of=j["ref"], paid="settlement" if f == "redo_settled" else "outside"); d["again"] = n; kept = j["ref"]; break
        if f == "race":
            twos = [j for j in pick(cal["p2"])]
            if len(twos) > 1: twos[0]["race"] = True; kept = twos[0]["ref"]
        if f in ("instalment", "bounced", "advance") or kept:
            d["tags"].append(dict(instalment="paid in two parts", bounced="payment returned, paid again", advance="advance", mistake="expense paid by mistake, reversed", recover="settled after cash, recovered", wrong="wrong hours corrected",
                                  redo_outside="paid outside, then reopened", redo_settled="settled, then reopened", race="marked paid while settling")[f])
        # 3. Some last settlements are still owed, or part paid, when the books are read.
        d["final"] = {0: "unpaid", 4: "part"}.get((a + b) % 8, "full")
        if d["final"] != "full": d["tags"].append({"unpaid": "last settlement unpaid", "part": "last settlement part paid"}[d["final"]])
        if any(j.get("out") for j in d["jobs"]): d["tags"].append("some jobs already paid")
    return ds

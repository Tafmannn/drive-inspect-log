"""200 synthetic drivers, 20 agreement types x 10, working Mon 22 Mar - Sun 4 Apr 2027.
The fortnight holds Good Friday, the clock change (Sun 28 Mar), Easter Monday and a month end."""
import random, uuid
from datetime import datetime, date, time, timedelta
import extras
from oracle import LONDON
NS = uuid.UUID("5a3e0000-0000-4000-8000-00000000da7a")
uid = lambda *a: str(uuid.uuid5(NS, ":".join(map(str, a))))
ORG = uid("org"); CLIENTS = [uid("client", i) for i in range(4)]; VEHICLES = ["car", "van", "hgv", "luton van"]
D1 = date(2027, 3, 22); DAYS = [D1 + timedelta(days=i) for i in range(14)]
HOLIDAYS = {date(2027, 3, 26), date(2027, 3, 28), date(2027, 3, 29)}   # 28th: treated as a holiday so one falls on a weekend
at = lambda d, h, m=0: datetime.combine(d, time(h, m), LONDON)
ARCHETYPES = ["Mileage", "Mileage, 4-decimal rate, VAT on top", "Job fee + miles after free band", "Three mileage bands", "Fixed fee per job",
  "Hourly + waiting", "Day rate", "Day rate, part days", "Mileage + daily guarantee", "Hourly + daily guarantee", "Weekly retainer",
  "Monthly retainer + job fee", "Job fee + mileage, minimum per job", "Mileage + minimum, VAT inside", "Client-specific mileage",
  "Vehicle-specific job fee", "Job fee, weekend/bank holiday %", "Fixed uplifts, urgent, overnight, repositioning",
  "Mileage, waiting after free time, abort at collection", "Everything combined, VAT on top"]


# New terms of a different kind: day rate to mileage, job fee to mileage with a guarantee, and so on.
SWITCH = {2: 8, 6: 0, 7: 8, 8: 6, 9: 4, 12: 6}


def money(r, lo, hi, dp=2):
    return f"{r.uniform(lo, hi):.{dp}f}"


def make_terms(a, r, cycle):
    t = dict(vat=("none", "0"), abort=("full",), cycle=cycle)
    if a == 0: t.update(mile_rate=money(r, .35, .75))
    if a == 1: t.update(mile_rate=money(r, .35, .75, 4), vat=("exclusive", "20"))
    if a == 2: t.update(job_fee=money(r, 18, 40), mile_bands=[("50", "0"), (None, money(r, .25, .5))])
    if a == 3: t.update(mile_bands=[("25.5", money(r, .8, 1.2)), ("100", money(r, .5, .7, 3)), (None, money(r, .3, .45, 4))])
    if a == 4: t.update(job_fee=money(r, 35, 95), abort=("fixed", money(r, 10, 30)))
    if a == 5: t.update(hour_rate=money(r, 12.5, 19), wait_rate=money(r, 8, 14))
    if a == 6: t.update(day_rate=money(r, 110, 190), abort=("fixed", money(r, 15, 35)))
    if a == 7: t.update(day_rate=money(r, 110, 190), part_day_pay=True, abort=("fixed", money(r, 15, 35)))
    if a == 8: t.update(mile_rate=money(r, .35, .6), day_guarantee=money(r, 80, 140), abort=("fixed", money(r, 15, 35)))
    if a == 9: t.update(hour_rate=money(r, 12.5, 17), day_guarantee=money(r, 90, 130), part_day_pay=True, abort=("fixed", money(r, 15, 35)))
    if a == 10: t.update(week_retainer=money(r, 350, 650), abort=("fixed", money(r, 15, 35)))
    if a == 11: t.update(month_retainer=money(r, 900, 1800), job_fee=money(r, 10, 25), abort=("fixed", money(r, 15, 35)))
    if a == 12: t.update(job_fee=money(r, 8, 20), mile_rate=money(r, .2, .5), min_job=money(r, 38, 60))
    if a == 13: t.update(mile_rate=money(r, .4, .8, 3), min_job=money(r, 40, 65), vat=("inclusive", "20"))
    if a == 14: t.update(mile_rate=money(r, .4, .5), mile_rate_by_client={CLIENTS[0]: money(r, .55, .7), CLIENTS[1]: money(r, .3, .39)})
    if a == 15: t.update(job_fee=money(r, 30, 45), job_fee_by_vehicle={"van": money(r, 46, 60), "hgv": money(r, 80, 120)})
    if a == 16: t.update(job_fee=money(r, 35, 70), weekend=("percent", money(r, 10, 30)), bank_holiday=("percent", money(r, 25, 100)))
    if a == 17: t.update(job_fee=money(r, 30, 60), weekend=("job", money(r, 10, 25)), bank_holiday=("job", money(r, 5, 30)), urgent=("job", money(r, 10, 25)), night_rate=money(r, 25, 45), repo_rate=money(r, .15, .35))
    if a == 18: t.update(mile_rate=money(r, .4, .6), wait_rate=money(r, 9, 15), wait_free=r.choice([15, 30, 45]), abort=("collection", money(r, 15, 35)))
    if a == 19: t.update(job_fee=money(r, 8, 15), mile_rate=money(r, .15, .35, 4), hour_rate=money(r, 6, 10), min_job=money(r, 60, 90), weekend=("percent", "12.5"), bank_holiday=("job", money(r, 15, 40)),
        urgent=("percent", "7.25"), wait_rate=money(r, 9, 15), wait_free=20, night_rate=money(r, 25, 45), repo_rate=money(r, .15, .35, 3), vat=("exclusive", "20"))
    return t


def to_rules(t):
    """Translate plain terms into the JSON the app's agreement form saves."""
    c = []
    if t.get("mile_bands"): c.append(dict(kind="per_mile", unit="graduated_miles", bands=[dict(up_to=u, rate=x) for u, x in t["mile_bands"]]))
    elif t.get("mile_rate"): c.append(dict(kind="per_mile", unit="mile", rate=t["mile_rate"]))
    for k, x in t.get("mile_rate_by_client", {}).items(): c.append(dict(kind="per_mile", unit="mile", rate=x, client_id=k))
    if t.get("job_fee"): c.append(dict(kind="per_job", unit="job", rate=t["job_fee"]))
    for k, x in t.get("job_fee_by_vehicle", {}).items(): c.append(dict(kind="per_job", unit="job", rate=x, vehicle_type=k))
    for f, k, u in (("hour_rate", "hourly", "hour"), ("day_rate", "per_day", "day"), ("day_guarantee", "daily_guarantee", "day"), ("week_retainer", "retainer", "week"),
                    ("month_retainer", "retainer", "month"), ("min_job", "minimum_job", "job"), ("night_rate", "overnight", "night"), ("repo_rate", "repositioning", "mile")):
        if t.get(f): c.append(dict(kind=k, unit=u, rate=t[f]))
    if t.get("wait_rate"): c.append(dict(kind="waiting", unit="hour", rate=t["wait_rate"], **({"free_minutes": str(t["wait_free"])} if t.get("wait_free") else {})))
    for f, k in (("weekend", "weekend_uplift"), ("bank_holiday", "bank_holiday_uplift"), ("urgent", "urgent")):
        if t.get(f): c.append(dict(kind=k, unit=t[f][0], rate=t[f][1]))
    base = {x["kind"] for x in c} & {"per_mile", "per_job", "per_day", "hourly", "retainer"}
    ab = {"full": dict(mode="full_agreed"), "fixed": dict(mode="fixed", rate=t["abort"][-1]), "collection": dict(mode="fixed", rate=t["abort"][-1], stage="collection")}[t["abort"][0]]
    pol = t["expenses"]; part = {k: v for k, v in pol["cats"].items() if v != "100"}
    ep = dict(allowed_categories=list(pol["cats"]), receipt_required=pol["receipt"])
    if part: ep["repaid_percent"] = part
    if pol["prior"]: ep["prior_approval"] = pol["prior"]
    return dict(schema_version=1, base_stack="additive" if len(base) > 1 else "single", rounding="half_up_per_component",
                partial_day="approved_fraction" if t.get("part_day_pay") else "full_day", hourly_breaks="approved_net_hours", abort=ab, expense_policy=ep, components=c)


def build(n=200, seed=20270322):
    drivers = []
    for i in range(n):
        r = random.Random(seed * 1000 + i); a = i % 20
        cycle = "monthly" if a in (11, 19) or (i // 20 in (3, 7) and a != 10) else "weekly"
        cats = {"Fuel": "100", "Tolls": "100", "Parking": "100", "Food & Drink": r.choice(["50", "33.3333", "75"]), "Accommodation": "100"}
        pol = dict(cats=cats, receipt=i % 4 != 3, prior=["Accommodation"])
        t1 = make_terms(a, r, cycle); t1["expenses"] = pol
        begin = at(date(2027, 3, 1), 0) if cycle == "monthly" else at(date(2027, 3, 15), 0)
        versions = [{"from": begin.isoformat(), "terms": t1}]
        change = None
        if i % 5 == 2 or (a in (6, 8, 9, 10, 11) and (i // 20) % 2 == 1):
            change = at(date(2027, 4, 1), 0) if cycle == "monthly" else at(date(2027, 3, 29), 0)
        elif a in (0, 1, 3, 4) and (i // 20) % 3 == 0:
            change = at(date(2027, 3, 25), 13)           # mid-shift rate change
        if change:
            t2 = make_terms(SWITCH[a] if a in SWITCH and i // 20 in (1, 4, 5) else a, r, cycle); t2["expenses"] = pol
            versions.append({"from": change.isoformat(), "terms": t2})
        d = dict(i=i, name=f"Sim Driver {i+1:03d}", id=uid("driver", i), user=uid("user", i), cycle=cycle, archetype=ARCHETYPES[a], versions=versions, jobs=[], expenses=[], part_days={},
                 opening=(r.randint(500, 20000) if i % 20 == 6 else -r.randint(500, 9000) if i % 20 == 13 else 0))
        worked = {DAYS[0], DAYS[7], *r.sample(DAYS[1:7], 4), *r.sample(DAYS[8:14], 3)}
        nights = {DAYS[6]} if i % 8 == 1 else set()                      # night of the clock change
        if cycle == "monthly" and i % 2: nights.add(DAYS[9])              # night of 31 March -> 1 April
        aggregate = any(v["terms"].get(x) for v in versions for x in ("day_rate", "day_guarantee", "week_retainer", "month_retainer"))
        if aggregate and change: worked.add(change.date())
        k, late = 0, False
        for day in DAYS:
            slots = (["A"] + (["B"] if r.random() < .35 else [])) if day in worked else []
            eve = aggregate and change and day + timedelta(days=1) == change.date()
            first = aggregate and change and day == change.date()
            if first and r.random() < .7: slots = ["A", "B"]                  # old-rate and new-rate work in one paid day
            # same calendar day in London, but still the day before in UTC (clocks went forward on 28 March)
            if not late and ((day == DAYS[7] and i % 8 == 1) or (day == DAYS[10] and cycle == "monthly" and i % 2)): slots.insert(0, "E")
            # collected before midnight, delivered after it
            late = day in nights or (day in worked and day != DAYS[13] and r.random() < .06) or bool(eve and r.random() < .3)
            if late: slots.append("C")
            for s in slots:
                k += 1; col, dele = dict(A=(at(day, 7, 30), at(day, 11, 45)), B=(at(day, 13, 15), at(day, 17, 40)), C=(at(day, 21), at(day + timedelta(days=1), 0, 30)), E=(at(day, 0, 20), at(day, 0, 50)))[s]
                miles = f"{r.uniform(3, 320):.1f}" if r.random() < .85 else f"{r.uniform(3, 320):.4f}"
                j = dict(ref=f"SIM-{i+1:03d}-{k:02d}", id=uid("job", i, k), run=uid("run", i, k), day=day.isoformat(), slot=s, miles=miles, client=r.choice(CLIENTS + [None]), vehicle=r.choice(VEHICLES))
                if s == "A" and r.random() < .06:
                    j["aborted"] = dele.isoformat(); wd = day
                    j["facts"] = dict(reached_collection=r.random() < .6, abort_hours=f"{r.randint(1, 12) * .25:.2f}")
                else:
                    j["collected"], j["delivered"] = col.isoformat(), dele.isoformat(); wd = dele.date()
                    j["facts"] = dict(hours=r.choice([f"{r.randint(8, 40) * .25:.2f}", f"{r.uniform(1, 9):.4f}"]), wait_hours=r.choice(["0", f"{r.randint(1, 14) * .25:.2f}", f"{r.uniform(.1, 3):.2f}"]),
                                      nights=r.choice([0, 0, 0, 1, 2]), urgent=r.random() < .25, repo_miles=r.choice(["0", f"{r.uniform(1, 60):.1f}"]))
                j["work_day"] = wd.isoformat(); j["bank_holiday"] = wd in HOLIDAYS
                if any(v["terms"].get("part_day_pay") for v in versions) and wd.isoformat() not in d["part_days"]: d["part_days"][wd.isoformat()] = r.choice(["1", "1", "0.5", "0.75"])
                # 15%: office locks the pay plan the evening before, instead of after the job
                if r.random() < (.7 if first and s == "A" else .15): j["rate_locked"] = at(day - timedelta(days=1), 18, 30).isoformat()
                d["jobs"].append(j)
        done = [j for j in d["jobs"] if j.get("delivered")]
        for w in (0, 1):                                                   # one bonus or deduction for some drivers
            pick = [j for j in done if (j["day"] >= DAYS[7].isoformat()) == bool(w) and (cycle == "weekly" or j["work_day"] < "2027-04-01")]
            if i % 5 == w and pick: r.choice(pick)["bonus"] = money(r, 2, 45) if r.random() < .6 else "-" + money(r, 1, 15)
        for x in range(r.randint(2, 4)):
            j = r.choice(done); kind = r.choice(["ok", "ok", "ok", "share", "prior", "noreceipt", "notallowed", "company", "unknown"])
            d["expenses"].append(dict(ref=f"EXP-{i+1:03d}-{x+1}", id=uid("exp", i, x), job=j["ref"], date=j["work_day"], amount=money(r, 2.5, 85),
                category=dict(share="Food & Drink", prior="Accommodation", notallowed="Misc / Other").get(kind, r.choice(["Fuel", "Tolls", "Parking"])),
                receipt=kind != "noreceipt", declared="unknown" if kind in ("company", "unknown") else "driver_personal", funded="company" if kind == "company" else "driver"))
        drivers.append(d)
    return extras.add(drivers, seed, uid, HOLIDAYS)


if __name__ == "__main__":
    from collections import Counter
    from oracle import expected
    ds = build(); js = [j for d in ds for j in d["jobs"]]; X = [expected(d) for d in ds]
    print(len(ds), "drivers", len({j["id"] for j in js}), "jobs", sum(1 for j in js if j.get("aborted")), "aborted", sum(len(d["expenses"]) for d in ds), "expenses", sum(len(d["versions"]) > 1 for d in ds), "with changed terms")
    print(Counter(t for d in ds for t in d["tags"])); print(Counter((j["out"]["method"], j["out"]["mode"], j["out"]["undone"]) for j in js if j.get("out")))
    print({k: sum(x[k] for x in X) / 100 for k in ("app", "outside", "recovered", "before", "cash", "owed")}, "negative last payments:", [d["name"] for d, x in zip(ds, X) if x["owed"] < 0 or min(x["payments"], default=0) < 0])

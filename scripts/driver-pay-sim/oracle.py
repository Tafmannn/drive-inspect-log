"""Independent wage calculator for the 200-driver simulation.

Works from plain agreement TERMS and what each driver actually did. Exact
fractions throughout (no floats). Shares no code, SQL or rule format with the app.
"""
from fractions import Fraction as F
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

LONDON = ZoneInfo("Europe/London")


def pence(pounds):
    """Pounds -> whole pence, halves away from zero."""
    x = F(pounds) * 100
    n = (abs(x) + F(1, 2)).__floor__()
    return n if x >= 0 else -n


def share(p, percent):
    """percent of a whole-pence amount, halves away from zero."""
    return pence(F(p) * F(percent) / 100 / 100)


def with_vat(p, vat):
    mode, rate = vat
    if mode == "exclusive":            # agreed rates exclude VAT: add it on top
        v = share(p, rate)
        return p, v, p + v
    if mode == "inclusive":            # agreed rates already include VAT
        net = pence(F(p) / (100 + F(rate)))
        return net, p - net, p
    return p, 0, p


def london_day(iso):
    return datetime.fromisoformat(iso).astimezone(LONDON).date()


def mileage(t, job):
    miles = F(job["miles"])
    if t.get("mile_bands"):
        total, lower = F(0), F(0)
        for upto, rate in t["mile_bands"]:
            top = miles if upto is None else min(miles, F(upto))
            if top > lower:
                total += (top - lower) * F(rate)
            if upto is None or miles <= F(upto):
                break
            lower = F(upto)
        return total
    rate = t.get("mile_rate_by_client", {}).get(job.get("client"), t["mile_rate"])
    return miles * F(rate)


def job_base(t, job, hours):
    """Core pay of one job, before extras. Every element is rounded on its own."""
    lines = {}
    if t.get("mile_rate") or t.get("mile_bands"):
        lines["per_mile"] = pence(mileage(t, job))
    if t.get("job_fee"):
        lines["per_job"] = pence(t.get("job_fee_by_vehicle", {}).get(job.get("vehicle"), t["job_fee"]))
    if t.get("hour_rate"):
        lines["hourly"] = pence(F(hours) * F(t["hour_rate"]))
    if t.get("min_job") and lines:
        lines["minimum_job"] = max(pence(t["min_job"]) - sum(lines.values()), 0)
    return lines


def uplift(rule, base):
    kind, value = rule
    return share(base, value) if kind == "percent" else pence(value)


def finished_job(t, job):
    f = job["facts"]
    lines = job_base(t, job, f.get("hours", "0"))
    base = sum(lines.values())
    day = london_day(job["delivered"])
    if t.get("wait_rate"):
        paid = max(F(f["wait_hours"]) * 60 - F(t.get("wait_free", 0)), 0)
        lines["waiting"] = pence(paid * F(t["wait_rate"]) / 60)
    wk = uplift(t["weekend"], base) if t.get("weekend") and day.weekday() >= 5 else None
    bh = uplift(t["bank_holiday"], base) if t.get("bank_holiday") and job["bank_holiday"] else None
    if wk is not None and (bh is None or wk > bh):    # never both: the better one
        lines["weekend_uplift"] = wk
    elif bh is not None:
        lines["bank_holiday_uplift"] = bh
    if t.get("night_rate"):
        lines["overnight"] = pence(int(f["nights"]) * F(t["night_rate"]))
    if t.get("urgent") and f["urgent"]:
        lines["urgent"] = uplift(t["urgent"], base)
    if t.get("repo_rate"):
        lines["repositioning"] = pence(F(f["repo_miles"]) * F(t["repo_rate"]))
    return lines


def aborted_job(t, job):
    kind = t["abort"][0]
    if kind == "fixed":
        return {"abort_fixed": pence(t["abort"][1])}
    if kind == "collection":
        return {"abort_fixed": pence(t["abort"][1]) if job["facts"]["reached_collection"] else 0}
    return {"abort_" + k: v for k, v in job_base(t, job, job["facts"].get("abort_hours", "0")).items()}


def terms_for(driver, job):
    """Agreement in force when the vehicle was collected (or the job aborted);
    a job planned beforehand keeps the rate locked at planning."""
    at = datetime.fromisoformat(job.get("rate_locked") or job.get("collected") or job["aborted"])
    chosen = None
    for v in driver["versions"]:
        if datetime.fromisoformat(v["from"]) <= at:
            chosen = v
    return chosen


def period_of(day, cycle):
    return (day - timedelta(days=day.weekday())) if cycle == "weekly" else day.replace(day=1)


def period_end(start, unit):
    if unit in ("weekly", "week"):
        return start + timedelta(days=7)
    return (start.replace(day=28) + timedelta(days=5)).replace(day=1)


def paying_terms(versions, begins, pays):
    """A day, week or month is paid once. If its jobs were agreed under different terms, the terms in force
    at its first midnight pay it (or the first to start after that), out of those that pay for such a period."""
    versions = sorted({v["from"]: v for v in versions}.values(), key=lambda v: datetime.fromisoformat(v["from"]))
    versions = [v for v in versions if any(v["terms"].get(f) for f in pays)]
    midnight = datetime(begins.year, begins.month, begins.day, tzinfo=LONDON)
    started = [v for v in versions if datetime.fromisoformat(v["from"]) <= midnight]
    return (started[-1] if started else versions[0])["terms"] if versions else {}


def earnings(driver):
    """Every amount this driver should be paid. Returns list of dict rows."""
    out, by_day = [], {}
    first_row = {}
    for job in driver["jobs"]:
        v = terms_for(driver, job); t = v["terms"]
        if job.get("aborted"):
            lines, day, kind = aborted_job(t, job), london_day(job["aborted"]), "abort"
        else:
            lines, day, kind = finished_job(t, job), london_day(job["delivered"]), "segment"
            by_day.setdefault(day, []).append((v, job, lines))
        net, vat, gross = with_vat(sum(lines.values()), t["vat"])
        row = dict(kind=kind, key=job["ref"], day=day, lines=lines, net=net, vat=vat, gross=gross, terms=t)
        out.append(row); first_row[job["ref"]] = row
        if job.get("bonus"):
            n, vv, g = with_vat(pence(job["bonus"]), t["vat"])
            out.append(dict(kind="adjustment", key=job["ref"], day=day, lines={"adjustment": n if t["vat"][0] != "inclusive" else g}, net=n, vat=vv, gross=g, terms=t))
    for day, rows in sorted(by_day.items()):
        t = paying_terms([v for v, _, _ in rows], day, ("day_rate", "day_guarantee"))
        if t:
            frac = F(driver["part_days"].get(day.isoformat(), "1")) if t.get("part_day_pay") else F(1)
            lines = {}
            if t.get("day_rate"):
                lines["per_day"] = pence(F(t["day_rate"]) * frac)
            if t.get("day_guarantee"):
                core = sum(a for _, _, ls in rows for k, a in ls.items() if k in ("per_mile", "per_job", "hourly", "minimum_job"))
                lines["daily_guarantee"] = max(pence(F(t["day_guarantee"]) * frac) - lines.get("per_day", 0) - core, 0)
            n, vv, g = with_vat(sum(lines.values()), t["vat"])
            out.append(dict(kind="day", key=day.isoformat(), day=day, lines=lines, net=n, vat=vv, gross=g, terms=t))
    for unit, field in (("week", "week_retainer"), ("month", "month_retainer")):
        periods = {}
        for day, rows in sorted(by_day.items()):
            periods.setdefault(period_of(day, "weekly" if unit == "week" else "monthly"), []).extend(v for v, _, _ in rows)
        for start, versions in periods.items():
            t = paying_terms(versions, start, (field,))
            if not t:
                continue
            p = pence(t[field]); n, vv, g = with_vat(p, t["vat"])
            last = period_end(start, unit) - timedelta(days=1)
            out.append(dict(kind="retainer", key=start.isoformat(), day=last, lines={"retainer": p}, net=n, vat=vv, gross=g, terms=t))
    for e in driver["expenses"]:
        job = next(j for j in driver["jobs"] if j["ref"] == e["job"])
        t = terms_for(driver, job)["terms"]; pol = t["expenses"]
        pay = e["funded"] == "driver" and e["category"] in pol["cats"] and (e["receipt"] or not pol["receipt"])
        if pay:
            g = share(pence(e["amount"]), pol["cats"][e["category"]])
            out.append(dict(kind="expense", key=e["ref"], day=date.fromisoformat(e["date"]), lines={"expense": g}, net=g, vat=0, gross=g, terms=t))
    return out


def statements(driver):
    """{period start: totals} for the driver's own pay cycle."""
    res = {}
    for row in earnings(driver):
        start = period_of(row["day"], driver["cycle"]).isoformat()
        s = res.setdefault(start, dict(net=0, vat=0, gross=0, wages=0, expenses=0, items=0))
        for k in ("net", "vat", "gross"):
            s[k] += row[k]
        s["expenses" if row["kind"] == "expense" else "wages"] += row["gross"]
        s["items"] += 1
    return res

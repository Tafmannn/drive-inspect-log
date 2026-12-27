"""Runs the 200-driver fortnight through the real API of a DISPOSABLE local database."""
import asyncio, aiohttp, base64, hashlib, hmac, json, os, random, struct, time, uuid
from collections import Counter, defaultdict
from datetime import datetime, date, timedelta
from run_db import RUN, WORK, sql
from oracle import terms_for
from scenario import build, to_rules, uid, ORG, CLIENTS, DAYS, at, LONDON
API = "http://127.0.0.1:54324"
SECRET = b"synthetic-disposable-secret-for-local-pay-simulation"
assert sql("select shobj_description(oid,'pg_database') from pg_database where datname=current_database()") == "axentra-local-disposable", "refusing: not the disposable database"

b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def token(user):
    h = b64(b'{"alg":"HS256","typ":"JWT"}') + "." + b64(json.dumps(dict(sub=user, role="authenticated", exp=4102444800)).encode())
    return h + "." + b64(hmac.new(SECRET, h.encode(), hashlib.sha256).digest())
def clock(target):
    with open(f"{WORK}/clock/offset.bin", "r+b") as f: f.write(struct.pack("<q", int(target.timestamp() - time.time())))
    return target

calls, problems, checks = [], [], Counter(); inflight = peak = 0
class Refused(Exception): pass
async def http(method, path, tok, body=None, prefer=None):
    global inflight, peak
    h = {"Authorization": "Bearer " + tok, "Content-Type": "application/json"}
    if prefer: h["Prefer"] = prefer
    inflight += 1; peak = max(peak, inflight); t0 = time.perf_counter()
    try:
        async with S.request(method, API + path, headers=h, data=None if body is None else json.dumps(body)) as r:
            txt = await r.text(); st = r.status
    except Exception as e: st, txt = 599, json.dumps(dict(message=repr(e)))
    finally: inflight -= 1
    out = json.loads(txt) if txt else None
    calls.append((path.split("?")[0], time.perf_counter() - t0, st, out.get("message") if st >= 400 and isinstance(out, dict) else None))
    return st, out
async def ok(method, path, tok, body=None, prefer=None):
    st, out = await http(method, path, tok, body, prefer)
    if st >= 300: raise Refused(f"{path.split('?')[0]} {st} {out.get('message') if isinstance(out, dict) else out}")
    return out
rpc = lambda name, tok, **a: ok("POST", "/rpc/" + name, tok, a)
rid = lambda: str(uuid.uuid4())
ADMINS = [uid("admin", n) for n in range(6)]; SUPER = uid("super"); AT = [token(a) for a in ADMINS]; ST = token(SUPER)
adm = lambda k: AT[k % len(AT)]

def setup(ds):
    q = ["INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value;", f"INSERT INTO public.organisations(id,name) VALUES('{ORG}','Synthetic 200 Driver Test');"]
    q += [f"INSERT INTO public.clients(id,org_id,name) VALUES('{c}','{ORG}','Sim client {n}');" for n, c in enumerate(CLIENTS)]
    for u, role in [(a, "admin") for a in ADMINS] + [(SUPER, "super_admin")] + [(d["user"], "driver") for d in ds]:
        q.append(f"INSERT INTO auth.users(id,email) VALUES('{u}','{u}@example.test'); INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('{u}','{ORG}','{role}','active','{u}@example.test') ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;")
    q += [f"INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('{d['id']}','{d['user']}','{ORG}','{d['name']}');" for d in ds]
    sql("BEGIN;" + "\n".join(q) + "COMMIT;")

async def activate(d, v):
    t = v["terms"]
    await rpc("driver_pay_activate_agreement_version", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"], p_effective_from=v["from"], p_verified_reference="Signed terms " + d["name"], p_currency="GBP", p_currency_exponent=2,
        p_vat_mode=t["vat"][0], p_vat_rate=float(t["vat"][1]), p_settlement_cycle=d["cycle"], p_rules=to_rules(t), p_reason="Simulation agreement", p_request_id=rid())
async def onboard(d):
    await activate(d, d["versions"][0])
    await rpc("driver_pay_set_pilot_cutoff", ST, p_org_id=ORG, p_driver_profile_id=d["id"], p_starts_on=d["versions"][0]["from"][:10], p_verified_reference="Start date", p_reason="Simulation start", p_request_id=rid())
    await rpc("driver_pay_verify_opening_balance", ST, p_org_id=ORG, p_driver_profile_id=d["id"], p_currency="GBP", p_currency_exponent=2, p_signed_minor=str(d["opening"]), p_reference="Old ledger", p_reason="Simulation opening", p_request_id=rid())

async def create(d, j):
    tok = adm(d["i"])
    await ok("POST", "/jobs", tok, dict(id=j["id"], org_id=ORG, driver_id=d["id"], current_run_id=j["run"], external_job_number=j["ref"], job_source="direct", status="ready_for_pickup", job_date=j["day"], vehicle_reg="SM" + str(27) + "SIM", vehicle_make="Make", vehicle_model="Model",
        vehicle_colour="Grey", vehicle_type=j["vehicle"], client_id=j["client"], pickup_contact_name="P", pickup_contact_phone="07000000001", pickup_address_line1="1 Road", pickup_city="Leeds", pickup_postcode="LS1 1AA",
        delivery_contact_name="D", delivery_contact_phone="07000000002", delivery_address_line1="2 Road", delivery_city="York", delivery_postcode="YO1 1AA", route_distance_miles=float(j["miles"]), route_eta_minutes=65, maps_validated=True), "return=minimal")
    if j.get("rate_locked"):
        await rpc("driver_pay_plan_job_segments", tok, p_org_id=ORG, p_job_id=j["id"], p_expected_run_id=j["run"], p_reason="Planned evening before", p_request_id=rid(), p_split=None)

async def inspect(d, j, kind):
    tok = token(d["user"]); a = dict(p_job_id=j["id"], p_type=kind, p_damage_items=[], p_submission_session_id=uid("sess", j["ref"], kind),
        p_inspection=dict(odometer=30000 + (int(float(j["miles"])) + 7 if kind == "delivery" else 0), fuel_level_percent=50, customer_name="C", driver_signature_url=f"sim/{j['ref']}/{kind}/d.png", customer_signature_url=f"sim/{j['ref']}/{kind}/c.png"))
    await ok("PATCH", f"/jobs?id=eq.{j['id']}", tok, dict(status=f"{kind}_in_progress"), "return=minimal")
    if RNG.random() < .1:       # weak signal: the phone sends the same submission twice at once
        x, y = await asyncio.gather(rpc("submit_inspection", tok, **a), rpc("submit_inspection", tok, **a)); checks["double-tap submissions"] += 1
        if x["inspectionId"] != y["inspectionId"]: problems.append((d["name"], "double tap created two inspections " + j["ref"]))
    else: x = await rpc("submit_inspection", tok, **a)
    for n in ("front", "rear"):
        await ok("POST", "/photos", tok, dict(job_id=j["id"], org_id=ORG, run_id=j["run"], inspection_id=x["inspectionId"], type=f"{kind}_{n}", url=f"sim/{j['ref']}/{kind}/{n}.jpg"), "return=minimal")
    if kind == "pickup": await ok("PATCH", f"/jobs?id=eq.{j['id']}", tok, dict(status="in_transit"), "return=minimal")
    else:
        for e in d["expenses"]:
            if e["job"] == j["ref"]:
                await ok("POST", "/expenses", tok, dict(id=e["id"], job_id=j["id"], org_id=ORG, date=e["date"], amount=float(e["amount"]), currency="GBP", category=e["category"], funded_by=e["declared"], label=e["ref"]), "return=minimal")
                if e["receipt"]: await ok("POST", "/expense_receipts", tok, dict(expense_id=e["id"], url=f"sim/{e['ref']}.jpg", backend_ref=f"sim/{e['ref']}.jpg"), "return=minimal")
        if RNG.random() < .5: await rpc("complete_job", adm(d["i"]), p_job_id=j["id"], p_notes=None)
async def abort_ask(d, j): await rpc("request_job_abort", token(d["user"]), p_job_id=j["id"])
async def abort_confirm(d, j):
    x = await rpc("confirm_job_abort", adm(d["i"]), p_job_id=j["id"], p_contact_name="Site manager")
    await rpc("review_job_abort_claim", adm(d["i"]), p_abort_id=x["abortId"], p_decision="approved", p_amount=77.77, p_note="Client fee", p_client_confirmed=True)

def facts(t, j):
    f, o = j["facts"], {}
    if j.get("aborted"):
        if t["abort"][0] == "collection": o["abort_at_collection"] = f["reached_collection"]
        if t["abort"][0] == "full" and t.get("hour_rate"): o["agreed_abort_hours"] = f["abort_hours"]
        return o
    if t.get("hour_rate"): o["approved_hours"] = f["hours"]
    if t.get("wait_rate"): o["approved_wait_hours"] = f["wait_hours"]
    if t.get("night_rate"): o["approved_overnights"] = str(f["nights"])
    if t.get("repo_rate"): o["approved_reposition_miles"] = f["repo_miles"]
    if t.get("urgent"): o["urgent"] = f["urgent"]
    if t.get("bank_holiday"): o["bank_holiday"] = j["bank_holiday"]
    return o

approved = set()
async def approve_job(d, j, seg, tok):
    ev = await rpc("driver_pay_review_segment_evidence", tok, p_org_id=ORG, p_segment_id=seg)
    w = await rpc("driver_pay_record_segment_work", tok, p_org_id=ORG, p_segment_id=seg, p_evidence_fingerprint=ev["fingerprint"], p_approved_facts=facts(terms_for(d, j)["terms"], j), p_review_reference="Timesheet " + j["ref"], p_reason="Checked", p_request_id=rid())
    a = dict(p_org_id=ORG, p_work_record_id=w["id"], p_evidence_fingerprint=w["evidence_fingerprint"], p_reason="Approved")
    if RNG.random() < .1:       # two people press Approve at the same moment
        r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_segment_evidence", adm(d["i"] + n), {**a, "p_request_id": rid()}) for n in (1, 2)]); checks["two admins approving the same job"] += 1
        if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"approval race {j['ref']}: {r}"))
    else: await rpc("driver_pay_approve_segment_evidence", tok, **a, p_request_id=rid())

STD = {"mile_rate", "mile_bands", "job_fee", "min_job", "mile_rate_by_client", "job_fee_by_vehicle", "abort", "vat", "cycle", "expenses"}
async def payroll(d, start, seen_until, segs):
    """What the office does for one driver and one pay period, following what the app says is outstanding."""
    tok, terms = adm(d["i"]), [v["terms"] for v in d["versions"]]; per = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_cycle=d["cycle"], p_starts_on=start.isoformat())
    todo = [j for j in d["jobs"] if j["ref"] not in approved and datetime.fromisoformat(j.get("delivered") or j["aborted"]) < seen_until]
    lost = [j["ref"] for j in todo if j["id"] not in segs]
    if lost: problems.append((d["name"], f"finished jobs missing from the pay workspace: {lost}")); todo = [j for j in todo if j["id"] in segs]
    std = all(set(t) <= STD for t in terms); has = lambda *f: any(t.get(x) for t in terms for x in f)
    if std:                      # simple agreements use the app's batch screen
        batch = [j for j in todo if j.get("delivered")]
        if batch:
            rv = await rpc("driver_pay_standard_review", tok, p_org_id=ORG, p_driver_profile_id=d["id"], p_segments=[segs[j["id"]] for j in batch])
            bad = [x for x in rv if x.get("issue")]
            if bad or len(rv) != len(batch): problems.append((d["name"], f"batch review issue {bad[:2]} {len(rv)}/{len(batch)}"))
            await rpc("driver_pay_approve_standard", tok, p_org_id=ORG, p_driver_profile_id=d["id"], p_items=[dict(segment=x["segment"], fingerprint=x["fingerprint"], amount=x["amount"]) for x in rv if not x.get("issue")], p_reason="Batch checked", p_request_id=rid())
            checks["jobs approved by batch"] += len(batch)
        rest = [j for j in todo if j.get("aborted")]
    else: rest = todo
    approved.update(j["ref"] for j in batch) if std else None
    for j in rest:
        approved.add(j["ref"])
        try: await approve_job(d, j, segs[j["id"]], tok)
        except Refused as e:
            if "CROSS_DAY" not in str(e): raise
            j["blocked"] = str(e); checks["overnight jobs refused"] += 1
    end = start + timedelta(days=7) if d["cycle"] == "weekly" else (start + timedelta(days=32)).replace(day=1)
    inside = lambda x: start.isoformat() <= x < end.isoformat()
    for e in await rpc("driver_pay_list_expense_reviews", tok, p_org_id=ORG, p_driver_profile_id=d["id"]):
        if not inside(e["date"]) or e.get("approval"): continue
        src = next(x for x in d["expenses"] if x["id"] == e["id"]); seg = segs[e["job_id"]]
        if e["funded_by"] == "unknown":
            own = src["funded"] == "driver"
            await rpc("driver_pay_confirm_funding", tok, p_org_id=ORG, p_expense_id=e["id"], p_driver_profile_id=d["id"] if own else None, p_funded_by="driver_personal" if own else "company_card", p_expected=e["review_key"], p_reason="Checked with driver", p_request_id=rid())
            if not own: continue
        st, m = await http("POST", "/rpc/driver_pay_review_expense", tok, dict(p_org_id=ORG, p_expense_id=e["id"], p_segment_id=seg))
        if st >= 300:
            src["refused"] = m["message"]; continue
        await rpc("driver_pay_approve_expense", tok, p_org_id=ORG, p_expense_id=e["id"], p_segment_id=seg, p_fingerprint=m["fingerprint"], p_review_reference=src["ref"], p_reason="Receipt checked", p_request_id=rid(), p_prior_approval="Agreed by office before travel" if m.get("prior_approval_required") else None)
    done = set()
    for _ in range(3):           # approve every day / retainer the app says is still owed
        snap = await rpc("driver_pay_review_settlement_draft", tok, **per); due = [x for x in snap["exceptions"] if x["kind"] == "aggregate"]
        if not due: break
        for x in due:
            day = date.fromisoformat(x["source_date"])
            for owed, kind, s0 in ((has("day_rate", "day_guarantee"), "day", day), (has("week_retainer"), "week", day - timedelta(days=day.weekday())), (has("month_retainer"), "month", day.replace(day=1))):
                if not owed or (kind, s0) in done: continue
                done.add((kind, s0)); q = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_period_kind=kind, p_period_start=s0.isoformat())
                m = await rpc("driver_pay_review_aggregate", tok, **q)
                # The reviewer enters part of a day only if the agreement paying that day allows it.
                said = [a["version_no"] for a in m["agreements"] if a["pays_period"]]
                t = d["versions"][said[0] - 1]["terms"] if said else next(terms_for(d, j)["terms"] for j in d["jobs"] if j.get("delivered") and j["work_day"] == x["source_date"])
                if said: checks[f"{kind}s with jobs from two agreements"] += 1
                await rpc("driver_pay_approve_aggregate", tok, **q, p_source_fingerprint=m["fingerprint"], p_day_fraction=(d["part_days"].get(s0.isoformat(), "1") if t.get("part_day_pay") else "1") if kind == "day" else None, p_review_reference=f"{kind} {s0}", p_reason="Period complete", p_request_id=rid())
    bonus = [j for j in d["jobs"] if j.get("bonus") and inside(j["work_day"]) and not j.get("blocked")]
    if bonus:
        earn = [e for e in await rpc("driver_pay_list_earnings", tok, p_org_id=ORG, p_driver_profile_id=d["id"]) if e["eligibility"] == "payable" and e["event_kind"] != "adjustment"]
        for j in bonus:
            src = next((e for e in earn if e.get("job_reference") == j["ref"]), None) or next(e for e in earn if e["event_kind"] in ("day", "retainer") and e["period_start"] <= j["work_day"] <= e["period_end"])
            await rpc("driver_pay_approve_adjustment", tok, p_org_id=ORG, p_earning_id=src["id"], p_amount=j["bonus"], p_review_reference="Bonus " + j["ref"], p_reason="Agreed change", p_request_id=rid())
        snap = await rpc("driver_pay_review_settlement_draft", tok, **per)
    left = [x for x in snap["exceptions"] if x["kind"] != "expense"]
    if left: problems.append((d["name"], f"{start}: unresolved {left[:3]}"))
    dr = await rpc("driver_pay_prepare_settlement_draft", tok, **per, p_fingerprint=snap["fingerprint"], p_reason="Pay run", p_request_id=rid())
    lk = await rpc("driver_pay_review_settlement_lock", tok, p_org_id=ORG, p_draft_id=dr["id"])
    a = dict(p_org_id=ORG, p_draft_id=dr["id"], p_fingerprint=lk["fingerprint"], p_acknowledge_expenses=True, p_reason="Approved for payment")
    if RNG.random() < .1:
        r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_settlement", adm(d["i"] + n), {**a, "p_request_id": rid()}) for n in (1, 2)]); checks["two admins approving the same settlement"] += 1
        if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"settlement race {[x[1] for x in r]}"))
    else: await rpc("driver_pay_approve_settlement", tok, **a, p_request_id=rid())
    owed = [s for s in await rpc("driver_pay_list_locked_settlements", tok, p_org_id=ORG, p_driver_profile_id=d["id"]) if int(s["due_minor"]) > 0]
    total = sum(int(s["due_minor"]) for s in owed)
    if total:
        pay = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_currency="GBP", p_currency_exponent=2, p_amount_minor=str(total), p_paid_on=seen_until.date().isoformat(), p_bank_reference=f"BACS {d['i']} {start}", p_allocations=[dict(settlement_id=s["id"], amount_minor=s["due_minor"]) for s in owed], p_confirm_credit=False, p_confirm_similar=False, p_reason="Bank run", p_request_id=rid())
        if RNG.random() < .15:   # the same payment is sent three ways at once: retry, re-entry, and re-entry under a new reference
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_record_payment", tok, p) for p in (pay, pay, {**pay, "p_request_id": rid()}, {**pay, "p_request_id": rid(), "p_bank_reference": pay["p_bank_reference"] + " again"})]); checks["duplicate payment attempts"] += 3
        else: await rpc("driver_pay_record_payment", tok, **pay)
    for s in owed: await rpc("driver_pay_issue_statement", tok, p_org_id=ORG, p_settlement_id=s["id"], p_request_id=rid())

async def pay_run(ds, start, when):
    who = [d for d in ds if any(start.isoformat() <= j["work_day"] and datetime.fromisoformat(j.get("delivered") or j["aborted"]) < when for j in d["jobs"] if period(j["work_day"], d["cycle"]) == start)]
    async def plan(d):
        js = [x["id"] for x in await rpc("driver_pay_completed_jobs", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"]) if not x.get("issue")]
        if js:
            bad = [x for x in await rpc("driver_pay_plan_completed_jobs", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"], p_job_ids=js, p_reason="Plan finished work", p_request_id=rid()) if x.get("issue")]
            if bad: problems.append((d["name"], f"plan issue {bad[:2]}"))
    await each(plan, [(d,) for d in who])
    segs, day = {}, start - timedelta(days=1)
    days = []
    while day <= when.date(): days.append(day); day += timedelta(days=1)
    for rows in await asyncio.gather(*[rpc("driver_pay_workspace_jobs", AT[n % 6], p_org_id=ORG, p_from=x.isoformat(), p_to=x.isoformat()) for n, x in enumerate(days)]):
        for j in rows:
            if j["segments"]: segs[j["id"]] = j["segments"][0]["id"]
    desk = asyncio.Semaphore(6)                       # six office staff, one driver each at a time
    async def one(d):
        async with desk: await payroll(d, start, when, segs)
    await each(one, [(d,) for d in who])
def period(day, cycle): x = date.fromisoformat(day); return x - timedelta(days=x.weekday()) if cycle == "weekly" else x.replace(day=1)
async def each(fn, args):
    async def one(a):
        try: await fn(*a)
        except Exception as e: problems.append((a[0]["name"], f"{fn.__name__}: {e!r}"[:400]))
    await asyncio.gather(*[one(a) for a in args])

RNG = random.Random(99)
async def main():
    global S
    ds = build(int(os.environ.get('SIM_N', 200)), int(os.environ.get('SIM_SEED', 20270322))); t0 = time.time()
    S = aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=0), timeout=aiohttp.ClientTimeout(total=120))
    clock(at(date(2027, 3, 19), 9)); setup(ds)
    await each(onboard, [(d,) for d in ds]); assert not problems, problems[:5]
    ev = defaultdict(list)
    for d in ds:
        for v in d["versions"][1:]: ev[at(DAYS[2], 16)].append((activate, d, v))
        for j in d["jobs"]:
            ev[at(date.fromisoformat(j["day"]) - timedelta(days=1), 18, 30)].append((create, d, j))
            if j.get("aborted"):
                ev[at(date.fromisoformat(j["day"]), 7, 30)].append((abort_ask, d, j)); ev[datetime.fromisoformat(j["aborted"])].append((abort_confirm, d, j))
            else:
                ev[datetime.fromisoformat(j["collected"])].append((inspect, d, j, "pickup")); ev[datetime.fromisoformat(j["delivered"])].append((inspect, d, j, "delivery"))
    W, M = [d for d in ds if d["cycle"] == "weekly"], [d for d in ds if d["cycle"] == "monthly"]
    runs = {at(DAYS[7], 11, 45): (W, DAYS[0]), at(date(2027, 4, 1), 11, 45): (M, date(2027, 3, 1)), at(date(2027, 4, 5), 9): (W, DAYS[7]), at(date(2027, 5, 1), 9): (M, date(2027, 4, 1))}
    busiest = 0
    for when in sorted(set(ev) | set(runs)):
        clock(when); acts = ev.get(when, []); busiest = max(busiest, len({a[1]["id"] for a in acts if a[0] is inspect}))
        async def act(a):
            try: await a[0](*a[1:])
            except Exception as e: problems.append((a[1]["name"], f"{a[0].__name__}: {e!r}"[:400]))
        work = [act(a) for a in acts]
        if when in runs: work.append(pay_run(*runs[when], when - timedelta(minutes=10)))   # office pays while drivers work
        await asyncio.gather(*work)
    await S.close()
    lat = defaultdict(list)
    for p, s, st, m in calls: lat[p].append(s)
    q = lambda v, x: round(sorted(v)[min(len(v) - 1, int(len(v) * x))] * 1000)
    allv = [c[1] for c in calls]
    json.dump(dict(drivers=ds, problems=problems, checks=checks, stats=dict(seconds=round(time.time() - t0, 1), calls=len(calls), peak_inflight=peak, most_drivers_inspecting_at_once=busiest, p50=q(allv, .5), p95=q(allv, .95), max=q(allv, 1),
        refused=Counter(f"{c[0]} {c[2]} {c[3]}" for c in calls if c[2] >= 300), by_call={p: dict(n=len(v), p95=q(v, .95), max=q(v, 1)) for p, v in lat.items()})), open(RUN, "w"), indent=1, default=str)
    print(json.dumps({k: v for k, v in json.load(open(RUN))["stats"].items() if k != "by_call"}, indent=1)); print("checks", dict(checks)); print("problems", len(problems)); [print(" ", p) for p in problems[:15]]
asyncio.run(main())

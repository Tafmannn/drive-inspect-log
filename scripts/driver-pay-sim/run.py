"""Runs the 200-driver fortnight through the real API of a DISPOSABLE local database."""
import asyncio, aiohttp, base64, hashlib, hmac, json, os, random, struct, time, uuid
from collections import Counter, defaultdict
from datetime import datetime, date, timedelta
from run_db import RUN, WORK, sql
from extras import calendar
from oracle import expected, terms_for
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
OTHER, OUTSIDER = uid("other org"), uid("outsider")
adm = lambda k: AT[k % len(AT)]
ANON = (lambda h: h + "." + b64(hmac.new(SECRET, h.encode(), hashlib.sha256).digest()))(b64(b'{"alg":"HS256","typ":"JWT"}') + "." + b64(b'{"role":"anon","exp":4102444800}'))

def setup(ds):
    q = ["INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value;", f"INSERT INTO public.organisations(id,name) VALUES('{ORG}','Synthetic 200 Driver Test');"]
    q += [f"INSERT INTO public.clients(id,org_id,name) VALUES('{c}','{ORG}','Sim client {n}');" for n, c in enumerate(CLIENTS)]
    q.append(f"INSERT INTO public.organisations(id,name) VALUES('{OTHER}','Another company'); INSERT INTO auth.users(id,email) VALUES('{OUTSIDER}','outsider@example.test'); INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('{OUTSIDER}','{OTHER}','admin','active','outsider@example.test') ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;")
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
    first = rid(); who = dict(p_org_id=ORG, p_driver_profile_id=d["id"])
    await rpc("driver_pay_set_pilot_cutoff", ST, **who, p_starts_on=d["cutoff_first"] or d["cutoff"], p_verified_reference="Start date", p_reason="Simulation start", p_request_id=first)
    if d["cutoff_first"]:        # entered wrongly, put right before anything used it
        await rpc("driver_pay_amend_unused_cutoff", ST, **who, p_expected_request=first, p_starts_on=d["cutoff"], p_verified_reference="Start date checked", p_reason="Wrong date entered", p_request_id=rid()); checks["cut-off dates amended"] += 1
    if d["cutoff"] <= "2027-03-19": await opening(d)
async def opening(d):            # accepted only once the cut-off date has come
    await rpc("driver_pay_verify_opening_balance", ST, p_org_id=ORG, p_driver_profile_id=d["id"], p_currency="GBP", p_currency_exponent=2, p_signed_minor=str(d["opening"]), p_reference="Old ledger", p_reason="Simulation opening", p_request_id=rid())

def whole_job(d, j):             # the operational job behind a split leg
    if not j.get("leg"): return j
    a, b = d["split"]; return {**a, "ref": a["ref"].split("/")[0], "miles": str(round(float(a["miles"]) + float(b["miles"]), 4)), "delivered": b["delivered"]}
async def create(d, j):
    tok = adm(d["i"]); legs = d["split"] if j.get("leg") else None; j = whole_job(d, j)
    await ok("POST", "/jobs", tok, dict(id=j["id"], org_id=ORG, driver_id=d["id"], current_run_id=j["run"], external_job_number=j["ref"], job_source="direct", status="ready_for_pickup", job_date=j["day"], vehicle_reg="SM" + str(27) + "SIM", vehicle_make="Make", vehicle_model="Model",
        vehicle_colour="Grey", vehicle_type=j["vehicle"], client_id=j["client"], pickup_contact_name="P", pickup_contact_phone="07000000001", pickup_address_line1="1 Road", pickup_city="Leeds", pickup_postcode="LS1 1AA",
        delivery_contact_name="D", delivery_contact_phone="07000000002", delivery_address_line1="2 Road", delivery_city="York", delivery_postcode="YO1 1AA", route_distance_miles=float(j["miles"]), route_eta_minutes=65, maps_validated=True), "return=minimal")
    if j.get("rate_locked"):
        await rpc("driver_pay_plan_job_segments", tok, p_org_id=ORG, p_job_id=j["id"], p_expected_run_id=j["run"], p_reason="Planned evening before", p_request_id=rid(), p_split=[dict(driver_profile_id=x["driver"], planned_road_miles=x["miles"], route_reference="Route " + x["ref"], **({"handover_address": "Services, Junction 40"} if x["leg"] == 1 else {})) for x in legs] if legs else None)
async def handover(d, j, stage):  # each driver photographs the signed handover for their own leg
    # The job belongs to the first driver, so the second one cannot open it: the office uploads their photo for them.
    await ok("POST", "/evidence_items", token(j["user"]) if j["leg"] == 1 else adm(d["i"]), dict(job_id=j["id"], org_id=ORG, run_id=j["run"], stage=stage, evidence_type="photo", category="document", storage_path=f"sim/{j['ref']}/{stage}.jpg", captured_by=j["user"], captured_at=j["collected" if stage == "pickup" else "delivered"]), "return=minimal")
async def timesheet(d, j):       # what the correct hours are checked against later
    j["sheet"] = uid("sheet", j["ref"])
    await ok("POST", "/evidence_items", token(d["user"]), dict(id=j["sheet"], job_id=j["id"], org_id=ORG, run_id=j["run"], stage="delivery", evidence_type="photo", category="document", storage_path=f"sim/{j['ref']}/timesheet.jpg", captured_by=d["user"], captured_at=j["delivered"]), "return=minimal")

async def inspect(d, j, kind):
    legs = j.get("leg"); j = whole_job(d, j)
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
        if j.get("wrong_facts") and not j.get("of"): await timesheet(d, j)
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

async def split_evidence(d, j, seg):
    docs = {x["stage"]: x["id"] for x in await rpc("driver_pay_workspace_leg_documents", adm(d["i"]), p_org_id=ORG, p_segment_id=seg)}
    first = next(x for x in DS if x.get("split") and x["split"][0]["id"] == j["id"])["i"]; k = next(n for n in range(6) if n % 6 not in (d["i"] % 6, first % 6))
    p = await rpc("driver_pay_register_split_evidence", adm(d["i"]), p_org_id=ORG, p_segment_id=seg, p_pickup_document_id=docs["pickup"], p_delivery_document_id=docs["delivery"], p_review_reference="Handover " + j["ref"], p_reason="Signed handover checked", p_request_id=rid())
    v = dict(p_org_id=ORG, p_segment_id=seg, p_proof_id=p["id"], p_confirmed_road_miles=j["miles"], p_outcome="verified", p_route_evidence_reference="Route check", p_reason="Second person checked")
    await refuse(d, "split leg checked by the person who recorded it", adm(d["i"]), "driver_pay_verify_split_leg", {**v, "p_request_id": rid()}, "INDEPENDENT")
    await rpc("driver_pay_verify_split_leg", adm(k), **v, p_request_id=rid()); checks["split legs verified by a second person"] += 1
async def refuse(d, what, tok, name, args, code=None):
    """This must not be allowed. Anything but a clear refusal is a problem."""
    st, m = await http("POST", "/rpc/" + name, tok, args); checks["refused: " + what] += 1
    if not 400 <= st < 500 or (code and code not in str(m)): problems.append((d["name"], f"should have been refused ({what}): {st} {str(m)[:160]}"))

approved = set()
async def approve_job(d, j, seg, tok):
    if j.get("leg"): await split_evidence(d, j, seg)
    if j.get("wrong_facts"): j = {**j, "facts": j["wrong_facts"]}
    ev = await rpc("driver_pay_review_segment_evidence", tok, p_org_id=ORG, p_segment_id=seg)
    w = await rpc("driver_pay_record_segment_work", tok, p_org_id=ORG, p_segment_id=seg, p_evidence_fingerprint=ev["fingerprint"], p_approved_facts=facts(terms_for(d, j)["terms"], j), p_review_reference="Timesheet " + j["ref"], p_reason="Checked", p_request_id=rid())
    a = dict(p_org_id=ORG, p_work_record_id=w["id"], p_evidence_fingerprint=w["evidence_fingerprint"], p_reason="Approved")
    if RNG.random() < .1:       # two people press Approve at the same moment
        r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_segment_evidence", adm(d["i"] + n), {**a, "p_request_id": rid()}) for n in (1, 2)]); checks["two admins approving the same job"] += 1
        if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"approval race {j['ref']}: {r}"))
    else: await rpc("driver_pay_approve_segment_evidence", tok, **a, p_request_id=rid())

STD = {"mile_rate", "mile_bands", "job_fee", "min_job", "mile_rate_by_client", "job_fee_by_vehicle", "abort", "vat", "cycle", "expenses"}
async def mark(d, jobs, segs, priced=()):
    """Record jobs the driver has already been paid for. A third of the time it is sent twice, and by a second person too."""
    groups = defaultdict(list)
    for j in jobs: groups[(j["out"]["method"], j["out"]["paid_on"])].append(j)
    for (method, day), js in groups.items():
        items = [priced[segs[j["id"], d["id"]]] if j["ref"] in {x["ref"] for x in js if x["out"]["mode"] == "priced"} and priced else dict(segment=segs[j["id"], d["id"]]) for j in js]
        a = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_items=items, p_paid_on=day, p_method=method, p_reason=f"Paid by {method} " + js[0]["ref"], p_request_id=rid())
        if RNG.random() < .33:
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_mark_paid_outside", t, x) for t, x in ((adm(d["i"]), a), (adm(d["i"]), a), (adm(d["i"] + 1), {**a, "p_request_id": rid()}))]); checks["already-paid marks sent three times at once"] += 1
            if [s < 300 for s, _ in r] not in ([True, True, False], [False, False, True]): problems.append((d["name"], f"already-paid race {[x for x in r]}"[:400]))
        else: await rpc("driver_pay_mark_paid_outside", adm(d["i"]), **a)
        checks["jobs marked already paid"] += len(js)
async def lines_of(d, ref_or_expense, kind):
    """The settlement line for a job or an expense, found the way the settlement screen shows it."""
    if kind == "earning":
        src = next(e["id"] for e in await rpc("driver_pay_list_earnings", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"]) if e.get("job_reference") == ref_or_expense and e["event_kind"] == "segment" and e["id"] in SETTLED[d["id"]])
    else: src = next(e["approval"]["id"] for e in await rpc("driver_pay_list_expense_reviews", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"]) if e["id"] == ref_or_expense)
    return next(l["id"] for s in await rpc("driver_pay_list_locked_settlements", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"]) for l in s["lines"] if l["source_id"] == src)
SETTLED = defaultdict(set)
async def reverse_line(d, ref, kind, why):
    line = await lines_of(d, ref, kind); m = await rpc("driver_pay_review_correction", adm(d["i"]), p_org_id=ORG, p_line_id=line)
    a = dict(p_org_id=ORG, p_line_id=line, p_fingerprint=m["fingerprint"], p_review_reference=why, p_reason=why)
    r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_correction", adm(d["i"] + n), {**a, "p_request_id": rid()}) for n in (0, 1)]); checks["two admins reversing the same line"] += 1
    if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"reversal race {r}"[:400]))

async def between(d, segs, when):
    """What the office puts right after the first pay run and before the second."""
    tok, who, feature = adm(d["i"]), dict(p_org_id=ORG, p_driver_profile_id=d["id"]), set(d["tags"])
    for j in d["jobs"]:
        if (j.get("out") or {}).get("undone"):
            e = next(x for x in await rpc("driver_pay_list_paid_outside", tok, p_org_id=ORG) if x["job_id"] == j["id"])
            a = dict(p_org_id=ORG, p_entry_id=e["id"], p_reason="Cash was never handed over", p_request_id=rid())
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_undo_paid_outside", tok, a) for _ in (1, 2)]); checks["already-paid marks undone"] += 1
            if any(s >= 300 for s, _ in r): problems.append((d["name"], f"undo {r}"[:300]))
    if d["bounced"]:
        for p in await rpc("driver_pay_list_payments", tok, **who):
            a = dict(p_org_id=ORG, p_payment_id=p["id"], p_reversed_on=when.date().isoformat(), p_bank_reference="RETURNED " + p["bank_reference"], p_reason="Bank returned the payment")
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_reverse_payment", adm(d["i"] + n), {**a, "p_request_id": rid()}) for n in (0, 1)]); checks["payments returned by the bank"] += 1
            if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"payment reversal race {r}"[:300]))
    if d["advance"]:
        a = dict(**who, p_currency="GBP", p_currency_exponent=2, p_amount_minor=str(d["advance"]), p_paid_on=when.date().isoformat(), p_bank_reference=f"ADVANCE {d['i']}", p_allocations=[], p_confirm_similar=False, p_reason="Advance")
        await refuse(d, "advance sent without confirming it is one", tok, "driver_pay_record_payment", {**a, "p_confirm_credit": False, "p_request_id": rid()}, "ADVANCE_CONFIRMATION")
        await rpc("driver_pay_record_payment", tok, **a, p_confirm_credit=True, p_request_id=rid()); checks["advances"] += 1
    for e in d["expenses"]:
        if e.get("mistake"): await reverse_line(d, e["id"], "expense", "Expense was not the driver's"); checks["expenses reversed after payment"] += 1
    if d["recover"]:             # settled, though the driver had been paid in cash: take it back, then record the cash
        j = next(x for x in d["jobs"] if x["ref"] == d["recover"]); await reverse_line(d, j["ref"], "earning", "Already paid in cash that day")
        await rpc("driver_pay_mark_paid_outside", tok, **who, p_items=[dict(segment=segs[j["id"], d["id"]])], p_paid_on=j["work_day"], p_method="cash", p_reason="Cash on the day", p_request_id=rid()); checks["settled jobs recovered"] += 1
    if d["wrong"]:
        j = next(x for x in d["jobs"] if x["ref"] == d["wrong"]); line = await lines_of(d, j["ref"], "earning")
        m = await rpc("driver_pay_propose_earning_correction", tok, p_org_id=ORG, p_line_id=line, p_approved_facts=facts(terms_for(d, j)["terms"], j), p_document_id=j["sheet"], p_reason="Time sheet says otherwise", p_request_id=rid())
        c = m["preview"]["corrected"]
        rv = await rpc("driver_pay_review_partial_correction", tok, p_org_id=ORG, p_line_id=line, p_corrected_net_minor=c["net_minor"], p_corrected_vat_minor=c["vat_minor"])
        a = dict(p_org_id=ORG, p_line_id=line, p_corrected_net_minor=c["net_minor"], p_corrected_vat_minor=c["vat_minor"], p_fingerprint=("linked:" if "linked" in rv else "") + rv["fingerprint"], p_evidence_reference=j["sheet"], p_review_reference="Time sheet", p_reason="Correct hours")
        await refuse(d, "correction approved by the person who proposed it", tok, "driver_pay_approve_partial_correction", {**a, "p_request_id": rid()}, "INDEPENDENT")
        await rpc("driver_pay_approve_partial_correction", adm(d["i"] + 1), **a, p_request_id=rid()); checks["wrong hours corrected"] += 1
    if d["again"] and d["again"]["paid"] == "settlement":          # settled, reopened, driven again: held until the first payment is reversed
        j = d["again"]; await plan(d); seg = (await segments(when))[j["id"], d["id"]]
        await approve_job(d, j, seg, tok)
        states = [e["eligibility"] for e in await rpc("driver_pay_list_earnings", tok, **who) if e.get("segment_id") == seg]
        if states != ["held:DRIVER_PAY_SETTLED_BEFORE_REOPEN"]: problems.append((d["name"], f"reopened settled job is not held: {states}"))
        await refuse(d, "settled job called paid outside after reopening", tok, "driver_pay_mark_paid_outside", dict(**who, p_items=[dict(segment=seg)], p_paid_on=when.date().isoformat(), p_method="bank", p_reason="Paid before", p_request_id=rid()), "SETTLED_BEFORE_REOPEN")
        await reverse_line(d, j["of"], "earning", "Job reopened"); checks["settled jobs reopened"] += 1

async def attack(d, segs):
    """People who must not touch driver pay: the driver, another company's admin, and nobody at all."""
    j = d["jobs"][0]; who = dict(p_org_id=ORG, p_driver_profile_id=d["id"]); seg = segs.get((j["id"], d["id"]), rid()); why = dict(p_reason="Please pay me", p_request_id=rid())
    money = dict(p_currency="GBP", p_currency_exponent=2, p_amount_minor="50000", p_paid_on=j["work_day"], p_bank_reference="FAKE " + d["name"], p_allocations=[], p_confirm_credit=True, p_confirm_similar=True)
    earning = next((e["id"] for e in await rpc("driver_pay_list_earnings", adm(d["i"]), **who)), rid()); paid = next((p["id"] for p in await rpc("driver_pay_list_payments", adm(d["i"]), **who)), rid())
    for label, tok in (("a driver", token(d["user"])), ("another company's admin", token(OUTSIDER)), ("someone not signed in", ANON)):
        for name, a in (("driver_pay_mark_paid_outside", dict(**who, p_items=[dict(segment=seg)], p_paid_on=j["work_day"], p_method="cash", **why)), ("driver_pay_undo_paid_outside", dict(p_org_id=ORG, p_entry_id=rid(), **why)), ("driver_pay_record_payment", dict(**who, **money, **why)),
                        ("driver_pay_approve_adjustment", dict(p_org_id=ORG, p_earning_id=earning, p_amount="100", p_review_reference="Fake " + d["name"], **why)), ("driver_pay_reverse_payment", dict(p_org_id=ORG, p_payment_id=paid, p_reversed_on=j["work_day"], p_bank_reference="FAKE BACK", **why)),
                        ("driver_pay_list_paid_outside", dict(p_org_id=ORG)), ("driver_pay_profitability", dict(p_org_id=ORG, p_from="2027-03-01", p_to="2027-03-28"))):
            await refuse(d, "change or read by " + label, tok, name, a)

async def payroll(d, n, start, seen_until, segs):
    """What the office does for one driver and one pay period, following what the app says is outstanding."""
    tok, terms, cut = adm(d["i"]), [v["terms"] for v in d["versions"]], d["cutoff"]; per = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_cycle=d["cycle"], p_starts_on=start.isoformat())
    out = lambda j: j.get("out") and (j["out"]["when"] == n or (j["out"]["when"] < n and not j["out"]["undone"]))
    todo = [j for j in d["jobs"] if j["ref"] not in approved and datetime.fromisoformat(j.get("delivered") or j["aborted"]) < seen_until and not (n == 1 and (j.get("out") or {}).get("when") == 2)]
    lost = [j["ref"] for j in todo if (j["id"], d["id"]) not in segs]
    if lost: problems.append((d["name"], f"finished jobs missing from the pay workspace: {lost}")); todo = [j for j in todo if (j["id"], d["id"]) in segs]
    std = all(set(t) <= STD for t in terms); has = lambda *f: any(t.get(x) for t in terms for x in f)
    review = lambda js: rpc("driver_pay_standard_review", tok, p_org_id=ORG, p_driver_profile_id=d["id"], p_segments=[segs[j["id"], d["id"]] for j in js])
    item = lambda x: dict(segment=x["segment"], fingerprint=x["fingerprint"], amount=x["amount"])
    old = [j for j in todo if j["work_day"] < cut and std and j.get("delivered") and not j.get("leg")]
    if old and any(x.get("issue") != "Outside settlement eligibility" for x in await review(old)): problems.append((d["name"], "work before the cut-off was offered for batch approval"))
    # Paid already: marked before anyone approves the job, with the pay shown or with no amount recorded.
    now = [j for j in todo if out(j) and j["out"]["when"] == n and j["out"]["mode"] != "approved"]
    if now:
        priced = [j for j in now if j["out"]["mode"] == "priced"]
        await mark(d, now, segs, {x["segment"]: item(x) for x in await review(priced)} if priced else {})
        approved.update(j["ref"] for j in priced)
    todo = [j for j in todo if j["ref"] not in approved and not (out(j) and j["out"]["mode"] == "unpriced")]
    batch = [j for j in todo if std and j.get("delivered") and not j.get("leg") and j["work_day"] >= cut]
    if batch:                    # simple agreements use the app's batch screen
        rv = await review(batch); bad = [x for x in rv if x.get("issue")]
        if bad or len(rv) != len(batch): problems.append((d["name"], f"batch review issue {bad[:2]} {len(rv)}/{len(batch)}"))
        await rpc("driver_pay_approve_standard", tok, p_org_id=ORG, p_driver_profile_id=d["id"], p_items=[item(x) for x in rv if not x.get("issue")], p_reason="Batch checked", p_request_id=rid())
        checks["jobs approved by batch"] += len(batch); approved.update(j["ref"] for j in batch)
    for j in [j for j in todo if j["ref"] not in approved]:
        approved.add(j["ref"]); await approve_job(d, j, segs[j["id"], d["id"]], tok)
    end = start + timedelta(days=7) if d["cycle"] == "weekly" else (start + timedelta(days=32)).replace(day=1)
    inside = lambda x: max(start.isoformat(), cut) <= x < end.isoformat()
    for e in await rpc("driver_pay_list_expense_reviews", tok, p_org_id=ORG, p_driver_profile_id=d["id"]):
        if not inside(e["date"]) or e.get("approval"): continue
        src = next(x for x in d["expenses"] if x["id"] == e["id"]); seg = segs["first", e["job_id"], d["id"]]
        if e["funded_by"] == "unknown":
            own = src["funded"] == "driver"
            await rpc("driver_pay_confirm_funding", tok, p_org_id=ORG, p_expense_id=e["id"], p_driver_profile_id=d["id"] if own else None, p_funded_by="driver_personal" if own else "company_card", p_expected=e["review_key"], p_reason="Checked with driver", p_request_id=rid())
            if not own: continue
        st, m = await http("POST", "/rpc/driver_pay_review_expense", tok, dict(p_org_id=ORG, p_expense_id=e["id"], p_segment_id=seg))
        if st >= 300:
            src["refused"] = m["message"]; continue
        await rpc("driver_pay_approve_expense", tok, p_org_id=ORG, p_expense_id=e["id"], p_segment_id=seg, p_fingerprint=m["fingerprint"], p_review_reference=src["ref"], p_reason="Receipt checked", p_request_id=rid(), p_prior_approval="Agreed by office before travel" if m.get("prior_approval_required") else None)
    look = lambda: rpc("driver_pay_review_settlement_draft", tok, **per)
    done = set()
    for _ in range(3):           # approve every day / retainer the app says is still owed
        snap = await look(); due = [x for x in snap["exceptions"] if x["kind"] == "aggregate"]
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
                if m["context"].get("retainer_days"): checks["retainers paid from part-way through their period"] += 1
                await rpc("driver_pay_approve_aggregate", tok, **q, p_source_fingerprint=m["fingerprint"], p_day_fraction=(d["part_days"].get(s0.isoformat(), "1") if t.get("part_day_pay") else "1") if kind == "day" else None, p_review_reference=f"{kind} {s0}", p_reason="Period complete", p_request_id=rid())
    bonus = [j for j in d["jobs"] if j.get("bonus") and inside(j["work_day"])]
    if bonus:
        earn = [e for e in await rpc("driver_pay_list_earnings", tok, p_org_id=ORG, p_driver_profile_id=d["id"]) if e["eligibility"] == "payable" and e["event_kind"] != "adjustment"]
        for j in bonus:
            src = next((e for e in earn if e.get("job_reference") == j["ref"]), None) or next(e for e in earn if e["event_kind"] in ("day", "retainer") and e["period_start"] <= j["work_day"] <= e["period_end"])
            a = dict(p_org_id=ORG, p_earning_id=src["id"], p_amount=j["bonus"], p_review_reference="Bonus " + j["ref"], p_reason="Agreed change")
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_adjustment", adm(d["i"] + k), {**a, "p_request_id": rid()}) for k in (0, 1)]); checks["same bonus entered by two admins"] += 1
            if sorted(s < 300 for s, _ in r) != [False, True]: problems.append((d["name"], f"bonus entered twice {r}"[:400]))
    late = [j for j in d["jobs"] if j.get("out") and j["out"]["when"] == n and j["out"]["mode"] == "approved" and j["ref"] in approved]
    if late: await mark(d, late, segs)                               # approved first, then found to have been paid
    if n == 2 and d["again"] and d["again"]["paid"] == "outside":    # driven again after a cash payment: held, not paid a second time
        j = d["again"]; seg = segs[j["id"], d["id"]]; await approve_job(d, j, seg, tok)
        held = [x for x in (await look())["exceptions"] if x.get("eligibility") == "held:DRIVER_PAY_PAID_BEFORE_REOPEN"]
        if len(held) != 1: problems.append((d["name"], f"reopened paid job is not held: {held}"))
        first = next(x for x in d["jobs"] if x["ref"] == j["of"]); await mark(d, [{**first, "out": {**first["out"], "mode": "approved"}}], segs); checks["jobs reopened after being paid outside"] += 1
    snap = await look()
    left = [x for x in snap["exceptions"] if x["kind"] != "expense"]
    if left: problems.append((d["name"], f"{start}: unresolved {left[:3]}"))
    # The ledger, opened on dates with no work in them, still shows every earning this settlement is about to include.
    ledger = await rpc("driver_pay_list_earnings", tok, p_org_id=ORG, p_driver_profile_id=d["id"], p_from="2029-01-01", p_to="2029-01-31")
    shown = {e["id"]: e["gross_minor"] for e in ledger if e["eligibility"] == "payable" and e["period_end"] < snap["period"]["ends_before"]}
    owed = {x["source_id"]: x["gross_minor"] for x in snap["items"] if x["kind"] == "earning"}
    checks["settlements compared with the ledger"] += 1; checks["earnings waiting in the ledger"] += len(owed)
    if shown != owed or not all(e["to_settle"] and not e["settled"] for e in ledger): problems.append((d["name"], f"{start}: ledger and settlement differ {set(shown) ^ set(owed)}"[:400]))
    race = next((j for j in d["jobs"] if j.get("race")), None) if n == 2 else None
    for attempt in (1, 2):
        if not snap["items"]: break
        dr = await rpc("driver_pay_prepare_settlement_draft", tok, **per, p_fingerprint=snap["fingerprint"], p_reason="Pay run", p_request_id=rid())
        lk = await rpc("driver_pay_review_settlement_lock", tok, p_org_id=ORG, p_draft_id=dr["id"])
        a = dict(p_org_id=ORG, p_draft_id=dr["id"], p_fingerprint=lk["fingerprint"], p_acknowledge_expenses=True, p_reason="Approved for payment")
        if race and attempt == 1:       # one person settles the job while another records that it was paid in cash
            m = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_items=[dict(segment=segs[race["id"], d["id"]])], p_paid_on=race["work_day"], p_method="cash", p_reason="Paid in cash on the day", p_request_id=rid())
            two = [http("POST", "/rpc/driver_pay_approve_settlement", tok, {**a, "p_request_id": rid()}), http("POST", "/rpc/driver_pay_mark_paid_outside", adm(d["i"] + 1), m)]
            r = await asyncio.gather(*(two if d["i"] % 2 else two[::-1])); settled, marked = (x[0] < 300 for x in (r if d["i"] % 2 else r[::-1]))
            checks["job settled and marked paid at the same moment"] += 1
            if settled == marked: problems.append((d["name"], f"settle/mark race: {r}"[:500]))
            if marked:
                race["out"] = dict(method="cash", paid_on=race["work_day"], mode="approved", when=2, undone=False); checks["... the mark won"] += 1; snap = await look(); continue
            checks["... the settlement won"] += 1; break
        if RNG.random() < .3:
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_approve_settlement", adm(d["i"] + k), {**a, "p_request_id": rid()}) for k in (0, 1, 2)]); checks["three admins approving the same settlement"] += 1
            if sorted(s < 300 for s, _ in r) != [False, False, True]: problems.append((d["name"], f"settlement race {[x[1] for x in r]}"[:500]))
        else: await rpc("driver_pay_approve_settlement", tok, **a, p_request_id=rid())
        break
    mine = await rpc("driver_pay_list_locked_settlements", tok, p_org_id=ORG, p_driver_profile_id=d["id"]); SETTLED[d["id"]].update(l["source_id"] for s in mine for l in s["lines"])
    owed = [s for s in mine if int(s["due_minor"]) > 0]
    total = sum(int(s["due_minor"]) for s in owed); how = d["pay1"] if n == 1 else d["final"]
    amount = {"full": total, "part": total * 2 // 5 if n == 1 else total // 2, "unpaid": 0}[how]
    if amount:
        rest, parts = amount, []
        for s in owed:
            x = min(rest, int(s["due_minor"])); rest -= x
            if x: parts.append(dict(settlement_id=s["id"], amount_minor=str(x)))
        pay = dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_currency="GBP", p_currency_exponent=2, p_amount_minor=str(amount), p_paid_on=seen_until.date().isoformat(), p_bank_reference=f"BACS {d['i']} {start}", p_allocations=parts, p_confirm_credit=False, p_confirm_similar=False, p_reason="Bank run", p_request_id=rid())
        if RNG.random() < .25:   # the same payment is sent four ways at once: retry, re-entry, and re-entry under a new reference
            r = await asyncio.gather(*[http("POST", "/rpc/driver_pay_record_payment", tok, p) for p in (pay, pay, {**pay, "p_request_id": rid()}, {**pay, "p_request_id": rid(), "p_bank_reference": pay["p_bank_reference"] + " again"})]); checks["duplicate payment attempts"] += 3
        else: await rpc("driver_pay_record_payment", tok, **pay)
        if how == "part": checks["part payments"] += 1
    for s in owed: await rpc("driver_pay_issue_statement", tok, p_org_id=ORG, p_settlement_id=s["id"], p_request_id=rid())
    if RNG.random() < .2:        # a job already in a settlement cannot also be called paid in cash
        done = next((j for j in d["jobs"] if j["ref"] in approved and not j.get("out") and inside(j["work_day"]) and not j.get("leg") and std), None)
        if done: await refuse(d, "settled job marked as already paid", tok, "driver_pay_mark_paid_outside", dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_items=[dict(segment=segs[done["id"], d["id"]])], p_paid_on=done["work_day"], p_method="cash", p_reason="Paid in cash", p_request_id=rid()), "PAID_OUTSIDE_SETTLED")
    leg = next((j for j in d["jobs"] if j.get("leg") and (j["id"], d["id"]) in segs), None); fixed = next((j for j in d["jobs"] if has("day_rate", "day_guarantee", "week_retainer", "month_retainer") and all(any(v["terms"].get(f) for f in ("day_rate", "day_guarantee", "week_retainer", "month_retainer")) for v in d["versions"]) and not j.get("leg") and (j["id"], d["id"]) in segs), None)
    for j, code, what in ((leg, "OUTSIDE_SPLIT" if leg and leg["leg"] == 1 else "BATCH_CHANGED", "split leg marked as already paid"), (fixed, "OUTSIDE_TERMS", "job on day or retainer pay marked as already paid")):
        if j and n == 2: await refuse(d, what, tok, "driver_pay_mark_paid_outside", dict(p_org_id=ORG, p_driver_profile_id=d["id"], p_items=[dict(segment=segs[j["id"], d["id"]])], p_paid_on=j["work_day"], p_method="cash", p_reason="Paid in cash", p_request_id=rid()), code)

async def plan(d):
    js = [x["id"] for x in await rpc("driver_pay_completed_jobs", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"]) if not x.get("issue")]
    if js:
        bad = [x for x in await rpc("driver_pay_plan_completed_jobs", adm(d["i"]), p_org_id=ORG, p_driver_profile_id=d["id"], p_job_ids=js, p_reason="Plan finished work", p_request_id=rid()) if x.get("issue")]
        if bad: problems.append((d["name"], f"plan issue {bad[:2]}"))
FIRST = {}
async def segments(when):
    """Every job leg the pay workspace shows, by job and driver. An expense stays with the run it was claimed on."""
    segs, day, days = {}, DAYS[0], []
    while day <= when.date(): days.append(day); day += timedelta(days=1)
    for rows in await asyncio.gather(*[rpc("driver_pay_workspace_jobs", AT[n % 6], p_org_id=ORG, p_from=x.isoformat(), p_to=x.isoformat()) for n, x in enumerate(days)]):
        for j in rows:
            for x in j["segments"]: segs[j["id"], x["driver_profile_id"]] = x["id"]; FIRST.setdefault(("first", j["id"], x["driver_profile_id"]), x["id"])
    return {**segs, **FIRST}
async def pay_run(ds, n, start, when):
    p = "p%d" % n; who = [d for d in ds if start.isoformat() in expected(d)["statements"] or n == 2]
    await each(plan, [(d,) for d in ds]); segs = await segments(when)
    desk = asyncio.Semaphore(6)                       # six office staff, one driver each at a time
    async def one(d):
        async with desk: await payroll(d, n, start, when, segs)
    await asyncio.gather(each(one, [(d,) for d in who]), each(lambda d: attack(d, segs), [(d,) for d in who[::7]]))
async def put_right(ds, when):
    segs = await segments(when); desk = asyncio.Semaphore(6)
    async def one(d):
        async with desk: await between(d, segs, when)
    await each(one, [(d,) for d in ds])
async def reopen(d, j):
    x = await rpc("reopen_job", adm(d["i"]), p_job_id=j["id"], p_notes="Photos have to be taken again"); j["run"] = x["runId"]
def period(day, cycle): x = date.fromisoformat(day); return x - timedelta(days=x.weekday()) if cycle == "weekly" else x.replace(day=1)
async def each(fn, args):
    async def one(a):
        try: await fn(*a)
        except Exception as e: problems.append((a[0]["name"], f"{fn.__name__}: {e!r}"[:500]))
    await asyncio.gather(*[one(a) for a in args])

RNG = random.Random(99)
async def main():
    global S, DS
    DS = ds = build(int(os.environ.get('SIM_N', 200)), int(os.environ.get('SIM_SEED', 20270322))); t0 = time.time()
    S = aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=0), timeout=aiohttp.ClientTimeout(total=120))
    clock(at(date(2027, 3, 19), 9)); setup(ds)
    await each(onboard, [(d,) for d in ds]); assert not problems, problems[:5]
    ev = defaultdict(list)
    for d in ds:
        if d["cutoff"] > "2027-03-19": ev[at(date.fromisoformat(d["cutoff"]), 6)].append((opening, d))
        for v in d["versions"][1:]: ev[at(DAYS[2], 16)].append((activate, d, v))
        for j in d["jobs"]:
            if j.get("leg") != 2: ev[at(date.fromisoformat(j["day"]) - timedelta(days=1), 18, 30)].append((create, d, j))
            if j.get("leg"):          # the first driver's app carries the job; each driver photographs their own handovers
                ev[datetime.fromisoformat(j["collected"])].append((handover, d, j, "pickup"))
                ev[datetime.fromisoformat(j["delivered"])].append((handover, d, j, "delivery"))
                if j["leg"] == 1: ev[datetime.fromisoformat(j["collected"]) - timedelta(minutes=5)].append((inspect, d, j, "pickup")); ev[datetime.fromisoformat(d["split"][1]["delivered"]) + timedelta(minutes=5)].append((inspect, d, j, "delivery"))
            elif j.get("aborted"):
                ev[at(date.fromisoformat(j["day"]), 7, 30)].append((abort_ask, d, j)); ev[datetime.fromisoformat(j["aborted"])].append((abort_confirm, d, j))
            else:
                ev[datetime.fromisoformat(j["collected"])].append((inspect, d, j, "pickup")); ev[datetime.fromisoformat(j["delivered"])].append((inspect, d, j, "delivery"))
        if d["again"]:
            j = d["again"]; ev[at(date.fromisoformat(j["work_day"]), 8)].append((reopen, d, j)); ev[datetime.fromisoformat(j["collected"])].append((inspect, d, j, "pickup")); ev[datetime.fromisoformat(j["delivered"])].append((inspect, d, j, "delivery"))
    W, M = [d for d in ds if d["cycle"] == "weekly"], [d for d in ds if d["cycle"] == "monthly"]; runs = {}
    for group in (W, M):
        if group:
            c = calendar(group[0]); runs[c["run1"]] = (pay_run, group, 1, date.fromisoformat(c["p1"])); runs[c["mid"]] = (put_right, group); runs[c["run2"]] = (pay_run, group, 2, date.fromisoformat(c["p2"]))
    busiest = 0
    for when in sorted(set(ev) | set(runs)):
        clock(when); acts = ev.get(when, []); busiest = max(busiest, len({a[1]["id"] for a in acts if a[0] is inspect}))
        async def act(a):
            try: await a[0](*a[1:])
            except Exception as e: problems.append((a[1]["name"], f"{a[0].__name__}: {e!r}"[:400]))
        work = [act(a) for a in acts]
        if when in runs: work.append(runs[when][0](*runs[when][1:], when - timedelta(minutes=10)))   # office pays while drivers work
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

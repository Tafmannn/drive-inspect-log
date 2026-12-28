"""Compares what the app recorded, settled, paid and reported with the independent calculation, to the penny."""
import csv, json, os, sys
from collections import Counter, defaultdict
from run_db import RUN, WORK, sql
from oracle import expected
from scenario import ORG, uid
R = json.load(open(RUN)); ds = R["drivers"]; ADMIN = uid("admin", 0); OFFICE = {uid("admin", n) for n in range(6)} | {uid("super")}
q = lambda s: json.loads(sql(f"select coalesce(jsonb_agg(t),'[]') from ({s}) t"))
# Reports are read the way a signed-in admin reads them, through the same functions the screens call.
def api(call):
    return json.loads(sql(f"""begin; set local role authenticated; select set_config('request.jwt.claims','{{"sub":"{ADMIN}","role":"authenticated"}}',true) \\g /dev/null
select coalesce(jsonb_agg(t),'[]') from {call} t; rollback;"""))
LEG = {(j["id"], d["id"]): j["ref"] for d in ds for j in d["jobs"]}; RUNS = {(j["id"], j["run"]) for d in ds for j in d["jobs"]}
got, twice = defaultdict(dict), []
for e in q(f"""select e.id,e.driver_profile_id d,e.event_kind k,w.job_id,w.run_id,e.period_start::text p,e.net_minor::text n,e.vat_minor::text v,e.gross_minor::text g,e.calculation_result->'lines' l,e.review_reference rr,
  driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id) out,ls.n lines,ls.settlement,c.net,c.vat,c.gross
  from driver_pay.earning_events e left join driver_pay.evidence_approvals a on a.id=e.approval_id left join driver_pay.work_records w on w.id=a.work_record_id
  left join lateral (select count(*) n,min(l.settlement_id::text) settlement from driver_pay.locked_settlement_lines l where l.source_kind='earning' and l.source_id=e.id) ls on true
  left join lateral (select coalesce(sum(x.net_delta),0)::text net,coalesce(sum(x.vat_delta),0)::text vat,coalesce(sum(x.gross_delta),0)::text gross from driver_pay.settlement_corrections x join driver_pay.locked_settlement_lines l on l.id=x.line_id where l.source_kind='earning' and l.source_id=e.id) c on true
  where e.org_id='{ORG}'"""):
    if e["k"] in ("segment", "abort"): key = (e["k"], LEG[e["job_id"], e["d"]] + ("" if (e["job_id"], e["run_id"]) in RUNS else "#2"))
    elif e["k"] == "adjustment": key = ("adjustment", e["rr"].replace("Bonus ", ""))
    else: key = (e["k"], e["p"])
    if key in got[e["d"]] or e["lines"] > 1: twice.append((e["d"], key))
    lines = {}
    for x in e["l"]: lines[x["kind"]] = lines.get(x["kind"], 0) + int(x["amount_minor"])
    got[e["d"]][key] = dict(first=tuple(int(e[x]) for x in "nvg"), fixed=tuple(int(e[x]) for x in ("net", "vat", "gross")), lines=lines, settled=e["lines"] == 1, out=e["out"])
X = {e["id"]: e["ref"] for d in ds for e in d["expenses"]}
for e in q(f"""select a.driver_profile_id d,a.expense_id,a.gross_minor::text g,count(l.id) n,coalesce(sum(c.gross_delta),0)::text c from driver_pay.expense_approvals a left join driver_pay.locked_settlement_lines l on l.source_kind='expense' and l.source_id=a.id
  left join driver_pay.settlement_corrections c on c.line_id=l.id where a.org_id='{ORG}' group by a.id"""):
    g, c = int(e["g"]), int(e["c"])
    if e["n"] > 1: twice.append((e["d"], e["expense_id"]))
    got[e["d"]]["expense", X[e["expense_id"]]] = dict(first=(g, 0, g), fixed=(c, 0, c), lines={"expense": g}, settled=e["n"] == 1, out=False)
sett = defaultdict(dict)
for s in q(f"""select s.driver_profile_id d,p.starts_on::text p,s.net_minor::text n,s.vat_minor::text v,s.gross_minor::text g,(select sum(l.gross_minor)::text from driver_pay.locked_settlement_lines l where l.settlement_id=s.id) lines
  from driver_pay.locked_settlements s join driver_pay.settlement_periods p on p.id=s.period_id where s.org_id='{ORG}'"""): sett[s["d"]][s["p"]] = s
moved = {x["d"]: int(x["c"]) for x in q(f"select s.driver_profile_id d,sum(c.gross_delta)::text c from driver_pay.settlement_corrections c join driver_pay.locked_settlements s on s.id=c.settlement_id where c.org_id='{ORG}' group by 1")}
# With both pay runs done, the next settlement must have nothing to offer: whatever it offered would be paid a second time.
offered = defaultdict(list)
for x in q("select d.id d,i->>'kind' k,i->>'service_start' s,i->>'gross_minor' g,i->>'eligibility' e from (values " + ",".join(f"('{d['id']}'::uuid,'{d['cutoff']}')" for d in ds) + f""") d(id,cut)
  cross join lateral driver_pay.draft_sources('{ORG}',d.id,'2027-07-01') i where coalesce(i->>'service_start',i->>'source_date')>=d.cut and i->>'gross_minor'<>'0'"""): offered[x["d"]].append((x["k"], x["s"], x["g"], x["e"]))
# What the screens and exports say.
history, outside, ledger, profit = defaultdict(list), defaultdict(dict), {}, {}
for p in api(f"public.driver_pay_list_payments('{ORG}')"): history[p["driver_profile_id"]].append((int(p["amount_minor"]), bool(p["reversal"])))
for x in api(f"public.driver_pay_list_paid_outside('{ORG}')"):
    ref = LEG[x["job_id"], x["driver_profile_id"]]
    if ref in outside[x["driver_profile_id"]]: twice.append((x["driver_profile_id"], "listed twice as already paid " + ref))
    outside[x["driver_profile_id"]][ref] = x
for x in api(f"public.driver_pay_reconcile_finance('{ORG}',null)"): ledger[x["driver_profile_id"]] = x
report = api(f"public.driver_pay_profitability('{ORG}','2027-03-01','2027-05-01')")[0]
for x in report["rows"]: profit[x["driver_profile_id"]] = x
books = {(x["basis"], x["account"]): int(x["gross_minor"]) for x in api(f"public.driver_pay_finance_export('{ORG}','2027-03-01','2027-05-01')")[0]["rows"]}

C, bad, rows, T = Counter(), [], [], Counter()
pounds = lambda p: f"{p/100:.2f}"
for d in ds:
    x, g, wrong, seen = expected(d), got[d["id"]], [], set(); first = {(r["kind"], r["key"]): r for rs in x["settled"].values() for r in rs}
    for e in x["rows"]:
        k = (e["kind"], e["key"]); have = g.get(k); seen.add(k); C["amounts checked"] += 1; C["checked: " + k[0]] += 1; place = e["place"]; out = e["job"].get("out") or {}; want = (e["net"], e["vat"], e["gross"])
        if have is None:
            if place == "outside" and out["mode"] == "unpriced": C["already paid with no amount recorded"] += 1
            elif place == "before cut-off" and k[0] in ("day", "retainer", "expense"): pass
            else: wrong.append(f"missing: {k} £{pounds(e['gross'])}")
            continue
        now = tuple(a + b for a, b in zip(have["first"], have["fixed"])); start = first.get(k, e)
        if place == "recovered": want, start = (0, 0, 0), e         # taken back out of the settlement
        if d["again"] and d["again"]["paid"] == "settlement" and k == ("segment", d["again"]["of"]): want = (0, 0, 0); start = e
        if now != want: wrong.append(f"{k}: app {now} expected {want}")
        if have["first"] != (start["net"], start["vat"], start["gross"]) or {a: b for a, b in have["lines"].items() if b} != {a: b for a, b in start["lines"].items() if b}: wrong.append(f"{k}: approved as {have['first']} {have['lines']} expected {start['net'], start['vat'], start['gross']} {start['lines']}")
        else: C["pay lines matched"] += len(start["lines"])
        # A job on day or retainer pay has no pay of its own: the day or the period carries it.
        if (have["settled"] or not start["lines"], have["out"]) != {"app": (True, False), "outside": (False, True), "recovered": (True, True), "before cut-off": (not start["lines"], False)}[place]: wrong.append(f"{k}: should be {place}, but settled={have['settled']} already paid={have['out']}")
    for e in x["again"]:                                             # the second time a paid job was driven
        k = ("segment", d["again"]["ref"]); have = g.get(k); seen.add(k); C["reopened jobs checked"] += 1
        if not have or have["first"] != (e["net"], e["vat"], e["gross"]) or (have["settled"], have["out"]) != ((False, True) if e.get("repeat") else (True, False)): wrong.append(f"reopened {k}: {have}")
    for e in d["expenses"]:
        if e.get("mistake"):
            k = ("expense", e["ref"]); have = g.get(k); seen.add(k)
            if not have or not have["settled"] or have["first"][2] + have["fixed"][2]: wrong.append(f"mistaken expense not fully reversed {have}")
    for k in g.keys() - seen: wrong.append(f"should not have been approved: {k} {g[k]['first']}")
    for p, e in x["statements"].items():
        C["settlements checked"] += 1; h = sett[d["id"]].get(p)
        if h is None: wrong.append(f"no settlement for {p}: £{pounds(e['gross'])}")
        elif (int(h["n"]), int(h["v"]), int(h["g"]), int(h["lines"])) != (e["net"], e["vat"], e["gross"], e["gross"]): wrong.append(f"settlement {p}: app {h['g']} expected {e['gross']}")
    for p in sett[d["id"]].keys() - x["statements"].keys(): wrong.append(f"unexpected settlement {p}")
    if moved.get(d["id"], 0) != x["correction"][2]: wrong.append(f"corrections {moved.get(d['id'], 0)} expected {x['correction'][2]}")
    if offered[d["id"]]: wrong.append(f"would be paid again: {len(offered[d['id']])} amounts, {offered[d['id']][:2]}")
    # Payment history: every transfer, once, and what came back.
    if sorted(a for a, _ in history[d["id"]]) != sorted(x["payments"]): wrong.append(f"payments {history[d['id']]} expected {x['payments']}")
    back = sum(a for a, r in history[d["id"]] if r); cash = sum(a for a, _ in history[d["id"]]) - back
    if back != x["returned"] or cash != x["cash"]: wrong.append(f"paid {cash}, returned {back}, expected {x['cash']} and {x['returned']}")
    b = ledger.get(d["id"], dict(difference_minor="0", outstanding_minor="0", available_credit_minor="0"))
    owed = int(b["outstanding_minor"]) - int(b["available_credit_minor"])
    if b["difference_minor"] != "0" or owed != x["owed"] or int(b["available_credit_minor"]): wrong.append(f"ledger {b} expected owed {x['owed']}")
    # Already paid: every such job is listed once, with how and when, and its amount when one was approved.
    want = {}
    for e in x["rows"]:
        if e["place"] in ("outside", "recovered"):
            out = e["job"].get("out") or dict(method="cash", paid_on=e["job"]["work_day"], mode="approved"); w = want.setdefault(e["key"], [out["method"], out["paid_on"], 0])
            w[2] = None if out["mode"] == "unpriced" else w[2] + e["gross"]
    again = d["again"] if d["again"] and d["again"]["paid"] == "outside" else None
    if again: want[again["of"]][2] = x["again"][0]["gross"]           # approved when it was driven again
    have = {ref: [o["method"], o["paid_on"], int(o["amount"]["gross_minor"]) if o["amount"] else None] for ref, o in outside[d["id"]].items()}
    if have != want: wrong.append(f"already-paid list {have} expected {want}")
    C["already-paid jobs matched"] += len(want)
    # Profit report: pay for a job counts once, whichever way it was paid. No amount recorded is flagged, never zero.
    report_pay = sum(e["gross"] for e in x["rows"] if e["kind"] != "expense" and not (e["key"] in want and want[e["key"]][2] is None) and (e["place"] != "before cut-off" or (e["kind"], e["key"]) in g))
    if again and want[again["of"]][2] is not None and next(j for j in d["jobs"] if j["ref"] == again["of"])["out"]["mode"] == "unpriced": pass
    p = profit.get(d["id"], dict(remuneration_minor="0"))
    if int(p["remuneration_minor"]) != report_pay: wrong.append(f"profit report pay {p['remuneration_minor']} expected {report_pay}")
    # A job marked with no amount is listed as unknown. Its worth comes from the agreement and has its own column, never passed off as the app's figure.
    worth = defaultdict(int)
    for e in x["rows"]:
        if e["place"] in ("outside", "recovered"): worth[e["key"]] += e["gross"]
    listed, unstated = sum(v[2] or 0 for v in have.values()), sum(worth[ref] for ref, v in have.items() if v[2] is None)
    value = sum(worth[ref] if v[2] is None else v[2] for ref, v in want.items())
    entitled = x["app"] + d["opening"] + value; actual = cash + owed + listed + unstated
    if actual != entitled: wrong.append(f"entitled {entitled}, accounted for {actual}")
    C["drivers exactly right" if not wrong else "drivers wrong"] += 1
    if wrong: bad.append((d["name"], d["archetype"], d["tags"], wrong))
    T.update(app=x["app"], opening=d["opening"], cash=cash, returned=back, owed=owed, outside_listed=listed, outside_unstated=unstated, outside_unstated_jobs=sum(1 for v in have.values() if v[2] is None), entitled=entitled, wages=sum(e["gross"] for e in x["rows"] if e["place"] == "app" and e["kind"] != "expense"), expenses=sum(e["gross"] for e in x["rows"] if e["place"] == "app" and e["kind"] == "expense"))
    rows.append(dict(driver=d["name"], agreement=d["archetype"], pay_cycle=d["cycle"], vat=d["versions"][0]["terms"]["vat"][0], agreement_changed="yes" if len(d["versions"]) > 1 else "no", cut_off=d["cutoff"], jobs=sum(1 for j in d["jobs"] if j.get("delivered") and not j.get("leg")), split_legs=sum(1 for j in d["jobs"] if j.get("leg")), aborted=sum(1 for j in d["jobs"] if j.get("aborted")),
        jobs_already_paid=len(want), scenarios="; ".join(d["tags"]), expected_entitlement=pounds(entitled), expected_paid_through_app=pounds(x["cash"]), app_paid=pounds(cash), expected_already_paid=pounds(value), app_already_paid_with_amount=pounds(listed), jobs_paid_with_no_amount_recorded=sum(1 for v in have.values() if v[2] is None), worth_of_those_jobs=pounds(unstated),
        expected_still_owed=pounds(x["owed"]), app_still_owed=pounds(owed), returned_and_repaid=pounds(back), excluded_before_cut_off=pounds(x["before"]), actual_total=pounds(actual), difference=pounds(actual - entitled), result="Correct" if not wrong else "; ".join(wrong)[:300]))

# The books as a whole.
faults = [f"paid or approved twice: {t}" for t in twice]
E = lambda *k: sum(books.get(x, 0) for x in k)
for what, have, want in (("finance export: driver pay", E(("approval_date", "driver_remuneration")), T["wages"]), ("finance export: expenses", E(("approval_date", "driver_expense_reimbursements")), T["expenses"]), ("finance export: opening balances", E(("approval_date", "verified_opening_balance")), T["opening"]),
                         ("finance export: money sent, less returned", E(("cash_date", "external_driver_transfers")), T["cash"]), ("settled = paid + still owed", T["app"] + T["opening"], T["cash"] + T["owed"]), ("profit report total", int(report["totals"]["remuneration_minor"]), sum(int(p["remuneration_minor"]) for p in profit.values()))):
    C["report totals reconciled"] += 1
    if have != want: faults.append(f"{what}: {have} expected {want}")
# Nobody outside the office changed anything, and every change of money has its record of who and why.
for name, table, by, entity in (("pay approved", "earning_events", "created_by", None), ("expenses approved", "expense_approvals", "approved_by", None), ("jobs marked paid", "paid_outside_entries", "recorded_by", None), ("settlements", "locked_settlements", "approved_by", None), ("payments", "external_payments", "recorded_by", "external_payment"),
                                ("payments returned", "payment_reversals", "recorded_by", None), ("corrections", "settlement_corrections", "created_by", "settlement_correction"), ("evidence approvals", "evidence_approvals", "approved_by", None)):
    who = q(f"select {by} u,count(*) n from driver_pay.{table} group by 1"); C["money records checked for who made them"] += sum(x["n"] for x in who)
    if {x["u"] for x in who} - OFFICE: faults.append(f"{name}: changed by someone outside the office {[x for x in who if x['u'] not in OFFICE]}")
    if entity:
        n = q(f"select count(*) n from driver_pay.{table} x where not exists(select 1 from driver_pay.audit_events a where a.entity_type='{entity}' and a.entity_id=x.id)")[0]["n"]
        if n: faults.append(f"{name}: {n} without an audit record")
strangers = q(f"select actor_user_id u,action,count(*) n from driver_pay.audit_events group by 1,2"); C["audit records checked"] = sum(x["n"] for x in strangers)
if {x["u"] for x in strangers} - OFFICE: faults.append(f"audit records by others: {[x for x in strangers if x['u'] not in OFFICE]}")

out = os.environ.get("SIM_OUT") or f"{WORK}/results.csv"
with open(out, "w", newline="") as f: w = csv.DictWriter(f, rows[0]); w.writeheader(); w.writerows(rows)
S = lambda k: sum(round(float(r[k]) * 100) for r in rows) / 100
print(json.dumps(C, indent=1)); print("entitled £", S("expected_entitlement"), "= paid through the app £", S("app_paid"), "+ already paid outside £", S("app_already_paid_with_amount"), "+ marked paid with no amount, worth £", S("worth_of_those_jobs"), "+ still owed £", S("app_still_owed"), "| unexplained £", round(S("actual_total") - S("expected_entitlement"), 2), "| problems during the run:", len(R["problems"]))
for f in faults: print("BOOKS:", f)
for n, a, t, w in bad[:12]: print(n, "|", a, "|", t, "|", w[:3])
json.dump(dict(counts=C, bad=bad, faults=faults, totals=T, books={" ".join(k): v for k, v in books.items()}, problems=R["problems"], checks=R["checks"], stats=R["stats"]), open(out + ".json", "w"), indent=1)
print("details:", out)
sys.exit(1 if bad or faults or R["problems"] else 0)

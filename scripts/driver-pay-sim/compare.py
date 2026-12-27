"""Compares what the app recorded and paid with the independent calculation, to the penny."""
import csv, json, sys
from collections import Counter, defaultdict
from run_db import RUN, WORK, sql
from oracle import earnings, statements
from scenario import ORG
R = json.load(open(RUN)); ds = R["drivers"]; J = {j["id"]: j for d in ds for j in d["jobs"]}
q = lambda s: json.loads(sql(f"select coalesce(jsonb_agg(t),'[]') from ({s}) t"))
got = defaultdict(dict)
for e in q(f"""select e.driver_profile_id d,e.event_kind k,w.job_id,e.period_start::text p,e.net_minor::text n,e.vat_minor::text v,e.gross_minor::text g,e.calculation_result->'lines' l,e.review_reference rr,driver_pay.earning_state(e) st
  from driver_pay.earning_events e left join driver_pay.evidence_approvals a on a.id=e.approval_id left join driver_pay.work_records w on w.id=a.work_record_id where e.org_id='{ORG}'"""):
    if e["k"] in ("segment", "abort"): key = (e["k"], J[e["job_id"]]["ref"])
    elif e["k"] == "adjustment": key = ("adjustment", e["rr"].replace("Bonus ", ""))
    else: key = (e["k"], e["p"])
    if key in got[e["d"]]: print("DUPLICATE EARNING", key)
    lines = {}
    for x in e["l"]: lines[x["kind"]] = lines.get(x["kind"], 0) + int(x["amount_minor"])
    got[e["d"]][key] = (int(e["n"]), int(e["v"]), int(e["g"]), lines)
X = {e["id"]: e["ref"] for d in ds for e in d["expenses"]}
for e in q(f"select driver_profile_id d,expense_id,gross_minor::text g from driver_pay.expense_approvals where org_id='{ORG}'"):
    got[e["d"]][("expense", X[e["expense_id"]])] = (int(e["g"]), 0, int(e["g"]), {"expense": int(e["g"])})
sett = defaultdict(dict)
for s in q(f"""select s.driver_profile_id d,s.kind,p.starts_on::text p,s.net_minor::text n,s.vat_minor::text v,s.gross_minor::text g,driver_pay.settlement_amounts(s.id)->>'due_minor' due,
  (select sum(l.gross_minor)::text from driver_pay.locked_settlement_lines l where l.settlement_id=s.id) lines,(select count(*) from driver_pay.locked_settlement_lines l where l.settlement_id=s.id) items
  from driver_pay.locked_settlements s left join driver_pay.settlement_periods p on p.id=s.period_id where s.org_id='{ORG}'"""): sett[s["d"]][s["p"] or s["kind"]] = s
paid = {x["d"]: int(x["c"]) for x in q(f"select driver_profile_id d,sum(amount_minor)::text c from driver_pay.external_payments where org_id='{ORG}' group by 1")}
bank = {x["d"]: x for x in q(f"select r->>'driver_profile_id' d,r->>'difference_minor' diff,r->>'outstanding_minor' due,r->>'available_credit_minor' credit from driver_pay.reconcile_finance('{ORG}',null) r")}
C, bad, rows = Counter(), [], []
for d in ds:
    exp = {(e["kind"], e["key"]): e for e in earnings(d)}; g = got[d["id"]]; wrong = []
    for k, e in exp.items():
        C["amounts checked"] += 1; C["checked: " + k[0]] += 1
        want = (e["net"], e["vat"], e["gross"], {a: b for a, b in e["lines"].items()})
        have = g.get(k)
        if have is None: wrong.append(f"not paid: {k} £{e['gross']/100:.2f}")
        elif have[:3] != want[:3] or {a: b for a, b in have[3].items() if b} != {a: b for a, b in want[3].items() if b}: wrong.append(f"{k}: app {have} expected {want}")
        else: C["lines matched"] += len(want[3])
    for k in g.keys() - exp.keys(): wrong.append(f"should not have been paid: {k} {g[k]}")
    st = statements(d); s = sett[d["id"]]
    for p, e in st.items():
        C["pay statements checked"] += 1; h = s.get(p)
        if h is None: wrong.append(f"no settlement for {p}: £{e['gross']/100:.2f}")
        elif (int(h["n"]), int(h["v"]), int(h["g"]), int(h["lines"])) != (e["net"], e["vat"], e["gross"], e["gross"]): wrong.append(f"settlement {p}: app {h['g']} expected {e['gross']}")
        elif int(h["due"]) != 0: wrong.append(f"settlement {p} still owes {h['due']}")
    for p in s.keys() - st.keys() - {"opening_balance"}: wrong.append(f"unexpected settlement {p}")
    want = sum(e["gross"] for e in st.values()) + d["opening"]; have = paid.get(d["id"], 0)
    if want != have: wrong.append(f"bank: paid {have} expected {want}")
    b = bank.get(d["id"], {})
    if (b.get("diff"), b.get("due"), b.get("credit")) != ("0", "0", "0"): wrong.append(f"ledger not clear {b}")
    C["drivers exactly right" if not wrong else "drivers wrong"] += 1
    if wrong: bad.append((d["name"], d["archetype"], wrong))
    w = sum(e["wages"] for e in st.values()); x = sum(e["expenses"] for e in st.values())
    rows.append(dict(driver=d["name"], agreement=d["archetype"], pay_cycle=d["cycle"], vat=d["versions"][0]["terms"]["vat"][0], rate_changed="yes" if len(d["versions"]) > 1 else "no", jobs=sum(1 for j in d["jobs"] if j.get("delivered")), aborted=sum(1 for j in d["jobs"] if j.get("aborted")),
        expected_wages=f"{w/100:.2f}", expected_expenses=f"{x/100:.2f}", opening_balance=f"{d['opening']/100:.2f}", expected_total=f"{want/100:.2f}", app_paid=f"{have/100:.2f}", difference=f"{(have-want)/100:.2f}", result="Correct" if not wrong else "; ".join(wrong)[:300]))
out = f"{WORK}/results.csv"
with open(out, "w", newline="") as f: w = csv.DictWriter(f, rows[0]); w.writeheader(); w.writerows(rows)
print(dict(C)); T = lambda k: sum(round(float(r[k]) * 100) for r in rows) / 100
print("expected", T("expected_total"), "paid", T("app_paid"), "difference", round(T("app_paid") - T("expected_total"), 2), "| penny differences on paid items:", sum("app (" in x for _, _, w in bad for x in w))
for n, a, w in bad[:12]: print(n, "|", a, "|", w[:3])
json.dump(dict(counts=C, bad=bad), open(out + ".json", "w"), indent=1)
print("details:", out)
sys.exit(1 if bad else 0)

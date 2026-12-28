"""Sensitivity: break the app's pay rules on purpose, one at a time, and show that the comparison notices each one."""
import json, os, subprocess, sys
from run_db import RUN, WORK, sql
from oracle import expected
from scenario import ORG
ds = json.load(open(RUN))["drivers"]; LEG = {(j["id"], d["id"]): j["ref"] for d in ds for j in d["jobs"]}; RUNS = {(j["id"], j["run"]) for d in ds for j in d["jobs"]}
exp, missed = {}, []
for d in ds:                                                       # each amount as it was approved, before any correction
    x = expected(d)
    for e in x["rows"] + [r for rows in x["settled"].values() for r in rows] + x["again"]: exp[(d["id"], e["kind"], e["key"])] = (e["net"], e["vat"], e["gross"])
get = lambda fn: sql(f"select pg_get_functiondef('{fn}'::regproc)")
def patched(fn, old, new):
    body = get(fn); assert old in body, (fn, old); return body.replace(old, new) + ";"
def report(name, n, who):
    print(f"BROKEN: {name:52s} caught: {n} amounts or checks, {who} drivers", flush=True)
    if not n: missed.append(name)

# 1. The calculator: every stored amount is worked out again with the broken rule, inside a transaction that is rolled back.
Q = f"""select coalesce(jsonb_agg(jsonb_build_array(e.driver_profile_id,e.event_kind,w.job_id,w.run_id,e.period_start,e.review_reference,x.r->>'net_minor',x.r->>'vat_minor',x.r->>'gross_minor')),'[]') from driver_pay.earning_events e join driver_pay.agreement_versions v on v.id=case when e.source_manifest ? 'agreement_versions'
  then driver_pay.period_agreement(e.org_id,array(select jsonb_array_elements_text(e.source_manifest->'agreement_versions')::uuid),e.source_manifest->>'period_kind',e.period_start) else e.agreement_version_id end
 left join driver_pay.evidence_approvals a on a.id=e.approval_id left join driver_pay.work_records w on w.id=a.work_record_id cross join lateral (select driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,e.calculation_context) r) x where e.org_id='{ORG}'"""
def wrong(pre=""):
    out = sql("BEGIN;" + pre + Q + ";ROLLBACK;"); n, who = 0, set()
    for d, k, job, run, p, rr, net, vat, g in json.loads(out):
        key = LEG[job, d] + ("" if (job, run) in RUNS else "#2") if k in ("segment", "abort") else rr.replace("Bonus ", "") if k == "adjustment" else p
        if exp[(d, k, key)] != (int(net), int(vat), int(g)): n += 1; who.add(d)
    return n, len(who)
healthy = wrong(); print("healthy calculator: wrong amounts, drivers =", healthy)
C = "driver_pay.calculate_v1"
for name, pre in {
 "weekend + bank holiday both paid": patched(C, "IF weekend AND holiday THEN", "IF false THEN"),
 "free waiting minutes ignored": patched(C, "greatest(n*60-driver_pay.calc_v1_quantity(c,'free_minutes'),0)", "greatest(n*60,0)"),
 "daily guarantee ignores job pay": patched(C, "fee:=greatest(minimum-day_base-prior_minor,0)", "fee:=greatest(minimum-day_base,0)"),
 "changed day paid at the old rate": patched("driver_pay.period_agreement", "ORDER BY v.effective_from<=began DESC,CASE WHEN v.effective_from<=began THEN v.effective_from END DESC,v.effective_from LIMIT 1", "ORDER BY v.effective_from LIMIT 1"),
 "part of a retainer paid as the whole": patched(C, "*scale_factor*n,fee)", "*scale_factor*fee,fee)"),
 "part of a retainer one day short": patched(C, "*scale_factor*n,fee)", "*scale_factor*(n-1),fee)"),
 "minimum per job ignored": patched(C, "-base_minor,0);\n    lines", "-base_minor-999999999,0);\n    lines"),
}.items(): report(name, *wrong(pre))

# 2. The payment rules: the broken rule goes live in this throwaway database, the whole comparison runs, and the rule is put back.
def compare():
    out = f"{WORK}/mutate.csv"; r = subprocess.run([sys.executable, "compare.py"], env={**os.environ, "SIM_OUT": out}, capture_output=True, text=True)
    if not os.path.exists(out + ".json"): raise SystemExit(r.stderr)
    x = json.load(open(out + ".json")); os.remove(out + ".json"); return sum(len(b[3]) for b in x["bad"]) + len(x["faults"]), len(x["bad"])
base = compare(); print("healthy payment rules: failed checks, drivers =", base)
for name, fn, old, new in (
 ("jobs already paid by cash or bank offered again", "driver_pay.paid_outside", "n.action='paid'", "false"),
 ("settled pay offered again", "driver_pay.draft_sources", "NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=p_org_id AND l.source_kind='earning' AND l.source_id=e.id)", "true"),
 ("corrections left out of the reports", "driver_pay.corrected_gross", "SELECT d.corrected_gross_minor", "SELECT p_original"),
 ("returned payments still counted as paid", "driver_pay.reconcile_finance", "payment_reversals", "payment_reversals_none"),
 ("cash recorded after a reversal left out of the reports", "driver_pay.scoped_lines", "OR driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)", "OR false"),
):
    good = get(fn) + ";"
    try: sql("create or replace view driver_pay.payment_reversals_none as select * from driver_pay.payment_reversals where false;" + patched(fn, old, new)); n, who = compare(); report(name, n - base[0], who - base[1])
    finally: sql(good + "drop view if exists driver_pay.payment_reversals_none cascade;")
after = compare(); print("rules put back: failed checks, drivers =", after)
sys.exit(1 if missed or healthy[0] or base[0] or after != base else 0)

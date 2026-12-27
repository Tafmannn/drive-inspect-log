"""Sensitivity: recompute every stored earning with the app's own function, healthy and then deliberately broken; count what the comparison catches."""
import json
from run_db import RUN, sql
from oracle import earnings
from scenario import ORG
ds = json.load(open(RUN))["drivers"]; J = {j["id"]: j for d in ds for j in d["jobs"]}
exp = {}
for d in ds:
    for e in earnings(d): exp[(d["id"], e["kind"], e["key"])] = (e["net"], e["vat"], e["gross"])
Q = f"""select coalesce(jsonb_agg(jsonb_build_array(e.driver_profile_id,e.event_kind,w.job_id,e.period_start,e.review_reference,x.r->>'net_minor',x.r->>'vat_minor',x.r->>'gross_minor')),'[]') from driver_pay.earning_events e join driver_pay.agreement_versions v on v.id=case when e.source_manifest ? 'agreement_versions'
  then driver_pay.period_agreement(e.org_id,array(select jsonb_array_elements_text(e.source_manifest->'agreement_versions')::uuid),e.source_manifest->>'period_kind',e.period_start) else e.agreement_version_id end
 left join driver_pay.evidence_approvals a on a.id=e.approval_id left join driver_pay.work_records w on w.id=a.work_record_id cross join lateral (select driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,e.calculation_context) r) x where e.org_id='{ORG}'"""
def wrong(pre=""):
    out = sql("BEGIN;" + pre + Q + ";ROLLBACK;"); n, who = 0, set()
    for d, k, job, p, rr, net, vat, g in json.loads(out):
        key = J[job]["ref"] if k in ("segment", "abort") else rr.replace("Bonus ", "") if k == "adjustment" else p
        if exp[(d, k, key)] != (int(net), int(vat), int(g)): n += 1; who.add(d)
    return n, len(who)
def patched(fn, old, new):
    body = sql(f"select pg_get_functiondef('{fn}'::regproc)"); assert old in body, (fn, old); return body.replace(old, new) + ";"
print("healthy calculator:            wrong amounts, drivers =", wrong())
C = "driver_pay.calculate_v1"
for name, pre in {
 "weekend + bank holiday both paid": patched(C, "IF weekend AND holiday THEN", "IF false THEN"),
 "free waiting minutes ignored": patched(C, "greatest(n*60-driver_pay.calc_v1_quantity(c,'free_minutes'),0)", "greatest(n*60,0)"),
 "daily guarantee ignores job pay": patched(C, "fee:=greatest(minimum-day_base-prior_minor,0)", "fee:=greatest(minimum-day_base,0)"),
 "changed day paid at the old rate": patched("driver_pay.period_agreement", "ORDER BY v.effective_from<=began DESC,CASE WHEN v.effective_from<=began THEN v.effective_from END DESC,v.effective_from LIMIT 1", "ORDER BY v.effective_from LIMIT 1"),
 "minimum per job ignored": patched(C, "-base_minor,0);\n    lines", "-base_minor-999999999,0);\n    lines"),
}.items(): print(f"BROKEN: {name:36s} caught =", wrong(pre))

"""One disposable CI database. No credentials, real transfers or external services."""
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
import concurrent.futures as cf
import os, json, subprocess as sp, time, collections, sys
from uuid import UUID

if not (os.getenv("AXENTRA_DISPOSABLE_DB")=="YES" and os.getenv("PGHOST")=="127.0.0.1"
        and os.getenv("PGPORT")=="54322" and os.getenv("GITHUB_ACTIONS")=="true"):
    sys.exit("Disposable CI only")
cmd=["psql","-X","-qAt","-v","ON_ERROR_STOP=1"]
def db(q):
    return sp.check_output(cmd,input=q,text=True,timeout=120).strip()
def guard():
    if db("select shobj_description(oid,'pg_database') from pg_database where datname=current_database()")!="axentra-local-disposable":
        sys.exit("Wrong target")
guard()
def ident(i,k):return f'aabbcc0{k}-0000-0000-0000-{i:012d}'
org=ident(1,0)
admin=ident(1,7)
def pennies(x):return int((D(str(x))*100).quantize(D("1"),rounding=ROUND_HALF_UP))
def case(i):
    # Oracle is computed in Python before contacting Postgres. Two jobs on each of five days.
    group=(i-1)//50
    n=(i-1)%25
    m=list(map(D,["20","49.99","50","50.01","50.05","51","100.25","171.5","200","263.75"]))
    wait=[D("0.75") if j%2==0 else D("0") for j in range(10)]
    night=[int(j==9 and n%3==0) for j in range(10)]
    facts=[{} for j in range(10)]
    def comp(k,u,r):return dict(kind=k,unit=u,rate=str(r))
    fee=D(34+n)
    if group in (0,1):
        cs=[comp("per_job","job",25),dict(kind="per_mile",unit="graduated_miles",bands=[dict(up_to="50",rate="0"),dict(up_to=None,rate="0.30")])]
        pay=[2500+pennies(max(x-50,0)*D(".30")) for x in m]
        if group==1:
            cs.extend([dict(comp("waiting","hour",10),free_minutes="30"),comp("overnight","night",20)])
            for j in range(10):
                facts[j]=dict(approved_wait_hours=str(wait[j]),approved_overnights=str(night[j]))
                pay[j]+=pennies(max(wait[j]-D(".5"),0)*10)+night[j]*2000
    elif group==2:
        rate=D(27+n)/100
        cs=[comp("per_mile","mile",rate)]
        pay=[pennies(x*rate) for x in m]
    elif group==3:
        cs=[comp("per_job","job",fee)]
        pay=[pennies(fee)]*10
    rules=dict(schema_version=1,base_stack="additive" if group<2 else "single",rounding="half_up_per_component",partial_day="full_day",hourly_breaks="approved_net_hours",
        abort=dict(mode="fixed",rate="25"),expense_policy=dict(allowed_categories=["Train"],receipt_required=True,repaid_percent={"Train":"50"}),components=cs)
    return dict(i=i,group=group,facts=facts,rules=rules,expected=pay+[10010],dr=ident(i,2),user=ident(i,1),
                jobs=[ident(i+200*k,3) for k in range(10)],expenses=[ident(i+200*k,5) for k in range(10)],org=org,admin=admin)
samples=[case(i) for i in range(1,201)]
work=Path("supabase/tests/pay200.sql").read_text()
# Close the synthetic week on the same API records. Only their service timestamps move.
db("""update public.inspections ins set inspected_at=(j.job_date::date+time '08:00'+
 ((right(j.id::text,12)::int-1)/200%2)*interval '5 hours'+
 (case when ins.type='delivery' then interval '4 hours' else interval '0' end)) at time zone 'Europe/London'
 from public.jobs j where ins.job_id=j.id and j.org_id='aabbcc00-0000-0000-0000-000000000001'""")
def worker(c):
    proc=sp.run(cmd,input=work.replace("@CASE@",json.dumps(c)),text=True,capture_output=True,timeout=500)
    if proc.returncode:return {"error":proc.stderr[:900]}
    return json.loads(proc.stdout.strip().splitlines()[-1])
with cf.ThreadPoolExecutor(max_workers=8) as pool:
    start=time.monotonic()
    results=list(pool.map(worker,samples))
    print("PAY ELAPSED",round(time.monotonic()-start,3))
errors=collections.Counter()
bad=0
for c,r in zip(samples,results):
    i=c["i"]
    if "error" in r:
        errors[r["error"].splitlines()[0]]+=1
        if errors[r["error"].splitlines()[0]]==1: print("ERRORCASE",i,r["error"])
        continue
    e=c["expected"]
    ok=r["preview"]==e[:10] and r["parts"]==e and r["wages"]==sum(e[:10]) and all(r[k]==sum(e) for k in ("draft","locked","statement","paid")) and r["due"]==0 and r["state"]=="fully_paid" and r["payments"]==1
    if not ok:bad+=1
    print("AXRESULT",i,json.dumps(r,separators=(",",":")))
print("ERRORS",dict(errors),"MISMATCH",bad)
print("COMMITTED",db("select count(*),sum(amount_minor),count(distinct driver_profile_id) from driver_pay.external_payments where org_id='"+org+"'"))
if errors or bad or db("select count(*) from driver_pay.external_payments where org_id='"+org+"'")!='200':sys.exit("Reconciliation failed")


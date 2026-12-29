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
print("Original connection limit",db("show max_connections"),flush=True)
if int(db("show max_connections"))<225:
    # This container is thrown away after the test. Do not tune any hosted DB.
    ids=sp.check_output(["docker","ps","--format","{{.Names}}"],text=True).split()
    names=[name for name in ids if name.startswith("supabase_db_") and "54322" in sp.check_output(["docker","port",name,"5432/tcp"],text=True)]
    if len(names)!=1: sys.exit("No unique local container: "+str(ids))
    # Local Supabase's postgres role is an application role. Configure the
    # throwaway server as its bundled DB administrator via the container socket.
    local=["docker","exec",names[0],"psql","-X","-U","supabase_admin","-d","postgres","-At","-v","ON_ERROR_STOP=1","-c"]
    if sp.check_output(local+["select shobj_description(oid,'pg_database') from pg_database where datname=current_database()"],text=True).strip()!="axentra-local-disposable":
        sys.exit("Unmarked container")
    sp.check_call(local+["alter system set max_connections='240'"])
    sp.check_call(["docker","restart",names[0]])
    for _ in range(60):
        if not sp.run(["pg_isready","-q"]).returncode: break
        time.sleep(1)
    guard()
print("Test connection limit",db("show max_connections"),flush=True)
def uid(n): return str(UUID(int=(0xabcddd00<<96)+n))
org=uid(1)
admin=uid(2)
def pennies(x):return int((D(str(x))*100).quantize(D("1"),rounding=ROUND_HALF_UP))
def case(i):
    # Oracle is computed in Python before contacting Postgres. Two jobs on one day.
    group=(i-1)//25
    n=(i-1)%25
    m=[D(["20","49.99","50","50.01","50.05","51","100.25","171.5","200","263.75"][n%10]),D(80+n*7)+D(".25")]
    hours=[D("2.25")+D(n%5)/4,D("3.5")]
    wait=[D(["0","0.25","0.5","0.75","1.5"][n%5]),D("0")]
    night=[0,int(n%3==0)]
    facts=[{},{}]
    def comp(k,u,r):return dict(kind=k,unit=u,rate=str(r))
    fee=D(34+n)
    if group in (0,1):
        cs=[comp("per_job","job",25),dict(kind="per_mile",unit="graduated_miles",bands=[dict(up_to="50",rate="0"),dict(up_to=None,rate="0.30")])]
        pay=[2500+pennies(max(x-50,0)*D(".30")) for x in m]
        if group==1:
            cs.extend([dict(comp("waiting","hour",10),free_minutes="30"),comp("overnight","night",20)])
            for j in range(2):
                facts[j]=dict(approved_wait_hours=str(wait[j]),approved_overnights=str(night[j]))
                pay[j]+=pennies(max(wait[j]-D(".5"),0)*10)+night[j]*2000
    elif group==2:
        rate=D(27+n)/100
        cs=[comp("per_mile","mile",rate)]
        pay=[pennies(x*rate) for x in m]
    elif group==3:
        cs=[comp("per_job","job",fee)]
        pay=[pennies(fee)]*2
    elif group==4:
        rate=D(12)+D(n)/4
        cs=[comp("hourly","hour",rate)]
        facts=[dict(approved_hours=str(x)) for x in hours]
        pay=[pennies(rate*x) for x in hours]
    elif group==5:
        cs=[comp("per_day","day",100+n)]
        pay=[0,0]
    elif group==6:
        cs=[comp("per_job","job",fee),comp("daily_guarantee","day",100)]
        pay=[pennies(fee)]*2
    else:
        cs=[comp("retainer","week",480+n)]
        pay=[0,0]
    extra={5:10000+n*100,6:max(0,10000-sum(pay)),7:48000+n*100}.get(group,0)
    fare=1501+i if i%2 else 0
    rules=dict(schema_version=1,base_stack="additive" if group<2 else "single",rounding="half_up_per_component",partial_day="full_day",hourly_breaks="approved_net_hours",
        abort=dict(mode="fixed",rate="25"),expense_policy=dict(allowed_categories=["Train"],receipt_required=True,repaid_percent={"Train":"50"}),components=cs)
    expected=pay+[extra,(fare+1)//2]
    return dict(i=i,group=group,m=list(map(str,m)),facts=facts,rules=rules,fare=fare,expected=expected,
                dr=uid(1000+i),user=uid(2000+i),jobs=[uid(3000+2*i),uid(3001+2*i)],org=org,admin=admin)
samples=[case(i) for i in range(1,201)]
sql=Path("supabase/tests/pay200.sql").read_text()
setup,work=sql.split("-- CLIENT --")
db(setup.replace("@SAMPLES@",json.dumps(samples)).replace("@ORG@",org).replace("@ADMIN@",admin))
gate=sp.Popen(cmd,stdin=sp.PIPE,stdout=sp.PIPE,text=True)
gate.stdin.write("select pg_advisory_lock(8800200);\n\\echo LOCKED\n");gate.stdin.flush()
while True:
    line=gate.stdout.readline()
    if not line:sys.exit("Lost barrier")
    if "LOCKED" in line:break
def worker(c):
    proc=sp.run(cmd,input=work.replace("@CASE@",json.dumps(c)),text=True,capture_output=True,timeout=500)
    if proc.returncode:return {"error":proc.stderr[:900]}
    return json.loads(proc.stdout.strip().splitlines()[-1])
with cf.ThreadPoolExecutor(max_workers=200) as pool:
    jobs=[pool.submit(worker,c) for c in samples]
    count=0
    for _ in range(160):
        count=int(db("select count(*) from pg_locks where locktype='advisory' and objid=8800200 and not granted"))
        if count==200 or all(j.done() for j in jobs):break
        time.sleep(.25)
    print("BARRIER",count,flush=True)
    start=time.monotonic()
    gate.communicate("\\q\n")
    results=[j.result() for j in jobs]
    print("ELAPSED",round(time.monotonic()-start,3),flush=True)
errors=collections.Counter()
bad=0
for c,r in zip(samples,results):
    i=c["i"]
    if "error" in r:
        errors[r["error"].splitlines()[0]]+=1
        if errors[r["error"].splitlines()[0]]==1: print("ERRORCASE",i,r["error"])
        continue
    e=c["expected"]
    ok=r["preview"]==e[:2] and r["parts"]==e and r["wages"]==sum(e[:3]) and all(r[k]==sum(e) for k in ("draft","locked","statement","paid")) and r["due"]==0 and r["state"]=="fully_paid" and r["payments"]==1
    if not ok:bad+=1
    print("AXRESULT",i,json.dumps(r,separators=(",",":")))
print("ERRORS",dict(errors),"MISMATCH",bad)
print("COMMITTED",db("select count(*),sum(amount_minor),count(distinct driver_profile_id) from driver_pay.external_payments where org_id='"+org+"'"))
if count!=200 or errors or bad:sys.exit("Reconciliation failed")

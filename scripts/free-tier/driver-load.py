"""Loopback HTTP test. Never run against an external project."""
import os,subprocess as sp,threading,concurrent.futures as cf,json,time,uuid,base64,hmac,secrets,hashlib,random,zlib,struct
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from collections import Counter,defaultdict
from tempfile import TemporaryDirectory
from datetime import date

if not (os.getenv("AXENTRA_DISPOSABLE_DB")=="YES" and os.getenv("PGHOST")=="127.0.0.1" and os.getenv("PGPORT")=="54322" and os.getenv("GITHUB_ACTIONS")=="true"):
    raise SystemExit("Local CI only")
def db(q):
    return sp.check_output(["psql","-X","-qAt","-v","ON_ERROR_STOP=1"],input=q,text=True,timeout=150).strip()
if db("select shobj_description(oid,'pg_database') from pg_database where datname=current_database()")!="axentra-local-disposable":
    raise SystemExit("Disposable marker missing")
db(Path("supabase/tests/driver-load.sql").read_text())
org='aabbcc00-0000-0000-0000-000000000001'
def ident(i,k):return f'aabbcc0{k}-0000-0000-0000-{i:012d}'
secret=secrets.token_hex(32)
def enc(x):return base64.urlsafe_b64encode(x).rstrip(b'=')
def session(i):
    payload=dict(sub=ident(i,1),role='authenticated',exp=int(time.time())+1800)
    msg=enc(b'{"typ":"JWT","alg":"HS256"}')+b'.'+enc(json.dumps(payload).encode())
    return 'Bearer '+(msg+b'.'+enc(hmac.digest(secret.encode(),msg,'sha256'))).decode()
def png(n):
    def chunk(t,x):return struct.pack('!I',len(x))+t+x+struct.pack('!I',zlib.crc32(t+x))
    rng=random.Random(n)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!IIBBBBB',512,384,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\0'+rng.randbytes(1536) for _ in range(384)),1))+chunk(b'IEND',b'')
# Binary sink for synthetic images only. Not a substitute for cloud storage benchmarking.
class Sink(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_POST(self):
        key=uuid.UUID(self.path[1:])
        size=int(self.headers['Content-Length'])
        if size>700000:self.send_error(413);return
        file=Path(folder)/str(key)
        file.write_bytes(self.rfile.read(size))
        self.send_response(200);self.end_headers()
        self.wfile.write(hashlib.sha256(file.read_bytes()).hexdigest().encode())
class Server(ThreadingHTTPServer):request_queue_size=256
timings=defaultdict(list)
barrier=threading.Barrier(201,timeout=60)
def driver(i):
    jid=ident(i,3);rid=ident(i,4);dr=ident(i,2)
    api=HTTPConnection("127.0.0.1",39400,timeout=75)
    headers={"Authorization":session(i),"Content-Type":"application/json"}
    def call(stage,path,payload=None):
        started=time.perf_counter()
        api.request("POST" if payload else "GET","/"+path,json.dumps(payload) if payload else None,headers)
        response=api.getresponse();data=response.read()
        if response.status>=300:raise RuntimeError(stage,response.status,data[:280])
        timings[stage].append(time.perf_counter()-started)
        return json.loads(data) if data else None
    def upload(n):
        binary=png(n)
        key=str(uuid.uuid4())
        start=time.perf_counter()
        sink=HTTPConnection("127.0.0.1",39401,timeout=60)
        sink.request("POST","/"+key,binary,{"Content-Type":"image/png"})
        assert sink.getresponse().read().decode()==hashlib.sha256(binary).hexdigest()
        sink.close()
        timings['binary'].append(time.perf_counter()-start)
        return 'synthetic://'+key
    barrier.wait()
    start=time.perf_counter()
    jobs=call('jobs','jobs?select=*&is_hidden=eq.false&status=in.(assigned,ready_for_pickup,pickup_in_progress,delivery_in_progress,pickup_complete)&order=job_date.asc.nullslast,created_at.desc')
    assert [j['id'] for j in jobs]==[jid],'assigned jobs'
    assert call('detail','jobs?select=*,driver_profiles(display_name,full_name)&id=eq.'+jid)[0]['current_run_id']==rid
    for k,stage in enumerate(['pickup','delivery']):
        args=dict(p_job_id=jid,p_type=stage,p_submission_session_id=str(uuid.uuid4()),p_damage_items=[],
          p_inspection=dict(driver_signature_url='synthetic://driver/'+jid,customer_signature_url='synthetic://customer/'+jid,odometer=10000+k*150,customer_name='Fixture',fuel_level_percent=60))
        if k==0 and i%4==0:
            args['p_damage_items']=[dict(x=0.2,y=0.3,area='Door',location='Front',item='Paint',damage_types=['Scratch'],notes='Test')]
        result=call(stage,'rpc/submit_inspection',args)
        retry=call('replay','rpc/submit_inspection',args)
        assert retry['inspectionId']==result['inspectionId'],'retry'
        photo=upload(i*2+k)
        call('photo','photos',dict(id=str(uuid.uuid4()),job_id=jid,org_id=org,inspection_id=result['inspectionId'],run_id=rid,type=stage+'_front',url=photo))
        if not k:
            expense=ident(i,5)
            call('expense','expenses',dict(id=expense,job_id=jid,org_id=org,driver_id=dr,date=str(date.today()),currency='GBP',amount=20.01,category='Train',funded_by='driver_personal'))
            call('receipt','expense_receipts',dict(expense_id=expense,url=upload(1000+i),backend='supabase',backend_ref=expense))
    assert call('final','jobs?select=status&id=eq.'+jid)[0]['status']=='pod_ready','status'
    for name in ('photos','inspections'):
        assert len(call('evidence',name+'?select=*&archived_at=is.null&job_id=eq.'+jid))==2,name
    assert len(call('expense_read','expenses?select=*&job_id=eq.'+jid))==1,'expense count'
    call('activity','job_activity_log?select=*&job_id=eq.'+jid+'&order=created_at.asc')
    api.close()
    timings['journey'].append(time.perf_counter()-start)
    return i
def run():
    errors=Counter()
    with cf.ThreadPoolExecutor(200) as pool:
        futures=[pool.submit(driver,i) for i in range(1,201)]
        begin=time.perf_counter()
        barrier.wait()
        print('HTTP BARRIER 200',flush=True)
        for i,future in enumerate(futures):
            try:assert future.result()==i+1
            except Exception as exc:
                key=str(exc).split("b'")[0]
                errors[key]+=1
                if errors[key]==1:print('HTTP FAIL',i+1,repr(exc)[:390],flush=True)
    print("HTTP ELAPSED",round(time.perf_counter()-begin,3),"FAILED",sum(errors.values()),flush=True)
    for k,v in timings.items():
        v.sort()
        print("HTTP METRIC",k,len(v),*(round(v[max(0,int(len(v)*p)-1)]*1000,2) for p in [.5,.95,1]))
    for table in ['jobs','inspections','photos','damage_items','expenses','expense_receipts']:
        condition="expense_id in (select id from public.expenses where org_id='"+org+"')" if table=='expense_receipts' else "org_id='"+org+"'"
        print('HTTP COUNT',table,db('select count(*) from public.'+table+' where '+condition))
        assert int(db('select count(*) from public.'+table+' where '+condition))==dict(jobs=200,inspections=400,photos=400,damage_items=50,expenses=200,expense_receipts=200)[table]
    if errors:raise SystemExit("Incomplete journeys")
name="axentra-loopback-rest"
env=dict(os.environ,PGRST_JWT_SECRET=secret,PGRST_DB_URI='postgres://authenticator:postgres@127.0.0.1:54322/postgres',
         PGRST_DB_SCHEMAS='public',PGRST_DB_ANON_ROLE='anon',PGRST_SERVER_HOST='127.0.0.1',PGRST_SERVER_PORT='39400',PGRST_DB_POOL='24',PGRST_DB_POOL_ACQUISITION_TIMEOUT='60')
args=[arg for k in env if k.startswith('PGRST_') for arg in ['-e',k]]
sp.check_call(['docker','run','--rm','-d','--network','host','--name',name,*args,'postgrest/postgrest:v12.2.3'],env=env)
try:
    for _ in range(45):
        try:
            api=HTTPConnection('127.0.0.1',39400,timeout=2);api.request('GET','/jobs?select=id&limit=1',headers={'Authorization':session(1)})
            resp=api.getresponse();resp.read();api.close()
            if resp.status==200:break
        except OSError:pass
        time.sleep(1)
    else:
        sp.run(['docker','logs','--tail','6',name]);raise SystemExit('Local REST API did not start')
    with TemporaryDirectory() as folder,Server(('127.0.0.1',39401),Sink) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        run()
        server.shutdown()
finally:sp.run(['docker','stop',name])

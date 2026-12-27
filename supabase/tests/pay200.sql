begin;
do $$ begin
 if shobj_description((select oid from pg_database where datname=current_database()),'pg_database') is distinct from 'axentra-local-disposable' then raise exception 'wrong target';end if;
end $$;
insert into public.app_settings(key,value) values('DRIVER_PAY_ENABLED','true') on conflict(key) do update set value=excluded.value;
insert into public.organisations(id,name) values('@ORG@','Synthetic 200 load');
do $$
declare c jsonb; uid uuid; did uuid; mail text; j int; jid uuid; run uuid; p uuid; d uuid; exp uuid;
 org uuid:='@ORG@'; workday date:=date_trunc('week',current_date)::date-13; t timestamptz;
begin
 for c in select * from jsonb_array_elements('[{"user":"@ADMIN@","i":0}]'::jsonb||'@SAMPLES@'::jsonb) loop
  uid:=(c->>'user')::uuid; mail:='pilot-'||(c->>'i')||'@example.test';
  insert into auth.users(id,email) values(uid,mail);
  insert into public.user_profiles(auth_user_id,org_id,role,account_status,email)
  values(uid,org,case when c->>'i'='0' then 'super_admin' else 'driver' end,'active',mail)
  on conflict(auth_user_id) do update set org_id=excluded.org_id,role=excluded.role,account_status='active';
  if c->>'i'='0' then continue; end if;
  did:=(c->>'dr')::uuid;
  insert into public.driver_profiles(id,user_id,org_id,full_name) values(did,uid,org,'Load Driver '||(c->>'i'));
  for j in 0..1 loop
   jid:=(c->'jobs'->>j)::uuid; run:=gen_random_uuid();p:=gen_random_uuid();d:=gen_random_uuid();
   t:=(workday+time '08:00'+j*interval '5 hours') at time zone 'Europe/London';
   insert into public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
   values(jid,org,did,run,'completed',workday,'T'||(c->>'i')||'X'||j,'Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',(c->'m'->>j)::numeric,65,true);
   insert into public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
   values(p,jid,org,run,'pickup',t,30000,'s/pd','s/pc'),(d,jid,org,run,'delivery',t+interval '4 hours',30301,'s/dd','s/dc');
   insert into public.photos(job_id,org_id,run_id,inspection_id,type,url) values(jid,org,run,p,'pickup_front','s/p.jpg'),(jid,org,run,d,'delivery_front','s/d.jpg');
   if j=0 and (c->>'fare')::int>0 then
    exp:=uid;
    insert into public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
    values(exp,jid,org,workday,(c->>'fare')::numeric/100,'GBP','Train',run,'admin_on_behalf','driver_personal',did,did);
    insert into public.expense_receipts(expense_id,url,backend,backend_ref) values(exp,'synthetic://receipt/'||exp,'supabase',exp::text);
   end if;
  end loop;
 end loop;
end $$;
commit;
-- CLIENT --
begin;
set local statement_timeout='330s';
set local plpgsql.check_asserts=on;
set local role authenticated;
do $$
declare c jsonb:='@CASE@'; org uuid:=(c->>'org')::uuid; dr uuid:=(c->>'dr')::uuid; uid uuid:=(c->>'user')::uuid;
 firstdate date:=date_trunc('week',current_date)::date-14; wd date:=firstdate+1; jid uuid; seg uuid; idx int;
 grp int:=(c->>'group')::int; f text; x jsonb; w jsonb; s jsonb; stmt jsonb; lockid uuid; req uuid; alloc jsonb; pay jsonb;
 parts int[]:=array[0,0,0,0]; preview int[]:=array[0,0]; period text; service date; started timestamptz;
 wages bigint; draft bigint; paid bigint; np int; pid uuid; t1 timestamptz; t2 timestamptz;
begin
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
 perform pg_advisory_xact_lock_shared(8800200);
 started:=clock_timestamp();
 assert auth.uid()=uid;
 assert (select count(*) from public.jobs where driver_id=dr)=2,'own jobs not visible';
 t1:=clock_timestamp();
 perform set_config('request.jwt.claim.sub',c->>'admin',true);
 perform set_config('request.jwt.claims',json_build_object('sub',c->>'admin','role','authenticated')::text,true);
 perform public.driver_pay_activate_agreement_version(org,dr,firstdate::timestamp at time zone 'Europe/London','Signed synthetic agreement','GBP',2::smallint,'none',0,'weekly',c->'rules','Load agreement',gen_random_uuid());
 perform public.driver_pay_set_pilot_cutoff(org,dr,firstdate,'Fresh synthetic driver','No previous work',gen_random_uuid());
 perform public.driver_pay_verify_opening_balance(org,dr,'GBP',2::smallint,'0','Verified empty test account','Synthetic opening',gen_random_uuid());
 for idx in 0..1 loop
  jid:=(c->'jobs'->>idx)::uuid;
  perform public.driver_pay_plan_job_segments(org,jid,(select current_run_id from public.jobs where id=jid),'Verified simulation',gen_random_uuid(),null);
  select (public.driver_pay_workspace_job(org,jid,(select current_run_id from public.jobs where id=jid))->'segments'->0->>'id')::uuid into strict seg; if seg is null then raise exception 'Missing scoped segment'; end if;
  f:=public.driver_pay_review_segment_evidence(org,seg)->>'fingerprint';
  x:=public.driver_pay_preview_segment(org,seg,f,c->'facts'->idx);
  preview[idx+1]:=(x->>'gross_minor')::int;
  w:=public.driver_pay_record_segment_work(org,seg,f,c->'facts'->idx,'Synthetic proof','Verified work',gen_random_uuid());
  x:=public.driver_pay_approve_segment_evidence(org,(w->>'id')::uuid,w->>'evidence_fingerprint','Checked handover',gen_random_uuid());
  parts[idx+1]:=coalesce((x->'earning'->>'gross_minor')::int,0);
  if idx=0 and (c->>'fare')::int>0 then
   f:=public.driver_pay_review_expense(org,uid,seg)->>'fingerprint';
   x:=public.driver_pay_approve_expense(org,uid,seg,f,'Synthetic receipt','Verified fare',gen_random_uuid(),null);
   parts[4]:=(x->>'gross_minor')::int;
  end if;
 end loop;
 if grp>=5 then
  period:=case when grp=7 then 'week' else 'day' end;
  service:=case when grp=7 then firstdate else wd end;
  f:=public.driver_pay_review_aggregate(org,dr,period,service)->>'fingerprint';
  x:=public.driver_pay_approve_aggregate(org,dr,period,service,f,case when period='day' then '1' else null end,'Synthetic completion','Checked aggregate',gen_random_uuid());
  parts[3]:=coalesce((x->>'gross_minor')::int,0);
 end if;
 select sum((a->>'gross_minor')::bigint) into wages from public.driver_pay_list_earnings(org,dr) a;
 t2:=clock_timestamp();
 x:=public.driver_pay_review_settlement_draft(org,dr,'weekly',firstdate);
 draft:=(x->'totals'->0->>'gross_minor')::bigint;
 assert jsonb_array_length(x->'exceptions')=0,left(x::text,450);
 x:=public.driver_pay_prepare_settlement_draft(org,dr,'weekly',firstdate,x->>'fingerprint','Prepare test week',gen_random_uuid());
 f:=public.driver_pay_review_settlement_lock(org,(x->>'id')::uuid)->>'fingerprint';
 s:=public.driver_pay_approve_settlement(org,(x->>'id')::uuid,f,false,'Approve verified week',gen_random_uuid());
 lockid:=(s->>'id')::uuid;
 stmt:=public.driver_pay_issue_statement(org,lockid,gen_random_uuid());
 req:=gen_random_uuid();
 alloc:=jsonb_build_array(jsonb_build_object('settlement_id',lockid,'amount_minor',s->>'due_minor'));
 for idx in 1..2 loop
  pay:=public.driver_pay_record_payment(org,dr,'GBP',2::smallint,s->>'due_minor',current_date,'SIM-'||dr,alloc,false,false,'Simulated only',req);
  if idx=1 then pid:=(pay->>'id')::uuid; else assert pid=(pay->>'id')::uuid,'payment retry failed';end if;
 end loop;
 select sum((a->>'amount_minor')::bigint),count(*) into paid,np from public.driver_pay_list_payments(org,dr) a;
 select a into strict x from public.driver_pay_list_locked_settlements(org,dr) a where a->>'id'=lockid::text;
 perform set_config('sim.result',jsonb_build_object('parts',parts,'preview',preview,'wages',wages,'draft',draft,'locked',(s->>'gross_minor')::bigint,
 'statement',(stmt->'payload'->>'gross_minor')::bigint,'paid',paid,'payments',np,'due',(x->>'due_minor')::bigint,'state',x->>'payment_status',
 'read_ms',round(extract(epoch from t1-started)*1000,2),'earn_ms',round(extract(epoch from t2-started)*1000,2),
 'ms',round(extract(epoch from clock_timestamp()-started)*1000,2))::text,true);
end $$;
select current_setting('sim.result');
commit;

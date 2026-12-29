
begin;
set local statement_timeout='330s';
set local plpgsql.check_asserts=on;
set local role authenticated;
do $$
declare c jsonb:='@CASE@'; org uuid:=(c->>'org')::uuid; dr uuid:=(c->>'dr')::uuid; uid uuid:=(c->>'user')::uuid;
 firstdate date:=date_trunc('week',current_date)::date-14; wd date:=firstdate+1; jid uuid; seg uuid; idx int;
 grp int:=(c->>'group')::int; f text; x jsonb; w jsonb; s jsonb; stmt jsonb; lockid uuid; req uuid; alloc jsonb; pay jsonb;
 parts int[]:=array_fill(0,array[11]); preview int[]:=array_fill(0,array[10]); period text; service date; started timestamptz;
 wages bigint; draft bigint; paid bigint; np int; pid uuid; t1 timestamptz; t2 timestamptz;
begin
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
 
 started:=clock_timestamp();
 assert auth.uid()=uid;
 assert (select count(*) from public.jobs where driver_id=dr)=10,'own jobs not visible';
 t1:=clock_timestamp();
 perform set_config('request.jwt.claim.sub',c->>'admin',true);
 perform set_config('request.jwt.claims',json_build_object('sub',c->>'admin','role','authenticated')::text,true);
 perform public.driver_pay_activate_agreement_version(org,dr,firstdate::timestamp at time zone 'Europe/London','Signed synthetic agreement','GBP',2::smallint,'none',0,'weekly',c->'rules','Load agreement',gen_random_uuid());
 perform public.driver_pay_set_pilot_cutoff(org,dr,firstdate,'Fresh synthetic driver','No previous work',gen_random_uuid());
 perform public.driver_pay_verify_opening_balance(org,dr,'GBP',2::smallint,'0','Verified empty test account','Synthetic opening',gen_random_uuid());
 for idx in 0..9 loop
  jid:=(c->'jobs'->>idx)::uuid;
  select (a->>'id')::uuid into strict seg from public.driver_pay_plan_job_segments(org,jid,(select current_run_id from public.jobs where id=jid),'Verified simulation',gen_random_uuid(),null) a;
  f:=public.driver_pay_review_segment_evidence(org,seg)->>'fingerprint';
  x:=public.driver_pay_preview_segment(org,seg,f,c->'facts'->idx);
  preview[idx+1]:=(x->>'gross_minor')::int;
  w:=public.driver_pay_record_segment_work(org,seg,f,c->'facts'->idx,'Synthetic proof','Verified work',gen_random_uuid());
  x:=public.driver_pay_approve_segment_evidence(org,(w->>'id')::uuid,w->>'evidence_fingerprint','Checked handover',gen_random_uuid());
  parts[idx+1]:=coalesce((x->'earning'->>'gross_minor')::int,0);
  uid:=(c->'expenses'->>idx)::uuid;
   f:=public.driver_pay_review_expense(org,uid,seg)->>'fingerprint';
   x:=public.driver_pay_approve_expense(org,uid,seg,f,'Synthetic receipt','Verified fare',gen_random_uuid(),null);
   assert (x->>'gross_minor')::int=1001,'fare';
   parts[11]:=parts[11]+(x->>'gross_minor')::int;
 end loop;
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


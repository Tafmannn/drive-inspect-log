-- Continue the same 200 API jobs to approval. Leave the open week unsettled.
begin;
set local plpgsql.check_asserts=on;
do $$ begin
 if shobj_description((select oid from pg_database where datname=current_database()),'pg_database') is distinct from 'axentra-local-disposable' then raise exception 'wrong target';end if;
end $$;
insert into public.app_settings(key,value) values('DRIVER_PAY_ENABLED','true') on conflict(key) do update set value=excluded.value;
insert into auth.users(id,email) values('aabbcc06-0000-0000-0000-000000000001','http-admin@example.test');
insert into public.user_profiles(auth_user_id,org_id,role,account_status,email)
values('aabbcc06-0000-0000-0000-000000000001','aabbcc00-0000-0000-0000-000000000001','super_admin','active','http-admin@example.test')
on conflict(auth_user_id) do update set org_id=excluded.org_id,role=excluded.role,account_status='active';
set local role authenticated;
do $$
declare
 org uuid:='aabbcc00-0000-0000-0000-000000000001';
 admin uuid:='aabbcc06-0000-0000-0000-000000000001';
 firstdate date:=current_date-7; dr uuid; jid uuid; rid uuid; exp uuid; seg uuid;
 rules jsonb:='{"schema_version": 1, "base_stack": "additive", "rounding": "half_up_per_component", "partial_day": "full_day", "hourly_breaks": "approved_net_hours", "abort": {"mode": "fixed", "rate": "25"}, "expense_policy": {"allowed_categories": ["Train"], "receipt_required": true, "repaid_percent": {"Train": "50"}}, "components": [{"kind": "per_job", "unit": "job", "rate": "25"}, {"kind": "per_mile", "unit": "graduated_miles", "bands": [{"up_to": "50", "rate": "0"}, {"up_to": null, "rate": "0.30"}]}]}'; f text; x jsonb; w jsonb; amt int; fare int; total int:=0; cost int:=0; n int:=0;
begin
 perform set_config('request.jwt.claim.sub',admin::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',admin,'role','authenticated')::text,true);
 for i in 1..200 loop
  dr:=('aabbcc02-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  jid:=('aabbcc03-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  rid:=('aabbcc04-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  exp:=('aabbcc05-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  assert exists(select from public.jobs where id=jid and driver_id=dr and current_run_id=rid and status='pod_ready');
  perform public.driver_pay_activate_agreement_version(org,dr,firstdate::timestamp at time zone 'Europe/London','Signed synthetic agreement','GBP',2::smallint,'none',0,'weekly',rules,'Load agreement',gen_random_uuid());
  perform public.driver_pay_set_pilot_cutoff(org,dr,firstdate,'Fresh synthetic driver','No previous work',gen_random_uuid());
  perform public.driver_pay_verify_opening_balance(org,dr,'GBP',2::smallint,'0','Verified empty test account','Synthetic opening',gen_random_uuid());
  perform public.driver_pay_plan_job_segments(org,jid,rid,'Verified simulation',gen_random_uuid(),null);
  seg:=(public.driver_pay_workspace_job(org,jid,rid)->'segments'->0->>'id')::uuid;
  f:=public.driver_pay_review_segment_evidence(org,seg)->>'fingerprint';
  x:=public.driver_pay_preview_segment(org,seg,f,'{}');
  assert (x->>'gross_minor')::int=4000+15*i,'preview';
  w:=public.driver_pay_record_segment_work(org,seg,f,'{}','Synthetic proof','Verified work',gen_random_uuid());
  x:=public.driver_pay_approve_segment_evidence(org,(w->>'id')::uuid,w->>'evidence_fingerprint','Checked handover',gen_random_uuid());
  amt:=(x->'earning'->>'gross_minor')::int;
  assert amt=4000+15*i,'wage';
  f:=public.driver_pay_review_expense(org,exp,seg)->>'fingerprint';
  x:=public.driver_pay_approve_expense(org,exp,seg,f,'Synthetic receipt','Verified fare',gen_random_uuid(),null);
  fare:=(x->>'gross_minor')::int;
  assert fare=1001,'receipt';
  total:=total+amt; cost:=cost+fare; n:=n+1;
 end loop;
 assert n=200 and total=1101500 and cost=200200;
 raise notice 'BRIDGE approved % wages % expenses %',n,total,cost;
end $$;
rollback;

-- Batch 17: a retainer paid from a first pay date part-way through its week or month.
-- Invoked only from the disposable, rolled-back earnings suite, after 13 to 16, whose helpers it uses with its own drivers.
RESET ROLE;
CREATE FUNCTION pg_temp.d17(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0170000-0000-0000-0000-0000000000d'||n)::uuid$$;
CREATE FUNCTION pg_temp.job17(n integer,k integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0170000-0000-0000-0000-00000000'||lpad(n::text,2,'0')||lpad(k::text,2,'0'))::uuid$$;
CREATE FUNCTION pg_temp.mo17() RETURNS date LANGUAGE sql STABLE AS $$SELECT (date_trunc('month',current_date)-interval '1 month')::date$$;
-- The first day of driver n's period: driver 2 is on a monthly retainer, the rest are weekly.
CREATE FUNCTION pg_temp.from17(n integer) RETURNS date LANGUAGE sql STABLE AS $$SELECT CASE n WHEN 2 THEN pg_temp.mo17() ELSE pg_temp.m13() END$$;
INSERT INTO auth.users(id,email) SELECT ('d0170000-0000-0000-0000-0000000000e'||n)::uuid,'17-'||n||'@example.test' FROM generate_series(1,8) n;
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) SELECT ('d0170000-0000-0000-0000-0000000000e'||n)::uuid,pg_temp.o9(),'driver','active','17-'||n||'@example.test' FROM generate_series(1,8) n
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) SELECT pg_temp.d17(n),('d0170000-0000-0000-0000-0000000000e'||n)::uuid,pg_temp.o9(),'Part Period '||n FROM generate_series(1,8) n;
-- Weekly: jobs on Tuesday, Wednesday and Friday. Monthly: on the 14th, 20th and 21st. Driver 5's last job is on the Sunday.
SELECT pg_temp.done9(pg_temp.job17(n,k),current_date-pg_temp.from17(n)-CASE WHEN n=2 THEN (ARRAY[13,19,20])[k] WHEN n=5 THEN (ARRAY[1,2,6])[k] ELSE (ARRAY[1,2,4])[k] END) FROM generate_series(1,8) n,generate_series(1,3) k;
UPDATE public.jobs SET driver_id=pg_temp.d17(n) FROM generate_series(1,8) n,generate_series(1,3) k WHERE id=pg_temp.job17(n,k);
-- Driver 1's Tuesday job, paid the old way, has no signatures, so its evidence can never be approved here.
SET LOCAL session_replication_role=replica;
UPDATE public.jobs SET completed_at=(job_date+time '12:00') AT TIME ZONE 'Europe/London' WHERE driver_id IN (SELECT pg_temp.d17(n) FROM generate_series(1,8) n);
UPDATE public.inspections SET driver_signature_url=NULL,customer_signature_url=NULL WHERE job_id=pg_temp.job17(1,1) AND type='delivery';
RESET session_replication_role;
CREATE FUNCTION pg_temp.act17(n integer,p_from date,p_components jsonb,p_vat text DEFAULT 'none') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d17(n),p_from::timestamp AT TIME ZONE 'Europe/London','Signed 17','GBP',2::smallint,p_vat,CASE p_vat WHEN 'none' THEN 0 ELSE 20 END,CASE n WHEN 2 THEN 'monthly' ELSE 'weekly' END,
  jsonb_build_object('schema_version',1,'base_stack',CASE n WHEN 7 THEN 'additive' ELSE 'single' END,'rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
   'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true),'components',p_components),'Test 17',gen_random_uuid()) $$;
CREATE FUNCTION pg_temp.plan17(n integer,k integer) RETURNS void LANGUAGE plpgsql AS $$ DECLARE r jsonb; BEGIN
 FOR r IN SELECT * FROM public.driver_pay_plan_completed_jobs(pg_temp.o9(),pg_temp.d17(n),ARRAY[pg_temp.job17(n,k)],'Pay',gen_random_uuid()) LOOP ASSERT r->>'issue' IS NULL,r::text; END LOOP; END $$;
CREATE FUNCTION pg_temp.work17(n integer,k integer,facts jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.approve(public.driver_pay_record_segment_work(pg_temp.o9(),(x->>'id')::uuid,public.driver_pay_review_segment_evidence(pg_temp.o9(),(x->>'id')::uuid)->>'fingerprint',facts,'Checked 17','Handover verified',gen_random_uuid()))
 FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job17(n,k)) x $$;
CREATE FUNCTION pg_temp.see17(n integer,p_start date DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_review_aggregate(pg_temp.o9(),pg_temp.d17(n),CASE n WHEN 2 THEN 'month' ELSE 'week' END,coalesce(p_start,pg_temp.from17(n))) $$;
-- The amount shown before approval must be the amount posted.
CREATE FUNCTION pg_temp.pay17(n integer,p_start date DEFAULT NULL,p_request uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE seen jsonb:=pg_temp.see17(n,p_start); shown numeric; e jsonb; BEGIN
 shown:=(public.driver_pay_preview_agreement(pg_temp.o9(),(seen->>'agreement_version_id')::uuid,seen->'context')->>'gross_minor')::numeric;
 e:=public.driver_pay_approve_aggregate(pg_temp.o9(),pg_temp.d17(n),CASE n WHEN 2 THEN 'month' ELSE 'week' END,coalesce(p_start,pg_temp.from17(n)),seen->>'fingerprint',NULL,'Checked 17','Period verified',p_request);
 ASSERT shown=(e->>'gross_minor')::numeric,format('shown %s, posted %s',shown,e->>'gross_minor');
 RETURN e; END $$;
CREATE FUNCTION pg_temp.cut17(n integer,p_day date) RETURNS void LANGUAGE plpgsql AS $$ DECLARE was uuid; who text:=auth.uid()::text; BEGIN
 PERFORM pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
 SELECT (x->>'request_id')::uuid INTO was FROM public.driver_pay_workspace_cutoffs(pg_temp.o9()) x WHERE x->>'driver_profile_id'=pg_temp.d17(n)::text;
 IF was IS NULL THEN PERFORM public.driver_pay_set_pilot_cutoff(pg_temp.o9(),pg_temp.d17(n),p_day,'Synthetic only','Synthetic cutoff',gen_random_uuid());
 ELSE PERFORM public.driver_pay_amend_unused_cutoff(pg_temp.o9(),pg_temp.d17(n),was,p_day,'Synthetic only','Synthetic change',gen_random_uuid()); END IF;
 PERFORM pg_temp.as_user(who); END $$;
CREATE FUNCTION pg_temp.draft17(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d17(n),CASE n WHEN 2 THEN 'monthly' ELSE 'weekly' END,pg_temp.from17(n))$$;
CREATE FUNCTION pg_temp.owed17(n integer) RETURNS text LANGUAGE sql AS $$SELECT string_agg(x->>'gross_minor',',' ORDER BY (x->>'gross_minor')::numeric) FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d17(n)) x WHERE (x->>'to_settle')::boolean AND x->>'eligibility'='payable'$$;
-- What a settlement would pay, and what stops it.
CREATE FUNCTION pg_temp.due17(n integer) RETURNS text LANGUAGE sql AS $$
 SELECT coalesce(d->'totals'->0->>'gross_minor','0')||' '||coalesce((SELECT string_agg(DISTINCT x->>'exception',',') FROM jsonb_array_elements(d->'exceptions') x),'clear') FROM pg_temp.draft17(n) d $$;
CREATE FUNCTION pg_temp.cost17(n integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
 SELECT sum((x->>'remuneration_minor')::numeric)||' '||coalesce((SELECT string_agg(DISTINCT i,',') FROM driver_pay.scoped_lines(pg_temp.o9(),pg_temp.from17(n),pg_temp.from17(n)+30,NULL) y,jsonb_array_elements_text(y->'issues') i WHERE y->>'driver_profile_id'=pg_temp.d17(n)::text AND i<>'unknown_revenue'),'clear')
 FROM driver_pay.scoped_lines(pg_temp.o9(),pg_temp.from17(n),pg_temp.from17(n)+30,NULL) x WHERE x->>'driver_profile_id'=pg_temp.d17(n)::text $$;
CREATE FUNCTION pg_temp.states17(n integer) RETURNS text LANGUAGE sql AS $$SELECT string_agg((x->>'gross_minor')||' '||(x->>'eligibility'),'; ' ORDER BY (x->>'gross_minor')::numeric DESC) FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d17(n)) x WHERE x->>'event_kind' IN ('retainer','adjustment')$$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '17$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
CREATE TEMP TABLE was17(what text PRIMARY KEY,v jsonb); GRANT ALL ON was17 TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE n integer; BEGIN
 FOR n IN 1..8 LOOP
  PERFORM pg_temp.act17(n,pg_temp.from17(n)-31,CASE n WHEN 2 THEN pg_temp.c13('retainer month 2400') WHEN 7 THEN pg_temp.c13('per_job job 20','waiting hour 12','retainer week 600') WHEN 8 THEN pg_temp.c13('retainer week 500') ELSE pg_temp.c13('retainer week 600') END,CASE n WHEN 2 THEN 'exclusive' ELSE 'none' END);
  IF n=8 THEN PERFORM pg_temp.plan17(8,1),pg_temp.plan17(8,2); PERFORM pg_temp.act17(8,pg_temp.m13(),pg_temp.c13('retainer week 600')); PERFORM pg_temp.plan17(8,3);
  ELSE PERFORM pg_temp.plan17(n,k) FROM generate_series(1,3) k; END IF;
  -- Drivers 1 and 3 are missing one approval each: driver 1 from before the first pay date, driver 3 from after it.
  PERFORM pg_temp.work17(n,k,CASE n WHEN 7 THEN jsonb_build_object('approved_wait_hours',k::text) ELSE '{}' END) FROM generate_series(1,3) k WHERE NOT (n=1 AND k=1 OR n=3 AND k=3);
 END LOOP;
 -- Whole periods, before this batch.
 INSERT INTO was17 SELECT 'whole '||x,pg_temp.see17(x) FROM generate_series(4,6) x;
 INSERT INTO was17 VALUES('month',pg_temp.see17(2));
END $$;
RESET ROLE;
\ir ../migrations/20261227235000_driver_pay_17_part_period_retainers.sql
\ir ../migrations/20261227235000_driver_pay_17_part_period_retainers.sql
SET LOCAL ROLE authenticated;
DO $$ DECLARE mon date:=pg_temp.m13(); mo date:=pg_temp.mo17(); last date:=(pg_temp.mo17()+interval '1 month -1 day')::date; a jsonb; b jsonb; e jsonb; r uuid:=gen_random_uuid(); n integer; whole numeric; BEGIN
 -- Whole weeks and months are reviewed exactly as before. Only the new, empty answer is added.
 FOR n IN 4..6 LOOP ASSERT pg_temp.see17(n)-'replaces'=(SELECT v-'replaces' FROM was17 WHERE what='whole '||n) AND pg_temp.see17(n)->'replaces'='[]','a whole week changed'; END LOOP;
 ASSERT pg_temp.see17(2)->>'fingerprint'=(SELECT v->>'fingerprint' FROM was17 WHERE what='month'),'a whole month changed';

 -- 1. First pay date on the Wednesday: 5 of 7 days of 600. The Tuesday job cannot be approved, and does not stop it.
 PERFORM pg_temp.denied('SELECT pg_temp.see17(1)','DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
 PERFORM pg_temp.cut17(1,mon+2);
 a:=pg_temp.see17(1);
 ASSERT a->'context'->>'retainer_days'='5' AND a->'context'->>'retainer_period_days'='7' AND a->>'period_start'=(mon+2)::text AND a->>'period_end'=(mon+6)::text AND jsonb_array_length(a->'work_sources')=2,a::text;
 ASSERT pg_temp.see17(1,mon+2)=a,'the week can be asked for by either date';
 PERFORM pg_temp.denied(format('SELECT pg_temp.see17(1,%L)',mon+d),'DRIVER_PAY_AGGREGATE_PERIOD_NOT_CLOSED') FROM unnest(ARRAY[1,3,6]) d;
 ASSERT pg_temp.due17(1)='0 aggregate_entitlement_review_required','the settlement asks for it';
 e:=pg_temp.pay17(1,NULL,r);
 ASSERT e->>'gross_minor'='42857' AND e->>'period_start'=(mon+2)::text AND e->>'period_end'=(mon+6)::text,e::text;
 ASSERT pg_temp.pay17(1,mon+2,r)=e AND pg_temp.pay17(1,NULL,r)=e,'a repeat returns the same approval';
 PERFORM pg_temp.denied('SELECT pg_temp.pay17(1)','DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
 PERFORM pg_temp.denied('SELECT pg_temp.pay17(1,pg_temp.m13()+2)','DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
 -- Before this batch the share did not exist and an approved whole week was left out without a word.
 ASSERT pg_temp.due17(1)='42857 clear' AND pg_temp.owed17(1)='42857' AND pg_temp.cost17(1)='42857 work_review_required',pg_temp.due17(1)||'/'||pg_temp.cost17(1);

 -- 2. From the 15th, plus VAT. The days in the month decide the share: worked out here from the calendar alone.
 PERFORM pg_temp.cut17(2,mo+14);
 whole:=round(240000::numeric*(last-(mo+14)+1)/(last-mo+1));
 e:=pg_temp.pay17(2);
 ASSERT (e->>'net_minor')::numeric=whole AND (e->>'vat_minor')::numeric=round(whole*0.2) AND e->>'period_start'=(mo+14)::text AND e->>'period_end'=last::text,e::text;
 ASSERT pg_temp.due17(2)=(whole+round(whole*0.2))||' clear' AND pg_temp.owed17(2)=(whole+round(whole*0.2))::text,pg_temp.due17(2);

 -- 3. Work after the first pay date still has to be approved first.
 PERFORM pg_temp.cut17(3,mon+2);
 PERFORM pg_temp.denied('SELECT pg_temp.see17(3)','DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
 PERFORM pg_temp.work17(3,3);
 -- The first day of the period is not a part period.
 PERFORM pg_temp.cut17(3,mon);
 a:=pg_temp.see17(3); ASSERT NOT a->'context' ? 'retainer_days' AND a->>'period_start'=mon::text AND jsonb_array_length(a->'work_sources')=3,a::text;
 ASSERT pg_temp.pay17(3)->>'gross_minor'='60000' AND pg_temp.due17(3)='60000 clear' AND pg_temp.cost17(3)='60000 clear';

 -- 4. Approved in full, with an adjustment, and only then was the first pay date set.
 e:=pg_temp.pay17(4);
 PERFORM public.driver_pay_approve_adjustment(pg_temp.o9(),(e->>'id')::uuid,'25','Adjustment 17','Agreed extra',gen_random_uuid());
 ASSERT pg_temp.owed17(4)='2500,60000';
 PERFORM pg_temp.cut17(4,mon+2);
 ASSERT pg_temp.states17(4)='60000 held:DRIVER_PAY_RETAINER_START_CHANGED; 2500 held:DRIVER_PAY_ADJUSTMENT_SOURCE_NOT_PAYABLE',pg_temp.states17(4);
 ASSERT pg_temp.due17(4)='0 aggregate_entitlement_review_required' AND pg_temp.owed17(4) IS NULL AND pg_temp.cost17(4)='0 aggregate_review_required',pg_temp.due17(4)||'/'||pg_temp.cost17(4);
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_approve_adjustment(pg_temp.o9(),%L,''5'',''More 17'',''Agreed'',gen_random_uuid())',e->>'id'),'DRIVER_PAY_ADJUSTMENT_SOURCE_NOT_PAYABLE');
 a:=pg_temp.see17(4); ASSERT a->'replaces'=jsonb_build_array(jsonb_build_object('gross_minor','60000','currency','GBP','currency_exponent',2,'adjustments_minor','2500')),(a->'replaces')::text;
 ASSERT pg_temp.pay17(4)->>'gross_minor'='42857' AND pg_temp.due17(4)='42857 clear' AND pg_temp.owed17(4)='42857';
 -- Tuesday was paid the old way at an amount nobody has recorded, so its cost is still marked unknown.
 ASSERT pg_temp.cost17(4)='42857 aggregate_review_required',pg_temp.cost17(4);
 PERFORM pg_temp.denied('SELECT pg_temp.pay17(4)','DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
 -- Moved later: the Wednesday share steps aside too, and Friday's job earns 3 days.
 PERFORM pg_temp.cut17(4,mon+4);
 ASSERT pg_temp.owed17(4) IS NULL AND pg_temp.due17(4)='0 aggregate_entitlement_review_required';
 ASSERT pg_temp.pay17(4)->>'gross_minor'='25714' AND pg_temp.due17(4)='25714 clear';
 -- Moved back to Wednesday, then to the Monday: the approval already made for that date counts again, once.
 PERFORM pg_temp.cut17(4,mon+2);
 ASSERT pg_temp.due17(4)='42857 clear' AND pg_temp.owed17(4)='42857',pg_temp.due17(4);
 PERFORM pg_temp.denied('SELECT pg_temp.pay17(4)','DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
 -- An adjustment to a share steps aside with it.
 SELECT x INTO e FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d17(4)) x WHERE x->>'gross_minor'='42857';
 PERFORM public.driver_pay_approve_adjustment(pg_temp.o9(),(e->>'id')::uuid,'9','Share adjustment 17','Agreed extra',gen_random_uuid());
 ASSERT pg_temp.due17(4)='43757 clear' AND pg_temp.owed17(4)='900,42857',pg_temp.due17(4);
 PERFORM pg_temp.cut17(4,mon);
 ASSERT pg_temp.due17(4)='62500 clear' AND pg_temp.owed17(4)='2500,60000' AND pg_temp.cost17(4)='62500 clear',pg_temp.due17(4)||'/'||pg_temp.cost17(4);
 -- The replaced shares start after the Monday, so only the replaced rule keeps them out of what is still to settle.
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d17(4)) x WHERE (x->>'to_settle')::boolean AND x->>'eligibility' LIKE 'held:%'),'a replaced retainer is still to settle';
 -- A date before the week began leaves it whole. A date after it leaves nothing to settle, and asks for nothing.
 PERFORM pg_temp.cut17(4,mon-3); ASSERT pg_temp.due17(4)='62500 clear',pg_temp.due17(4);
 PERFORM pg_temp.cut17(4,mon+7); ASSERT pg_temp.owed17(4) IS NULL AND pg_temp.states17(4)='60000 payable; 42857 held:DRIVER_PAY_RETAINER_START_CHANGED; 25714 held:DRIVER_PAY_RETAINER_START_CHANGED; 2500 payable; 900 held:DRIVER_PAY_ADJUSTMENT_SOURCE_NOT_PAYABLE',pg_temp.states17(4);

 -- 5. The last day only. 6. No first pay date yet: whole.
 PERFORM pg_temp.cut17(5,mon+6); ASSERT pg_temp.pay17(5)->>'gross_minor'='8571' AND pg_temp.due17(5)='8571 clear';
 ASSERT pg_temp.pay17(6)->>'gross_minor'='60000';
 -- 8. Jobs planned under two retainers: still paid once, on the one in force when the paid days began.
 PERFORM pg_temp.cut17(8,mon+2);
 a:=pg_temp.see17(8); ASSERT jsonb_array_length(a->'agreements')=2,a::text;
 ASSERT pg_temp.pay17(8)->>'gross_minor'='42857' AND pg_temp.due17(8)='42857 clear';
 -- 7. A retainer on top of job pay, settled, then a job in the week is corrected.
 PERFORM pg_temp.cut17(7,mon+2);
 ASSERT pg_temp.pay17(7)->>'gross_minor'='42857' AND pg_temp.due17(7)=(42857+4400+5600)||' clear',pg_temp.due17(7);
END $$;
-- Settled like any other pay, for the weekly, monthly and combined drivers.
DO $$ DECLARE n integer; d jsonb; BEGIN
 FOR n IN SELECT unnest(ARRAY[1,2,7]) LOOP
  RESET ROLE;
  INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
   SELECT pg_temp.o9(),c.driver_profile_id,'GBP',2,0,c.starts_on,'Synthetic opening 17','Test',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1' FROM driver_pay.effective_cutoffs c WHERE c.driver_profile_id=pg_temp.d17(n);
  SET LOCAL ROLE authenticated;
  d:=public.driver_pay_prepare_settlement_draft(pg_temp.o9(),pg_temp.d17(n),CASE n WHEN 2 THEN 'monthly' ELSE 'weekly' END,pg_temp.from17(n),pg_temp.draft17(n)->>'fingerprint','Draft 17',gen_random_uuid());
  d:=public.driver_pay_approve_settlement(pg_temp.o9(),(d->>'id')::uuid,public.driver_pay_review_settlement_lock(pg_temp.o9(),(d->>'id')::uuid)->>'fingerprint',false,'Settle 17',gen_random_uuid());
  INSERT INTO was17 VALUES('settled '||n,d);
  -- Once settled, the first pay date cannot move, so the days paid cannot either.
  PERFORM pg_temp.denied(format('SELECT pg_temp.cut17(%s,pg_temp.from17(%s))',n,n),'DRIVER_PAY_CUTOFF_IN_USE');
 END LOOP;
 ASSERT (SELECT v->>'gross_minor' FROM was17 WHERE what='settled 1')='42857' AND (SELECT v->>'gross_minor' FROM was17 WHERE what='settled 7')='52857';
END $$;
RESET ROLE;
DO $$ DECLARE w driver_pay.work_records; e driver_pay.earning_events; v driver_pay.agreement_versions; p jsonb; c jsonb; BEGIN
 -- The driver's statement says which days were paid.
 SELECT driver_pay.statement_line_detail(l.id) INTO p FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=(SELECT (z.v->>'id')::uuid FROM was17 z WHERE z.what='settled 1');
 ASSERT p=jsonb_build_object('kind','retainer','paid_from',pg_temp.m13()+2,'days',5,'period_days',7),p::text;
 -- A correction to a job in the week works the retainer out again, as the same 5 days, and changes only the job.
 SELECT x.* INTO w FROM driver_pay.work_records x JOIN driver_pay.job_segments s ON s.id=x.segment_id WHERE s.job_id=pg_temp.job17(7,2);
 SELECT x.* INTO e FROM driver_pay.earning_events x JOIN driver_pay.evidence_approvals a ON a.id=x.approval_id WHERE a.work_record_id=w.id;
 SELECT * INTO v FROM driver_pay.agreement_versions WHERE id=w.agreement_version_id;
 c:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,w.calculation_context||'{"approved_wait_hours":"1"}');
 p:=driver_pay.correction_periods(w,c);
 ASSERT jsonb_array_length(p)=1 AND p->0->'result'->>'gross_minor'='42857' AND NOT p->0 ? 'linked' AND p->0->>'period_start'=(pg_temp.m13()+2)::text,p::text;
 -- The final settlement takes the share too.
 INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
  VALUES(pg_temp.o9(),pg_temp.d17(5),'GBP',2,0,pg_temp.m13()+6,'Synthetic opening 17','Test',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1');
 p:=driver_pay.final_candidate(pg_temp.o9(),pg_temp.d17(5),pg_temp.m13()+6);
 ASSERT p->'exceptions'='[]'::jsonb AND p->'totals'->0->>'gross_minor'='8571',(p->'exceptions')::text;
 ASSERT pg_temp.differs16()=0,'the ledger and the settlement disagree';
 ASSERT NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'driver_pay.retainer_paid_from(uuid,uuid,text,date)','EXECUTE') OR has_function_privilege(r,'driver_pay.retainer_replaced(driver_pay.earning_events)','EXECUTE'));
END $$;
\echo PASS: DRIVER PAY 17 RETAINER PAID FROM A FIRST PAY DATE PART-WAY THROUGH ITS PERIOD

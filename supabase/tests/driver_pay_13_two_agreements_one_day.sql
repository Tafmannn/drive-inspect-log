-- Batch 13: jobs planned under two agreements on one day, or in one retainer period.
-- Invoked only from the disposable, rolled-back earnings suite using the 09 helpers.
\ir ../migrations/20261227160000_driver_pay_13_two_agreements_one_day.sql
RESET ROLE;
-- The last closed week starts on Monday m13(). Each driver n has one case.
CREATE FUNCTION pg_temp.m13() RETURNS date LANGUAGE sql STABLE AS $$SELECT date_trunc('week',current_date)::date-7$$;
CREATE FUNCTION pg_temp.d13(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0130000-0000-0000-0000-0000000000d'||n)::uuid$$;
CREATE FUNCTION pg_temp.job13(n integer,k integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0130000-0000-0000-0000-00000000'||lpad(n::text,2,'0')||lpad(k::text,2,'0'))::uuid$$;
INSERT INTO auth.users(id,email) SELECT ('d0130000-0000-0000-0000-0000000000e'||n)::uuid,'13-'||n||'@example.test' FROM generate_series(1,9) n;
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) SELECT ('d0130000-0000-0000-0000-0000000000e'||n)::uuid,pg_temp.o9(),'driver','active','13-'||n||'@example.test' FROM generate_series(1,9) n
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) SELECT pg_temp.d13(n),('d0130000-0000-0000-0000-0000000000e'||n)::uuid,pg_temp.o9(),'Changed Terms '||n FROM generate_series(1,9) n;
-- Job 1: the day before the change. Jobs 2 and 3: the day of the change.
SELECT pg_temp.done9(pg_temp.job13(n,k),current_date-pg_temp.m13()+CASE k WHEN 1 THEN 1 ELSE 0 END) FROM generate_series(1,9) n,generate_series(1,3) k;
UPDATE public.jobs SET driver_id=pg_temp.d13(n) FROM generate_series(1,9) n,generate_series(1,3) k WHERE id=pg_temp.job13(n,k);
-- Driver 8's second job is collected at 22:00 the evening before and delivered at 00:30.
UPDATE public.inspections SET inspected_at=(pg_temp.m13()-1+time '22:00') AT TIME ZONE 'Europe/London' WHERE job_id=pg_temp.job13(8,2) AND type='pickup';
UPDATE public.inspections SET inspected_at=(pg_temp.m13()+time '00:30') AT TIME ZONE 'Europe/London' WHERE job_id=pg_temp.job13(8,2) AND type='delivery';
INSERT INTO public.evidence_items(id,job_id,org_id,run_id,stage,category,storage_path,captured_at)
 SELECT 'd0130000-0000-0000-0000-00000000e601',id,org_id,current_run_id,'delivery','document','synthetic/hours.pdf',now() FROM public.jobs WHERE id=pg_temp.job13(9,2);
CREATE FUNCTION pg_temp.act13(n integer,p_from date,p_components jsonb,p_currency text DEFAULT 'GBP') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d13(n),p_from::timestamp AT TIME ZONE 'Europe/London','Signed 13',p_currency,2::smallint,'none',0,'weekly',
  jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
   'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true),'components',p_components),'Test 13',gen_random_uuid())
$$;
CREATE FUNCTION pg_temp.plan13(n integer,k integer) RETURNS void LANGUAGE plpgsql AS $$ DECLARE r jsonb; BEGIN
 FOR r IN SELECT * FROM public.driver_pay_plan_completed_jobs(pg_temp.o9(),pg_temp.d13(n),ARRAY[pg_temp.job13(n,k)],'Pay',gen_random_uuid()) LOOP ASSERT r->>'issue' IS NULL,r::text; END LOOP; END $$;
CREATE FUNCTION pg_temp.work13(n integer,k integer,facts jsonb DEFAULT '{}') RETURNS numeric LANGUAGE sql AS $$
 SELECT (pg_temp.approve(public.driver_pay_record_segment_work(pg_temp.o9(),(x->>'id')::uuid,public.driver_pay_review_segment_evidence(pg_temp.o9(),(x->>'id')::uuid)->>'fingerprint',facts,'Checked 13','Handover verified',gen_random_uuid()))->'earning'->>'gross_minor')::numeric
 FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job13(n,k)) x $$;
CREATE FUNCTION pg_temp.see13(n integer,p_kind text,p_start date) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_aggregate(pg_temp.o9(),pg_temp.d13(n),p_kind,p_start)$$;
-- The amount shown before approval (the server's preview of the reviewed inputs) must be the amount posted.
CREATE FUNCTION pg_temp.pay13(n integer,p_kind text,p_start date) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE seen jsonb:=pg_temp.see13(n,p_kind,p_start); fraction text:=CASE WHEN p_kind='day' THEN '1' END; shown numeric; posted numeric; BEGIN
 shown:=(public.driver_pay_preview_agreement(pg_temp.o9(),(seen->>'agreement_version_id')::uuid,seen->'context'||jsonb_strip_nulls(jsonb_build_object('day_fraction',fraction)))->>'gross_minor')::numeric;
 posted:=(public.driver_pay_approve_aggregate(pg_temp.o9(),pg_temp.d13(n),p_kind,p_start,seen->>'fingerprint',fraction,'Checked 13','Period verified',gen_random_uuid())->>'gross_minor')::numeric;
 ASSERT shown=posted,format('shown %s, posted %s',shown,posted);
 RETURN posted;
END $$;
CREATE FUNCTION pg_temp.c13(VARIADIC p text[]) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_agg(jsonb_build_object('kind',split_part(x,' ',1),'unit',split_part(x,' ',2),'rate',split_part(x,' ',3))) FROM unnest(p) x $$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '13$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');

DO $$ DECLARE mon date:=pg_temp.m13(); a jsonb; one text; n integer; c record; BEGIN
 -- Jobs 1 and 2 are planned under the old terms, then the new terms start on Monday, then job 3 is planned.
 FOR c IN SELECT * FROM (VALUES
   (1,pg_temp.c13('per_day day 120'),pg_temp.c13('per_day day 150')),
   (2,pg_temp.c13('per_mile mile 0.35'),pg_temp.c13('per_job job 50','daily_guarantee day 150')),
   (3,pg_temp.c13('per_day day 120'),pg_temp.c13('per_mile mile 0.40')),
   (4,pg_temp.c13('per_mile mile 0.35'),pg_temp.c13('per_day day 150')),
   (6,pg_temp.c13('retainer week 500'),pg_temp.c13('per_mile mile 0.40')),
   (7,pg_temp.c13('retainer week 500'),pg_temp.c13('retainer week 600')),
   (8,pg_temp.c13('per_day day 120'),pg_temp.c13('per_day day 150')),
   (9,pg_temp.c13('hourly hour 10'),pg_temp.c13('per_job job 50','daily_guarantee day 150'))) t(n,old,new) LOOP
  PERFORM pg_temp.act13(c.n,mon-14,c.old);
  PERFORM pg_temp.plan13(c.n,1),pg_temp.plan13(c.n,2);
  IF c.n=1 THEN PERFORM pg_temp.work13(1,1),pg_temp.work13(1,2); a:=pg_temp.see13(1,'day',mon-1); one:=a->>'fingerprint'; END IF;
  PERFORM pg_temp.act13(c.n,mon,c.new);
  PERFORM pg_temp.plan13(c.n,3);
 END LOOP;

 -- One agreement: no extra keys, nothing to explain, and new terms alone do not change the fingerprint.
 ASSERT NOT a ? 'agreement_versions' AND a->'agreements'='[]'::jsonb,a::text;
 ASSERT pg_temp.see13(1,'day',mon-1)->>'fingerprint'=one,'old day changed by new terms';
 -- 1. Day rate 120 to 150: the day is paid once, at 150, and the review says why.
 PERFORM pg_temp.work13(1,3);
 a:=pg_temp.see13(1,'day',mon);
 ASSERT jsonb_array_length(a->'agreement_versions')=2 AND jsonb_array_length(a->'work_sources')=2,a::text;
 ASSERT a->'agreements'=jsonb_build_array(
  jsonb_build_object('version_no',1,'starts_on',mon-14,'pays_period',false,'jobs',1,'rates','[{"kind":"per_day","unit":"day","rate":"120"}]'::jsonb,'currency','GBP','currency_exponent',2),
  jsonb_build_object('version_no',2,'starts_on',mon,'pays_period',true,'jobs',1,'rates','[{"kind":"per_day","unit":"day","rate":"150"}]'::jsonb,'currency','GBP','currency_exponent',2)),(a->'agreements')::text;
 ASSERT pg_temp.pay13(1,'day',mon)=15000 AND pg_temp.pay13(1,'day',mon-1)=12000;
 PERFORM pg_temp.denied($q$SELECT pg_temp.pay13(1,'day',pg_temp.m13())$q$,'DRIVER_PAY_AGGREGATE_ALREADY|DRIVER_PAY_.*APPROVED');
 -- 2. The guarantee tops up both jobs' own pay: 150 - (35.09 + 50).
 ASSERT pg_temp.work13(2,2)=3509 AND pg_temp.work13(2,3)=5000;
 ASSERT pg_temp.pay13(2,'day',mon)=6491;
 -- 3 and 4. Only one of the agreements pays by the day: that one pays it, and the other job keeps its own pay.
 ASSERT pg_temp.work13(3,2)=0 AND pg_temp.work13(3,3)=4010;
 ASSERT pg_temp.pay13(3,'day',mon)=12000;
 ASSERT pg_temp.work13(4,2)=3509 AND pg_temp.work13(4,3)=0;
 ASSERT pg_temp.pay13(4,'day',mon)=15000;
 -- 6. A retainer that has ended is not brought back by a job left over from it. 7. A changed retainer is paid once.
 PERFORM pg_temp.work13(6,2),pg_temp.work13(6,3),pg_temp.work13(7,2),pg_temp.work13(7,3);
 PERFORM pg_temp.denied($q$SELECT pg_temp.see13(6,'week',pg_temp.m13())$q$,'DRIVER_PAY_AGGREGATE_RETAINER_ENDED');
 ASSERT pg_temp.pay13(7,'week',mon)=60000;
 -- 8. The overnight job from before the change lands on the first day of the new rate. That day is paid once, at the new rate.
 PERFORM pg_temp.work13(8,2),pg_temp.work13(8,3);
 ASSERT pg_temp.pay13(8,'day',mon)=15000;
 -- 9. Hourly pay, then a guarantee.
 ASSERT pg_temp.work13(9,2,'{"approved_hours":"2"}')=2000 AND pg_temp.work13(9,3)=5000;
 ASSERT pg_temp.pay13(9,'day',mon)=8000;
 -- Everything approved stays payable or counted, and the money adds up once.
 ASSERT NOT EXISTS(SELECT 1 FROM generate_series(1,9) d,public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d13(d)) x WHERE x->>'eligibility' NOT IN ('payable','approved_aggregate_source'));
END $$;
RESET ROLE;
-- 5. A guarantee cannot add up two currencies, or VAT-inclusive pay with another VAT basis. Plain day pay does not need to.
DO $$ DECLARE a uuid; b uuid; mon date:=pg_temp.m13(); BEGIN
 SELECT id INTO a FROM driver_pay.agreement_versions WHERE driver_profile_id=pg_temp.d13(2) AND version_no=1;
 SELECT id INTO b FROM driver_pay.agreement_versions WHERE driver_profile_id=pg_temp.d13(2) AND version_no=2;
 ASSERT driver_pay.period_agreement(pg_temp.o9(),ARRAY[a,b],'day',mon)=b AND driver_pay.period_agreement(pg_temp.o9(),ARRAY[b,a],'day',mon)=b,'order must not matter';
 SET LOCAL session_replication_role=replica;
 UPDATE driver_pay.agreement_versions SET currency='EUR' WHERE id=a;
 PERFORM pg_temp.denied(format('SELECT driver_pay.period_agreement(pg_temp.o9(),ARRAY[%L,%L]::uuid[],''day'',pg_temp.m13())',a,b),'DRIVER_PAY_AGGREGATE_MIXED_MONEY');
 UPDATE driver_pay.agreement_versions SET currency='GBP',vat_mode='inclusive',vat_rate=20 WHERE id=a;
 PERFORM pg_temp.denied(format('SELECT driver_pay.period_agreement(pg_temp.o9(),ARRAY[%L,%L]::uuid[],''day'',pg_temp.m13())',a,b),'DRIVER_PAY_AGGREGATE_MIXED_MONEY');
 UPDATE driver_pay.agreement_versions SET vat_mode='none',vat_rate=0 WHERE id=a;
 SELECT id INTO a FROM driver_pay.agreement_versions WHERE driver_profile_id=pg_temp.d13(1) AND version_no=1;
 SELECT id INTO b FROM driver_pay.agreement_versions WHERE driver_profile_id=pg_temp.d13(1) AND version_no=2;
 UPDATE driver_pay.agreement_versions SET currency='EUR' WHERE id=a;
 ASSERT driver_pay.period_agreement(pg_temp.o9(),ARRAY[a,b],'day',mon)=b;
 UPDATE driver_pay.agreement_versions SET currency='GBP' WHERE id=a;
 -- Both agreements are older than the day: the later one was in force.
 ASSERT driver_pay.period_agreement(pg_temp.o9(),ARRAY[a,b],'day',mon+3)=b;
 -- The day before the change, whatever else is planned: the earlier one was in force.
 ASSERT driver_pay.period_agreement(pg_temp.o9(),ARRAY[a,b],'day',mon-1)=a;
 SET LOCAL session_replication_role=origin;
END $$;
-- The week can be settled: no exception for the mixed day, and the total is each amount once.
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 SELECT pg_temp.o9(),pg_temp.d13(n),pg_temp.m13(),'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM generate_series(1,9) n;
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
 SELECT pg_temp.o9(),pg_temp.d13(n),'GBP',2,0,pg_temp.m13(),'Synthetic opening','Test',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1' FROM generate_series(1,9) n;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE c record; m jsonb; d jsonb; BEGIN
 FOR c IN SELECT * FROM (VALUES(1,15000),(2,15000),(3,16010),(4,18509),(7,60000),(8,15000),(9,15000)) t(n,total) LOOP
  m:=public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d13(c.n),'weekly',pg_temp.m13());
  ASSERT m->'exceptions'='[]'::jsonb AND (m->'totals'->0->>'gross_minor')::numeric=c.total,c.n||' '||m::text;
  d:=public.driver_pay_prepare_settlement_draft(pg_temp.o9(),pg_temp.d13(c.n),'weekly',pg_temp.m13(),m->>'fingerprint','Synthetic draft',gen_random_uuid());
  PERFORM public.driver_pay_approve_settlement(pg_temp.o9(),(d->>'id')::uuid,public.driver_pay_review_settlement_lock(pg_temp.o9(),(d->>'id')::uuid)->>'fingerprint',false,'Approved synthetic statement',gen_random_uuid());
 END LOOP;
 -- The ended retainer still asks for a person.
 m:=public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d13(6),'weekly',pg_temp.m13());
 ASSERT m->'exceptions' @> '[{"exception":"aggregate_entitlement_review_required"}]',m::text;
END $$;
RESET ROLE;
-- Correcting the older job recalculates the day on the agreement that paid it: 4 hours, not 2, moves 20.00 out of the top-up.
CREATE TEMP TABLE line13 AS SELECT l.id FROM driver_pay.locked_settlement_lines l JOIN driver_pay.earning_events e ON e.id=l.source_id JOIN driver_pay.evidence_approvals a ON a.id=e.approval_id
 JOIN driver_pay.work_records w ON w.id=a.work_record_id JOIN driver_pay.job_segments s ON s.id=w.segment_id WHERE s.job_id=pg_temp.job13(9,2);
GRANT SELECT ON line13 TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE r jsonb; BEGIN
 r:=public.driver_pay_propose_earning_correction(pg_temp.o9(),(SELECT id FROM line13),'{"approved_hours":"4"}','d0130000-0000-0000-0000-00000000e601','Verified time sheet',gen_random_uuid())->'preview';
 ASSERT r->'corrected'->>'gross_minor'='4000' AND r->'linked'->'original'->>'gross_minor'='8000' AND r->'linked'->'corrected'->>'gross_minor'='6000' AND r->>'combined_minor'='0',r::text;
 PERFORM pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
 PERFORM public.driver_pay_approve_partial_correction(pg_temp.o9(),(SELECT id FROM line13),r->'corrected'->>'net_minor',r->'corrected'->>'vat_minor','linked:'||(r->>'fingerprint'),'d0130000-0000-0000-0000-00000000e601','Independent time sheet check','Verified correction',gen_random_uuid());
 ASSERT (SELECT sum((x->>'due_minor')::numeric) FROM public.driver_pay_list_locked_settlements(pg_temp.o9(),pg_temp.d13(9)) x)=15000;
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(pg_temp.o9(),pg_temp.d13(9)) x WHERE (x->>'has_hold')::boolean);
END $$;
SELECT pg_temp.as_user('d0130000-0000-0000-0000-0000000000e1');
SELECT pg_temp.denied($q$SELECT pg_temp.see13(1,'day',pg_temp.m13())$q$,'DRIVER_PAY_ADMIN_ONLY');
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT has_function_privilege('authenticated','driver_pay.period_agreement(uuid,uuid[],text,date)','EXECUTE');
 -- What the rollback's guard looks for.
 ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind IN ('day','retainer') AND e.source_manifest ? 'agreement_versions');
END $$;
\echo PASS: DRIVER PAY TWO AGREEMENTS IN ONE DAY OR PERIOD

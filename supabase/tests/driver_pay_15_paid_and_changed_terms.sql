-- Jobs already paid outside Axentra, together with batches 13 and 14: a mark next to a day rate, a daily
-- guarantee and a retainer, and a marked job that is reopened. Invoked only from the disposable, rolled-back
-- earnings suite, after 13 and 14, whose helpers it uses with its own drivers.
RESET ROLE;
CREATE FUNCTION pg_temp.u15(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0150000-0000-0000-0000-0000000000e'||n)::uuid$$;
CREATE FUNCTION pg_temp.d15(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0150000-0000-0000-0000-0000000000d'||n)::uuid$$;
CREATE FUNCTION pg_temp.job15(n integer,k integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0150000-0000-0000-0000-00000000'||lpad(n::text,2,'0')||lpad(k::text,2,'0'))::uuid$$;
INSERT INTO auth.users(id,email) SELECT pg_temp.u15(n),'15-'||n||'@example.test' FROM generate_series(1,6) n;
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) SELECT pg_temp.u15(n),pg_temp.o9(),'driver','active','15-'||n||'@example.test' FROM generate_series(1,6) n
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) SELECT pg_temp.d15(n),pg_temp.u15(n),pg_temp.o9(),'Paid And Changed '||n FROM generate_series(1,6) n;
-- Jobs 1 and 2 on the Monday of the last closed week: job 1 under the old terms, job 2 under the new ones.
SELECT pg_temp.done9(pg_temp.job15(n,k),current_date-pg_temp.m13()) FROM generate_series(1,6) n,generate_series(1,2) k;
UPDATE public.jobs SET driver_id=pg_temp.d15(n) FROM generate_series(1,6) n,generate_series(1,2) k WHERE id=pg_temp.job15(n,k);
-- Drivers 1, 3 and 4: job 1 has no delivery signatures, so its pay cannot be worked out.
SET LOCAL session_replication_role=replica;
UPDATE public.inspections SET driver_signature_url=NULL,customer_signature_url=NULL WHERE job_id IN (pg_temp.job15(1,1),pg_temp.job15(3,1),pg_temp.job15(4,1)) AND type='delivery';
DELETE FROM driver_pay.finance_closes WHERE org_id=pg_temp.o9();
RESET session_replication_role;
CREATE FUNCTION pg_temp.act15(n integer,p_from date,p_components jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d15(n),p_from::timestamp AT TIME ZONE 'Europe/London','Signed 15','GBP',2::smallint,'none',0,'weekly',
  jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
   'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true),'components',p_components),'Test 15',gen_random_uuid()) $$;
CREATE FUNCTION pg_temp.plan15(n integer,k integer) RETURNS void LANGUAGE plpgsql AS $$ DECLARE r jsonb; BEGIN
 FOR r IN SELECT * FROM public.driver_pay_plan_completed_jobs(pg_temp.o9(),pg_temp.d15(n),ARRAY[pg_temp.job15(n,k)],'Pay',gen_random_uuid()) LOOP ASSERT r->>'issue' IS NULL,r::text; END LOOP; END $$;
CREATE FUNCTION pg_temp.seg15(n integer,k integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$SELECT s.id FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.current_run_id=s.run_id WHERE s.job_id=pg_temp.job15(n,k)$$;
CREATE FUNCTION pg_temp.item15(n integer,k integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('segment',x->>'segment','fingerprint',x->>'fingerprint','amount',x->'amount') FROM public.driver_pay_standard_review(pg_temp.o9(),pg_temp.d15(n),ARRAY[pg_temp.seg15(n,k)]) x WHERE x->>'issue' IS NULL $$;
CREATE FUNCTION pg_temp.approve15(n integer,k integer) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM pg_temp.approve(public.driver_pay_record_segment_work(pg_temp.o9(),(x->>'id')::uuid,public.driver_pay_review_segment_evidence(pg_temp.o9(),(x->>'id')::uuid)->>'fingerprint','{}','Checked 15','Handover verified',gen_random_uuid()))
 FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job15(n,k)) x WHERE x->>'id'=pg_temp.seg15(n,k)::text; END $$;
CREATE FUNCTION pg_temp.mark15(n integer,p_item jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_mark_paid_outside(pg_temp.o9(),pg_temp.d15(n),jsonb_build_array(p_item),current_date,'cash','Paid in cash',gen_random_uuid())$$;
CREATE FUNCTION pg_temp.listed15(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_agg(x ORDER BY x->>'id') FROM public.driver_pay_list_paid_outside(pg_temp.o9()) x WHERE x->>'driver_profile_id'=pg_temp.d15(n)::text$$;
CREATE FUNCTION pg_temp.day15(n integer,p_kind text DEFAULT 'day') RETURNS numeric LANGUAGE sql AS $$
 SELECT (public.driver_pay_approve_aggregate(pg_temp.o9(),pg_temp.d15(n),p_kind,pg_temp.m13(),public.driver_pay_review_aggregate(pg_temp.o9(),pg_temp.d15(n),p_kind,pg_temp.m13())->>'fingerprint',CASE WHEN p_kind='day' THEN '1' END,'Checked 15','Period verified',gen_random_uuid())->>'gross_minor')::numeric $$;
CREATE FUNCTION pg_temp.draft15(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d15(n),'weekly',pg_temp.m13())$$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '15$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 SELECT pg_temp.o9(),pg_temp.d15(n),pg_temp.m13(),'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM generate_series(1,6) n;
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
 SELECT pg_temp.o9(),pg_temp.d15(n),'GBP',2,0,pg_temp.m13(),'Synthetic opening 15','Test',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1' FROM generate_series(1,6) n;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');

DO $$ DECLARE mon date:=pg_temp.m13(); c record; d jsonb; BEGIN
 FOR c IN SELECT * FROM (VALUES (1,pg_temp.c13('per_day day 150')),(2,pg_temp.c13('per_job job 50','daily_guarantee day 150')),(3,pg_temp.c13('per_job job 50','daily_guarantee day 150')),
   (4,pg_temp.c13('retainer week 600')),(5,pg_temp.c13('per_job job 50'))) t(n,new) LOOP
  PERFORM pg_temp.act15(c.n,mon-14,pg_temp.c13('per_mile mile 0.35'));
  PERFORM pg_temp.plan15(c.n,1);
  PERFORM pg_temp.act15(c.n,mon,c.new);
  PERFORM pg_temp.plan15(c.n,2);
  PERFORM pg_temp.approve15(c.n,2);
 END LOOP;
 -- 1. A day rate does not depend on what each job earned, so an unpriced job already paid does not hold it up.
 PERFORM pg_temp.denied($q$SELECT pg_temp.day15(1)$q$,'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
 PERFORM pg_temp.mark15(1,jsonb_build_object('segment',pg_temp.seg15(1,1)));
 ASSERT pg_temp.day15(1)=15000;
 d:=pg_temp.draft15(1); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='15000',d::text;
 -- 2. A guarantee counts what was already paid (35.09), and the settlement leaves it out: 50.00 and a 64.91 top-up.
 PERFORM pg_temp.mark15(2,pg_temp.item15(2,1));
 ASSERT pg_temp.day15(2)=6491;
 d:=pg_temp.draft15(2); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='11491',d::text;
 ASSERT pg_temp.listed15(2)->0->'amount'->>'gross_minor'='3509','35.09 and 114.91 make the 150.00 guarantee';
 -- 3. With no amount recorded the top-up is unknown. It is refused, never worked out as if nothing had been paid.
 PERFORM pg_temp.mark15(3,jsonb_build_object('segment',pg_temp.seg15(3,1)));
 PERFORM pg_temp.denied($q$SELECT pg_temp.day15(3)$q$,'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
 ASSERT pg_temp.draft15(3)->'exceptions'<>'[]'::jsonb,'and the week waits for a person';
 -- 4. A retainer is one amount for the week.
 PERFORM pg_temp.mark15(4,jsonb_build_object('segment',pg_temp.seg15(4,1)));
 ASSERT pg_temp.day15(4,'week')=60000;
 d:=pg_temp.draft15(4); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='60000',d::text;
 -- 5. Paid in cash. 6. Paid in a settlement. Then each is reopened and driven again.
 PERFORM pg_temp.mark15(5,pg_temp.item15(5,1));
 d:=pg_temp.draft15(5); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='5000',d::text;
 PERFORM pg_temp.act15(6,mon-14,pg_temp.c13('per_job job 40'));
 PERFORM pg_temp.plan15(6,1),pg_temp.plan15(6,2);
 PERFORM pg_temp.approve15(6,1),pg_temp.approve15(6,2);
 d:=public.driver_pay_prepare_settlement_draft(pg_temp.o9(),pg_temp.d15(6),'weekly',mon,pg_temp.draft15(6)->>'fingerprint','Draft 15',gen_random_uuid());
 d:=public.driver_pay_approve_settlement(pg_temp.o9(),(d->>'id')::uuid,public.driver_pay_review_settlement_lock(pg_temp.o9(),(d->>'id')::uuid)->>'fingerprint',false,'Settle 15',gen_random_uuid());
 ASSERT d->>'gross_minor'='8000',d::text;
END $$;
SELECT public.reopen_job(pg_temp.job15(n,1),'Reopened after payment') FROM generate_series(5,6) n;
RESET ROLE;
CREATE FUNCTION pg_temp.redo15(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$ DECLARE j public.jobs; p uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); n integer:=current_date-pg_temp.m13()-1; BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_id;
 INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
 VALUES(p,p_id,j.org_id,j.current_run_id,'pickup',pg_temp.day9(n,'09:00'),30000,'s/pd','s/pc'),(d,p_id,j.org_id,j.current_run_id,'delivery',pg_temp.day9(n,'12:00'),30100,'s/dd','s/dc');
 INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES(p_id,j.org_id,j.current_run_id,p,'pickup_front','s/p.jpg'),(p_id,j.org_id,j.current_run_id,d,'delivery_front','s/d.jpg');
 UPDATE public.jobs SET status='completed' WHERE id=p_id;
END $$;
SELECT pg_temp.redo15(pg_temp.job15(n,1)) FROM generate_series(5,6) n;
SET LOCAL ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
 PERFORM pg_temp.plan15(5,1),pg_temp.plan15(6,1);
 PERFORM pg_temp.approve15(5,1),pg_temp.approve15(6,1);
 -- Before batch 15 both would have been paid a second time, with no warning.
 ASSERT pg_temp.draft15(5)->'totals'->0->>'gross_minor'='10000' AND pg_temp.draft15(5)->'exceptions'='[]'::jsonb AND pg_temp.listed15(5) IS NULL;
 ASSERT pg_temp.draft15(6)->'totals'->0->>'gross_minor'='4000' AND pg_temp.draft15(6)->'exceptions'='[]'::jsonb;
END $$;
RESET ROLE;
CREATE TEMP TABLE was15 AS SELECT jsonb_object_agg(n,pg_temp.draft15(n)) drafts FROM generate_series(1,4) n;
\ir ../migrations/20261227230000_driver_pay_15_reopened_paid_jobs.sql
\ir ../migrations/20261227230000_driver_pay_15_reopened_paid_jobs.sql
DO $$ BEGIN
 ASSERT (SELECT drafts FROM was15)=(SELECT jsonb_object_agg(n,pg_temp.draft15(n)) FROM generate_series(1,4) n),'other settlements keep their fingerprints';
 ASSERT NOT has_function_privilege('authenticated','driver_pay.payable_state(driver_pay.earning_events)','EXECUTE') AND NOT has_function_privilege('anon','public.driver_pay_list_paid_outside(uuid)','EXECUTE');
END $$;
CREATE TEMP TABLE line15 AS SELECT l.id,l.settlement_id FROM driver_pay.locked_settlement_lines l JOIN driver_pay.earning_events e ON e.id=l.source_id JOIN driver_pay.evidence_approvals a ON a.id=e.approval_id
 JOIN driver_pay.job_segments s ON s.id=a.segment_id WHERE s.job_id=pg_temp.job15(6,1);
GRANT SELECT ON line15 TO PUBLIC;
SET LOCAL ROLE authenticated;
DO $$ DECLARE d jsonb; n integer; r jsonb; BEGIN
 FOR n IN 5..6 LOOP
  d:=pg_temp.draft15(n);
  ASSERT jsonb_array_length(d->'exceptions')=1 AND d->'exceptions'->0->>'eligibility'=CASE n WHEN 5 THEN 'held:DRIVER_PAY_PAID_BEFORE_REOPEN' ELSE 'held:DRIVER_PAY_SETTLED_BEFORE_REOPEN' END,d::text;
  ASSERT coalesce(d->'totals'->0->>'gross_minor','0')=CASE n WHEN 5 THEN '5000' ELSE '0' END,'the second payment is held: '||d::text;
  ASSERT (SELECT count(*) FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d15(n)) x WHERE x->>'eligibility' ~ '^held:DRIVER_PAY_(PAID|SETTLED)_BEFORE_REOPEN$')=1;
 END LOOP;
 ASSERT jsonb_array_length(pg_temp.listed15(5))=1 AND (pg_temp.listed15(5)->0->>'reopened')::boolean AND pg_temp.listed15(5)->0->'amount'->>'gross_minor'='3509','still listed, with what was paid: '||pg_temp.listed15(5)::text;
 -- The payment covered the job as it was driven again.
 BEGIN
  PERFORM pg_temp.mark15(5,jsonb_build_object('segment',pg_temp.seg15(5,1)));
  d:=pg_temp.draft15(5); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='5000',d::text;
  ASSERT jsonb_array_length(pg_temp.listed15(5))=1 AND NOT (pg_temp.listed15(5)->0->>'reopened')::boolean,'one job, one row';
  RAISE EXCEPTION 'put back';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'put back' THEN RAISE; END IF; END;
 -- Or it did not, and the new run is owed.
 PERFORM public.driver_pay_undo_paid_outside(pg_temp.o9(),(pg_temp.listed15(5)->0->>'id')::uuid,'Cash was returned',gen_random_uuid());
 d:=pg_temp.draft15(5); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='10000' AND pg_temp.listed15(5) IS NULL,d::text;
 -- A settled job can't be cleared by calling it paid outside: that would report one payment twice and leave the old settlement on hold.
 PERFORM pg_temp.denied($q$SELECT pg_temp.mark15(6,jsonb_build_object('segment',pg_temp.seg15(6,1)))$q$,'DRIVER_PAY_SETTLED_BEFORE_REOPEN');
 -- A settled job is released by reversing its old line. The driver is then owed it once.
 PERFORM public.driver_pay_approve_correction(pg_temp.o9(),(SELECT id FROM line15),public.driver_pay_review_correction(pg_temp.o9(),(SELECT id FROM line15))->>'fingerprint','Job was reopened','Reverse the first run',gen_random_uuid());
 d:=pg_temp.draft15(6); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='4000',d::text;
 ASSERT (SELECT sum((x->>'due_minor')::numeric) FROM public.driver_pay_list_locked_settlements(pg_temp.o9(),pg_temp.d15(6)) x)=4000,'one 40.00 job left in the old settlement';
END $$;
-- Settled by mistake: driver 6 had been paid for job 2 in cash. The line is reversed, then the cash is recorded.
CREATE FUNCTION pg_temp.cost15() RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_job_costs(ARRAY[pg_temp.job15(6,2)]) x$$;
DO $$ DECLARE v_line uuid; v_was jsonb:=pg_temp.draft15(6); BEGIN
 PERFORM pg_temp.denied($q$SELECT pg_temp.mark15(6,jsonb_build_object('segment',pg_temp.seg15(6,2)))$q$,'DRIVER_PAY_PAID_OUTSIDE_SETTLED');
 SELECT (l->>'id')::uuid INTO STRICT v_line FROM public.driver_pay_list_locked_settlements(pg_temp.o9(),pg_temp.d15(6)) x CROSS JOIN LATERAL jsonb_array_elements(x->'lines') l WHERE l->>'state'<>'corrected';
 PERFORM public.driver_pay_approve_correction(pg_temp.o9(),v_line,public.driver_pay_review_correction(pg_temp.o9(),v_line)->>'fingerprint','Paid in cash','Paid in cash that day',gen_random_uuid());
 ASSERT pg_temp.cost15()->>'remuneration_minor'='0','reversed, and nothing else recorded';
 PERFORM pg_temp.mark15(6,jsonb_build_object('segment',pg_temp.seg15(6,2)));
 ASSERT pg_temp.listed15(6)->0->'amount'->>'gross_minor'='4000' AND pg_temp.cost15()->>'remuneration_minor'='4000',pg_temp.cost15()::text;
 ASSERT pg_temp.draft15(6)->'items'=v_was->'items' AND pg_temp.draft15(6)->'exceptions'='[]'::jsonb,'and it is never offered for payment again';
END $$;
-- Approved, not settled, then reopened. The old pay waits as an exception until the new run is approved, then gives way to it.
SELECT public.reopen_job(pg_temp.job15(5,2),'Photo missing');
DO $$ DECLARE d jsonb:=pg_temp.draft15(5); BEGIN ASSERT d->'exceptions'->0->>'eligibility'='superseded' AND d->'totals'->0->>'gross_minor'='5000',d::text; END $$;
RESET ROLE;
SELECT pg_temp.redo15(pg_temp.job15(5,2));
SET LOCAL ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
 PERFORM pg_temp.plan15(5,2);
 ASSERT pg_temp.draft15(5)->'exceptions'<>'[]'::jsonb,'not approved yet';
 PERFORM pg_temp.approve15(5,2);
 d:=pg_temp.draft15(5); ASSERT d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='10000','each job once: '||d::text;
 PERFORM public.driver_pay_approve_adjustment(pg_temp.o9(),(SELECT (x->>'id')::uuid FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d15(5)) x WHERE x->>'segment_id'=pg_temp.seg15(5,2)::text),'7.00','Bonus 15','Extra stop',gen_random_uuid());
END $$;
SELECT public.reopen_job(pg_temp.job15(5,2),'Photo missing again');
RESET ROLE;
SELECT pg_temp.redo15(pg_temp.job15(5,2));
SET LOCAL ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
 PERFORM pg_temp.plan15(5,2);
 PERFORM pg_temp.approve15(5,2);
 d:=pg_temp.draft15(5); ASSERT jsonb_array_length(d->'exceptions')=1 AND d->'exceptions'->0->>'event_kind'='adjustment','a bonus on the old run is never dropped quietly: '||d::text;
END $$;
RESET ROLE;
\echo PASS: DRIVER PAY ALREADY-PAID JOBS WITH CHANGED TERMS, AND REOPENED JOBS

-- Batch 17: a delivery that lost its signatures can be confirmed by other proof, then approved for pay.
-- Invoked only from the disposable, rolled-back earnings suite, after 16, with its own driver in one closed week.
RESET ROLE;
CREATE FUNCTION pg_temp.d17() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0170000-0000-0000-0000-00000000dd17'::uuid$$;
CREATE FUNCTION pg_temp.job17(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0170000-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
CREATE FUNCTION pg_temp.seg17(n integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$SELECT id FROM driver_pay.job_segments WHERE job_id=pg_temp.job17(n) ORDER BY segment_no LIMIT 1$$;
CREATE FUNCTION pg_temp.see17(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_standard_review(pg_temp.o9(),pg_temp.d17(),ARRAY[pg_temp.seg17(n)]) x$$;
CREATE FUNCTION pg_temp.draft17() RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d17(),'weekly',pg_temp.week12(3))$$;
CREATE FUNCTION pg_temp.held17(n integer) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.draft17()->'exceptions') x WHERE x->>'source_id'=pg_temp.job17(n)::text)$$;
CREATE FUNCTION pg_temp.legs17(n integer) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$SELECT to_jsonb(i) FROM public.inspections i WHERE i.job_id=pg_temp.job17(n) AND i.type='delivery'$$;
CREATE FUNCTION pg_temp.defs17() RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_object_agg(f,pg_get_functiondef(f::regprocedure)) FROM unnest(ARRAY['driver_pay.evidence_candidate(uuid,uuid)',
 'public.driver_pay_standard_review(uuid,uuid,uuid[])','driver_pay.check_delivery_signatures()']) f$$;
INSERT INTO auth.users(id,email) VALUES('d0170000-0000-0000-0000-0000000000d1','17-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('d0170000-0000-0000-0000-0000000000d1',pg_temp.o9(),'driver','active','17-driver@example.test')
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(pg_temp.d17(),'d0170000-0000-0000-0000-0000000000d1',pg_temp.o9(),'Lost Signatures');
-- Job 1 lost both signatures, 2 is signed, 3 lost the customer's, 4 is split, 5 also has no delivery photo. Job 7 is paid by the day.
SELECT pg_temp.done9(pg_temp.job17(n),current_date-CASE WHEN n=7 THEN pg_temp.week12(5) ELSE pg_temp.week12(3) END-1) FROM unnest(ARRAY[1,2,3,4,5,7]) n;
UPDATE public.jobs SET driver_id=pg_temp.d17() WHERE id IN (SELECT pg_temp.job17(n) FROM unnest(ARRAY[1,2,3,4,5,7]) n);
SET LOCAL session_replication_role=replica;
UPDATE public.inspections SET customer_signature_url=NULL,driver_signature_url=CASE WHEN job_id=pg_temp.job17(3) THEN driver_signature_url END WHERE type='delivery' AND job_id IN (pg_temp.job17(1),pg_temp.job17(3),pg_temp.job17(4),pg_temp.job17(5),pg_temp.job17(7));
DELETE FROM public.photos WHERE job_id=pg_temp.job17(5) AND type='delivery_front';
RESET session_replication_role;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ DECLARE n integer; terms jsonb:=jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
  'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true)); BEGIN
 PERFORM public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d17(),(pg_temp.week12(6)::timestamp AT TIME ZONE 'Europe/London'),'Signed 17','GBP',2::smallint,'none',0,'weekly',
  terms||jsonb_build_object('components',jsonb_build_array(jsonb_build_object('kind','per_day','unit','day','rate','100'))),'Test 17',gen_random_uuid());
 PERFORM public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d17(),(pg_temp.week12(4)::timestamp AT TIME ZONE 'Europe/London'),'Signed 17','GBP',2::smallint,'none',0,'weekly',
  terms||jsonb_build_object('components',jsonb_build_array(jsonb_build_object('kind','per_job','unit','job','rate','50'))),'Test 17',gen_random_uuid());
 FOREACH n IN ARRAY ARRAY[1,2,3,4,5,7] LOOP PERFORM public.driver_pay_plan_job_segments(pg_temp.o9(),pg_temp.job17(n),(SELECT current_run_id FROM public.jobs WHERE id=pg_temp.job17(n)),'Backdated pay',gen_random_uuid(),NULL); END LOOP;
 PERFORM public.driver_pay_set_pilot_cutoff(pg_temp.o9(),pg_temp.d17(),pg_temp.week12(3),'Ref','Reason',gen_random_uuid());
END $$;
RESET ROLE;
INSERT INTO driver_pay.job_segments SELECT (jsonb_populate_record(s,jsonb_build_object('id',gen_random_uuid(),'segment_no',2,'request_id',gen_random_uuid()))).* FROM driver_pay.job_segments s WHERE s.job_id=pg_temp.job17(4);

-- Signed work keeps its evidence and fingerprint. The migration can run twice, and its rollback restores every function.
CREATE TEMP TABLE before17 AS SELECT pg_temp.defs17() defs,driver_pay.evidence_candidate(pg_temp.o9(),pg_temp.seg17(2)) signed;
\ir ../migrations/20261228090000_driver_pay_17_unsigned_deliveries.sql
CREATE TEMP TABLE after17 AS SELECT pg_temp.defs17() defs;
\ir ../migrations/20261228090000_driver_pay_17_unsigned_deliveries.sql
DO $$ BEGIN ASSERT (SELECT defs=pg_temp.defs17() FROM after17),'a second run changes nothing'; END $$;
\ir ../rollback/20261228090000_driver_pay_17_unsigned_deliveries.down.sql
DO $$ BEGIN ASSERT (SELECT defs=pg_temp.defs17() FROM before17) AND to_regclass('driver_pay.unsigned_deliveries') IS NULL,'rollback restores every function'; END $$;
\ir ../migrations/20261228090000_driver_pay_17_unsigned_deliveries.sql
DO $$ BEGIN
 ASSERT (SELECT signed=driver_pay.evidence_candidate(pg_temp.o9(),pg_temp.seg17(2)) FROM before17),'signed evidence changed';
 ASSERT NOT has_function_privilege('anon','public.driver_pay_record_unsigned_delivery(uuid,uuid,text,text,uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','driver_pay.unsigned_delivery(uuid)','EXECUTE');
 ASSERT NOT has_table_privilege('authenticated','driver_pay.unsigned_deliveries','SELECT') AND NOT has_table_privilege('service_role','driver_pay.unsigned_deliveries','INSERT');
END $$;
CREATE FUNCTION pg_temp.prove17(n integer,p_proof text DEFAULT 'message',p_reason text DEFAULT 'Customer emailed on the day',p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_record_unsigned_delivery(pg_temp.o9(),pg_temp.seg17(n),p_proof,p_reason,p_req) $$;
CREATE FUNCTION pg_temp.approve17(p jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_standard(pg_temp.o9(),pg_temp.d17(),jsonb_build_array(jsonb_build_object('segment',p->>'segment','fingerprint',p->>'fingerprint','amount',p->'amount')),'Checked 17',gen_random_uuid()) $$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '17$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
SET LOCAL ROLE authenticated;

-- Who may do this, and what is refused.
SELECT pg_temp.as_user('d0170000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT pg_temp.prove17(1)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT pg_temp.prove17(1)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.prove17(1,''guess'')','DRIVER_PAY_UNSIGNED_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.prove17(1,''message'','' ok '')','DRIVER_PAY_UNSIGNED_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.prove17(2)','DRIVER_PAY_UNSIGNED_CHANGED');
SELECT pg_temp.denied('SELECT pg_temp.prove17(4)','DRIVER_PAY_UNSIGNED_NOT_FOUND');
SELECT pg_temp.denied('SELECT pg_temp.prove17(1,NULL,''Nothing to undo'')','DRIVER_PAY_UNSIGNED_CHANGED');
DO $$ DECLARE req uuid:=gen_random_uuid(); was jsonb; first jsonb; seen jsonb; again jsonb; work jsonb; total numeric; BEGIN
 -- Until it is confirmed, the delivery blocks both the approval and the settlement.
 ASSERT pg_temp.see17(1)->>'issue'='DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED' AND pg_temp.see17(3)->>'issue'='DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED' AND pg_temp.held17(1);
 was:=pg_temp.legs17(1);
 first:=pg_temp.prove17(1,p_req=>req);
 ASSERT first->>'action'='confirmed' AND first=pg_temp.prove17(1,p_req=>req),'a retry saves once';
 PERFORM pg_temp.denied(format('SELECT pg_temp.prove17(1,''paper'',''Something else'',%L)',req),'DRIVER_PAY_REQUEST_CONFLICT');
 PERFORM pg_temp.denied('SELECT pg_temp.prove17(1)','DRIVER_PAY_UNSIGNED_CHANGED');
 ASSERT pg_temp.legs17(1)=was,'the inspection itself was changed';
 -- The approver sees the proof, and nothing is paid until they approve.
 seen:=pg_temp.see17(1);
 ASSERT seen->>'issue' IS NULL AND seen#>>'{amount,gross_minor}'='5000' AND seen#>>'{unsigned_delivery,proof}'='message' AND seen#>>'{unsigned_delivery,reason}'='Customer emailed on the day';
 ASSERT pg_temp.see17(2)->'unsigned_delivery'='null'::jsonb AND pg_temp.see17(3)->>'issue' IS NOT NULL,'it reached another job';
 ASSERT pg_temp.held17(1),'confirming alone settles nothing';
 -- Taken back, the job is blocked again. Confirmed again, an approval of the earlier proof no longer fits.
 PERFORM pg_temp.prove17(1,NULL,'Wrong job picked');
 ASSERT pg_temp.see17(1)->>'issue'='DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED';
 PERFORM pg_temp.prove17(1,'paper','Signed sheet in the office file');
 PERFORM pg_temp.denied(format('SELECT pg_temp.approve17(%L)',seen),'DRIVER_PAY_BATCH_CHANGED');
 again:=pg_temp.see17(1);
 PERFORM pg_temp.approve17(again); PERFORM pg_temp.approve17(pg_temp.see17(2));
 ASSERT NOT pg_temp.held17(1);
 SELECT sum((x->>'gross_minor')::numeric) INTO total FROM jsonb_array_elements(pg_temp.draft17()->'items') x;
 ASSERT total=10000,'both approved jobs settle: '||coalesce(total::text,'nothing');
 -- Once pay rests on the proof it stays.
 PERFORM pg_temp.denied('SELECT pg_temp.prove17(1,NULL,''Too late now'')','DRIVER_PAY_UNSIGNED_IN_USE');
 -- One missing signature is enough to need this, and every other check still applies.
 PERFORM pg_temp.prove17(3); ASSERT pg_temp.see17(3)#>>'{amount,gross_minor}'='5000';
 -- Pay recorded but not approved is held if the proof is taken back, until it is reviewed again on new proof.
 work:=public.driver_pay_record_segment_work(pg_temp.o9(),pg_temp.seg17(3),pg_temp.see17(3)->>'fingerprint','{}','Ref 17','Checked 17',gen_random_uuid());
 PERFORM pg_temp.prove17(3,NULL,'Message was for another job');
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_approve_segment_evidence(pg_temp.o9(),%L,%L,''Approve 17'',gen_random_uuid())',work->>'id',work->>'evidence_fingerprint'),'DRIVER_PAY');
 PERFORM pg_temp.prove17(3,'other','Customer confirmed by phone');
 work:=public.driver_pay_record_segment_work(pg_temp.o9(),pg_temp.seg17(3),public.driver_pay_review_segment_evidence(pg_temp.o9(),pg_temp.seg17(3))->>'fingerprint','{}','Ref 17','Checked again 17',gen_random_uuid());
 PERFORM public.driver_pay_approve_segment_evidence(pg_temp.o9(),(work->>'id')::uuid,work->>'evidence_fingerprint','Approve 17',gen_random_uuid()); ASSERT NOT pg_temp.held17(3);
 PERFORM pg_temp.prove17(5); ASSERT pg_temp.see17(5)->>'issue'='DRIVER_PAY_INSPECTION_PHOTOS_REQUIRED';
 -- Terms that need their own review still show the proof, so it can be taken back.
 ASSERT pg_temp.see17(7)->>'issue'='DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED'; PERFORM pg_temp.prove17(7);
 ASSERT pg_temp.see17(7)->>'issue'='Review additional pay terms individually.' AND pg_temp.see17(7)#>>'{unsigned_delivery,proof}'='message';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT string_agg(action,',' ORDER BY entry_no) FROM driver_pay.unsigned_deliveries WHERE job_id=pg_temp.job17(1))='confirmed,withdrawn,confirmed';
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE entity_type='unsigned_delivery')=8,'every step is on the audit trail';
 ASSERT (SELECT evidence_manifest#>>'{unsigned_delivery,proof}' FROM driver_pay.work_records WHERE segment_id=pg_temp.seg17(1))='paper','the approval keeps the proof';
END $$;
SELECT pg_temp.denied('UPDATE driver_pay.unsigned_deliveries SET reason=''Changed later''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('DELETE FROM public.inspections WHERE job_id=pg_temp.job17(3) AND type=''delivery''','unsigned_deliveries');

-- The server refuses a pickup or delivery sent without both signatures, and saves none of it.
SELECT pg_temp.done9(pg_temp.job17(6),1,'pickup_in_progress',true,false);
UPDATE public.jobs SET driver_id=NULL WHERE id=pg_temp.job17(6);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
CREATE FUNCTION pg_temp.send17(p_type text,p_driver text,p_customer text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.submit_inspection(pg_temp.job17(6),p_type,jsonb_strip_nulls(jsonb_build_object('odometer',30000,'driver_signature_url',p_driver,'customer_signature_url',p_customer)),'[]',gen_random_uuid()) $$;
SELECT pg_temp.denied('SELECT pg_temp.send17(''pickup'',''s/d'',NULL)','signatures did not reach us');
SELECT pg_temp.denied('SELECT pg_temp.send17(''pickup'',NULL,'' '')','signatures did not reach us');
DO $$ BEGIN
 ASSERT (SELECT status='pickup_in_progress' AND NOT has_pickup_inspection FROM public.jobs WHERE id=pg_temp.job17(6)) AND NOT EXISTS(SELECT 1 FROM public.inspections WHERE job_id=pg_temp.job17(6));
 ASSERT pg_temp.send17('pickup','s/d','s/c')->>'toStatus'='pickup_complete';
END $$;
SELECT pg_temp.denied('SELECT pg_temp.send17(''delivery'',''s/d'',NULL)','signatures did not reach us');
SELECT pg_temp.denied('UPDATE public.inspections SET customer_signature_url=NULL WHERE job_id=pg_temp.job17(6)','signatures did not reach us');
RESET ROLE;
\echo PASS: DRIVER PAY 17 DELIVERIES THAT LOST THEIR SIGNATURES

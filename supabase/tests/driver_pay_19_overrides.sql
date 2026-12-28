-- Batch 19: a reopened delivery can be sent again, and an admin's override reaches driver pay.
-- Invoked only from the disposable, rolled-back earnings suite, straight after 18, whose helpers and driver it uses.
RESET ROLE;
CREATE FUNCTION pg_temp.job19(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0190000-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
CREATE FUNCTION pg_temp.seg19(n integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$SELECT id FROM driver_pay.job_segments WHERE job_id=pg_temp.job19(n) ORDER BY segment_no LIMIT 1$$;
CREATE FUNCTION pg_temp.see19(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_standard_review(pg_temp.o9(),pg_temp.d18(),ARRAY[pg_temp.seg19(n)]) x$$;
CREATE FUNCTION pg_temp.leg19(n integer) RETURNS public.inspections LANGUAGE sql SECURITY DEFINER AS $$SELECT i FROM public.inspections i WHERE i.job_id=pg_temp.job19(n) AND i.type='delivery' AND i.archived_at IS NULL$$;
CREATE FUNCTION pg_temp.at19(n integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$SELECT status FROM public.jobs WHERE id=pg_temp.job19(n)$$;
CREATE FUNCTION pg_temp.move19(n integer,p_to text,p_why text DEFAULT 'Signature to add') RETURNS jsonb LANGUAGE sql AS $$SELECT public.super_admin_override_job_status(pg_temp.job19(n),p_to,p_why)$$;
CREATE FUNCTION pg_temp.send19(n integer,p_type text DEFAULT 'delivery',p_session uuid DEFAULT gen_random_uuid(),p_damage jsonb DEFAULT '[]') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.submit_inspection(pg_temp.job19(n),p_type,'{"driver_signature_url":"s/d","customer_signature_url":"s/c","damage_declaration":"none_found"}',p_damage,p_session) $$;
-- 1 and 2 lost their signatures, 3 is signed, 4 lost them and is split, 5 is undone after a failed correction, 6 lost them.
SELECT pg_temp.done9(pg_temp.job19(n),current_date-pg_temp.week12(3)-1) FROM generate_series(1,6) n;
UPDATE public.jobs SET driver_id=pg_temp.d18(),has_pickup_inspection=true,has_delivery_inspection=true WHERE id IN (SELECT pg_temp.job19(n) FROM generate_series(1,6) n);
SET LOCAL session_replication_role=replica;
UPDATE public.inspections SET customer_signature_url=NULL,driver_signature_url=NULL WHERE type='delivery' AND job_id IN (pg_temp.job19(1),pg_temp.job19(2),pg_temp.job19(4),pg_temp.job19(5),pg_temp.job19(6));
UPDATE public.inspections SET created_at=created_at-interval '5 days' WHERE job_id=pg_temp.job19(5);
RESET session_replication_role;
INSERT INTO public.damage_items(inspection_id,org_id,run_id,area) SELECT i.id,i.org_id,i.run_id,'old scratch' FROM public.inspections i WHERE i.job_id=pg_temp.job19(5) AND i.type='delivery';
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '19$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ BEGIN FOR n IN 1..6 LOOP PERFORM public.driver_pay_plan_job_segments(pg_temp.o9(),pg_temp.job19(n),(SELECT current_run_id FROM public.jobs WHERE id=pg_temp.job19(n)),'Backdated pay',gen_random_uuid(),NULL); END LOOP; END $$;
RESET ROLE;
INSERT INTO driver_pay.job_segments SELECT (jsonb_populate_record(s,jsonb_build_object('id',gen_random_uuid(),'segment_no',2,'request_id',gen_random_uuid()))).* FROM driver_pay.job_segments s WHERE s.job_id=pg_temp.job19(4);

-- It can run twice, and its rollback restores every function.
CREATE FUNCTION pg_temp.defs19() RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_object_agg(f,pg_get_functiondef(f::regprocedure)) FROM unnest(ARRAY['driver_pay.evidence_candidate(uuid,uuid)',
 'public.submit_inspection(uuid,text,jsonb,jsonb,uuid)','public.rollback_inspection_submission(uuid,uuid,text)','public.super_admin_override_job_status(uuid,text,text)']) f$$;
-- Earlier batches rebuild one of these functions while testing their own rollback.
\ir ../migrations/20261228230000_driver_pay_19_overrides_carry_through.sql
CREATE TEMP TABLE after19 AS SELECT pg_temp.defs19() defs;
\ir ../migrations/20261228230000_driver_pay_19_overrides_carry_through.sql
DO $$ BEGIN ASSERT (SELECT defs=pg_temp.defs19() FROM after19),'a second run changes nothing'; END $$;
\ir ../rollback/20261228230000_driver_pay_19_overrides_carry_through.down.sql
DO $$ BEGIN ASSERT (SELECT defs<>pg_temp.defs19() FROM after19) AND pg_temp.defs19()::text !~ 'accept_unsigned_close|v_sent_at'; END $$;
\ir ../migrations/20261228230000_driver_pay_19_overrides_carry_through.sql
DO $$ BEGIN
 ASSERT (SELECT defs=pg_temp.defs19() FROM after19);
 ASSERT NOT has_function_privilege('anon','public.complete_job_with_override(uuid,text)','EXECUTE') AND NOT has_function_privilege('authenticated','driver_pay.accept_unsigned_close(uuid,text)','EXECUTE');
END $$;
SET LOCAL ROLE authenticated;

-- 1: reopened, signed, closed. The status moves on, the pay day stays, and the pay can be approved.
DO $$ DECLARE was public.inspections:=pg_temp.leg19(1); now_is public.inspections; sent jsonb; BEGIN
 ASSERT pg_temp.see19(1)->>'issue'='DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED';
 PERFORM pg_temp.move19(1,'delivery_in_progress');
 sent:=pg_temp.send19(1); now_is:=pg_temp.leg19(1);
 ASSERT sent->>'toStatus'='pod_ready' AND pg_temp.at19(1)='pod_ready','the status did not move on';
 ASSERT now_is.id=was.id AND now_is.inspected_at=was.inspected_at AND now_is.driver_signature_url='s/d' AND now_is.customer_signature_url='s/c';
 -- A second send is still refused, and pay waits until an admin has closed the job.
 PERFORM pg_temp.denied('SELECT pg_temp.send19(1)','INSPECTION_ALREADY_SUBMITTED');
 ASSERT pg_temp.see19(1)->>'issue'='DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED';
 PERFORM public.complete_job(pg_temp.job19(1),'Checked');
 ASSERT pg_temp.see19(1)->>'issue' IS NULL AND pg_temp.see19(1)#>>'{amount,gross_minor}'='5000' AND pg_temp.see19(1)->'unsigned_delivery'='null'::jsonb;
END $$;

-- 2: closed by an admin without the signatures. Nobody else can, and a reason is needed.
SELECT pg_temp.move19(2,'pod_ready','Back to review');
SELECT pg_temp.as_user('d0180000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.complete_job_with_override(pg_temp.job19(2),''Customer confirmed'')','ADMIN_OR_SUPER_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.complete_job_with_override(pg_temp.job19(2),''Customer confirmed'')','JOB_NOT_FOUND|ADMIN_OR_SUPER_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT public.complete_job_with_override(pg_temp.job19(2),'' ok '')','REASON_REQUIRED');
DO $$ DECLARE done jsonb; BEGIN
 done:=public.complete_job_with_override(pg_temp.job19(2),'Customer confirmed by phone');
 ASSERT done='{"status":"completed","deliveryConfirmed":true}'::jsonb AND pg_temp.at19(2)='completed';
 ASSERT pg_temp.see19(2)->>'issue' IS NULL AND pg_temp.see19(2)#>>'{unsigned_delivery,reason}'='Customer confirmed by phone';
 ASSERT (pg_temp.leg19(2)).customer_signature_url IS NULL,'the inspection itself was changed';
 ASSERT public.complete_job_with_override(pg_temp.job19(2),'Pressed twice')->>'status'='completed';
END $$;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ BEGIN
 -- 3: signed, so there is nothing to pass on. 4: each leg of a split job has its own documents.
 PERFORM pg_temp.move19(3,'pod_ready'); ASSERT public.complete_job_with_override(pg_temp.job19(3),'Photo missing')->>'deliveryConfirmed'='false';
 ASSERT pg_temp.see19(3)->>'issue' IS NULL AND pg_temp.see19(3)->'unsigned_delivery'='null'::jsonb;
 PERFORM pg_temp.move19(4,'pod_ready'); ASSERT public.complete_job_with_override(pg_temp.job19(4),'Split job closed')->>'deliveryConfirmed'='false';
 -- 6: the super admin's own override to completed does the same, and still needs a review of nothing else.
 PERFORM pg_temp.move19(6,'delivery_in_progress');
 ASSERT pg_temp.move19(6,'completed','Dealer emailed to confirm')->>'deliveryConfirmed'='true';
 ASSERT pg_temp.see19(6)->>'issue' IS NULL AND pg_temp.see19(6)#>>'{unsigned_delivery,reason}'='Dealer emailed to confirm';
END $$;
-- 5: a correction that has to be undone gives the first delivery back, with its damage, and can be sent again.
DO $$ DECLARE was public.inspections:=pg_temp.leg19(5); s uuid:=gen_random_uuid(); BEGIN
 PERFORM pg_temp.move19(5,'delivery_in_progress','Signature again');
 PERFORM pg_temp.send19(5,p_session=>s,p_damage=>'[{"area":"new scratch"}]');
 PERFORM public.rollback_inspection_submission(pg_temp.job19(5),s,'test');
 ASSERT pg_temp.at19(5)='delivery_in_progress' AND (pg_temp.leg19(5)).id=was.id,'the first delivery was archived';
 ASSERT (SELECT string_agg(area,',') FROM public.damage_items WHERE inspection_id=was.id AND archived_at IS NULL)='old scratch';
 ASSERT pg_temp.send19(5,p_session=>s)->>'toStatus'='pod_ready','the phone could not send it again';
END $$;
RESET ROLE;
\echo PASS: DRIVER PAY 19 OVERRIDES CARRY THROUGH

\ir ../migrations/20261218101500_driver_pay_03_operational_gates.sql
-- The old fixture enabled and paused auto driver. Re-enable explicitly.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.auto_cfg(true);
RESET ROLE;
DO $$ DECLARE j uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); v uuid; dr uuid:=pg_temp.auto_driver(); base driver_pay.agreement_versions%ROWTYPE; BEGIN
 INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
 VALUES(j,pg_temp.ledger_org(),dr,r,'assigned',current_date,'CAPTURE','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100,60,true);
 SELECT version_id INTO v FROM fixture_driver WHERE label='automation';
 ASSERT EXISTS(SELECT 1 FROM driver_pay.assignment_captures x WHERE x.job_id=j AND x.agreement_version_id=v AND NOT x.invalidated);
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.job_id=j),'must still allow staff split planning';
 SELECT * INTO base FROM driver_pay.agreement_versions WHERE id=v;
 -- New version now exists, but it was not present at the actual assignment.
 INSERT INTO driver_pay.agreement_versions(agreement_id,org_id,driver_profile_id,version_no,effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
 VALUES(base.agreement_id,base.org_id,dr,2,now(),'New synthetic agreement','GBP',2,'none',0,'weekly',jsonb_set(base.rules,'{components,0,rate}','"200"'),'Synthetic new rate',gen_random_uuid(),base.activated_by);
 ASSERT driver_pay.resolve_agreement_at(base.org_id,dr,now())<>v;
 INSERT INTO fixture_job VALUES('captured',j,NULL,r);
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT public.driver_pay_plan_job_segments(pg_temp.ledger_org(),(SELECT job_id FROM fixture_job WHERE label='captured'),(SELECT run_id FROM fixture_job WHERE label='captured'),'Verified financial plan',gen_random_uuid(),NULL);
RESET ROLE;
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM driver_pay.segment_assignments a JOIN driver_pay.job_segments s ON s.id=a.segment_id WHERE s.job_id=(SELECT job_id FROM fixture_job WHERE label='captured') AND a.agreement_version_id=(SELECT version_id FROM fixture_driver WHERE label='automation'));
 ASSERT NOT has_table_privilege('authenticated','driver_pay.assignment_captures','SELECT');
END $$;
-- Pause, and make sure an unassignment/reassignment cannot leave a stale capture.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.auto_cfg(false);
RESET ROLE;
UPDATE public.jobs SET driver_id=NULL WHERE id=(SELECT job_id FROM fixture_job WHERE label='captured');
UPDATE public.jobs SET driver_id=pg_temp.auto_driver() WHERE id=(SELECT job_id FROM fixture_job WHERE label='captured');
DO $$ BEGIN ASSERT (SELECT invalidated FROM driver_pay.assignment_captures WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='captured') ORDER BY capture_no DESC LIMIT 1); END $$;
-- Daily source without aggregate approval must be a critical draft exception.
SELECT pg_temp.make_driver('pending-day','[{"kind":"per_day","rate":"100","unit":"day"}]','{"mode":"fixed","rate":"20"}');
SELECT pg_temp.make_job('pending-day-work','pending-day',date_trunc('week',now())::date-2);
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT pg_temp.ledger_org(),driver_id,date_trunc('week',now())::date-7,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='pending-day';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.approve(pg_temp.record('pending-day-work'));
DO $$ DECLARE m jsonb; BEGIN
 m:=public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='pending-day'),'weekly',date_trunc('week',now())::date-7);
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'exceptions') x WHERE x->>'exception'='aggregate_entitlement_review_required');
END $$;
SELECT pg_temp.agg('pending-day','day',date_trunc('week',now())::date-2);
DO $$ DECLARE m jsonb; BEGIN
 m:=public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='pending-day'),'weekly',date_trunc('week',now())::date-7);
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'exceptions') x WHERE x->>'exception'='aggregate_entitlement_review_required');
 ASSERT m->'totals'->0->>'gross_minor'='10000';
END $$;
RESET ROLE;
\ir ../migrations/20261218101500_driver_pay_03_operational_gates.sql
DO $$ BEGIN ASSERT (SELECT count(*) FROM driver_pay.assignment_captures WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='captured'))=2; END $$;
\echo PASS: DRIVER PAY BATCH 03 OPERATIONAL ASSIGNMENT CAPTURE AND CRITICAL DRAFT GATES

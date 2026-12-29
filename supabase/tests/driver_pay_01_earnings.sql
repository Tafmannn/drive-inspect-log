-- Part 3 synthetic evidence, posting, deduplication, immutable history.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
 IF current_setting('plpgsql.check_asserts') <> 'on' THEN RAISE EXCEPTION 'ASSERTIONS_DISABLED'; END IF;
END $$;
\ir ../rollback/20261229124000_preserve_corrected_damage.down.sql
-- The rehearsals below replay earlier migrations. Take batches 18 to 11 off first,
-- so an earlier list does not stand beside its dated version. Their own tests put them back.
\ir ../rollback/20261228090000_driver_pay_18_unsigned_deliveries.down.sql
\ir ../rollback/20261227235000_driver_pay_17_part_period_retainers.down.sql
\ir ../rollback/20261227233000_driver_pay_16_unsettled_earnings_any_date.down.sql
\ir ../rollback/20261227230000_driver_pay_15_reopened_paid_jobs.down.sql
\ir ../rollback/20261227220000_driver_pay_14_long_history.down.sql
\ir ../rollback/20261227210000_driver_pay_13_two_agreements_one_day.down.sql
\ir ../rollback/20261227200000_driver_pay_12_large_fleet_reads.down.sql
\ir ../rollback/20261227190000_driver_pay_11_overnight_jobs.down.sql
-- Batch 05a: the module is off unless switched on; switch on inside this rolled-back transaction.
INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value;
CREATE FUNCTION pg_temp.denied(p_sql text,p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN IF SQLERRM !~* p_pattern THEN RAISE EXCEPTION 'expected /%/ got %',p_pattern,SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'unexpected success: %',p_sql;
END $$;
CREATE FUNCTION pg_temp.as_user(uid text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub',uid,true); SELECT set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.denied(text,text),pg_temp.as_user(text) TO PUBLIC;
INSERT INTO public.organisations(id,name) VALUES('d0300000-0000-0000-0000-000000000a01','Synthetic Part 3 A'),('d0300000-0000-0000-0000-000000000b01','Synthetic Part 3 B');
INSERT INTO auth.users(id,email) VALUES
 ('d0300000-0000-0000-0000-0000000000a1','03-admin@example.test'),('d0300000-0000-0000-0000-0000000000b1','03-other@example.test'),
 ('d0300000-0000-0000-0000-0000000000f1','03-super@example.test'),('d0300000-0000-0000-0000-0000000000d1','03-driver@example.test'),
 ('d0300000-0000-0000-0000-0000000000a9','03-suspended@example.test'),('d0300000-0000-0000-0000-0000000000a2','03-checker@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email)
SELECT id,org,role,status,email FROM (VALUES
 ('d0300000-0000-0000-0000-0000000000a1'::uuid,'d0300000-0000-0000-0000-000000000a01'::uuid,'admin','active','03-admin@example.test'),
 ('d0300000-0000-0000-0000-0000000000b1','d0300000-0000-0000-0000-000000000b01','admin','active','03-other@example.test'),
 ('d0300000-0000-0000-0000-0000000000f1','d0300000-0000-0000-0000-000000000a01','super_admin','active','03-super@example.test'),
 ('d0300000-0000-0000-0000-0000000000d1','d0300000-0000-0000-0000-000000000a01','driver','active','03-driver@example.test'),
 ('d0300000-0000-0000-0000-0000000000a9','d0300000-0000-0000-0000-000000000a01','admin','suspended','03-suspended@example.test'),
 -- Batch 05c: independent checker for split legs.
 ('d0300000-0000-0000-0000-0000000000a2','d0300000-0000-0000-0000-000000000a01','admin','active','03-checker@example.test')) t(id,org,role,status,email)
ON CONFLICT(auth_user_id) DO UPDATE SET role=excluded.role,org_id=excluded.org_id,account_status=excluded.account_status;
CREATE TEMP TABLE fixture_driver(label text PRIMARY KEY,driver_id uuid,version_id uuid);
CREATE TEMP TABLE fixture_job(label text PRIMARY KEY,job_id uuid,segment_id uuid,run_id uuid);
CREATE TEMP TABLE fixture_split_docs(label text PRIMARY KEY,pickup_id uuid,delivery_id uuid);
GRANT SELECT ON fixture_driver,fixture_job,fixture_split_docs TO PUBLIC;
-- Historical fixtures are inserted as the trusted disposable DB owner; live
-- APIs still cannot activate backdated agreements or insert ledger rows.
CREATE FUNCTION pg_temp.make_driver(p_label text,p_components jsonb,p_abort jsonb,p_stack text DEFAULT 'single') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE driver uuid:=gen_random_uuid(); agreement uuid:=gen_random_uuid(); version uuid:=gen_random_uuid(); org uuid:='d0300000-0000-0000-0000-000000000a01'; admin uuid:='d0300000-0000-0000-0000-0000000000a1'; rules jsonb; uid uuid;
BEGIN
 IF p_label='mileage' THEN uid:='d0300000-0000-0000-0000-0000000000d1'; ELSE
  uid:=gen_random_uuid();
  INSERT INTO auth.users(id,email) VALUES(uid,'03-'||p_label||'@example.test');
  INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES(uid,org,'driver','active','03-'||p_label||'@example.test')
  ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role='driver',account_status='active';
 END IF;
 INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(driver,uid,org,'Synthetic '||p_label);
 rules:=jsonb_build_object('schema_version',1,'base_stack',p_stack,'rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',p_abort,'expense_policy',jsonb_build_object('allowed_categories',CASE WHEN p_label='settle' THEN jsonb_build_array('Fuel') ELSE jsonb_build_array() END,'receipt_required',true),'components',p_components);
 PERFORM driver_pay.validate_agreement_rules(org,rules);
 INSERT INTO driver_pay.agreements(id,org_id,driver_profile_id,created_by) VALUES(agreement,org,driver,admin);
 INSERT INTO driver_pay.agreement_versions(id,agreement_id,org_id,driver_profile_id,version_no,effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
 VALUES(version,agreement,org,driver,1,now()-interval '60 days','Synthetic historical signed agreement','GBP',2,'none',0,'weekly',rules,'Test fixture',gen_random_uuid(),admin);
 INSERT INTO fixture_driver VALUES(p_label,driver,version);
 RETURN driver;
END $$;
SELECT pg_temp.make_driver('mileage','[{"kind":"per_mile","rate":"0.6","unit":"mile"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_driver('split','[{"kind":"per_mile","rate":"0.8","unit":"mile"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_driver('daily','[{"kind":"per_day","rate":"100","unit":"day"}]','{"mode":"fixed","rate":"20"}');
SELECT pg_temp.make_driver('guarantee','[{"kind":"per_job","rate":"40","unit":"job"},{"kind":"daily_guarantee","rate":"100","unit":"day"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_driver('weekly','[{"kind":"retainer","rate":"300","unit":"week"}]','{"mode":"fixed","rate":"20"}');
CREATE FUNCTION pg_temp.make_job(p_label text,p_driver text,p_date date,p_status text DEFAULT 'delivery_complete',p_evidence boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE job uuid:=gen_random_uuid(); segment uuid:=gen_random_uuid(); run uuid:=gen_random_uuid(); dr record; p uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); org uuid:='d0300000-0000-0000-0000-000000000a01'; admin uuid:='d0300000-0000-0000-0000-0000000000a1';
BEGIN
 SELECT * INTO dr FROM fixture_driver x WHERE x.label=p_driver;
 INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
 VALUES(job,org,dr.driver_id,run,p_status,p_date,'SYNTH','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100.25,65,true);
 INSERT INTO driver_pay.job_segments(id,org_id,job_id,run_id,segment_no,pickup_address,delivery_address,planned_road_miles,route_source,route_reference,created_by)
 VALUES(segment,org,job,run,1,'1 Road, Leeds, LS1 1AA','2 Road, York, YO1 1AA',100.25,'job_validated','Synthetic route',admin);
 INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
 VALUES(segment,org,dr.driver_id,dr.version_id,1,p_date::timestamp AT TIME ZONE 'Europe/London',admin,'Test assignment',gen_random_uuid());
 IF p_evidence THEN
  INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
  VALUES(p,job,org,run,'pickup',(p_date+time '09:00') AT TIME ZONE 'Europe/London',30000,'synthetic/pickup-driver','synthetic/pickup-customer'),(d,job,org,run,'delivery',(p_date+time '12:00') AT TIME ZONE 'Europe/London',30500,'synthetic/delivery-driver','synthetic/delivery-customer');
  INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES(job,org,run,p,'pickup_front','synthetic/pickup.jpg'),(job,org,run,d,'delivery_front','synthetic/delivery.jpg');
 END IF;
 INSERT INTO fixture_job VALUES(p_label,job,segment,run);
 RETURN segment;
END $$;
-- Separate drivers and document pairs on one commercial job.
DO $$ DECLARE
 org uuid:='d0300000-0000-0000-0000-000000000a01'; admin uuid:='d0300000-0000-0000-0000-0000000000a1';
 job uuid:=gen_random_uuid(); run uuid:=gen_random_uuid(); date_work date:=current_date-5;
 seg uuid; p uuid; d uuid; dr record; uid uuid; n integer;
BEGIN
 INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
 VALUES(job,org,(SELECT driver_id FROM fixture_driver WHERE label='mileage'),run,'delivery_complete',date_work-1,'SPLIT','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100,65,true);
 FOR n IN 1..2 LOOP
  SELECT * INTO dr FROM fixture_driver WHERE label=CASE n WHEN 1 THEN 'mileage' ELSE 'split' END;
  SELECT user_id INTO uid FROM public.driver_profiles WHERE id=dr.driver_id;
  seg:=gen_random_uuid(); p:=gen_random_uuid(); d:=gen_random_uuid();
  INSERT INTO driver_pay.job_segments(id,org_id,job_id,run_id,segment_no,pickup_address,delivery_address,planned_road_miles,route_source,route_reference,created_by)
  VALUES(seg,org,job,run,n,CASE n WHEN 1 THEN '1 Road, Leeds, LS1 1AA' ELSE 'Handover, Harrogate' END,CASE n WHEN 1 THEN 'Handover, Harrogate' ELSE '2 Road, York, YO1 1AA' END,CASE n WHEN 1 THEN 60 ELSE 40 END,'admin_verified_segment','Synthetic leg route',admin);
  INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
  VALUES(seg,org,dr.driver_id,dr.version_id,1,date_work::timestamp AT TIME ZONE 'Europe/London',admin,'Test leg',gen_random_uuid());
  INSERT INTO public.evidence_items(id,job_id,org_id,run_id,stage,evidence_type,category,storage_path,captured_by,captured_at)
  VALUES(p,job,org,run,'pickup','photo','document','synthetic/'||p::text,uid,(date_work+time '08:00'+n*interval '1 hour') AT TIME ZONE 'Europe/London'),
        (d,job,org,run,'delivery','photo','document','synthetic/'||d::text,uid,(date_work+time '09:00'+n*interval '1 hour') AT TIME ZONE 'Europe/London');
  INSERT INTO fixture_job VALUES('split'||n,job,seg,run);
  INSERT INTO fixture_split_docs VALUES('split'||n,p,d);
 END LOOP;
END $$;
SELECT pg_temp.make_job('mile','mileage',current_date-2);
SELECT pg_temp.make_job('status_only','mileage',current_date-3,'completed',false);
SELECT pg_temp.make_job('day1','daily',current_date-2);
SELECT pg_temp.make_job('day2','daily',current_date-2);
SELECT pg_temp.make_job('guarantee1','guarantee',current_date-2);
SELECT pg_temp.make_job('guarantee2','guarantee',current_date-2);
SELECT pg_temp.make_job('week1','weekly',date_trunc('week',now())::date-6);
SELECT pg_temp.make_job('abort','daily',current_date-4,'assigned',false);
INSERT INTO public.job_aborts(org_id,job_id,run_id,from_status,driver_id,contact_name,confirmed_by,confirmed_at,finance_status,reviewed_by,reviewed_at,agreed_price,proposed_amount,approved_amount)
SELECT 'd0300000-0000-0000-0000-000000000a01',j.job_id,j.run_id,'assigned',d.driver_id,'Synthetic contact','d0300000-0000-0000-0000-0000000000a1',(current_date-4+time '09:00') AT TIME ZONE 'Europe/London','pending_review',NULL,NULL,90,40,NULL FROM fixture_job j CROSS JOIN fixture_driver d WHERE j.label='abort' AND d.label='daily';
-- Historical synthetic abort fixture; operational RPC is tested separately.
SELECT set_config('axentra.abort_workflow','on',true);
UPDATE public.jobs SET status='aborted' WHERE id=(SELECT job_id FROM fixture_job WHERE label='abort');
SELECT set_config('axentra.abort_workflow','off',true);
CREATE FUNCTION pg_temp.review(label text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_review_segment_evidence('d0300000-0000-0000-0000-000000000a01',(SELECT segment_id FROM fixture_job x WHERE x.label=$1)) $$;
CREATE FUNCTION pg_temp.record(label text,p_req uuid DEFAULT gen_random_uuid(),facts jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_record_segment_work('d0300000-0000-0000-0000-000000000a01',(SELECT segment_id FROM fixture_job x WHERE x.label=$1),pg_temp.review($1)->>'fingerprint',facts,'Synthetic admin evidence check','Verified driver, route and delivered proof',p_req) $$;
CREATE FUNCTION pg_temp.approve(w jsonb,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_approve_segment_evidence('d0300000-0000-0000-0000-000000000a01',(w->>'id')::uuid,w->>'evidence_fingerprint','Synthetic approval',p_req) $$;
GRANT EXECUTE ON FUNCTION pg_temp.review(text),pg_temp.record(text,uuid,jsonb),pg_temp.approve(jsonb,uuid) TO PUBLIC;
CREATE FUNCTION pg_temp.split_proof(leg text,docs text,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_register_split_evidence('d0300000-0000-0000-0000-000000000a01',j.segment_id,d.pickup_id,d.delivery_id,'Verified synthetic signed handover','Test review',p_req)
 FROM fixture_job j CROSS JOIN fixture_split_docs d WHERE j.label=$1 AND d.label=$2
$$;
GRANT EXECUTE ON FUNCTION pg_temp.split_proof(text,text,uuid) TO PUBLIC;
-- Batch 05c: second-person check of a split leg against its current proof.
CREATE FUNCTION pg_temp.verify_leg(leg text,p_miles text,p_outcome text DEFAULT 'verified',p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_verify_split_leg('d0300000-0000-0000-0000-000000000a01',j.segment_id,(x->>'proof_id')::uuid,p_miles,p_outcome,'Synthetic independent route check','Test check',p_req)
 FROM fixture_job j CROSS JOIN LATERAL public.driver_pay_list_split_legs('d0300000-0000-0000-0000-000000000a01',j.job_id) x WHERE j.label=$1 AND x->>'segment_id'=j.segment_id::text
$$;
GRANT EXECUTE ON FUNCTION pg_temp.verify_leg(text,text,text,uuid) TO PUBLIC;

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT pg_temp.review(''mile'')','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT pg_temp.split_proof(''split1'',''split1'')','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT pg_temp.record(''mile'')','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT * FROM driver_pay.earning_events','permission denied');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT pg_temp.review(''mile'')','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a9');
SELECT pg_temp.denied('SELECT pg_temp.review(''mile'')','ACTOR_NOT_ACTIVE');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.review(''status_only'')','DRIVER_PAY_INSPECTIONS_REQUIRED');
SELECT pg_temp.denied('SELECT pg_temp.review(''abort'')','DRIVER_PAY_ABORT_REVIEW_REQUIRED');
SELECT pg_temp.denied($q$SELECT pg_temp.record('mile',gen_random_uuid(),'{"planned_miles":"500"}')$q$,'DRIVER_PAY_INVALID_WORK_FACTS');
SELECT set_config('test.part3.work',pg_temp.record('mile','d0300000-0000-0000-0000-000000000111')::text,true);
DO $$ BEGIN
 ASSERT (pg_temp.record('mile','d0300000-0000-0000-0000-000000000111')->>'id')=(current_setting('test.part3.work')::jsonb->>'id'),'work retry';
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_earnings('d0300000-0000-0000-0000-000000000a01')), 'pending not payable';
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied($q$SELECT pg_temp.approve(current_setting('test.part3.work')::jsonb)$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT set_config('test.part3.approved',pg_temp.approve(current_setting('test.part3.work')::jsonb,'d0300000-0000-0000-0000-000000000222')::text,true);
DO $$ DECLARE a jsonb:=current_setting('test.part3.approved')::jsonb; BEGIN
 ASSERT a->'earning'->>'gross_minor'='6015','planned miles 100.25 x .6, not odometer 500';
 ASSERT a->'earning'->>'id'=pg_temp.approve(current_setting('test.part3.work')::jsonb,'d0300000-0000-0000-0000-000000000222')->'earning'->>'id','approval retry';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.approve(current_setting('test.part3.work')::jsonb)$q$,'DRIVER_PAY_ALREADY_APPROVED');
SELECT pg_temp.denied($q$SELECT pg_temp.record('mile')$q$,'DRIVER_PAY_ALREADY_APPROVED');
DO $$ DECLARE a jsonb; BEGIN
 a:=public.driver_pay_approve_adjustment('d0300000-0000-0000-0000-000000000a01',(current_setting('test.part3.approved')::jsonb->'earning'->>'id')::uuid,'2.50','Synthetic bonus reference','Verified bonus',gen_random_uuid());
 ASSERT a->>'gross_minor'='250';
END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_approve_adjustment('d0300000-0000-0000-0000-000000000a01',(current_setting('test.part3.approved')::jsonb->'earning'->>'id')::uuid,'2.50','Synthetic bonus reference','Verified bonus',gen_random_uuid())$q$,'duplicate key');
SELECT pg_temp.denied($q$SELECT pg_temp.review('split1')$q$,'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_REQUIRED');
SELECT pg_temp.denied($q$SELECT public.driver_pay_review_aggregate('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='split'),'day',current_date-5)$q$,'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
SELECT pg_temp.denied($q$SELECT pg_temp.split_proof('split1','split2')$q$,'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_INVALID');
DO $$ DECLARE a jsonb; BEGIN
 a:=pg_temp.split_proof('split1','split1','d0300000-0000-0000-0000-000000000444');
 ASSERT a->>'id'=pg_temp.split_proof('split1','split1','d0300000-0000-0000-0000-000000000444')->>'id','leg proof retry';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.split_proof('split1','split1')$q$,'DRIVER_PAY_SPLIT_DOCUMENT_ALREADY_USED');
SELECT pg_temp.split_proof('split2','split2');
-- Batch 05c: no split approval until a different member of staff checks the leg.
SELECT pg_temp.denied($q$SELECT pg_temp.approve(pg_temp.record('split1'))$q$,'DRIVER_PAY_SPLIT_LEG_VERIFICATION_REQUIRED: verification_required');
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','60')$q$,'DRIVER_PAY_SPLIT_VERIFIER_MUST_BE_INDEPENDENT');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','60')$q$,'DRIVER_PAY_SPLIT_VERIFIER_MUST_BE_INDEPENDENT');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','60')$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','61')$q$,'DRIVER_PAY_SPLIT_MILES_MISMATCH');
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','60.00001')$q$,'DRIVER_PAY_INVALID_ROAD_MILES');
DO $$ DECLARE v jsonb; BEGIN
 v:=pg_temp.verify_leg('split1','61','disputed','d0300000-0000-0000-0000-000000000551');
 ASSERT v->>'status'='disputed' AND v->'verification'->>'confirmed_road_miles'='61',v::text;
 ASSERT v->>'status'=pg_temp.verify_leg('split1','61','disputed','d0300000-0000-0000-0000-000000000551')->>'status','exact retry';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.verify_leg('split1','60','verified','d0300000-0000-0000-0000-000000000551')$q$,'DRIVER_PAY_REQUEST_CONFLICT');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.denied($q$SELECT pg_temp.approve(pg_temp.record('split1'))$q$,'DRIVER_PAY_SPLIT_LEG_VERIFICATION_REQUIRED: disputed');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
DO $$ BEGIN
 ASSERT pg_temp.verify_leg('split1','60.0')->>'status'='verified','60.0 equals planned 60';
 ASSERT pg_temp.verify_leg('split2','40')->>'status'='verified';
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ BEGIN
 ASSERT pg_temp.approve(pg_temp.record('split1'))->'earning'->>'gross_minor'='3600','60mi at driver 1 rate';
 ASSERT pg_temp.approve(pg_temp.record('split2'))->'earning'->>'gross_minor'='3200','40mi at driver 2 rate';
END $$;
SELECT pg_temp.approve(pg_temp.record('day1'));
SELECT pg_temp.denied($q$SELECT public.driver_pay_review_aggregate('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='daily'),'day',current_date-2)$q$,'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK');
SELECT pg_temp.approve(pg_temp.record('day2'));
SELECT pg_temp.approve(pg_temp.record('guarantee1')); SELECT pg_temp.approve(pg_temp.record('guarantee2')); SELECT pg_temp.approve(pg_temp.record('week1'));
CREATE FUNCTION pg_temp.agg(label text,period text,start_date date,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_aggregate('d0300000-0000-0000-0000-000000000a01',d.driver_id,period,start_date,
 public.driver_pay_review_aggregate('d0300000-0000-0000-0000-000000000a01',d.driver_id,period,start_date)->>'fingerprint',
 CASE WHEN period='day' THEN '1' ELSE NULL END,'Synthetic aggregate verified complete','Test aggregate approval',p_req)
 FROM fixture_driver d WHERE d.label=$1
$$;
GRANT EXECUTE ON FUNCTION pg_temp.agg(text,text,date,uuid) TO PUBLIC;
DO $$ DECLARE a jsonb; BEGIN
 a:=pg_temp.agg('daily','day',current_date-2,'d0300000-0000-0000-0000-000000000333');
 ASSERT a->>'gross_minor'='10000','one daily payment for two jobs';
 ASSERT a->>'id'=pg_temp.agg('daily','day',current_date-2,'d0300000-0000-0000-0000-000000000333')->>'id','daily retry';
 ASSERT pg_temp.agg('guarantee','day',current_date-2)->>'gross_minor'='2000','guarantee only top-up 100-80';
 ASSERT pg_temp.agg('weekly','week',date_trunc('week',now())::date-7)->>'gross_minor'='30000','weekly retainer once';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.agg('daily','day',current_date-2)$q$,'DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
SELECT pg_temp.denied($q$SELECT pg_temp.agg('weekly','week',date_trunc('week',now())::date-7)$q$,'DRIVER_PAY_AGGREGATE_ALREADY_APPROVED');
RESET ROLE;
UPDATE public.job_aborts SET finance_status='approved',approved_amount=40,reviewed_by='d0300000-0000-0000-0000-0000000000a1',reviewed_at=now() WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='abort');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ BEGIN ASSERT pg_temp.approve(pg_temp.record('abort'))->'earning'->>'gross_minor'='2000','fixed driver abort fee, not client-approved fee'; END $$;
RESET ROLE;
-- Late evidence and reopen invalidate the derived eligibility but never edit
-- the original approval/amount. Both linked adjustment and aggregate held.
UPDATE public.photos SET url='synthetic/late.jpg' WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='mile');
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind='segment' AND e.gross_minor=6015 AND driver_pay.earning_state(e) LIKE 'held:%');
 ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind='adjustment' AND driver_pay.earning_state(e) LIKE 'held:%');
END $$;
SELECT pg_temp.make_job('day_late','daily',current_date-2);
DO $$ BEGIN ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind='day' AND e.gross_minor=10000 AND driver_pay.earning_state(e) LIKE 'held:%'),'late contributing job holds aggregate'; END $$;
UPDATE public.jobs SET current_run_id=gen_random_uuid() WHERE id=(SELECT job_id FROM fixture_job WHERE label='guarantee1');
DO $$ BEGIN ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind='segment' AND driver_pay.earning_state(e)='superseded'),'reopen supersedes old source'; END $$;
UPDATE public.evidence_items SET metadata='{"changed":true}' WHERE id=(SELECT pickup_id FROM fixture_split_docs WHERE label='split2');
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.event_kind='segment' AND e.gross_minor=3200 AND driver_pay.earning_state(e) LIKE 'held:%'),'changed signed handover holds leg';
END $$;
SELECT pg_temp.denied('DELETE FROM driver_pay.split_work_proofs','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('DELETE FROM driver_pay.split_leg_verifications','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('UPDATE driver_pay.split_leg_verifications SET outcome=''verified''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
DO $$ BEGIN ASSERT NOT has_table_privilege('authenticated','driver_pay.split_leg_verifications','SELECT'); ASSERT (SELECT count(*) FROM driver_pay.split_leg_verifications)=3; END $$;
SELECT pg_temp.denied('DELETE FROM driver_pay.earning_events','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('UPDATE driver_pay.evidence_approvals SET reason=''tamper''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('TRUNCATE driver_pay.earning_events','DRIVER_PAY_AGREEMENT_IMMUTABLE');
CREATE TEMP TABLE part3_before AS SELECT (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.earning_events x) AS earnings,(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.work_records x) AS work,(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.evidence_approvals x) AS approvals,(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.split_work_proofs x) AS proofs;
\ir ../migrations/20261218100600_driver_pay_01_evidence_earnings.sql
DO $$ BEGIN
 ASSERT (SELECT earnings IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.earning_events x) FROM part3_before);
 ASSERT (SELECT work IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.work_records x) FROM part3_before);
 ASSERT (SELECT approvals IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.evidence_approvals x) FROM part3_before);
 ASSERT (SELECT proofs IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM driver_pay.split_work_proofs x) FROM part3_before);
 ASSERT NOT has_table_privilege('authenticated','driver_pay.split_work_proofs','SELECT');
 ASSERT NOT has_table_privilege('authenticated','driver_pay.earning_events','SELECT');
END $$;
\echo PASS: DRIVER PAY PART 3 EVIDENCE, EARNINGS, AGGREGATES AND IMMUTABILITY
-- Part 4 follows the Part 3 fixture in this same disposable transaction.
SELECT pg_temp.make_driver('settle','[{"kind":"per_mile","rate":"0.6","unit":"mile"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('settlement','settle',date_trunc('week',now())::date-12);
DO $$ DECLARE a jsonb; BEGIN
 a:=driver_pay.period_bounds('weekly','2026-03-23');
 ASSERT extract(epoch FROM (a->>'ends_at')::timestamptz-(a->>'starts_at')::timestamptz)=167*3600,'spring DST week';
 a:=driver_pay.period_bounds('weekly','2026-10-19');
 ASSERT extract(epoch FROM (a->>'ends_at')::timestamptz-(a->>'starts_at')::timestamptz)=169*3600,'autumn DST week';
 a:=driver_pay.period_bounds('monthly','2026-02-01');
 ASSERT (a->>'ends_before')::date='2026-03-01'::date,'calendar February';
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.approve(pg_temp.record('settlement'));
SELECT pg_temp.denied($q$SELECT public.driver_pay_review_settlement_draft('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='settle'),'weekly',date_trunc('week',now())::date-14)$q$,'DRIVER_PAY_CUTOFF_REQUIRED');
SELECT pg_temp.denied($q$SELECT public.driver_pay_set_pilot_cutoff('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='settle'),current_date,'Ref','Reason',gen_random_uuid())$q$,'PERMISSION_DENIED|DRIVER_PAY_SUPER_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.denied($q$SELECT public.driver_pay_set_pilot_cutoff('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='settle'),current_date-400,'Ref','Reason',gen_random_uuid())$q$,'DRIVER_PAY_CUTOFF_TOO_OLD');
RESET ROLE;
-- Trusted synthetic historical cutoff only; public RPC cannot backdate.
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT 'd0300000-0000-0000-0000-000000000a01',driver_id,date_trunc('week',now())::date-14,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='settle';
CREATE FUNCTION pg_temp.draft_review(p_cycle text,p_start date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_review_settlement_draft('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='settle'),p_cycle,p_start)
$$;
CREATE FUNCTION pg_temp.draft_prepare(p_start date,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_prepare_settlement_draft('d0300000-0000-0000-0000-000000000a01',(SELECT driver_id FROM fixture_driver WHERE label='settle'),'weekly',p_start,pg_temp.draft_review('weekly',p_start)->>'fingerprint','Synthetic draft',p_req)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.draft_review(text,date),pg_temp.draft_prepare(date,uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied($q$SELECT pg_temp.draft_review('weekly',date_trunc('week',now())::date-14)$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied($q$SELECT pg_temp.draft_review('weekly',date_trunc('week',now())::date-14)$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied($q$SELECT pg_temp.draft_review('weekly',date_trunc('week',now())::date)$q$,'DRIVER_PAY_PERIOD_NOT_CLOSED');
DO $$ DECLARE st date:=date_trunc('week',now())::date-14; d jsonb; BEGIN
 ASSERT pg_temp.draft_review('weekly',st)->'totals'->0->>'gross_minor'='6015';
 d:=pg_temp.draft_prepare(st,'d0300000-0000-0000-0000-000000000666');
 ASSERT d->>'id'=pg_temp.draft_prepare(st,'d0300000-0000-0000-0000-000000000666')->>'id','exact draft retry';
 ASSERT jsonb_array_length(pg_temp.draft_review('weekly',st+7)->'items')=0,'no duplicate across drafts';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.draft_prepare(date_trunc('week',now())::date-14)$q$,'DRIVER_PAY_DRAFT_UNCHANGED');
RESET ROLE;
UPDATE public.photos SET url='synthetic/changed-after-draft.jpg' WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='settlement');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE st date:=date_trunc('week',now())::date-14; d jsonb; BEGIN
 ASSERT jsonb_array_length(pg_temp.draft_review('weekly',st)->'items')=0,'changed evidence excluded';
 ASSERT jsonb_array_length(pg_temp.draft_review('weekly',st)->'exceptions')>0,'held source visible';
 d:=pg_temp.draft_prepare(st);
 ASSERT d->>'revision'='2','refresh adds revision';
 ASSERT d->'snapshot'->'reconciliation'->0->>'gross_minor'='-6015','draft-only proposed balancing entry';
 ASSERT d->>'fingerprint'=pg_temp.draft_review('weekly',st)->>'fingerprint','stable correction review after saving';
END $$;
RESET ROLE;
SELECT pg_temp.denied('DELETE FROM driver_pay.settlement_drafts','DRIVER_PAY_AGREEMENT_IMMUTABLE');
CREATE TEMP TABLE draft_before AS SELECT jsonb_agg(to_jsonb(x) ORDER BY id) AS saved FROM driver_pay.settlement_drafts x;
\ir ../migrations/20261218100700_driver_pay_01_settlement_drafts.sql
DO $$ BEGIN
 ASSERT (SELECT saved IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM driver_pay.settlement_drafts x) FROM draft_before);
 ASSERT NOT has_table_privilege('authenticated','driver_pay.settlement_drafts','SELECT');
END $$;
\echo PASS: DRIVER PAY PART 4 SETTLEMENT DRAFTS, DST, ACCESS AND REVISIONS
-- Part 5 follows using existing synthetic jobs, claimant and draft.
CREATE TEMP TABLE fixture_expense(label text PRIMARY KEY, expense_id uuid);
GRANT SELECT ON fixture_expense TO PUBLIC;
DO $$ DECLARE n text; eid uuid; j record; dr uuid;
BEGIN
 SELECT * INTO j FROM fixture_job WHERE label='settlement';
 SELECT driver_id INTO dr FROM fixture_driver WHERE label='settle';
 FOREACH n IN ARRAY ARRAY['personal','company','no_receipt','duplicate','policy_denied'] LOOP
  eid:=gen_random_uuid();
  INSERT INTO public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
  VALUES(eid,j.job_id,'d0300000-0000-0000-0000-000000000a01',date_trunc('week',now())::date-12,12.34,'GBP',CASE WHEN n='policy_denied' THEN 'Parking' ELSE 'Fuel' END,j.run_id,'admin_on_behalf',CASE WHEN n='company' THEN 'company_card' ELSE 'driver_personal' END,dr,dr);
  IF n<>'no_receipt' THEN
   INSERT INTO public.expense_receipts(expense_id,url,backend,backend_ref) VALUES(eid,'synthetic://receipt/'||n,'supabase',CASE WHEN n='duplicate' THEN 'personal' ELSE n END);
  END IF;
  INSERT INTO fixture_expense VALUES(n,eid);
 END LOOP;
END $$;
CREATE FUNCTION pg_temp.expense_review(label text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_review_expense('d0300000-0000-0000-0000-000000000a01',(SELECT expense_id FROM fixture_expense WHERE fixture_expense.label=$1),(SELECT segment_id FROM fixture_job WHERE fixture_job.label='settlement'))
$$;
CREATE FUNCTION pg_temp.expense_approve(label text,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_expense('d0300000-0000-0000-0000-000000000a01',(SELECT expense_id FROM fixture_expense WHERE fixture_expense.label=$1),(SELECT segment_id FROM fixture_job WHERE fixture_job.label='settlement'),pg_temp.expense_review($1)->>'fingerprint','Synthetic reviewed receipt','Business expense reviewed',p_req)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expense_review(text),pg_temp.expense_approve(text,uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('personal')$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('personal')$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('company')$q$,'DRIVER_PAY_EXPENSE_NOT_ELIGIBLE');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('no_receipt')$q$,'DRIVER_PAY_EXPENSE_RECEIPT_REQUIRED');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('policy_denied')$q$,'DRIVER_PAY_EXPENSE_POLICY_NOT_ELIGIBLE');
DO $$ DECLARE a jsonb; b jsonb; st date:=date_trunc('week',now())::date-14; BEGIN
 ASSERT jsonb_array_length(pg_temp.draft_review('weekly',st)->'items')=0,'unapproved expense not payable';
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.draft_review('weekly',st)->'exceptions') x WHERE x->>'exception'='expense_approval_required');
 a:=pg_temp.expense_approve('personal','d0300000-0000-0000-0000-000000000777');
 ASSERT a->>'gross_minor'='1234','full receipt amount reimbursed once';
 ASSERT a->>'id'=pg_temp.expense_approve('personal','d0300000-0000-0000-0000-000000000777')->>'id','exact retry';
 b:=pg_temp.draft_review('weekly',st+7);
 ASSERT b->'totals'->0->>'gross_minor'='1234','late approved expense carried to next draft';
 ASSERT b->'items'->0->>'carried_forward'='true';
 PERFORM pg_temp.draft_prepare(st+7);
 ASSERT jsonb_array_length(pg_temp.draft_review('weekly',st)->'items')=0,'cannot allocate reimbursement to two drafts';
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.expense_approve('personal')$q$,'DRIVER_PAY_EXPENSE_ALREADY_APPROVED');
SELECT pg_temp.denied($q$SELECT pg_temp.expense_review('duplicate')$q$,'DRIVER_PAY_RECEIPT_ALREADY_REIMBURSED');
RESET ROLE;
UPDATE public.expenses SET amount=15 WHERE id=(SELECT expense_id FROM fixture_expense WHERE label='personal');
DO $$ BEGIN ASSERT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.gross_minor=1234 AND driver_pay.expense_eligibility(a) LIKE 'held:%'); END $$;
SELECT pg_temp.denied('DELETE FROM driver_pay.expense_approvals','DRIVER_PAY_AGREEMENT_IMMUTABLE');
CREATE TEMP TABLE expense_before AS SELECT jsonb_agg(to_jsonb(x) ORDER BY id) AS saved FROM driver_pay.expense_approvals x;
\ir ../migrations/20261218100800_driver_pay_01_expense_reimbursement.sql
-- Migrations replay in order: Batch 08 replaces the approval function above.
\ir ../migrations/20261224090000_driver_pay_08_subcontractor_terms.sql
DO $$ BEGIN
 ASSERT (SELECT saved IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM driver_pay.expense_approvals x) FROM expense_before);
 ASSERT NOT has_table_privilege('authenticated','driver_pay.expense_approvals','SELECT');
END $$;
\echo PASS: DRIVER PAY PART 5 REIMBURSEMENT, RECEIPTS, OWNERSHIP AND CARRYOVER
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied($q$SELECT public.driver_pay_workspace_drivers('d0300000-0000-0000-0000-000000000a01')$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied($q$SELECT public.driver_pay_workspace_jobs('d0300000-0000-0000-0000-000000000a01',current_date-30,current_date)$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied($q$SELECT public.driver_pay_workspace_drivers('d0300000-0000-0000-0000-000000000a01')$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE j jsonb; BEGIN
 SELECT x INTO j FROM public.driver_pay_workspace_jobs('d0300000-0000-0000-0000-000000000a01',current_date-30,current_date) x WHERE x->>'id'=(SELECT job_id::text FROM fixture_job WHERE label='mile');
 ASSERT (j->>'planned_miles')::numeric=100.25;
 ASSERT j->>'odometer_miles'='500';
 ASSERT jsonb_array_length(j->'direct_earnings')=0,'held direct earnings not represented as paid costs';
 SELECT x INTO j FROM public.driver_pay_workspace_jobs('d0300000-0000-0000-0000-000000000a01',current_date-30,current_date) x WHERE x->>'id'=(SELECT job_id::text FROM fixture_job WHERE label='split1');
 ASSERT (j->>'planned_miles')::numeric=100 AND j->'odometer_miles'='null'::jsonb,'do not invent whole-job odometer for split handovers';
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ BEGIN ASSERT EXISTS(SELECT 1 FROM public.driver_pay_workspace_drivers('d0300000-0000-0000-0000-000000000a01')); END $$;
RESET ROLE;
\echo PASS: DRIVER PAY PART 6 WORKSPACE ACCESS AND MONITORING MILEAGE
\ir driver_pay_02_finance.sql
\ir driver_pay_03_automation.sql
\ir driver_pay_03_final_settlement.sql
\ir driver_pay_03_profitability.sql
\ir driver_pay_03_operational_gates.sql
\ir driver_pay_03_statement_delivery.sql
\ir driver_pay_04_advance_reversal.sql
\ir driver_pay_04_accounting_packages.sql
-- Earlier historical rehearsals reapply older source-current definitions.
-- Restore the latest reviewed migration definitions before testing Batch 06.
\ir ../migrations/20261219033232_driver_pay_06_verified_corrections.sql
\ir ../migrations/20261219042513_driver_pay_06_verified_earnings.sql
\ir ../migrations/20261219094100_driver_pay_06_period_recalculation.sql
\ir ../migrations/20261219095300_driver_pay_06_linked_guarantees.sql
\ir ../migrations/20261219100500_driver_pay_06_revision_history.sql
\ir ../migrations/20261219110000_driver_pay_06_payment_credit_guard.sql
\ir ../migrations/20261221200000_driver_pay_06g_negative_period_credit_netting.sql
\ir driver_pay_06_verified_earnings.sql
\ir driver_pay_06_payment_credit_guard.sql
\ir driver_pay_06g_negative_period_credit.sql
\ir driver_pay_07_statement_presentation.sql
\ir driver_pay_09_backdated_agreements.sql
\ir driver_pay_10_standard.sql
\ir driver_pay_11_jobs_to_review.sql
\ir driver_pay_12_paid_outside.sql
\ir driver_pay_11_overnight_jobs.sql
\ir driver_pay_13_two_agreements_one_day.sql
\ir driver_pay_14_long_history.sql
SET LOCAL pay_test.run='1';
\ir driver_pay_12_paid_outside_checks.sql
\echo PASS: DRIVER PAY 12 JOBS ALREADY PAID, WITH BATCHES 11 TO 14
\ir driver_pay_15_paid_and_changed_terms.sql
\ir driver_pay_16_unsettled_earnings.sql
\ir driver_pay_17_part_period_retainers.sql
\ir driver_pay_18_unsigned_deliveries.sql
\ir driver_pay_19_overrides.sql
\ir corrected_inspection.sql
\ir ../migrations/20261229110000_driver_pay_20_inbox_job_reference.sql
\ir ../migrations/20261229110100_driver_pay_source_jobs.sql
CREATE TEMP TABLE inbox20(task jsonb); GRANT INSERT ON inbox20 TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ BEGIN
 ASSERT EXISTS (
   SELECT FROM public.driver_pay_source_jobs(pg_temp.o9(),
     jsonb_build_array(jsonb_build_object('kind','segment','source_id',pg_temp.seg19(1)))) x
   WHERE x->>'kind'='segment' AND (x->>'segment_no')::int=1 AND x ? 'job_reference'
 ), 'Segment lookup must return the actual job leg';
END $$;
INSERT INTO inbox20 SELECT x FROM public.driver_pay_review_inbox(pg_temp.o9()) x;
RESET ROLE;
DO $$ BEGIN
 ASSERT EXISTS (SELECT FROM inbox20 WHERE task->>'kind' IN ('job','segment','expense'));
 ASSERT NOT EXISTS (
   SELECT FROM inbox20 i
   LEFT JOIN driver_pay.job_segments s ON i.task->>'kind'='segment' AND s.id=(i.task->>'source_id')::uuid
   LEFT JOIN public.expenses e ON i.task->>'kind'='expense' AND e.id=(i.task->>'source_id')::uuid
   LEFT JOIN public.jobs j ON j.org_id=pg_temp.o9() AND j.id=coalesce(s.job_id,e.job_id,
     CASE WHEN i.task->>'kind'='job' THEN (i.task->>'source_id')::uuid END)
   WHERE NOT (task ? 'job_reference') OR task->>'job_reference' IS DISTINCT FROM j.external_job_number
 ), 'Review tasks must use the linked job number';
END $$;
ROLLBACK;

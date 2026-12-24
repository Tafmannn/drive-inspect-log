-- Subcontractor terms: shared repayments, prior approval, unpaid waiting and collection-only abort fee. Disposable DB only.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
 IF current_setting('plpgsql.check_asserts') <> 'on' THEN RAISE EXCEPTION 'ASSERTIONS_DISABLED'; END IF;
END $$;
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
INSERT INTO public.organisations(id,name) VALUES('d0800000-0000-0000-0000-000000000a01','Synthetic Terms 08');
INSERT INTO auth.users(id,email) VALUES('d0800000-0000-0000-0000-0000000000a1','08-admin@example.test'),('d0800000-0000-0000-0000-0000000000d1','08-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0800000-0000-0000-0000-0000000000a1','d0800000-0000-0000-0000-000000000a01','admin','active','08-admin@example.test'),
 ('d0800000-0000-0000-0000-0000000000d1','d0800000-0000-0000-0000-000000000a01','driver','active','08-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET role=excluded.role,org_id=excluded.org_id,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('d0800000-0000-0000-0000-00000000dd01','d0800000-0000-0000-0000-0000000000d1','d0800000-0000-0000-0000-000000000a01','Synthetic subcontractor');
CREATE FUNCTION pg_temp.org() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0800000-0000-0000-0000-000000000a01'::uuid$$;
CREATE FUNCTION pg_temp.drv() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0800000-0000-0000-0000-00000000dd01'::uuid$$;
-- The agreed defaults: £25 to 50 miles, 30p after, £10/hour after 30 minutes,
-- £20 a night, £25 abort at collection, half of train and coach fares.
CREATE FUNCTION pg_temp.rules() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$SELECT '{"schema_version":1,"base_stack":"additive","rounding":"half_up_per_component","partial_day":"full_day","hourly_breaks":"approved_net_hours",
 "abort":{"mode":"fixed","rate":"25","stage":"collection"},
 "expense_policy":{"allowed_categories":["Fuel","Train","Coach","Tolls","Taxi"],"receipt_required":true,"repaid_percent":{"Train":"50","Coach":"50"},"prior_approval":["Tolls","Taxi"]},
 "components":[{"kind":"per_job","rate":"25","unit":"job"},{"kind":"per_mile","unit":"graduated_miles","bands":[{"up_to":"50","rate":"0"},{"up_to":null,"rate":"0.30"}]},{"kind":"waiting","rate":"10","unit":"hour","free_minutes":"30"},{"kind":"overnight","rate":"20","unit":"night"}]}'::jsonb$$;
GRANT EXECUTE ON FUNCTION pg_temp.org(),pg_temp.drv(),pg_temp.rules() TO PUBLIC;

-- Only well-formed rules are accepted; the old shape still is.
SELECT driver_pay.validate_agreement_rules(pg_temp.org(),pg_temp.rules());
SELECT driver_pay.validate_agreement_rules(pg_temp.org(),pg_temp.rules()#-'{abort,stage}'#-'{expense_policy,repaid_percent}'#-'{expense_policy,prior_approval}'#-'{components,2,free_minutes}');
SELECT pg_temp.denied(format('SELECT driver_pay.validate_agreement_rules(pg_temp.org(),jsonb_set(pg_temp.rules(),%L,%L))',path,val),err) FROM (VALUES
 ('{abort,stage}','"delivery"','INVALID_ABORT_POLICY'),('{abort,stage}','null','INVALID_ABORT_POLICY'),('{abort}','{"mode":"full_agreed","stage":"collection"}','INVALID_ABORT_POLICY'),
 ('{expense_policy,repaid_percent}','[]','INVALID_EXPENSE_POLICY'),('{expense_policy,repaid_percent}','{"Train":"0"}','INVALID_EXPENSE_POLICY'),('{expense_policy,repaid_percent}','{"Train":"100.01"}','INVALID_EXPENSE_POLICY'),
 ('{expense_policy,repaid_percent}','{"Train":50}','INVALID_EXPENSE_POLICY'),('{expense_policy,repaid_percent}','{"Bus / Underground":"50"}','INVALID_EXPENSE_POLICY'),
 ('{expense_policy,prior_approval}','{}','INVALID_EXPENSE_POLICY'),('{expense_policy,prior_approval}','["Parking"]','INVALID_EXPENSE_POLICY'),('{expense_policy,prior_approval}','["Tolls","Tolls"]','INVALID_EXPENSE_POLICY'),('{expense_policy,prior_approval}','[1]','INVALID_EXPENSE_POLICY'),
 ('{components,2,free_minutes}','"0"','INVALID_FREE_WAITING'),('{components,2,free_minutes}','30','INVALID_FREE_WAITING'),('{components,2,free_minutes}','"30.5"','INVALID_FREE_WAITING'),('{components,2,free_minutes}','"1441"','INVALID_FREE_WAITING'),('{components,2,free_minutes}','null','INVALID_FREE_WAITING'),
 ('{components,3,free_minutes}','"30"','INVALID_FREE_WAITING')) t(path,val,err);

INSERT INTO driver_pay.agreements(id,org_id,driver_profile_id,created_by) VALUES('d0800000-0000-0000-0000-0000000000e1',pg_temp.org(),pg_temp.drv(),'d0800000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.agreement_versions(id,agreement_id,org_id,driver_profile_id,version_no,effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
VALUES('d0800000-0000-0000-0000-0000000000f1','d0800000-0000-0000-0000-0000000000e1',pg_temp.org(),pg_temp.drv(),1,now()-interval '60 days','Synthetic signed terms','GBP',2,'none',0,'weekly',pg_temp.rules(),'Test fixture',gen_random_uuid(),'d0800000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE fixture_job(label text PRIMARY KEY,job_id uuid,segment_id uuid,run_id uuid);
CREATE TEMP TABLE fixture_expense(label text PRIMARY KEY,expense_id uuid);
GRANT SELECT ON fixture_job,fixture_expense TO PUBLIC;
DO $$ DECLARE n text; job uuid; seg uuid; run uuid; p uuid; d uuid; day date:=date_trunc('week',now())::date-12; BEGIN
 FOREACH n IN ARRAY ARRAY['done','abort_there','abort_early'] LOOP
  job:=gen_random_uuid(); seg:=gen_random_uuid(); run:=gen_random_uuid(); p:=gen_random_uuid(); d:=gen_random_uuid();
  INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
  VALUES(job,pg_temp.org(),pg_temp.drv(),run,CASE WHEN n='done' THEN 'delivery_complete' ELSE 'assigned' END,day,'SYNTH','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100.25,65,true);
  INSERT INTO driver_pay.job_segments(id,org_id,job_id,run_id,segment_no,pickup_address,delivery_address,planned_road_miles,route_source,route_reference,created_by)
  VALUES(seg,pg_temp.org(),job,run,1,'1 Road, Leeds, LS1 1AA','2 Road, York, YO1 1AA',100.25,'job_validated','Synthetic route','d0800000-0000-0000-0000-0000000000a1');
  INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
  VALUES(seg,pg_temp.org(),pg_temp.drv(),'d0800000-0000-0000-0000-0000000000f1',1,day::timestamp AT TIME ZONE 'Europe/London','d0800000-0000-0000-0000-0000000000a1','Test assignment',gen_random_uuid());
  IF n='done' THEN
   INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
   VALUES(p,job,pg_temp.org(),run,'pickup',(day+time '09:00') AT TIME ZONE 'Europe/London',30000,'s/pd','s/pc'),(d,job,pg_temp.org(),run,'delivery',(day+time '12:00') AT TIME ZONE 'Europe/London',30500,'s/dd','s/dc');
   INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES(job,pg_temp.org(),run,p,'pickup_front','s/p.jpg'),(job,pg_temp.org(),run,d,'delivery_front','s/d.jpg');
  ELSE
   INSERT INTO public.job_aborts(org_id,job_id,run_id,from_status,driver_id,contact_name,confirmed_by,confirmed_at,finance_status,reviewed_by,reviewed_at,agreed_price,proposed_amount,approved_amount)
   VALUES(pg_temp.org(),job,run,CASE WHEN n='abort_there' THEN 'pickup_in_progress' ELSE 'assigned' END,pg_temp.drv(),'Synthetic contact','d0800000-0000-0000-0000-0000000000a1',(day+time '09:00') AT TIME ZONE 'Europe/London','approved','d0800000-0000-0000-0000-0000000000a1',now(),90,40,40);
   PERFORM set_config('axentra.abort_workflow','on',true);
   UPDATE public.jobs SET status='aborted' WHERE id=job;
   PERFORM set_config('axentra.abort_workflow','off',true);
  END IF;
  INSERT INTO fixture_job VALUES(n,job,seg,run);
 END LOOP;
 SELECT job_id,run_id INTO job,run FROM fixture_job WHERE label='done';
 FOREACH n IN ARRAY ARRAY['Fuel','Train','Coach','Tolls','Taxi','Bus / Underground','Penny'] LOOP
  d:=gen_random_uuid();
  INSERT INTO public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
  VALUES(d,job,pg_temp.org(),day,CASE n WHEN 'Train' THEN 20.01 WHEN 'Penny' THEN 0.01 ELSE 12.34 END,'GBP',CASE n WHEN 'Penny' THEN 'Train' ELSE n END,run,'admin_on_behalf','driver_personal',pg_temp.drv(),pg_temp.drv());
  INSERT INTO public.expense_receipts(expense_id,url,backend,backend_ref) VALUES(d,'synthetic://receipt/'||n,'supabase',n);
  INSERT INTO fixture_expense VALUES(n,d);
 END LOOP;
END $$;
CREATE FUNCTION pg_temp.seg(l text) RETURNS uuid LANGUAGE sql AS $$SELECT segment_id FROM fixture_job WHERE label=l$$;
CREATE FUNCTION pg_temp.review(l text) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_segment_evidence(pg_temp.org(),pg_temp.seg(l))$$;
CREATE FUNCTION pg_temp.earn(l text,facts jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE w jsonb; f text:=pg_temp.review(l)->>'fingerprint'; BEGIN
 w:=public.driver_pay_record_segment_work(pg_temp.org(),pg_temp.seg(l),f,facts,'Synthetic log','Reviewed',gen_random_uuid());
 RETURN public.driver_pay_approve_segment_evidence(pg_temp.org(),(w->>'id')::uuid,f,'Approved',gen_random_uuid())->'earning';
END $$;
CREATE FUNCTION pg_temp.claim(l text) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_expense(pg_temp.org(),(SELECT expense_id FROM fixture_expense WHERE label=l),pg_temp.seg('done'))$$;
CREATE FUNCTION pg_temp.repay(l text,agreed text DEFAULT NULL,req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_expense(p_org_id=>pg_temp.org(),p_expense_id=>(SELECT expense_id FROM fixture_expense WHERE label=l),p_segment_id=>pg_temp.seg('done'),p_fingerprint=>pg_temp.claim(l)->>'fingerprint',p_review_reference=>'Synthetic receipt',p_reason=>'Reviewed',p_request_id=>req,p_prior_approval=>agreed)$$;
GRANT EXECUTE ON FUNCTION pg_temp.seg(text),pg_temp.review(text),pg_temp.earn(text,jsonb),pg_temp.claim(text),pg_temp.repay(text,text,uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0800000-0000-0000-0000-0000000000a1');

DO $$ DECLARE e jsonb; r jsonb; BEGIN
 r:=pg_temp.review('done');
 ASSERT r->>'waiting_free_minutes'='30' AND r->>'abort_stage_required'='false','reviewer guidance';
 -- £25 + 50.25 miles at 30p (£15.08) + one paid hour of ninety minutes + a night.
 e:=pg_temp.earn('done','{"approved_wait_hours":"1.5","approved_overnights":"1"}');
 ASSERT e->>'gross_minor'='7008',e->>'gross_minor';
 ASSERT e#>>'{calculation_result,lines,2,kind}'='waiting' AND e#>>'{calculation_result,lines,2,amount_minor}'='1000';
 r:=pg_temp.review('abort_there');
 ASSERT r->>'abort_stage_required'='true' AND r->>'abort_from_status'='pickup_in_progress';
 PERFORM pg_temp.denied($q$SELECT pg_temp.earn('abort_there','{}')$q$,'MISSING_OR_INVALID_FLAG:abort_at_collection');
 PERFORM pg_temp.denied($q$SELECT pg_temp.earn('abort_there','{"abort_at_collection":"yes"}')$q$,'MISSING_OR_INVALID_FLAG:abort_at_collection');
 ASSERT pg_temp.earn('abort_there','{"abort_at_collection":true}')->>'gross_minor'='2500','abort at collection';
 ASSERT pg_temp.earn('abort_early','{"abort_at_collection":false}')->>'gross_minor'='0','abort before collection';
END $$;

DO $$ DECLARE c jsonb; a jsonb; req uuid:=gen_random_uuid(); BEGIN
 c:=pg_temp.claim('Fuel'); ASSERT c->>'gross_minor'='1234' AND NOT c ?| ARRAY['claimed_minor','repaid_percent','prior_approval_required'],'no new keys without a rule';
 c:=pg_temp.claim('Train'); ASSERT c->>'gross_minor'='1001' AND c->>'claimed_minor'='2001' AND c->>'repaid_percent'='50','half up to the penny: '||c::text;
 ASSERT pg_temp.repay('Train')->>'gross_minor'='1001'; ASSERT pg_temp.repay('Coach')->>'gross_minor'='617';
 PERFORM pg_temp.denied($q$SELECT pg_temp.claim('Bus / Underground')$q$,'EXPENSE_POLICY_NOT_ELIGIBLE');
 -- Half of a penny rounds up, never to nothing.
 ASSERT pg_temp.claim('Penny')->>'gross_minor'='1';
 ASSERT pg_temp.claim('Tolls')->>'prior_approval_required'='true';
 PERFORM pg_temp.denied($q$SELECT pg_temp.repay('Tolls')$q$,'PRIOR_APPROVAL_REQUIRED');
 PERFORM pg_temp.denied($q$SELECT pg_temp.repay('Tolls','   ')$q$,'PRIOR_APPROVAL_REQUIRED');
 PERFORM pg_temp.denied($q$SELECT pg_temp.repay('Tolls',repeat('x',501))$q$,'PRIOR_APPROVAL_INVALID');
 a:=pg_temp.repay('Tolls',' Agreed by phone ',req);
 ASSERT a->>'gross_minor'='1234' AND a->>'prior_approval'='Agreed by phone';
 ASSERT pg_temp.repay('Tolls','Agreed by phone',req)->>'id'=a->>'id','exact retry';
 PERFORM pg_temp.denied(format('SELECT pg_temp.repay(%L,%L,%L)','Tolls','Someone else',req),'REQUEST_CONFLICT');
 -- The earlier app does not send the new argument.
 ASSERT public.driver_pay_approve_expense(p_org_id=>pg_temp.org(),p_expense_id=>(SELECT expense_id FROM fixture_expense WHERE label='Fuel'),p_segment_id=>pg_temp.seg('done'),p_fingerprint=>pg_temp.claim('Fuel')->>'fingerprint',p_review_reference=>'r',p_reason=>'r',p_request_id=>gen_random_uuid())->>'gross_minor'='1234';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT sum((x->>'gross_minor')::numeric) FROM driver_pay.draft_expense_sources(pg_temp.org(),pg_temp.drv(),current_date) x)=1001+617+1234+1234,'settlement uses repaid amounts';
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.draft_expense_sources(pg_temp.org(),pg_temp.drv(),current_date) x WHERE x->>'eligibility'<>'payable');
 ASSERT (SELECT count(*) FROM pg_proc WHERE proname='driver_pay_approve_expense')=1,'one signature';
 ASSERT NOT has_function_privilege('anon','public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid,text)','execute');
 ASSERT has_function_privilege('authenticated','public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid,text)','execute');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.expense_candidate(uuid,uuid,uuid)','execute');
END $$;
-- Going back while the rules are in use would overpay, so it is refused.
\set guard `sed -n '/^DO /,/^END /p' ../rollback/20261224090000_driver_pay_08_subcontractor_terms.down.sql`
SELECT pg_temp.denied(:'guard','DRIVER_PAY_08_IN_USE');
\ir ../migrations/20261224090000_driver_pay_08_subcontractor_terms.sql
ROLLBACK;
SELECT 'driver_pay_08_subcontractor_terms PASS';

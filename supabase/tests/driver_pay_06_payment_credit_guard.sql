-- Batch 06f: correction credits net against outstanding obligations; cash is
-- not allocated to a settlement that usable credit could pay; a verified zero
-- revision is permitted by the ledger constraint only with source evidence.
-- Synthetic trusted ledger fixtures inside the caller's rolled-back transaction.
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.expect_error_6f(p_sql text,p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
 IF SQLERRM !~* p_pattern THEN RAISE EXCEPTION 'expected /%/ got %',p_pattern,SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'unexpected success: %',p_sql;
END $$;
INSERT INTO public.organisations(id,name) VALUES('d0b6f000-0000-0000-0000-000000000a01','Synthetic Pay 06f');
INSERT INTO auth.users(id,email) VALUES('d0b6f000-0000-0000-0000-0000000000a1','06f-admin@example.test'),('d0b6f000-0000-0000-0000-0000000000d1','06f-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0b6f000-0000-0000-0000-0000000000a1','d0b6f000-0000-0000-0000-000000000a01','admin','active','06f-admin@example.test'),
 ('d0b6f000-0000-0000-0000-0000000000d1','d0b6f000-0000-0000-0000-000000000a01','driver','active','06f-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('d0b6f000-0000-0000-0000-00000000dd01','d0b6f000-0000-0000-0000-0000000000d1','d0b6f000-0000-0000-0000-000000000a01','Driver 06f');
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01',current_date-60,'Synthetic cutoff','Synthetic','d0b6f000-0000-0000-0000-0000000000a1',gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,0,current_date-60,'Synthetic','Fixture only',gen_random_uuid(),'d0b6f000-0000-0000-0000-0000000000a1');
-- S1 (oldest) 1000 due, S2 500 due, S3 2000 (the corrected line's settlement), all unpaid.
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
SELECT ('d0b6f000-0000-0000-0000-0000000005'||n)::uuid,'d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,g,0,g,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6f000-0000-0000-0000-0000000000a1',now()-make_interval(days=>d)
FROM (VALUES('01',1000,3),('02',500,2),('03',2000,1)) v(n,g,d);
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
VALUES('d0b6f000-0000-0000-0000-000000000603','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000503','expense',gen_random_uuid(),'{}',2000,0,2000);
CREATE FUNCTION pg_temp.due6f(p text) RETURNS numeric LANGUAGE sql AS $$
 SELECT (driver_pay.settlement_amounts(('d0b6f000-0000-0000-0000-0000000005'||p)::uuid)->>'due_minor')::numeric $$;

-- 1. S3 was paid in full, then corrected down by 1200: the 1200 credit is netted
-- against the oldest outstanding obligations straight away.
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6f000-0000-0000-0000-000000000700','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,2000,current_date,'BANK-06F-0','bank-06f-0',gen_random_uuid(),'fixture','Synthetic','d0b6f000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000700','d0b6f000-0000-0000-0000-000000000503',2000);
INSERT INTO driver_pay.settlement_corrections(id,org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
VALUES('d0b6f000-0000-0000-0000-000000000801','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000503','d0b6f000-0000-0000-0000-000000000603',-1200,0,-1200,0,'Synthetic','REV',gen_random_uuid(),'d0b6f000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,'correction','d0b6f000-0000-0000-0000-000000000801',1200);
DO $$ BEGIN
 ASSERT pg_temp.due6f('01')=0, 'oldest obligation fully offset by correction credit';
 ASSERT pg_temp.due6f('02')=300, 'remaining credit offsets the next obligation';
 ASSERT (SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a JOIN driver_pay.driver_credits c ON c.id=a.credit_id
  WHERE c.driver_profile_id='d0b6f000-0000-0000-0000-00000000dd01')=1200, 'whole credit applied, nothing invented';
 ASSERT (SELECT r->>'difference_minor' FROM driver_pay.reconcile_finance('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01') r)='0','ledger reconciles';
END $$;

-- 2a. Advance credits keep their existing behaviour: they offset later locks
-- and do not block cash against an already locked settlement.
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6f000-0000-0000-0000-000000000701','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,400,current_date,'BANK-06F-1','bank-06f-1',gen_random_uuid(),'fixture','Synthetic','d0b6f000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000701','d0b6f000-0000-0000-0000-000000000502',100);
INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,'payment','d0b6f000-0000-0000-0000-000000000701',300);
DO $$ BEGIN ASSERT pg_temp.due6f('02')=200; END $$;

-- 2b. Cash cannot be allocated while an unused correction credit could pay the
-- settlement. Netting is switched off for this one insert to reach the guard.
INSERT INTO driver_pay.settlement_corrections(id,org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
VALUES('d0b6f000-0000-0000-0000-000000000802','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000503','d0b6f000-0000-0000-0000-000000000603',-50,0,-50,0,'Synthetic','REV2',gen_random_uuid(),'d0b6f000-0000-0000-0000-0000000000a1');
ALTER TABLE driver_pay.driver_credits DISABLE TRIGGER correction_credit_netting;
INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,'correction','d0b6f000-0000-0000-0000-000000000802',50);
ALTER TABLE driver_pay.driver_credits ENABLE TRIGGER correction_credit_netting;
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6f000-0000-0000-0000-000000000702','d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,150,current_date,'BANK-06F-2','bank-06f-2',gen_random_uuid(),'fixture','Synthetic','d0b6f000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error_6f($q$INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000702','d0b6f000-0000-0000-0000-000000000502',150);$q$,'DRIVER_PAY_UNUSED_CREDIT_AVAILABLE');
DO $$ BEGIN
 ASSERT driver_pay.net_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,true)=50,'correction netting applies only the correction credit';
 ASSERT pg_temp.due6f('02')=150;
 ASSERT driver_pay.net_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2,true)=0,'netting is idempotent';
END $$;
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-000000000702','d0b6f000-0000-0000-0000-000000000502',150);
DO $$ BEGIN
 ASSERT pg_temp.due6f('02')=0;
 ASSERT (SELECT r->>'difference_minor' FROM driver_pay.reconcile_finance('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01') r)='0','ledger reconciles';
 ASSERT (SELECT r->>'available_credit_minor' FROM driver_pay.reconcile_finance('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01') r)='300','advance credit untouched';
END $$;

-- 3. The public netting action is admin-only, idempotent and audited.
CREATE FUNCTION pg_temp.as_user6f(p_uid text) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',p_uid,true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_uid,'role','authenticated')::text,true); $$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user6f(text),pg_temp.expect_error_6f(text,text) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user6f('d0b6f000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error_6f($q$SELECT public.driver_pay_apply_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2::smallint,'Net',gen_random_uuid())$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user6f('d0b6f000-0000-0000-0000-0000000000a1');
DO $$ DECLARE r uuid:=gen_random_uuid(); a jsonb; b jsonb; BEGIN
 a:=public.driver_pay_apply_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2::smallint,'Net synthetic',r);
 b:=public.driver_pay_apply_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','GBP',2::smallint,'Net synthetic',r);
 ASSERT a=b AND a->>'applied_minor'='0','exact retry returns the recorded result';
 PERFORM pg_temp.expect_error_6f(format($q$SELECT public.driver_pay_apply_available_credits('d0b6f000-0000-0000-0000-000000000a01','d0b6f000-0000-0000-0000-00000000dd01','EUR',2::smallint,'Net synthetic',%L)$q$,r),'DRIVER_PAY_REQUEST_CONFLICT');
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE entity_type='credit_netting' AND org_id='d0b6f000-0000-0000-0000-000000000a01')=1,'one audit event per request';
 ASSERT NOT has_function_privilege('anon','public.driver_pay_apply_available_credits(uuid,uuid,text,smallint,text,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.net_available_credits(uuid,uuid,text,integer,boolean)','EXECUTE');
END $$;

-- 4. A zero corrected amount needs verified source evidence (or a linked parent).
SELECT pg_temp.expect_error_6f($q$INSERT INTO driver_pay.correction_details(correction_id,org_id,correction_kind,original_net_minor,original_vat_minor,original_gross_minor,corrected_net_minor,corrected_vat_minor,corrected_gross_minor,evidence_reference,review_fingerprint)
 VALUES('d0b6f000-0000-0000-0000-000000000801','d0b6f000-0000-0000-0000-000000000a01','replacement',2000,0,2000,0,0,0,'EVID',repeat('a',64))$q$,'correction_positive_or_linked');
INSERT INTO driver_pay.correction_details(correction_id,org_id,correction_kind,original_net_minor,original_vat_minor,original_gross_minor,corrected_net_minor,corrected_vat_minor,corrected_gross_minor,evidence_reference,review_fingerprint,source_evidence_fingerprint)
VALUES('d0b6f000-0000-0000-0000-000000000801','d0b6f000-0000-0000-0000-000000000a01','replacement',2000,0,2000,0,0,0,'EVID',repeat('a',64),repeat('b',64));
\echo PASS: DRIVER PAY 06F CREDIT NETTING, PAYMENT GUARD AND VERIFIED ZERO

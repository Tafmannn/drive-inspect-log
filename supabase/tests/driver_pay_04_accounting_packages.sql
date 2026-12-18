\ir ../migrations/20261218101800_driver_pay_04_accounting_packages.sql
-- Separate synthetic organisation, with a nonzero historical closed month.
CREATE FUNCTION pg_temp.map_org() RETURNS uuid LANGUAGE sql AS $$ SELECT 'd0400000-0000-0000-0000-000000000a01'::uuid $$;
CREATE FUNCTION pg_temp.map_codes() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"driver_remuneration":"5001","driver_expense_reimbursements":"5002","verified_opening_balance":"2101","external_driver_transfers":"1200"}'::jsonb $$;
GRANT EXECUTE ON FUNCTION pg_temp.map_org(),pg_temp.map_codes() TO PUBLIC;
DO $$ DECLARE uid uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); dt date:=date_trunc('month',now())::date-5; actor uuid:='d0300000-0000-0000-0000-0000000000f1'; BEGIN
 INSERT INTO public.organisations(id,name) VALUES(pg_temp.map_org(),'Synthetic accountant fixture');
 INSERT INTO auth.users(id,email) VALUES(uid,'04-accountant-driver@example.test');
 INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES(uid,pg_temp.map_org(),'driver','active','04-accountant-driver@example.test') ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
 INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(d,uid,pg_temp.map_org(),'Synthetic accounting driver');
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id) VALUES(pg_temp.map_org(),d,dt,'Fixture','Synthetic',actor,gen_random_uuid());
 INSERT INTO driver_pay.opening_balances(id,org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by,created_at) VALUES(b,pg_temp.map_org(),d,'GBP',2,1234,dt,'Fixture','Synthetic',gen_random_uuid(),actor,dt+time '12:00');
 INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
 VALUES(s,pg_temp.map_org(),d,'opening_balance','GBP',2,1234,0,1234,'{}','synthetic','Fixture',gen_random_uuid(),actor,dt+time '12:00');
 INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor) VALUES(pg_temp.map_org(),s,'opening_balance',b,'{}',1234,0,1234);
 INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by,recorded_at)
 VALUES(p,pg_temp.map_org(),d,'GBP',2,1234,dt,'SYNTHETIC PAYMENT','SYNTHETIC PAYMENT',gen_random_uuid(),'test','Synthetic',actor,dt+time '13:00');
 INSERT INTO driver_pay.payment_allocations VALUES(pg_temp.map_org(),p,s,1234);
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT public.driver_pay_configure_accounting_map(pg_temp.ledger_org(),''xero'',pg_temp.map_codes(),''Fixture'',''Test'',gen_random_uuid())','PERMISSION_DENIED|SUPER_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT public.driver_pay_current_accounting_map(pg_temp.map_org())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_accounting_packages(pg_temp.map_org())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ DECLARE m jsonb; c jsonb; p jsonb; r jsonb; h jsonb; req uuid:=gen_random_uuid(); end_dt date:=date_trunc('month',now())::date; BEGIN
 m:=public.driver_pay_review_finance_close(pg_temp.map_org(),end_dt);
 ASSERT (m->>'unpaid_count')::int=0 AND (m->>'imbalance_count')::int=0;
 c:=public.driver_pay_close_finance_period(pg_temp.map_org(),end_dt,m->>'fingerprint','Synthetic month close',gen_random_uuid());
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_review_accounting_package(pg_temp.map_org(),%L)',c->>'id'),'DRIVER_PAY_ACCOUNT_MAPPING_REQUIRED');
 PERFORM pg_temp.denied('SELECT public.driver_pay_configure_accounting_map(pg_temp.map_org(),''xero'',''{"driver_remuneration":"=BAD"}'',''Fixture'',''Test'',gen_random_uuid())','DRIVER_PAY_INVALID_ACCOUNT_MAPPING');
 r:=public.driver_pay_configure_accounting_map(pg_temp.map_org(),'xero',pg_temp.map_codes(),'Synthetic accountant verification','Verified',req);
 ASSERT r->>'id'=public.driver_pay_configure_accounting_map(pg_temp.map_org(),'xero',pg_temp.map_codes(),'Synthetic accountant verification','Verified',req)->>'id';
 m:=public.driver_pay_review_accounting_package(pg_temp.map_org(),(c->>'id')::uuid);
 ASSERT jsonb_array_length(m->'rows')=2;
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'rows') x WHERE x->>'account_code'='2101' AND x->>'gross_minor'='1234');
 ASSERT NOT m::text LIKE '%Synthetic accounting driver%' AND NOT m::text LIKE '%SYNTHETIC PAYMENT%' AND NOT m::text LIKE '%driver_profile_id%';
 PERFORM public.driver_pay_configure_accounting_map(pg_temp.map_org(),'xero',pg_temp.map_codes()||'{"verified_opening_balance":"2102"}','Updated synthetic accountant verification','Verified',gen_random_uuid());
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_issue_accounting_package(pg_temp.map_org(),%L,%L,''Fixture'',gen_random_uuid())',c->>'id',m->>'fingerprint'),'DRIVER_PAY_ACCOUNTING_REVIEW_CHANGED');
 m:=public.driver_pay_review_accounting_package(pg_temp.map_org(),(c->>'id')::uuid);
 req:=gen_random_uuid();
 p:=public.driver_pay_issue_accounting_package(pg_temp.map_org(),(c->>'id')::uuid,m->>'fingerprint','Verified closed report',req);
 ASSERT p->>'id'=public.driver_pay_issue_accounting_package(pg_temp.map_org(),(c->>'id')::uuid,m->>'fingerprint','Verified closed report',req)->>'id';
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_review_accounting_package(pg_temp.map_org(),%L)',c->>'id'),'DRIVER_PAY_ACCOUNTING_PACKAGE_ALREADY_ISSUED');
 PERFORM public.driver_pay_configure_accounting_map(pg_temp.map_org(),'sage',pg_temp.map_codes(),'New destination','Verified',gen_random_uuid());
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_accounting_packages(pg_temp.map_org()) x WHERE x->'payload'->>'destination'='xero' AND x->'payload'->>'mapping_revision'='2' AND x->'handoff'='null'::jsonb);
 req:=gen_random_uuid();
 h:=public.driver_pay_confirm_accounting_handoff(pg_temp.map_org(),(p->>'id')::uuid,current_date,'ACCOUNTANT-SYNTH-1','Verified outside app',req);
 ASSERT h->>'id'=public.driver_pay_confirm_accounting_handoff(pg_temp.map_org(),(p->>'id')::uuid,current_date,'ACCOUNTANT-SYNTH-1','Verified outside app',req)->>'id';
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_confirm_accounting_handoff(pg_temp.map_org(),%L,current_date,''DUP'',''Test'',gen_random_uuid())',p->>'id'),'DRIVER_PAY_ACCOUNTING_HANDOFF_DUPLICATE');
 INSERT INTO ledger_fixture VALUES('accounting-pkg',p);
END $$;
RESET ROLE;
\ir ../migrations/20261218101800_driver_pay_04_accounting_packages.sql
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.accounting_packages WHERE org_id=pg_temp.map_org())=1;
 ASSERT NOT has_table_privilege('authenticated','driver_pay.accounting_packages','SELECT');
 ASSERT NOT has_table_privilege('service_role','driver_pay.accounting_mappings','INSERT');
END $$;
SELECT pg_temp.denied('UPDATE driver_pay.accounting_packages SET payload=''{}''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
\echo PASS: DRIVER PAY BATCH 04 ACCOUNTING MAPPINGS AND IMMUTABLE PACKAGES

-- Included within the disposable evidence/finance fixture transaction.
\ir ../migrations/20261218101200_driver_pay_03_automation.sql
SELECT pg_temp.make_driver('automation','[{"kind":"per_job","rate":"100","unit":"job"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('auto-work','automation',date_trunc('week',now())::date-5);
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT pg_temp.ledger_org(),driver_id,date_trunc('week',now())::date-7,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='automation';
CREATE FUNCTION pg_temp.auto_driver() RETURNS uuid LANGUAGE sql AS $$ SELECT driver_id FROM fixture_driver WHERE label='automation' $$;
CREATE FUNCTION pg_temp.auto_cfg(p_enabled boolean,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_configure_automation(pg_temp.ledger_org(),pg_temp.auto_driver(),p_enabled,'weekly',date_trunc('week',now())::date-7,7,'Synthetic schedule policy',p_req)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.auto_driver(),pg_temp.auto_cfg(boolean,uuid) TO PUBLIC;
DO $$ BEGIN
 ASSERT driver_pay.run_draft_scheduler()=0,'inert until configured';
 ASSERT NOT has_function_privilege('authenticated','driver_pay.run_draft_scheduler()','EXECUTE');
 ASSERT NOT has_table_privilege('authenticated','driver_pay.automation_settings','SELECT');
 ASSERT (SELECT count(*) FROM cron.job WHERE jobname='driver-pay-draft-scheduler')=1;
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_review_inbox(pg_temp.ledger_org())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_automation(pg_temp.ledger_org())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.auto_cfg(true)','PERMISSION_DENIED|SUPER_ADMIN_ONLY');
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_review_inbox(pg_temp.ledger_org()) e WHERE e->>'driver_profile_id'=pg_temp.auto_driver()::text AND e->>'code'='evidence_review_required');
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.denied('SELECT pg_temp.auto_cfg(true)','DRIVER_PAY_AUTOMATION_AGREEMENT_AND_OPENING_REQUIRED');
SELECT public.driver_pay_verify_opening_balance(pg_temp.ledger_org(),pg_temp.auto_driver(),'GBP',2::smallint,'0','Synthetic verified opening','Test only',gen_random_uuid());
DO $$ DECLARE cfg jsonb; req uuid:=gen_random_uuid(); BEGIN
 cfg:=pg_temp.auto_cfg(true,req);
 ASSERT cfg->>'id'=pg_temp.auto_cfg(true,req)->>'id';
 PERFORM pg_temp.denied(format('SELECT pg_temp.auto_cfg(false,%L)',req),'DRIVER_PAY_REQUEST_CONFLICT');
END $$;
RESET ROLE;
DO $$ DECLARE d driver_pay.settlement_drafts%ROWTYPE; BEGIN
 ASSERT driver_pay.run_draft_scheduler()=1;
 SELECT x.* INTO d FROM driver_pay.settlement_drafts x JOIN driver_pay.settlement_periods p ON p.id=x.period_id WHERE p.driver_profile_id=pg_temp.auto_driver();
 ASSERT d.created_by IS NULL AND jsonb_array_length(d.snapshot->'items')=0 AND jsonb_array_length(d.snapshot->'exceptions')>0;
 ASSERT EXISTS(SELECT 1 FROM driver_pay.audit_events x WHERE x.entity_id=d.id AND x.actor_user_id IS NULL AND x.actor_role='system');
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.driver_profile_id=pg_temp.auto_driver());
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.earning_events s WHERE s.driver_profile_id=pg_temp.auto_driver());
 ASSERT driver_pay.run_draft_scheduler()=0;
 ASSERT (SELECT count(*) FROM driver_pay.settlement_drafts x WHERE x.period_id=d.period_id)=1;
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_review_inbox(pg_temp.ledger_org()) e WHERE e->>'driver_profile_id'=pg_temp.auto_driver()::text AND e->>'code'='draft_exceptions');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_automation(pg_temp.ledger_org()) e WHERE e->>'driver_profile_id'=pg_temp.auto_driver()::text AND e->'health'->>'status'='caught_up');
END $$;
SELECT pg_temp.approve(pg_temp.record('auto-work'));
DO $$ DECLARE dr jsonb; m jsonb; BEGIN
 SELECT x INTO dr FROM public.driver_pay_list_settlement_drafts(pg_temp.ledger_org(),pg_temp.auto_driver()) x WHERE x->>'latest'='true';
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_review_settlement_lock(pg_temp.ledger_org(),%L)',dr->>'id'),'DRIVER_PAY_DRAFT_SOURCE_CHANGED');
 m:=public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),pg_temp.auto_driver(),'weekly',date_trunc('week',now())::date-7);
 ASSERT (m->'totals'->0->>'gross_minor')='10000';
 PERFORM public.driver_pay_prepare_settlement_draft(pg_temp.ledger_org(),pg_temp.auto_driver(),'weekly',date_trunc('week',now())::date-7,m->>'fingerprint','Staff refreshed reviewed draft',gen_random_uuid());
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT pg_temp.auto_cfg(false);
RESET ROLE;
DO $$ BEGIN ASSERT driver_pay.run_draft_scheduler()=0; END $$;
-- Populated reapplication preserves the revisions and persistent cron identity.
\ir ../migrations/20261218101200_driver_pay_03_automation.sql
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.automation_settings WHERE driver_profile_id=pg_temp.auto_driver())=2;
 ASSERT (SELECT count(*) FROM cron.job WHERE jobname='driver-pay-draft-scheduler')=1;
END $$;
\echo PASS: DRIVER PAY BATCH 03 DRAFT AUTOMATION AND INBOX

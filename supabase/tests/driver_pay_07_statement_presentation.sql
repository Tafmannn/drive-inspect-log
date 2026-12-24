-- Batch 07: display details are frozen beside the payload, whitelisted, and
-- never take part in the current/duplicate decisions. Runs inside
-- driver_pay_01_earnings.sql, after its ledger fixtures exist (rolled back).
\ir ../migrations/20261224010000_driver_pay_07_statement_presentation.sql
CREATE TEMP TABLE presentation_test AS
 SELECT s.id settlement_id,NULL::jsonb doc FROM driver_pay.locked_settlements s
 WHERE s.org_id=pg_temp.ledger_org() AND NOT driver_pay.unreversed_hold(s.id)
 AND EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id);
GRANT SELECT,UPDATE ON presentation_test TO PUBLIC;
DO $$ BEGIN ASSERT (SELECT count(*) FROM presentation_test)>0,'fixture: settlements to issue'; END $$;
UPDATE public.organisations SET legal_name='Synthetic Legal Name',registered_address='1 Test Street, Leeds',company_number='00000000',vat_number='GB000',vat_registered=false,main_contact_email='pay@example.test',main_contact_phone='0113 000 0000' WHERE id=pg_temp.ledger_org();
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
UPDATE presentation_test SET doc=public.driver_pay_issue_statement(pg_temp.ledger_org(),settlement_id,gen_random_uuid());
RESET ROLE;
DO $$ DECLARE t record; n integer; keys text[]; job_lines integer; BEGIN
 FOR t IN SELECT * FROM presentation_test LOOP
  n:=jsonb_array_length(t.doc->'payload'->'items');
  ASSERT n=jsonb_array_length(t.doc->'presentation'->'items'),'one display entry per item';
  -- Same order: the payload's generic wording must agree with each kind.
  ASSERT NOT EXISTS(SELECT 1 FROM generate_series(0,n-1) i WHERE (t.doc->'payload'->'items'->i->>'description') IS DISTINCT FROM
   CASE t.doc->'presentation'->'items'->i->>'kind' WHEN 'expense' THEN 'Expense reimbursement' WHEN 'opening_balance' THEN 'Verified opening balance' WHEN 'correction' THEN 'Financial correction' ELSE 'Driver earnings' END),'items align';
  ASSERT NOT (t.doc->'payload' ? 'presentation') AND NOT (t.doc->'payload' ? 'business'),'payload is unchanged';
  ASSERT t.doc->'payload'=driver_pay.statement_payload((SELECT s FROM driver_pay.locked_settlements s WHERE s.id=t.settlement_id));
  ASSERT t.doc->'presentation'->'business'->>'company_number' IS NULL,'placeholder company number hidden';
  ASSERT t.doc->'presentation'->'business'->>'vat_number' IS NULL,'VAT number hidden when not registered';
  ASSERT t.doc->'presentation'->'business'->>'legal_name'='Synthetic Legal Name';
 END LOOP;
 SELECT array_agg(DISTINCT k) INTO keys FROM presentation_test p,jsonb_array_elements(p.doc->'presentation'->'items') x,jsonb_object_keys(x) k;
 ASSERT keys <@ ARRAY['kind','category','job_ref','vehicle_reg','from_town','to_town','leg','legs'],'only whitelisted fields: '||keys::text;
 SELECT count(*) INTO job_lines FROM presentation_test p,jsonb_array_elements(p.doc->'presentation'->'items') x WHERE x->>'vehicle_reg' IS NOT NULL;
 ASSERT job_lines>0,'job lines carry the registration';
END $$;
-- Editing the organisation or job afterwards changes neither the issued
-- statement nor whether it is still current.
UPDATE public.organisations SET main_contact_phone='0113 999 9999' WHERE id=pg_temp.ledger_org();
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE t record; x jsonb; BEGIN
 FOR t IN SELECT * FROM presentation_test LOOP
  SELECT s INTO x FROM public.driver_pay_list_statements(pg_temp.ledger_org(),t.settlement_id) s WHERE s->>'id'=t.doc->>'id';
  ASSERT x->'presentation'=t.doc->'presentation','listed statement keeps its issued details';
  ASSERT public.driver_pay_statement_source(pg_temp.ledger_org(),(t.doc->>'id')::uuid)->'presentation'=t.doc->'presentation','PDF source keeps its issued details';
  ASSERT (SELECT (f->>'current')::boolean FROM jsonb_array_elements(public.driver_pay_statement_delivery_status(pg_temp.ledger_org(),t.settlement_id)->'files') f WHERE f->>'statement_id'=t.doc->>'id'),'still current';
 END LOOP;
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied(format('SELECT public.driver_pay_issue_statement(pg_temp.ledger_org(),%L,gen_random_uuid())',(SELECT settlement_id FROM presentation_test LIMIT 1)),'DRIVER_PAY_ADMIN_ONLY');
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT has_function_privilege('authenticated','driver_pay.statement_presentation(driver_pay.locked_settlements)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.statement_line_detail(uuid,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.driver_pay_issue_statement(uuid,uuid,uuid)','EXECUTE');
END $$;
\echo PASS: DRIVER PAY 07 STATEMENT DISPLAY DETAILS

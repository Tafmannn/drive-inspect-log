DO $$ BEGIN IF EXISTS(SELECT 1 FROM driver_pay.statement_files) OR EXISTS(SELECT 1 FROM driver_pay.statement_recipients) OR EXISTS(SELECT 1 FROM driver_pay.statement_deliveries) THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_HISTORY_REQUIRES_FORWARD_FIX'; END IF; END $$;
DROP FUNCTION IF EXISTS public.driver_pay_finish_statement_delivery(uuid,uuid,text,text,text);
DROP FUNCTION IF EXISTS public.driver_pay_claim_statement_delivery(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_request_statement_delivery(uuid,uuid,uuid,text,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_statement_delivery_status(uuid,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_verify_statement_recipient(uuid,uuid,text,boolean,text,text,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_archive_statement_pdf(uuid,uuid,uuid,text,text);
DROP FUNCTION IF EXISTS public.driver_pay_statement_source(uuid,uuid);
DROP FUNCTION IF EXISTS driver_pay.statement_actor_allowed(uuid,uuid,text);
DROP TABLE IF EXISTS driver_pay.statement_deliveries;
DROP TABLE IF EXISTS driver_pay.statement_recipients;
DROP TABLE IF EXISTS driver_pay.statement_files;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.statements.send','driver_pay.statements.recipient');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.statements.send','driver_pay.statements.recipient');

CREATE OR REPLACE FUNCTION driver_pay.statement_payload(s driver_pay.locked_settlements) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('settlement_id',s.id,'organisation',s.organisation_name,
 'driver_name',s.driver_name,
 'kind',s.kind,'approved_at',s.approved_at,'currency',s.currency,'currency_exponent',s.currency_exponent,'gross_minor',s.gross_minor::text,
 'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text,'summary',driver_pay.settlement_amounts(s.id),
 'period',(SELECT jsonb_build_object('starts_on',p.starts_on,'ends_before',p.ends_before,'cycle',p.cycle) FROM driver_pay.settlement_periods p WHERE p.id=s.period_id),
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('description',CASE l.source_kind WHEN 'expense' THEN 'Expense reimbursement' WHEN 'opening_balance' THEN 'Verified opening balance' WHEN 'correction' THEN 'Financial correction' ELSE 'Driver earnings' END,
 'service_date',l.snapshot->>'source_date','net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,'gross_minor',l.gross_minor::text) ORDER BY l.snapshot->>'source_date',l.id) FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id),'[]'::jsonb),
 'corrections',coalesce((SELECT jsonb_agg(jsonb_build_object('date',(c.created_at AT TIME ZONE 'Europe/London')::date,'gross_minor',c.gross_delta::text,'applied_minor',c.reduction_minor::text) ORDER BY c.created_at,c.id) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),'[]'::jsonb),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('date',p.paid_on,'amount_minor',a.amount_minor::text,'reversed',EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=p.id)) ORDER BY p.paid_on,p.id)
 FROM driver_pay.payment_allocations a JOIN driver_pay.external_payments p ON p.id=a.payment_id WHERE a.settlement_id=s.id),'[]'::jsonb))
$$;

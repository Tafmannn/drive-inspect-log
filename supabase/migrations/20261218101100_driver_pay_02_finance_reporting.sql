-- Batch 02: documented opening balances, statements and account-level exports.
-- No automatic email or real bank integration. Exports are neutral review
-- files, not a jurisdiction-specific tax return or an unapproved Xero upload.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.statements.issue','Issue driver statements','driver_pay','Create private, immutable statement snapshots for staff download',true,now()),
 ('driver_pay.opening.configure','Verify opening balances','driver_pay','Super-admin only, explicit verified opening balance at pilot cutoff',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.key,r.role='super_admin' OR (r.role='admin' AND k.key='driver_pay.statements.issue'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.statements.issue'),('driver_pay.opening.configure')) k(key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.opening_balances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,driver_profile_id uuid NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 signed_minor numeric(20,0) NOT NULL, cutoff date NOT NULL, reference text NOT NULL, reason text NOT NULL,
 request_id uuid NOT NULL,created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,driver_profile_id,currency,currency_exponent),UNIQUE(org_id,request_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.issued_statements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,settlement_id uuid NOT NULL,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),request_id uuid NOT NULL,issued_by uuid NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 UNIQUE(org_id,request_id)
);
CREATE INDEX IF NOT EXISTS issued_statements_settlement_idx ON driver_pay.issued_statements(settlement_id,issued_at);
ALTER TABLE driver_pay.opening_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.issued_statements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.opening_balances,driver_pay.issued_statements FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS opening_balances_immutable ON driver_pay.opening_balances;
CREATE TRIGGER opening_balances_immutable BEFORE UPDATE OR DELETE ON driver_pay.opening_balances FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS opening_balances_no_truncate ON driver_pay.opening_balances;
CREATE TRIGGER opening_balances_no_truncate BEFORE TRUNCATE ON driver_pay.opening_balances FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS issued_statements_immutable ON driver_pay.issued_statements;
CREATE TRIGGER issued_statements_immutable BEFORE UPDATE OR DELETE ON driver_pay.issued_statements FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS issued_statements_no_truncate ON driver_pay.issued_statements;
CREATE TRIGGER issued_statements_no_truncate BEFORE TRUNCATE ON driver_pay.issued_statements FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

ALTER TABLE driver_pay.locked_settlements DROP CONSTRAINT IF EXISTS locked_settlements_kind_check;
ALTER TABLE driver_pay.locked_settlements ADD CONSTRAINT locked_settlements_kind_check CHECK(kind IN ('regular','urgent_reimbursement','correction','opening_balance'));
ALTER TABLE driver_pay.locked_settlement_lines DROP CONSTRAINT IF EXISTS locked_settlement_lines_source_kind_check;
ALTER TABLE driver_pay.locked_settlement_lines ADD CONSTRAINT locked_settlement_lines_source_kind_check CHECK(source_kind IN ('earning','expense','correction','opening_balance'));

CREATE OR REPLACE FUNCTION driver_pay.source_current(p_org uuid,p_kind text,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE st text;
BEGIN
 IF p_kind='earning' THEN SELECT driver_pay.earning_state(e) INTO st FROM driver_pay.earning_events e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='expense' THEN SELECT driver_pay.expense_eligibility(e) INTO st FROM driver_pay.expense_approvals e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='correction' THEN SELECT 'payable' INTO st FROM driver_pay.settlement_corrections e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='opening_balance' THEN SELECT 'payable' INTO st FROM driver_pay.opening_balances e WHERE e.id=p_id AND e.org_id=p_org;
 END IF;
 RETURN coalesce(st,'held:DRIVER_PAY_MISSING_SOURCE');
END $$;
-- Explicit zero is valid; never infer it from a missing opening balance.
CREATE OR REPLACE FUNCTION public.driver_pay_verify_opening_balance(p_org_id uuid,p_driver_profile_id uuid,p_currency text,p_currency_exponent smallint,p_signed_minor text,p_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; b driver_pay.opening_balances%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; cutoff date; amount numeric; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.opening.configure');
 IF actor.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_signed_minor IS NULL OR p_signed_minor !~ '^(0|-?[1-9][0-9]{0,14})$' OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 1 AND 500
 OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2)
 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_OPENING_BALANCE' USING ERRCODE='22023'; END IF;
 amount:=p_signed_minor::numeric;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 SELECT * INTO b FROM driver_pay.opening_balances WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(b.driver_profile_id,b.currency,b.currency_exponent,b.signed_minor,b.reference,b.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_currency,p_currency_exponent,amount,btrim(p_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(b)||jsonb_build_object('signed_minor',b.signed_minor::text);
 END IF;
 PERFORM driver_pay.ledger_open_date(p_org_id,cutoff);
 IF NOT EXISTS(SELECT 1 FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id AND v.currency=p_currency AND v.currency_exponent=p_currency_exponent AND v.effective_from<=now() AND v.effective_from<((cutoff+1)::timestamp AT TIME ZONE 'Europe/London')) THEN RAISE EXCEPTION 'DRIVER_PAY_OPENING_AGREEMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 OR EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 OR EXISTS(SELECT 1 FROM driver_pay.opening_balances WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 THEN RAISE EXCEPTION 'DRIVER_PAY_OPENING_ALREADY_ESTABLISHED' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
 VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,amount,cutoff,btrim(p_reference),btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO b;
 IF amount>0 THEN
  m:=jsonb_build_object('opening_balance_id',b.id,'cutoff',cutoff,'signed_minor',amount::text,'reference',b.reference);
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,p_driver_profile_id,'opening_balance',p_currency,p_currency_exponent,amount,0,amount,m,driver_pay.pay_hash(m),b.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO s;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,s.id,'opening_balance',b.id,m||jsonb_build_object('source_date',cutoff,'event_kind','opening_balance'),amount,0,amount);
 ELSIF amount<0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,'opening_credit',b.id,-amount);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'opening_balance',b.id,'verified',b.reason,to_jsonb(b));
 RETURN to_jsonb(b)||jsonb_build_object('signed_minor',b.signed_minor::text);
END $$;

-- All new obligations/transactions require explicit opening verification.
-- The opening-balance RPC inserts its verified row before creating its lock.
CREATE OR REPLACE FUNCTION driver_pay.require_opening_balance() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM driver_pay.opening_balances b WHERE b.org_id=NEW.org_id AND b.driver_profile_id=NEW.driver_profile_id AND b.currency=NEW.currency AND b.currency_exponent=NEW.currency_exponent) THEN
  RAISE EXCEPTION 'DRIVER_PAY_VERIFIED_OPENING_REQUIRED' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS require_verified_opening ON driver_pay.locked_settlements;
CREATE TRIGGER require_verified_opening BEFORE INSERT ON driver_pay.locked_settlements FOR EACH ROW EXECUTE FUNCTION driver_pay.require_opening_balance();
DROP TRIGGER IF EXISTS require_verified_opening ON driver_pay.external_payments;
CREATE TRIGGER require_verified_opening BEFORE INSERT ON driver_pay.external_payments FOR EACH ROW EXECUTE FUNCTION driver_pay.require_opening_balance();

CREATE OR REPLACE FUNCTION public.driver_pay_list_opening_balances(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT jsonb_build_object('id',b.id,'driver_profile_id',b.driver_profile_id,'currency',b.currency,'currency_exponent',b.currency_exponent,'signed_minor',b.signed_minor::text,'cutoff',b.cutoff,'reference',b.reference)
 FROM driver_pay.opening_balances b WHERE b.org_id=p_org_id AND (p_driver_profile_id IS NULL OR b.driver_profile_id=p_driver_profile_id) ORDER BY b.created_at,b.id;
END $$;

-- Driver-facing content whitelist. No planned/actual mileage, variance,
-- job/customer revenue, rates, evidence paths, internal reasons or audit.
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
CREATE OR REPLACE FUNCTION public.driver_pay_issue_statement(p_org_id uuid,p_settlement_id uuid,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; s driver_pay.locked_settlements%ROWTYPE; r driver_pay.issued_statements%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_ID_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=p_settlement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO r FROM driver_pay.issued_statements WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF r.settlement_id<>s.id THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
 END IF;
 IF driver_pay.unreversed_hold(s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_SOURCE_HELD' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.issued_statements(org_id,settlement_id,payload,request_id,issued_by)
 VALUES(p_org_id,s.id,driver_pay.statement_payload(s),p_request_id,actor.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'driver_statement',r.id,'issued','Staff requested statement for download',jsonb_build_object('settlement_id',s.id,'payload_hash',driver_pay.pay_hash(r.payload)));
 RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_statements(p_org_id uuid,p_settlement_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 RETURN QUERY SELECT jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload) FROM driver_pay.issued_statements r WHERE r.org_id=p_org_id AND r.settlement_id=p_settlement_id ORDER BY r.issued_at DESC,r.id;
END $$;

-- Accounting export groups by logical account and currency; excludes all
-- personal identifiers. The accountant maps accounts to their chart of
-- accounts. Gross expense receipts are not treated as reclaimable input VAT.
CREATE OR REPLACE FUNCTION driver_pay.finance_account_totals(p_org uuid,p_from date,p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH accrual AS (
 SELECT CASE l.source_kind WHEN 'expense' THEN 'driver_expense_reimbursements' WHEN 'opening_balance' THEN 'verified_opening_balance' ELSE 'driver_remuneration' END account,
 s.currency,s.currency_exponent,l.net_minor net,l.vat_minor vat,l.gross_minor gross
 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.locked_settlements s ON s.id=l.settlement_id
 WHERE s.org_id=p_org AND s.kind<>'correction' AND (s.approved_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 UNION ALL SELECT CASE l.source_kind WHEN 'expense' THEN 'driver_expense_reimbursements' WHEN 'opening_balance' THEN 'verified_opening_balance' ELSE 'driver_remuneration' END,
 s.currency,s.currency_exponent,c.net_delta,c.vat_delta,c.gross_delta
 FROM driver_pay.settlement_corrections c JOIN driver_pay.locked_settlements s ON s.id=c.settlement_id JOIN driver_pay.locked_settlement_lines l ON l.id=c.line_id
 WHERE c.org_id=p_org AND (c.created_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 UNION ALL SELECT 'verified_opening_balance',b.currency,b.currency_exponent,b.signed_minor,0,b.signed_minor FROM driver_pay.opening_balances b
 WHERE b.org_id=p_org AND b.signed_minor<0 AND (b.created_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 ), cash AS (
 SELECT 'external_driver_transfers' account,p.currency,p.currency_exponent,p.amount_minor gross FROM driver_pay.external_payments p WHERE p.org_id=p_org AND p.paid_on BETWEEN p_from AND p_to
 UNION ALL SELECT 'external_driver_transfers',p.currency,p.currency_exponent,-p.amount_minor FROM driver_pay.payment_reversals r JOIN driver_pay.external_payments p ON p.id=r.payment_id WHERE r.org_id=p_org AND r.reversed_on BETWEEN p_from AND p_to
 ), groups AS (
 SELECT 'approval_date' basis,account,currency,currency_exponent,sum(net)::text net_minor,sum(vat)::text vat_minor,sum(gross)::text gross_minor FROM accrual GROUP BY 1,2,3,4
 UNION ALL SELECT 'cash_date',account,currency,currency_exponent,NULL,NULL,sum(gross)::text FROM cash GROUP BY 1,2,3,4
 )
 SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY basis,account,currency,currency_exponent),'[]'::jsonb) FROM groups g
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_finance_export(p_org_id uuid,p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<p_from OR p_to-p_from>366 OR p_to>(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_REPORT_PERIOD' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.org_id=p_org_id AND (s.approved_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to AND driver_pay.unreversed_hold(s.id)) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPORT_HELD_SETTLEMENTS' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('from',p_from,'to',p_to,'rows',driver_pay.finance_account_totals(p_org_id,p_from,p_to));
END $$;

-- Reconciliation equation by driver and currency:
-- signed approved obligations - net external cash = outstanding - unused credits.
-- Corrected positive supplementary locks are included through the correction
-- ledger once, not a second time as new accrual. Opening credits are not cash.
CREATE OR REPLACE FUNCTION driver_pay.reconcile_finance(p_org uuid,p_driver uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH entries AS (
 SELECT s.driver_profile_id,s.currency,s.currency_exponent,CASE WHEN s.kind='correction' THEN 0 ELSE s.gross_minor END AS obligations,
  0::numeric AS cash,(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric AS due,0::numeric AS credit
 FROM driver_pay.locked_settlements s WHERE s.org_id=p_org AND (p_driver IS NULL OR s.driver_profile_id=p_driver)
 UNION ALL SELECT s.driver_profile_id,s.currency,s.currency_exponent,c.gross_delta,0,0,0 FROM driver_pay.settlement_corrections c
 JOIN driver_pay.locked_settlements s ON s.id=c.settlement_id WHERE c.org_id=p_org AND (p_driver IS NULL OR s.driver_profile_id=p_driver)
 UNION ALL SELECT b.driver_profile_id,b.currency,b.currency_exponent,b.signed_minor,0,0,0 FROM driver_pay.opening_balances b WHERE b.org_id=p_org AND b.signed_minor<=0 AND (p_driver IS NULL OR b.driver_profile_id=p_driver)
 UNION ALL SELECT p.driver_profile_id,p.currency,p.currency_exponent,0,p.amount_minor,0,0 FROM driver_pay.external_payments p
 WHERE p.org_id=p_org AND (p_driver IS NULL OR p.driver_profile_id=p_driver) AND NOT EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=p.id)
 UNION ALL SELECT c.driver_profile_id,c.currency,c.currency_exponent,0,0,0,
 c.amount_minor-coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.credit_id=c.id),0)
 FROM driver_pay.driver_credits c WHERE c.org_id=p_org AND (p_driver IS NULL OR c.driver_profile_id=p_driver)
 AND NOT(c.source_kind='payment' AND EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=c.source_id))
 ), totals AS (
 SELECT driver_profile_id,currency,currency_exponent,sum(obligations) AS obligations,sum(cash) AS cash,sum(due) AS due,sum(credit) AS credit FROM entries GROUP BY 1,2,3
 )
 SELECT jsonb_build_object('driver_profile_id',driver_profile_id,'currency',currency,'currency_exponent',currency_exponent,
 'obligations_minor',obligations::text,'cash_minor',cash::text,'outstanding_minor',due::text,'available_credit_minor',credit::text,
 'difference_minor',(obligations-cash-due+credit)::text) FROM totals ORDER BY driver_profile_id,currency,currency_exponent
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_reconcile_finance(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY SELECT driver_pay.reconcile_finance(p_org_id,p_driver_profile_id);
END $$;
REVOKE ALL ON FUNCTION driver_pay.reconcile_finance(uuid,uuid),public.driver_pay_reconcile_finance(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_reconcile_finance(uuid,uuid) TO authenticated;

ALTER TABLE driver_pay.finance_closes ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE OR REPLACE FUNCTION driver_pay.close_candidate(p_org uuid,p_end date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE prior date; m jsonb; held_count bigint; unpaid_count bigint; imbalance_count bigint;
BEGIN
 IF p_end IS NULL OR NOT isfinite(p_end) OR extract(day FROM p_end)<>1 OR p_end>date_trunc('month',now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLOSE_DATE' USING ERRCODE='22023'; END IF;
 SELECT max(ends_before) INTO prior FROM driver_pay.finance_closes WHERE org_id=p_org;
 IF prior IS NOT NULL AND p_end<>(prior+interval '1 month')::date THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSE_SEQUENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT count(*) FILTER (WHERE (driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric>0),
 count(*) FILTER (WHERE driver_pay.unreversed_hold(s.id)) INTO unpaid_count,held_count
 FROM driver_pay.locked_settlements s LEFT JOIN driver_pay.settlement_periods p ON p.id=s.period_id
 WHERE s.org_id=p_org AND ((s.approved_at AT TIME ZONE 'Europe/London')::date<p_end OR p.ends_before<=p_end);
 SELECT count(*) INTO imbalance_count FROM driver_pay.reconcile_finance(p_org,NULL) x WHERE (x->>'difference_minor')::numeric<>0;
 m:=jsonb_build_object('ends_before',p_end,'unpaid_count',unpaid_count,'held_count',held_count,'imbalance_count',imbalance_count,'rows',driver_pay.finance_account_totals(p_org,(p_end-interval '1 month')::date,p_end-1));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_finance_close(p_org_id uuid,p_ends_before date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a record;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.close');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 RETURN driver_pay.close_candidate(p_org_id,p_ends_before);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_close_finance_period(p_org_id uuid,p_ends_before date,p_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; r driver_pay.finance_closes%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.close');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':finance-close',0));
 SELECT * INTO r FROM driver_pay.finance_closes WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.ends_before,r.snapshot->>'fingerprint',r.reason) IS DISTINCT FROM ROW(p_ends_before,p_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(r);
 END IF;
 m:=driver_pay.close_candidate(p_org_id,p_ends_before);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSE_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 IF (m->>'imbalance_count')::bigint>0 THEN RAISE EXCEPTION 'DRIVER_PAY_FINANCE_IMBALANCE' USING ERRCODE='22023'; END IF;
 IF (m->>'unpaid_count')::bigint>0 OR (m->>'held_count')::bigint>0 THEN RAISE EXCEPTION 'DRIVER_PAY_UNPAID_OR_HELD_SETTLEMENTS' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.finance_closes(org_id,ends_before,reason,request_id,closed_by,snapshot) VALUES(p_org_id,p_ends_before,btrim(p_reason),p_request_id,a.user_id,m) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(a.user_id,a.role,p_org_id,'finance_close',r.id,'closed',r.reason,to_jsonb(r));
 RETURN to_jsonb(r);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_finance_closes(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 RETURN QUERY SELECT to_jsonb(c) FROM driver_pay.finance_closes c WHERE c.org_id=p_org_id ORDER BY ends_before DESC;
END $$;
REVOKE ALL ON FUNCTION driver_pay.require_opening_balance(),driver_pay.statement_payload(driver_pay.locked_settlements),driver_pay.finance_account_totals(uuid,date,date),driver_pay.close_candidate(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_verify_opening_balance(uuid,uuid,text,smallint,text,text,text,uuid),public.driver_pay_list_opening_balances(uuid,uuid),
 public.driver_pay_issue_statement(uuid,uuid,uuid),public.driver_pay_list_statements(uuid,uuid),public.driver_pay_finance_export(uuid,date,date),
 public.driver_pay_review_finance_close(uuid,date),public.driver_pay_close_finance_period(uuid,date,text,text,uuid),public.driver_pay_list_finance_closes(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_verify_opening_balance(uuid,uuid,text,smallint,text,text,text,uuid),public.driver_pay_list_opening_balances(uuid,uuid),
 public.driver_pay_issue_statement(uuid,uuid,uuid),public.driver_pay_list_statements(uuid,uuid),public.driver_pay_finance_export(uuid,date,date),
 public.driver_pay_review_finance_close(uuid,date),public.driver_pay_close_finance_period(uuid,date,text,text,uuid),public.driver_pay_list_finance_closes(uuid) TO authenticated;

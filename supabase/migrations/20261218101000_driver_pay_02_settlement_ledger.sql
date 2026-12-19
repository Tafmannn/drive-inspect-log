-- Batch 02: immutable obligations, external cash records, credits and compensations.
-- No bank API, no automated payment, no production/pilot enablement.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.settlements.approve','Approve and lock settlements','driver_pay','Approve reviewed current obligations',true,now()),
 ('driver_pay.payments.view','View payments','driver_pay','View cash and credit history',true,now()),
 ('driver_pay.payments.record','Record external payments','driver_pay','Record and allocate transfers already made externally',true,now()),
 ('driver_pay.payments.reverse','Reverse payment records','driver_pay','Append verified bank reversal records',true,now()),
 ('driver_pay.settlements.correct','Correct locked settlements','driver_pay','Append reviewed source reversals and compensations',true,now()),
 ('driver_pay.finance.export','Export approved finance','driver_pay','Export approved aggregate account totals',true,now()),
 ('driver_pay.finance.close','Close finance period','driver_pay','Super-admin only period close',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.key,r.role='super_admin' OR (r.role='admin' AND k.key<>'driver_pay.finance.close'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.settlements.approve'),('driver_pay.payments.view'),('driver_pay.payments.record'),('driver_pay.payments.reverse'),('driver_pay.settlements.correct'),('driver_pay.finance.export'),('driver_pay.finance.close')) k(key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.locked_settlements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
 driver_name text NOT NULL, organisation_name text NOT NULL,
 draft_id uuid, period_id uuid, kind text NOT NULL CHECK(kind IN ('regular','urgent_reimbursement','correction')),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 net_minor numeric(20,0) NOT NULL, vat_minor numeric(20,0) NOT NULL, gross_minor numeric(20,0) NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'), review_fingerprint text NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), request_id uuid NOT NULL,
 approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 FOREIGN KEY(draft_id,org_id) REFERENCES driver_pay.settlement_drafts(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(period_id,org_id) REFERENCES driver_pay.settlement_periods(id,org_id) ON DELETE RESTRICT,
 CHECK((kind='regular')=(draft_id IS NOT NULL AND period_id IS NOT NULL)), CHECK(net_minor+vat_minor=gross_minor),
 UNIQUE(org_id,request_id), UNIQUE(id,org_id), UNIQUE(period_id), UNIQUE(draft_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.locked_settlement_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, settlement_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('earning','expense','correction')), source_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 net_minor numeric(20,0) NOT NULL, vat_minor numeric(20,0) NOT NULL, gross_minor numeric(20,0) NOT NULL,
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 CHECK(net_minor+vat_minor=gross_minor), UNIQUE(org_id,source_kind,source_id), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.external_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 amount_minor numeric(20,0) NOT NULL CHECK(amount_minor>0), paid_on date NOT NULL CHECK(isfinite(paid_on)),
 bank_reference text NOT NULL, reference_key text NOT NULL, request_id uuid NOT NULL,
 request_fingerprint text NOT NULL, reason text NOT NULL, recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,reference_key), UNIQUE(org_id,request_id), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.payment_allocations (
 org_id uuid NOT NULL, payment_id uuid NOT NULL, settlement_id uuid NOT NULL, amount_minor numeric(20,0) NOT NULL CHECK(amount_minor>0),
 FOREIGN KEY(payment_id,org_id) REFERENCES driver_pay.external_payments(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 PRIMARY KEY(payment_id,settlement_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.payment_reversals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, payment_id uuid NOT NULL,
 reversed_on date NOT NULL CHECK(isfinite(reversed_on)), reference_key text NOT NULL, bank_reference text NOT NULL,
 reason text NOT NULL, request_id uuid NOT NULL, recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(payment_id,org_id) REFERENCES driver_pay.external_payments(id,org_id) ON DELETE RESTRICT,
 UNIQUE(payment_id), UNIQUE(org_id,reference_key), UNIQUE(org_id,request_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.settlement_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, settlement_id uuid NOT NULL, line_id uuid NOT NULL,
 net_delta numeric(20,0) NOT NULL, vat_delta numeric(20,0) NOT NULL, gross_delta numeric(20,0) NOT NULL,
 reduction_minor numeric(20,0) NOT NULL CHECK(reduction_minor>=0), reason text NOT NULL, review_reference text NOT NULL,
 request_id uuid NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(line_id,org_id) REFERENCES driver_pay.locked_settlement_lines(id,org_id) ON DELETE RESTRICT,
 CHECK(net_delta+vat_delta=gross_delta), CHECK(reduction_minor<=greatest(-gross_delta,0)),
 UNIQUE(line_id), UNIQUE(org_id,request_id), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.driver_credits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 source_kind text NOT NULL CHECK(source_kind IN ('payment','correction','negative_settlement','opening_credit')),
 source_id uuid NOT NULL, amount_minor numeric(20,0) NOT NULL CHECK(amount_minor>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,source_kind,source_id), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.credit_allocations (
 org_id uuid NOT NULL, credit_id uuid NOT NULL, settlement_id uuid NOT NULL, amount_minor numeric(20,0) NOT NULL CHECK(amount_minor>0),
 FOREIGN KEY(credit_id,org_id) REFERENCES driver_pay.driver_credits(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 PRIMARY KEY(credit_id,settlement_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.finance_closes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 ends_before date NOT NULL CHECK(isfinite(ends_before) AND extract(day FROM ends_before)=1), reason text NOT NULL,
 request_id uuid NOT NULL, closed_by uuid NOT NULL, closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(org_id,ends_before), UNIQUE(org_id,request_id)
);
CREATE INDEX IF NOT EXISTS locked_settlements_driver_idx ON driver_pay.locked_settlements(org_id,driver_profile_id,approved_at);
CREATE INDEX IF NOT EXISTS locked_source_settlement_idx ON driver_pay.locked_settlement_lines(settlement_id);
CREATE INDEX IF NOT EXISTS external_payments_driver_idx ON driver_pay.external_payments(org_id,driver_profile_id,paid_on);
CREATE INDEX IF NOT EXISTS payment_allocation_settlement_idx ON driver_pay.payment_allocations(settlement_id);
CREATE INDEX IF NOT EXISTS credit_allocation_settlement_idx ON driver_pay.credit_allocations(settlement_id);
CREATE INDEX IF NOT EXISTS settlement_correction_lock_idx ON driver_pay.settlement_corrections(settlement_id);
CREATE INDEX IF NOT EXISTS driver_credits_driver_idx ON driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,created_at);
DO $guard$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['locked_settlements','locked_settlement_lines','external_payments','payment_allocations','payment_reversals','settlement_corrections','driver_credits','credit_allocations','finance_closes'] LOOP
  EXECUTE format('ALTER TABLE driver_pay.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON driver_pay.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('DROP TRIGGER IF EXISTS ledger_immutable ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON driver_pay.%I FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS ledger_no_truncate ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON driver_pay.%I FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
 END LOOP;
END $guard$;

-- Snapshot the verified identity at approval, so later name changes or
-- driver archive/transfer cannot silently alter a historical statement.
CREATE OR REPLACE FUNCTION driver_pay.stamp_settlement_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 SELECT d.full_name,o.name INTO NEW.driver_name,NEW.organisation_name
 FROM public.driver_profiles d JOIN public.organisations o ON o.id=d.org_id
 WHERE d.id=NEW.driver_profile_id AND d.org_id=NEW.org_id;
 IF NOT FOUND OR nullif(btrim(NEW.driver_name),'') IS NULL OR nullif(btrim(NEW.organisation_name),'') IS NULL THEN
  RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_IDENTITY_REVIEW_REQUIRED' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS settlement_identity_stamp ON driver_pay.locked_settlements;
CREATE TRIGGER settlement_identity_stamp BEFORE INSERT ON driver_pay.locked_settlements FOR EACH ROW EXECUTE FUNCTION driver_pay.stamp_settlement_identity();
REVOKE ALL ON FUNCTION driver_pay.stamp_settlement_identity() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION driver_pay.ledger_lock(p_org uuid,p_driver uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended(p_org::text||':finance-close',0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':driver:'||p_driver::text,0));
END $$;
CREATE OR REPLACE FUNCTION driver_pay.ledger_open_date(p_org uuid,p_date date) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF p_date IS NULL OR NOT isfinite(p_date) OR p_date>(now() AT TIME ZONE 'Europe/London')::date OR
 EXISTS(SELECT 1 FROM driver_pay.finance_closes c WHERE c.org_id=p_org AND p_date<c.ends_before)
 THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSED_OR_INVALID_FINANCE_DATE' USING ERRCODE='22023'; END IF;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.require_ledger_request(p_request uuid,p_reason text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF p_request IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.source_current(p_org uuid,p_kind text,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE st text;
BEGIN
 IF p_kind='earning' THEN SELECT driver_pay.earning_state(e) INTO st FROM driver_pay.earning_events e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='expense' THEN SELECT driver_pay.expense_eligibility(e) INTO st FROM driver_pay.expense_approvals e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='correction' THEN SELECT 'payable' INTO st FROM driver_pay.settlement_corrections e WHERE e.id=p_id AND e.org_id=p_org;
 END IF;
 RETURN coalesce(st,'held:DRIVER_PAY_MISSING_SOURCE');
END $$;
CREATE OR REPLACE FUNCTION driver_pay.unreversed_hold(p_settlement uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=p_settlement
  AND NOT EXISTS(SELECT 1 FROM driver_pay.settlement_corrections c WHERE c.line_id=l.id)
  AND driver_pay.source_current(l.org_id,l.source_kind,l.source_id)<>'payable')
$$;
CREATE OR REPLACE FUNCTION driver_pay.settlement_amounts(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH sums AS (SELECT s.gross_minor,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.payment_allocations a WHERE a.settlement_id=s.id AND NOT EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=a.payment_id)),0) AS cash,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.settlement_id=s.id),0) AS credits,
  coalesce((SELECT sum(c.reduction_minor) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),0) AS reductions
 FROM driver_pay.locked_settlements s WHERE s.id=p_id),
 balances AS (SELECT *, greatest(gross_minor,0)-cash-credits-reductions AS due FROM sums)
 SELECT jsonb_build_object('cash_minor',cash::text,'credit_minor',credits::text,'reduction_minor',reductions::text,'due_minor',due::text,
 'payment_status',CASE WHEN due=0 THEN 'fully_paid' WHEN cash+credits>0 THEN 'partially_paid' ELSE 'unpaid' END,'has_hold',driver_pay.unreversed_hold(p_id)) FROM balances
$$;
CREATE OR REPLACE FUNCTION driver_pay.available_credits(p_org uuid,p_driver uuid,p_currency text,p_exponent integer)
RETURNS TABLE(id uuid,remaining numeric) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT c.id,c.amount_minor-coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.credit_id=c.id),0)
 FROM driver_pay.driver_credits c WHERE c.org_id=p_org AND c.driver_profile_id=p_driver AND c.currency=p_currency AND c.currency_exponent=p_exponent
 AND NOT (c.source_kind='payment' AND EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=c.source_id))
 AND c.amount_minor>coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.credit_id=c.id),0)
 ORDER BY c.created_at,c.id
$$;
CREATE OR REPLACE FUNCTION driver_pay.credit_preview(p_org uuid,p_driver uuid,p_currency text,p_exp integer,p_gross numeric) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('available_minor',coalesce(sum(remaining),0)::text,'offset_minor',least(greatest(p_gross,0),coalesce(sum(remaining),0))::text,
 'credits',coalesce(jsonb_agg(jsonb_build_object('id',id,'remaining',remaining::text) ORDER BY id),'[]'::jsonb))
 FROM driver_pay.available_credits(p_org,p_driver,p_currency,p_exp)
$$;
CREATE OR REPLACE FUNCTION driver_pay.apply_lock_credits(s driver_pay.locked_settlements) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c record; remaining numeric:=greatest(s.gross_minor,0); amount numeric;
BEGIN
 IF s.gross_minor<0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(s.org_id,s.driver_profile_id,s.currency,s.currency_exponent,'negative_settlement',s.id,-s.gross_minor);
 END IF;
 FOR c IN SELECT * FROM driver_pay.available_credits(s.org_id,s.driver_profile_id,s.currency,s.currency_exponent) LOOP
  EXIT WHEN remaining<=0;
  amount:=least(remaining,c.remaining);
  INSERT INTO driver_pay.credit_allocations VALUES(s.org_id,c.id,s.id,amount);
  remaining:=remaining-amount;
 END LOOP;
END $$;

-- Existing draft save cannot mutate a locked period even if an old client calls it.
CREATE OR REPLACE FUNCTION driver_pay.guard_locked_draft() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.period_id=NEW.period_id) THEN
  RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LOCKED' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.snapshot->'items') i JOIN driver_pay.locked_settlement_lines l
  ON l.org_id=NEW.org_id AND l.source_kind=i->>'kind' AND l.source_id=(i->>'source_id')::uuid) THEN
  RAISE EXCEPTION 'DRIVER_PAY_SOURCE_ALREADY_LOCKED' USING ERRCODE='23505';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS settlement_draft_lock_guard ON driver_pay.settlement_drafts;
CREATE TRIGGER settlement_draft_lock_guard BEFORE INSERT ON driver_pay.settlement_drafts FOR EACH ROW EXECUTE FUNCTION driver_pay.guard_locked_draft();

-- Remove already locked sources (including exceptional standalone expenses)
-- from payable draft inputs, without rewriting any previous draft.
CREATE OR REPLACE FUNCTION driver_pay.draft_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT i FROM (
  SELECT jsonb_build_object('kind','earning','source_id',e.id,'source_date',e.period_end,'service_start',e.period_start,
   'approved_at',e.created_at,'cycle',v.settlement_cycle,'currency',e.currency,'currency_exponent',e.currency_exponent,
   'net_minor',e.net_minor::text,'vat_minor',e.vat_minor::text,'gross_minor',e.gross_minor::text,'eligibility',driver_pay.earning_state(e),'event_kind',e.event_kind) AS i
  FROM driver_pay.earning_events e JOIN driver_pay.agreement_versions v ON v.id=e.agreement_version_id AND v.org_id=e.org_id
  WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.period_end<p_end
  UNION ALL SELECT driver_pay.draft_expense_sources(p_org_id,p_driver_id,p_end)
 ) q WHERE NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=p_org_id AND l.source_kind=i->>'kind' AND l.source_id=(i->>'source_id')::uuid)
$$;

CREATE OR REPLACE FUNCTION driver_pay.lock_candidate(p_org uuid,p_draft uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d driver_pay.settlement_drafts%ROWTYPE; p driver_pay.settlement_periods%ROWTYPE; current_snapshot jsonb; total jsonb; m jsonb;
BEGIN
 SELECT * INTO d FROM driver_pay.settlement_drafts WHERE id=p_draft AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM driver_pay.settlement_periods WHERE id=d.period_id AND org_id=p_org;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements WHERE period_id=p.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LOCKED' USING ERRCODE='22023'; END IF;
 IF d.revision<>(SELECT max(revision) FROM driver_pay.settlement_drafts WHERE period_id=p.id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_NOT_LATEST' USING ERRCODE='22023'; END IF;
 current_snapshot:=driver_pay.draft_candidate(p_org,p.driver_profile_id,p.cycle,p.starts_on);
 IF current_snapshot->>'fingerprint' IS DISTINCT FROM d.fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_SOURCE_CHANGED' USING ERRCODE='22023'; END IF;
 -- Unapproved personal expenses may be deferred explicitly. All other
 -- unknown/held/missing source exceptions are critical and block approval.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(current_snapshot->'exceptions') x WHERE x->>'exception'<>'expense_approval_required') THEN
  RAISE EXCEPTION 'DRIVER_PAY_CRITICAL_SETTLEMENT_EXCEPTION' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(current_snapshot->'totals')<>1 THEN RAISE EXCEPTION 'DRIVER_PAY_SINGLE_CURRENCY_NONEMPTY_DRAFT_REQUIRED' USING ERRCODE='22023'; END IF;
 total:=current_snapshot->'totals'->0;
 m:=jsonb_build_object('draft_id',d.id,'driver_profile_id',p.driver_profile_id,'snapshot',current_snapshot,'total',total,
  'credit',driver_pay.credit_preview(p_org,p.driver_profile_id,total->>'currency',(total->>'currency_exponent')::int,(total->>'gross_minor')::numeric));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_settlement_lock(p_org_id uuid,p_draft_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.approve');
 RETURN driver_pay.lock_candidate(p_org_id,p_draft_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_approve_settlement(p_org_id uuid,p_draft_id uuid,p_fingerprint text,p_acknowledge_expenses boolean,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; d driver_pay.settlement_drafts%ROWTYPE; p driver_pay.settlement_periods%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 m jsonb; total jsonb; i jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.approve');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 SELECT * INTO d FROM driver_pay.settlement_drafts WHERE id=p_draft_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM driver_pay.settlement_periods WHERE id=d.period_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,p.driver_profile_id);
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(s.draft_id,s.review_fingerprint,s.reason,s.snapshot->>'acknowledge_expenses') IS DISTINCT FROM ROW(p_draft_id,p_fingerprint,btrim(p_reason),p_acknowledge_expenses::text) THEN
   RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text);
 END IF;
 m:=driver_pay.lock_candidate(p_org_id,p_draft_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_LOCK_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 IF p_acknowledge_expenses IS NULL OR (jsonb_array_length(m->'snapshot'->'exceptions')>0 AND NOT p_acknowledge_expenses) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_ACKNOWLEDGEMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 total:=m->'total';
 INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,draft_id,period_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
 VALUES(p_org_id,p.driver_profile_id,d.id,p.id,'regular',total->>'currency',(total->>'currency_exponent')::smallint,(total->>'net_minor')::numeric,(total->>'vat_minor')::numeric,(total->>'gross_minor')::numeric,m||jsonb_build_object('acknowledge_expenses',p_acknowledge_expenses),p_fingerprint,btrim(p_reason),p_request_id,actor.user_id)
 RETURNING * INTO s;
 FOR i IN SELECT x FROM jsonb_array_elements(m->'snapshot'->'items') x LOOP
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,s.id,i->>'kind',(i->>'source_id')::uuid,i,(i->>'net_minor')::numeric,(i->>'vat_minor')::numeric,(i->>'gross_minor')::numeric);
 END LOOP;
 PERFORM driver_pay.apply_lock_credits(s);
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'locked_settlement',s.id,'approved',s.reason,to_jsonb(s));
 RETURN to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.urgent_candidate(p_org uuid,p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE a driver_pay.expense_approvals%ROWTYPE; cutoff date; item jsonb; m jsonb;
BEGIN
 SELECT * INTO a FROM driver_pay.expense_approvals WHERE id=p_approval AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org AND driver_profile_id=a.driver_profile_id;
 IF NOT FOUND OR a.expense_date<cutoff OR a.expense_date>(now() AT TIME ZONE 'Europe/London')::date OR driver_pay.expense_eligibility(a)<>'payable' THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_ELIGIBLE' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines WHERE org_id=p_org AND source_kind='expense' AND source_id=a.id) THEN
  RAISE EXCEPTION 'DRIVER_PAY_SOURCE_ALREADY_LOCKED' USING ERRCODE='23505'; END IF;
 SELECT x INTO item FROM driver_pay.draft_expense_sources(p_org,a.driver_profile_id,a.expense_date+1) x WHERE x->>'source_id'=a.id::text;
 m:=jsonb_build_object('item',item,'driver_profile_id',a.driver_profile_id,'credit',driver_pay.credit_preview(p_org,a.driver_profile_id,a.currency,a.currency_exponent,a.gross_minor));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_urgent_reimbursement(p_org_id uuid,p_approval_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.approve');
 RETURN driver_pay.urgent_candidate(p_org_id,p_approval_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_approve_urgent_reimbursement(p_org_id uuid,p_approval_id uuid,p_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; a driver_pay.expense_approvals%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.approve');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 SELECT * INTO a FROM driver_pay.expense_approvals WHERE id=p_approval_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,a.driver_profile_id);
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(s.kind,s.snapshot->'item'->>'source_id',s.review_fingerprint,s.reason) IS DISTINCT FROM ROW('urgent_reimbursement'::text,p_approval_id::text,p_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text);
 END IF;
 m:=driver_pay.urgent_candidate(p_org_id,p_approval_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_LOCK_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
 VALUES(p_org_id,a.driver_profile_id,'urgent_reimbursement',a.currency,a.currency_exponent,a.gross_minor,0,a.gross_minor,m,p_fingerprint,btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO s;
 INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
 VALUES(p_org_id,s.id,'expense',a.id,m->'item',a.gross_minor,0,a.gross_minor);
 PERFORM driver_pay.apply_lock_credits(s);
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'locked_settlement',s.id,'urgent_reimbursement_approved',s.reason,to_jsonb(s));
 RETURN to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.payment_reference(p_ref text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE canonical text;
BEGIN
 IF p_ref IS NULL OR length(p_ref)>200 THEN RAISE EXCEPTION 'DRIVER_PAY_BANK_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 canonical:=btrim(upper(regexp_replace(p_ref,'[[:space:]]+',' ','g')));
 IF canonical='' THEN RAISE EXCEPTION 'DRIVER_PAY_BANK_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN canonical;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.parse_positive_minor(p_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF p_value IS NULL OR p_value !~ '^[1-9][0-9]{0,14}$' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_MINOR_AMOUNT' USING ERRCODE='22023'; END IF;
 RETURN p_value::numeric;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.payment_json(p driver_pay.external_payments) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(p)||jsonb_build_object('amount_minor',p.amount_minor::text,'gross_minor',p.amount_minor::text,
 'allocations',coalesce((SELECT jsonb_agg(jsonb_build_object('settlement_id',a.settlement_id,'amount_minor',a.amount_minor::text) ORDER BY a.settlement_id) FROM driver_pay.payment_allocations a WHERE a.payment_id=p.id),'[]'::jsonb),
 'advance_minor',coalesce((SELECT c.amount_minor FROM driver_pay.driver_credits c WHERE c.source_kind='payment' AND c.source_id=p.id),0)::text,
 'reversal',(SELECT to_jsonb(r) FROM driver_pay.payment_reversals r WHERE r.payment_id=p.id))
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_record_payment(p_org_id uuid,p_driver_profile_id uuid,p_currency text,p_currency_exponent smallint,p_amount_minor text,p_paid_on date,p_bank_reference text,p_allocations jsonb,p_confirm_credit boolean,p_confirm_similar boolean,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; p driver_pay.external_payments%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; a jsonb; total numeric:=0;
 amount numeric; allocated numeric; ref text; fp text; cutoff date;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.record');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 amount:=driver_pay.parse_positive_minor(p_amount_minor); ref:=driver_pay.payment_reference(p_bank_reference);
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2)
  OR jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' OR jsonb_array_length(p_allocations)>100 OR p_confirm_credit IS NULL OR p_confirm_similar IS NULL THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_PAYMENT' USING ERRCODE='22023'; END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':cash-ref:'||ref,0));
 fp:=driver_pay.pay_hash(jsonb_build_array(p_driver_profile_id,p_currency,p_currency_exponent,p_amount_minor,p_paid_on,ref,p_allocations,p_confirm_credit,p_confirm_similar,btrim(p_reason)));
 SELECT * INTO p FROM driver_pay.external_payments WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF p.request_fingerprint<>fp THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.payment_json(p);
 END IF;
 PERFORM driver_pay.ledger_open_date(p_org_id,p_paid_on);
 IF p_paid_on<cutoff THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_BEFORE_CUTOFF' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE org_id=p_org_id AND reference_key=ref) OR EXISTS(SELECT 1 FROM driver_pay.payment_reversals WHERE org_id=p_org_id AND reference_key=ref) THEN
  RAISE EXCEPTION 'DRIVER_PAY_BANK_REFERENCE_DUPLICATE' USING ERRCODE='23505'; END IF;
 IF NOT p_confirm_similar AND EXISTS(SELECT 1 FROM driver_pay.external_payments e WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_profile_id AND e.paid_on=p_paid_on AND e.amount_minor=amount AND e.currency=p_currency AND e.currency_exponent=p_currency_exponent AND NOT EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=e.id)) THEN
  RAISE EXCEPTION 'DRIVER_PAY_POSSIBLE_DUPLICATE_CONFIRM_REQUIRED' USING ERRCODE='22023'; END IF;
 FOR a IN SELECT x FROM jsonb_array_elements(p_allocations) x LOOP
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR NOT (a ? 'settlement_id' AND a ? 'amount_minor') OR jsonb_typeof(a->'amount_minor') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_ALLOCATION' USING ERRCODE='22023'; END IF;
  allocated:=driver_pay.parse_positive_minor(a->>'amount_minor');
  SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=(a->>'settlement_id')::uuid AND org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
  IF driver_pay.unreversed_hold(s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_SOURCE_HELD' USING ERRCODE='22023'; END IF;
  IF p_paid_on<(s.approved_at AT TIME ZONE 'Europe/London')::date OR allocated>(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_ALLOCATION_AMOUNT_OR_DATE' USING ERRCODE='22023'; END IF;
  total:=total+allocated;
 END LOOP;
 IF (SELECT count(DISTINCT x->>'settlement_id') FROM jsonb_array_elements(p_allocations) x)<>jsonb_array_length(p_allocations) OR total>amount THEN RAISE EXCEPTION 'DRIVER_PAY_ALLOCATION_TOTAL_INVALID' USING ERRCODE='22023'; END IF;
 IF total<amount AND NOT p_confirm_credit THEN RAISE EXCEPTION 'DRIVER_PAY_ADVANCE_CONFIRMATION_REQUIRED' USING ERRCODE='22023'; END IF;
 -- A standalone advance must use an explicitly verified agreement currency.
 IF total=0 AND NOT EXISTS(SELECT 1 FROM (
  SELECT v.currency,v.currency_exponent FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id
  AND v.effective_from<=now() AND v.effective_from<((p_paid_on+1)::timestamp AT TIME ZONE 'Europe/London') ORDER BY v.effective_from DESC LIMIT 1
 ) a WHERE a.currency=p_currency AND a.currency_exponent=p_currency_exponent) THEN
  RAISE EXCEPTION 'DRIVER_PAY_ADVANCE_AGREEMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.external_payments(org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
 VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,amount,p_paid_on,btrim(p_bank_reference),ref,p_request_id,fp,btrim(p_reason),actor.user_id) RETURNING * INTO p;
 FOR a IN SELECT x FROM jsonb_array_elements(p_allocations) x LOOP
  INSERT INTO driver_pay.payment_allocations VALUES(p_org_id,p.id,(a->>'settlement_id')::uuid,(a->>'amount_minor')::numeric);
 END LOOP;
 IF total<amount THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,'payment',p.id,amount-total);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'external_payment',p.id,'recorded',p.reason,driver_pay.payment_json(p));
 RETURN driver_pay.payment_json(p);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_reverse_payment(p_org_id uuid,p_payment_id uuid,p_reversed_on date,p_bank_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; p driver_pay.external_payments%ROWTYPE; r driver_pay.payment_reversals%ROWTYPE; ref text;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.reverse');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason); ref:=driver_pay.payment_reference(p_bank_reference);
 SELECT * INTO p FROM driver_pay.external_payments WHERE id=p_payment_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p.driver_profile_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':cash-ref:'||ref,0));
 SELECT * INTO r FROM driver_pay.payment_reversals WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.payment_id,r.reversed_on,r.reference_key,r.reason) IS DISTINCT FROM ROW(p.id,p_reversed_on,ref,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.payment_json(p);
 END IF;
 PERFORM driver_pay.ledger_open_date(p_org_id,p_reversed_on);
 IF p_reversed_on<p.paid_on THEN RAISE EXCEPTION 'DRIVER_PAY_REVERSAL_BEFORE_PAYMENT' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.payment_reversals WHERE payment_id=p.id) THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_ALREADY_REVERSED' USING ERRCODE='23505'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.payment_reversals WHERE org_id=p_org_id AND reference_key=ref) OR EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE org_id=p_org_id AND reference_key=ref) THEN RAISE EXCEPTION 'DRIVER_PAY_BANK_REFERENCE_DUPLICATE' USING ERRCODE='23505'; END IF;
 -- A consumed advance or a subsequent compensation requires a separately
 -- reviewed multi-ledger reconciliation, never a destructive reversal.
 IF EXISTS(SELECT 1 FROM driver_pay.driver_credits c JOIN driver_pay.credit_allocations a ON a.credit_id=c.id WHERE c.source_kind='payment' AND c.source_id=p.id)
 OR EXISTS(SELECT 1 FROM driver_pay.payment_allocations a JOIN driver_pay.settlement_corrections c ON c.settlement_id=a.settlement_id WHERE a.payment_id=p.id)
 THEN RAISE EXCEPTION 'DRIVER_PAY_REVERSAL_RECONCILIATION_REQUIRED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.payment_reversals(org_id,payment_id,reversed_on,reference_key,bank_reference,reason,request_id,recorded_by)
 VALUES(p_org_id,p.id,p_reversed_on,ref,btrim(p_bank_reference),btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'external_payment',p.id,'reversed',r.reason,to_jsonb(r));
 RETURN driver_pay.payment_json(p);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.correction_candidate(p_org uuid,p_line uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; reduction numeric; m jsonb; due numeric;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org;
 IF l.source_kind='correction' OR EXISTS(SELECT 1 FROM driver_pay.settlement_corrections WHERE line_id=l.id) THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
 due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
 reduction:=least(due,greatest(l.gross_minor,0));
 m:=jsonb_build_object('line_id',l.id,'settlement_id',s.id,'currency',s.currency,'currency_exponent',s.currency_exponent,'gross_minor',(-l.gross_minor)::text,
 'net_minor',(-l.net_minor)::text,'vat_minor',(-l.vat_minor)::text,'reduction_minor',reduction::text,'credit_minor',greatest(l.gross_minor-reduction,0)::text,
 'additional_payable_minor',greatest(-l.gross_minor,0)::text,'source_state',driver_pay.source_current(p_org,l.source_kind,l.source_id),
 'new_lock_credit',driver_pay.credit_preview(p_org,s.driver_profile_id,s.currency,s.currency_exponent,greatest(-l.gross_minor,0)));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_correction(p_org_id uuid,p_line_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 RETURN driver_pay.correction_candidate(p_org_id,p_line_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_approve_correction(p_org_id uuid,p_line_id uuid,p_fingerprint text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; c driver_pay.settlement_corrections%ROWTYPE; additional driver_pay.locked_settlements%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO c FROM driver_pay.settlement_corrections WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  -- Original review fingerprint is immutable in the audit record.
  IF ROW(c.line_id,c.review_reference,c.reason) IS DISTINCT FROM ROW(p_line_id,btrim(p_review_reference),btrim(p_reason)) OR NOT EXISTS(
   SELECT 1 FROM driver_pay.audit_events a WHERE a.entity_id=c.id AND a.entity_type='settlement_correction' AND a.new_values->>'fingerprint'=p_fingerprint) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(c)||jsonb_build_object('gross_delta',c.gross_delta::text,'net_delta',c.net_delta::text,'vat_delta',c.vat_delta::text,'reduction_minor',c.reduction_minor::text);
 END IF;
 m:=driver_pay.correction_candidate(p_org_id,p_line_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_corrections(org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
 VALUES(p_org_id,s.id,l.id,-l.net_minor,-l.vat_minor,-l.gross_minor,(m->>'reduction_minor')::numeric,btrim(p_reason),btrim(p_review_reference),p_request_id,actor.user_id) RETURNING * INTO c;
 IF (m->>'credit_minor')::numeric>0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,s.driver_profile_id,s.currency,s.currency_exponent,'correction',c.id,(m->>'credit_minor')::numeric);
 ELSIF c.gross_delta>0 THEN
  -- Reversing a negative line creates a separately tracked positive obligation.
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,s.driver_profile_id,'correction',s.currency,s.currency_exponent,c.net_delta,c.vat_delta,c.gross_delta,m,p_fingerprint,c.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO additional;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,additional.id,'correction',c.id,m,c.net_delta,c.vat_delta,c.gross_delta);
  PERFORM driver_pay.apply_lock_credits(additional);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'settlement_correction',c.id,'approved',c.reason,m||jsonb_build_object('correction',to_jsonb(c)));
 RETURN to_jsonb(c)||jsonb_build_object('gross_delta',c.gross_delta::text,'net_delta',c.net_delta::text,'vat_delta',c.vat_delta::text,'reduction_minor',c.reduction_minor::text);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.locked_json(s driver_pay.locked_settlements) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text,
 'period',(SELECT to_jsonb(p) FROM driver_pay.settlement_periods p WHERE p.id=s.period_id),
 'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'source_kind',l.source_kind,'source_id',l.source_id,'source_date',l.snapshot->>'source_date',
 'event_kind',l.snapshot->>'event_kind','gross_minor',l.gross_minor::text,'net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,
 'state',CASE WHEN EXISTS(SELECT 1 FROM driver_pay.settlement_corrections c WHERE c.line_id=l.id) THEN 'corrected' ELSE driver_pay.source_current(l.org_id,l.source_kind,l.source_id) END) ORDER BY l.id)
 FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id),'[]'::jsonb),
 'corrections',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'gross_delta',c.gross_delta::text,'reduction_minor',c.reduction_minor::text,'created_at',c.created_at,'reason',c.reason) ORDER BY c.created_at,c.id) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),'[]'::jsonb))
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_locked_settlements(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT driver_pay.locked_json(s) FROM driver_pay.locked_settlements s WHERE s.org_id=p_org_id AND (p_driver_profile_id IS NULL OR s.driver_profile_id=p_driver_profile_id) ORDER BY s.approved_at DESC,s.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_payments(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY SELECT driver_pay.payment_json(p) FROM driver_pay.external_payments p WHERE p.org_id=p_org_id AND (p_driver_profile_id IS NULL OR p.driver_profile_id=p_driver_profile_id) ORDER BY p.paid_on DESC,p.recorded_at DESC,p.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_credits(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY SELECT jsonb_build_object('id',c.id,'driver_profile_id',c.driver_profile_id,'currency',c.currency,'currency_exponent',c.currency_exponent,'source_kind',c.source_kind,
  'gross_minor',c.amount_minor::text,'remaining_minor',CASE WHEN c.source_kind='payment' AND EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=c.source_id) THEN '0' ELSE (c.amount_minor-coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.credit_id=c.id),0))::text END,'created_at',c.created_at)
 FROM driver_pay.driver_credits c WHERE c.org_id=p_org_id AND (p_driver_profile_id IS NULL OR c.driver_profile_id=p_driver_profile_id) ORDER BY c.created_at DESC,c.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_settlement_drafts(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT to_jsonb(d)||jsonb_build_object('period',to_jsonb(p),'status',CASE WHEN s.draft_id=d.id THEN 'locked' WHEN s.id IS NOT NULL THEN 'superseded' ELSE 'draft' END,'latest',d.revision=(SELECT max(x.revision) FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id),'locked_id',s.id)
 FROM driver_pay.settlement_drafts d JOIN driver_pay.settlement_periods p ON p.id=d.period_id AND p.org_id=d.org_id LEFT JOIN driver_pay.locked_settlements s ON s.period_id=p.id
 WHERE d.org_id=p_org_id AND (p_driver_profile_id IS NULL OR p.driver_profile_id=p_driver_profile_id) ORDER BY p.starts_on DESC,d.revision DESC,d.id;
END $$;

-- All private helpers and new public functions deny API roles by default.
REVOKE ALL ON FUNCTION driver_pay.ledger_lock(uuid,uuid),driver_pay.ledger_open_date(uuid,date),driver_pay.require_ledger_request(uuid,text),
 driver_pay.source_current(uuid,text,uuid),driver_pay.unreversed_hold(uuid),driver_pay.settlement_amounts(uuid),driver_pay.available_credits(uuid,uuid,text,integer),driver_pay.credit_preview(uuid,uuid,text,integer,numeric),
 driver_pay.apply_lock_credits(driver_pay.locked_settlements),driver_pay.guard_locked_draft(),driver_pay.lock_candidate(uuid,uuid),driver_pay.urgent_candidate(uuid,uuid),
 driver_pay.payment_reference(text),driver_pay.parse_positive_minor(text),driver_pay.payment_json(driver_pay.external_payments),driver_pay.correction_candidate(uuid,uuid),driver_pay.locked_json(driver_pay.locked_settlements)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_review_settlement_lock(uuid,uuid),public.driver_pay_approve_settlement(uuid,uuid,text,boolean,text,uuid),
 public.driver_pay_review_urgent_reimbursement(uuid,uuid),public.driver_pay_approve_urgent_reimbursement(uuid,uuid,text,text,uuid),
 public.driver_pay_record_payment(uuid,uuid,text,smallint,text,date,text,jsonb,boolean,boolean,text,uuid),public.driver_pay_reverse_payment(uuid,uuid,date,text,text,uuid),
 public.driver_pay_review_correction(uuid,uuid),public.driver_pay_approve_correction(uuid,uuid,text,text,text,uuid),
 public.driver_pay_list_locked_settlements(uuid,uuid),public.driver_pay_list_payments(uuid,uuid),public.driver_pay_list_credits(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_review_settlement_lock(uuid,uuid),public.driver_pay_approve_settlement(uuid,uuid,text,boolean,text,uuid),
 public.driver_pay_review_urgent_reimbursement(uuid,uuid),public.driver_pay_approve_urgent_reimbursement(uuid,uuid,text,text,uuid),
 public.driver_pay_record_payment(uuid,uuid,text,smallint,text,date,text,jsonb,boolean,boolean,text,uuid),public.driver_pay_reverse_payment(uuid,uuid,date,text,text,uuid),
 public.driver_pay_review_correction(uuid,uuid),public.driver_pay_approve_correction(uuid,uuid,text,text,text,uuid),
 public.driver_pay_list_locked_settlements(uuid,uuid),public.driver_pay_list_payments(uuid,uuid),public.driver_pay_list_credits(uuid,uuid) TO authenticated;

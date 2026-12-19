-- Account codes are explicitly verified with the accountant. This is a
-- neutral, immutable transfer package (not a Xero journal or API upload).
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.accounting.configure','Configure accounting mappings','driver_pay','Super admin verifies destination and logical account codes',true,now()),
 ('driver_pay.accounting.issue','Issue accounting packages','driver_pay','Issue closed-month aggregate export and record verified external handoff',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.key,r.role='super_admin' OR (r.role='admin' AND k.key='driver_pay.accounting.issue'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.accounting.configure'),('driver_pay.accounting.issue')) k(key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.accounting_mappings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),destination text NOT NULL CHECK(destination IN ('xero','quickbooks','sage','other')),
 codes jsonb NOT NULL CHECK(jsonb_typeof(codes)='object'),verified_reference text NOT NULL,reason text NOT NULL,
 request_id uuid NOT NULL,created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(org_id,revision),UNIQUE(org_id,request_id),UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.accounting_packages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 finance_close_id uuid NOT NULL REFERENCES driver_pay.finance_closes(id) ON DELETE RESTRICT,
 mapping_id uuid NOT NULL, payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 fingerprint text NOT NULL, reason text NOT NULL,request_id uuid NOT NULL,issued_by uuid NOT NULL,issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(mapping_id,org_id) REFERENCES driver_pay.accounting_mappings(id,org_id) ON DELETE RESTRICT,
 UNIQUE(finance_close_id),UNIQUE(org_id,request_id),UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.accounting_handoffs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,package_id uuid NOT NULL,
 external_reference text NOT NULL,reference_key text NOT NULL,handed_off_on date NOT NULL CHECK(isfinite(handed_off_on)),reason text NOT NULL,
 request_id uuid NOT NULL,recorded_by uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(package_id,org_id) REFERENCES driver_pay.accounting_packages(id,org_id) ON DELETE RESTRICT,
 UNIQUE(package_id),UNIQUE(org_id,request_id),UNIQUE(org_id,reference_key)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['accounting_mappings','accounting_packages','accounting_handoffs'] LOOP
  EXECUTE format('ALTER TABLE driver_pay.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON driver_pay.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('DROP TRIGGER IF EXISTS immutable ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON driver_pay.%I FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS no_truncate ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON driver_pay.%I FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.account_code_map_valid(p_codes jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_codes) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 RETURN (SELECT count(*)=4 AND bool_and(k IN ('driver_remuneration','driver_expense_reimbursements','verified_opening_balance','external_driver_transfers') AND jsonb_typeof(v)='string' AND (v#>>'{}') ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$') FROM jsonb_each(p_codes) m(k,v));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_configure_accounting_map(p_org_id uuid,p_destination text,p_codes jsonb,p_verified_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; r driver_pay.accounting_mappings%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.accounting.configure');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_destination IS NULL OR p_destination NOT IN ('xero','quickbooks','sage','other') OR NOT driver_pay.account_code_map_valid(p_codes)
 OR p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500
 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_ACCOUNT_MAPPING' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':accounting-packages',0));
 SELECT * INTO r FROM driver_pay.accounting_mappings WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.destination,r.codes,r.verified_reference,r.reason) IS DISTINCT FROM ROW(p_destination,p_codes,btrim(p_verified_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(r);
 END IF;
 INSERT INTO driver_pay.accounting_mappings(org_id,revision,destination,codes,verified_reference,reason,request_id,created_by)
 VALUES(p_org_id,coalesce((SELECT max(revision) FROM driver_pay.accounting_mappings WHERE org_id=p_org_id),0)+1,p_destination,p_codes,btrim(p_verified_reference),btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(a.user_id,a.role,p_org_id,'accounting_mapping',r.id,'verified',r.reason,to_jsonb(r));
 RETURN to_jsonb(r);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_current_accounting_map(p_org_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r driver_pay.accounting_mappings%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 SELECT * INTO r FROM driver_pay.accounting_mappings WHERE org_id=p_org_id ORDER BY revision DESC LIMIT 1;
 RETURN CASE WHEN FOUND THEN jsonb_build_object('id',r.id,'revision',r.revision,'destination',r.destination,'codes',r.codes,'verified_reference',r.verified_reference) ELSE NULL END;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.accounting_package_candidate(p_org uuid,p_close uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE c driver_pay.finance_closes%ROWTYPE; r driver_pay.accounting_mappings%ROWTYPE; m jsonb; rows jsonb;
BEGIN
 SELECT * INTO c FROM driver_pay.finance_closes WHERE org_id=p_org AND id=p_close;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_FINANCE_CLOSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.accounting_packages WHERE finance_close_id=c.id) THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNTING_PACKAGE_ALREADY_ISSUED' USING ERRCODE='23505'; END IF;
 SELECT * INTO r FROM driver_pay.accounting_mappings WHERE org_id=p_org ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNT_MAPPING_REQUIRED' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(c.snapshot->'rows') IS DISTINCT FROM 'array' OR c.snapshot->>'fingerprint' IS DISTINCT FROM driver_pay.pay_hash(c.snapshot-'fingerprint')
 OR c.snapshot->'rows' IS DISTINCT FROM driver_pay.finance_account_totals(p_org,(c.ends_before-interval '1 month')::date,c.ends_before-1)
 THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSED_TOTALS_REQUIRE_RECONCILIATION' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.org_id=p_org AND (s.approved_at AT TIME ZONE 'Europe/London')::date<c.ends_before AND driver_pay.unreversed_hold(s.id)) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPORT_HELD_SETTLEMENTS' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(c.snapshot->'rows') x WHERE NOT(r.codes ? (x->>'account'))) THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNT_MAPPING_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('basis',x->>'basis','account',x->>'account','account_code',r.codes->>(x->>'account'),
 'currency',x->>'currency','currency_exponent',x->'currency_exponent','net_minor',x->'net_minor','vat_minor',x->'vat_minor','gross_minor',x->'gross_minor') ORDER BY x->>'basis',x->>'account',x->>'currency',x->>'currency_exponent'),'[]') INTO rows FROM jsonb_array_elements(c.snapshot->'rows') x;
 m:=jsonb_build_object('finance_close_id',c.id,'mapping_id',r.id,'mapping_revision',r.revision,'destination',r.destination,
 'from',(c.ends_before-interval '1 month')::date,'to',c.ends_before-1,'rows',rows);
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_accounting_package(p_org_id uuid,p_finance_close_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.accounting.issue');
 RETURN driver_pay.accounting_package_candidate(p_org_id,p_finance_close_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_issue_accounting_package(p_org_id uuid,p_finance_close_id uuid,p_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; r driver_pay.accounting_packages%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.accounting.issue');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':accounting-packages',0));
 SELECT * INTO r FROM driver_pay.accounting_packages WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.finance_close_id,r.fingerprint,r.reason) IS DISTINCT FROM ROW(p_finance_close_id,p_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
 END IF;
 m:=driver_pay.accounting_package_candidate(p_org_id,p_finance_close_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNTING_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.accounting_packages(org_id,finance_close_id,mapping_id,payload,fingerprint,reason,request_id,issued_by)
 VALUES(p_org_id,p_finance_close_id,(m->>'mapping_id')::uuid,m,p_fingerprint,btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(a.user_id,a.role,p_org_id,'accounting_package',r.id,'issued',r.reason,jsonb_build_object('finance_close_id',r.finance_close_id,'fingerprint',r.fingerprint));
 RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_accounting_packages(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 RETURN QUERY SELECT jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload,'handoff',CASE WHEN h.id IS NULL THEN NULL ELSE jsonb_build_object('handed_off_on',h.handed_off_on,'external_reference',h.external_reference) END)
 FROM driver_pay.accounting_packages r LEFT JOIN driver_pay.accounting_handoffs h ON h.package_id=r.id AND h.org_id=r.org_id WHERE r.org_id=p_org_id ORDER BY r.issued_at DESC,r.id;
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_confirm_accounting_handoff(p_org_id uuid,p_package_id uuid,p_handed_off_on date,p_external_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; r driver_pay.accounting_packages%ROWTYPE; h driver_pay.accounting_handoffs%ROWTYPE; ref text;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.accounting.issue');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.export');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason); ref:=driver_pay.payment_reference(p_external_reference);
 SELECT * INTO r FROM driver_pay.accounting_packages WHERE org_id=p_org_id AND id=p_package_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNTING_PACKAGE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':accounting-packages',0));
 SELECT * INTO h FROM driver_pay.accounting_handoffs WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(h.package_id,h.handed_off_on,h.reference_key,h.reason) IS DISTINCT FROM ROW(p_package_id,p_handed_off_on,ref,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',h.id,'handed_off_on',h.handed_off_on,'external_reference',h.external_reference);
 END IF;
 IF p_handed_off_on IS NULL OR NOT isfinite(p_handed_off_on) OR p_handed_off_on<(r.issued_at AT TIME ZONE 'Europe/London')::date OR p_handed_off_on>(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_HANDOFF_DATE' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.accounting_handoffs WHERE package_id=r.id OR (org_id=p_org_id AND reference_key=ref)) THEN RAISE EXCEPTION 'DRIVER_PAY_ACCOUNTING_HANDOFF_DUPLICATE' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.accounting_handoffs(org_id,package_id,external_reference,reference_key,handed_off_on,reason,request_id,recorded_by)
 VALUES(p_org_id,r.id,btrim(p_external_reference),ref,p_handed_off_on,btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO h;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(a.user_id,a.role,p_org_id,'accounting_package',r.id,'external_handoff_confirmed',h.reason,jsonb_build_object('handoff_id',h.id,'handed_off_on',h.handed_off_on));
 RETURN jsonb_build_object('id',h.id,'handed_off_on',h.handed_off_on,'external_reference',h.external_reference);
END $$;
REVOKE ALL ON FUNCTION driver_pay.account_code_map_valid(jsonb),driver_pay.accounting_package_candidate(uuid,uuid),
 public.driver_pay_configure_accounting_map(uuid,text,jsonb,text,text,uuid),public.driver_pay_current_accounting_map(uuid),
 public.driver_pay_review_accounting_package(uuid,uuid),public.driver_pay_issue_accounting_package(uuid,uuid,text,text,uuid),
 public.driver_pay_list_accounting_packages(uuid),public.driver_pay_confirm_accounting_handoff(uuid,uuid,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_configure_accounting_map(uuid,text,jsonb,text,text,uuid),public.driver_pay_current_accounting_map(uuid),
 public.driver_pay_review_accounting_package(uuid,uuid),public.driver_pay_issue_accounting_package(uuid,uuid,text,text,uuid),
 public.driver_pay_list_accounting_packages(uuid),public.driver_pay_confirm_accounting_handoff(uuid,uuid,date,text,text,uuid) TO authenticated;

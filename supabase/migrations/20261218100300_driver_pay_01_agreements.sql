-- Batch 01 / part 1a: private, explicitly verified, effective-dated pay agreements.
-- No seeding from legacy terms, no job/payable/payment writes and no production enablement.
-- Part 1b binds versions to run-scoped assignments before performance.

INSERT INTO public.permissions_catalog (key, label, category, description, is_sensitive, created_at) VALUES
 ('driver_pay.agreements.view','View driver pay agreements','driver_pay','Read private agreement versions scoped to the selected organisation',true,now()),
 ('driver_pay.agreements.manage','Manage driver pay agreements','driver_pay','Validate and activate new immutable agreement versions',true,now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.role_permission_templates (role, permission_key, is_allowed, created_at)
SELECT roles.role, p.permission_key, roles.is_allowed, now()
FROM (VALUES ('admin',true), ('super_admin',true), ('driver',false)) roles(role,is_allowed)
CROSS JOIN (VALUES ('driver_pay.agreements.view'),('driver_pay.agreements.manage')) p(permission_key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.agreements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid NOT NULL,
 UNIQUE (org_id, driver_profile_id),
 UNIQUE (id, org_id, driver_profile_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.agreement_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 agreement_id uuid NOT NULL,
 org_id uuid NOT NULL,
 driver_profile_id uuid NOT NULL,
 version_no integer NOT NULL CHECK (version_no > 0),
 effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
 requested_effective_from timestamptz CHECK (requested_effective_from IS NULL OR isfinite(requested_effective_from)),
 verified_reference text NOT NULL CHECK (length(btrim(verified_reference)) BETWEEN 1 AND 500),
 currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
 currency_exponent smallint NOT NULL CHECK (currency_exponent BETWEEN 0 AND 4),
 vat_mode text NOT NULL CHECK (vat_mode IN ('none','exclusive','inclusive')),
 vat_rate numeric NOT NULL CHECK (vat_rate >= 0 AND vat_rate <= 100 AND (vat_mode <> 'none' OR vat_rate = 0)),
 settlement_cycle text NOT NULL CHECK (settlement_cycle IN ('weekly','monthly')),
 rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'object'),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 request_id uuid NOT NULL,
 activated_at timestamptz NOT NULL DEFAULT now(),
 activated_by uuid NOT NULL,
 FOREIGN KEY (agreement_id,org_id,driver_profile_id) REFERENCES driver_pay.agreements(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE (agreement_id, version_no),
 UNIQUE (agreement_id, effective_from),
 UNIQUE (org_id, request_id),
 UNIQUE (id,org_id,driver_profile_id)
);
CREATE INDEX IF NOT EXISTS agreement_versions_resolve_idx ON driver_pay.agreement_versions (org_id,driver_profile_id,effective_from DESC);
ALTER TABLE driver_pay.agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.agreement_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.agreements, driver_pay.agreement_versions FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION driver_pay.reject_agreement_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_IMMUTABLE' USING ERRCODE='42501', HINT='Activate a later agreement version instead';
END $$;
DROP TRIGGER IF EXISTS agreements_immutable ON driver_pay.agreements;
CREATE TRIGGER agreements_immutable BEFORE UPDATE OR DELETE ON driver_pay.agreements FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS agreements_no_truncate ON driver_pay.agreements;
CREATE TRIGGER agreements_no_truncate BEFORE TRUNCATE ON driver_pay.agreements FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS agreement_versions_immutable ON driver_pay.agreement_versions;
CREATE TRIGGER agreement_versions_immutable BEFORE UPDATE OR DELETE ON driver_pay.agreement_versions FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS agreement_versions_no_truncate ON driver_pay.agreement_versions;
CREATE TRIGGER agreement_versions_no_truncate BEFORE TRUNCATE ON driver_pay.agreement_versions FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

-- Decimal strings avoid precision loss in PostgREST/JavaScript. Reject NaN,
-- Infinity, excessive precision, negative values, and implicit coercions.
CREATE OR REPLACE FUNCTION driver_pay.valid_rate(p_value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT coalesce(jsonb_typeof(p_value) = 'string' AND (p_value #>> '{}') ~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$', false)
$$;

-- Explicit version-1 rule format. No executable expressions or unknown keys.
-- A component's scoped variants replace that kind's default, never stack with
-- it. Client+vehicle is more specific than either alone. Equal-specificity
-- intersecting variants are refused. Distinct base component kinds stack
-- only when the agreement explicitly selects additive/hybrid treatment.
CREATE OR REPLACE FUNCTION driver_pay.validate_agreement_rules(p_org_id uuid, p_rules jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
 c jsonb; d jsonb; b jsonb; k text; idx integer; j integer; n integer;
 client uuid; base_count integer; specificity integer; other_specificity integer;
 next_bound numeric; last_bound numeric; bands_count integer;
 base_kinds constant text[] := ARRAY['per_mile','per_job','per_day','hourly','retainer'];
 kinds constant text[] := ARRAY['per_mile','per_job','per_day','hourly','retainer','minimum_job','daily_guarantee','waiting','weekend_uplift','bank_holiday_uplift','overnight','urgent','repositioning'];
BEGIN
 IF p_org_id IS NULL OR jsonb_typeof(p_rules) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules) x WHERE x NOT IN ('schema_version','base_stack','rounding','partial_day','hourly_breaks','abort','components','expense_policy'))
    OR p_rules->'schema_version' IS DISTINCT FROM '1'::jsonb
    OR coalesce(p_rules->>'base_stack','') NOT IN ('single','additive')
    OR coalesce(p_rules->>'rounding','') NOT IN ('half_up_per_component')
    OR coalesce(p_rules->>'partial_day','') NOT IN ('full_day','approved_fraction')
    OR p_rules->>'hourly_breaks' IS DISTINCT FROM 'approved_net_hours'
    OR jsonb_typeof(p_rules->'components') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_RULES' USING ERRCODE='22023';
 END IF;
 n := jsonb_array_length(p_rules->'components');
 IF n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_COMPONENT_COUNT' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_rules->'abort') IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules->'abort') x WHERE x NOT IN ('mode','rate'))
   OR coalesce(p_rules->'abort'->>'mode','') NOT IN ('full_agreed','fixed')
   OR (p_rules->'abort'->>'mode'='fixed' AND NOT driver_pay.valid_rate(p_rules->'abort'->'rate'))
   OR (p_rules->'abort'->>'mode'='full_agreed' AND (p_rules->'abort') ? 'rate') THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_ABORT_POLICY' USING ERRCODE='22023';
 END IF;
 -- Expense rules are only eligibility, never approval or payable authority.
 IF jsonb_typeof(p_rules->'expense_policy') IS DISTINCT FROM 'object'
   OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules->'expense_policy') x WHERE x NOT IN ('allowed_categories','receipt_required'))
   OR jsonb_typeof(p_rules->'expense_policy'->'allowed_categories') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_rules->'expense_policy'->'receipt_required') IS DISTINCT FROM 'boolean'
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories') x WHERE jsonb_typeof(x) <> 'string' OR length(btrim(x #>> '{}')) NOT BETWEEN 1 AND 100)
   OR (SELECT count(*) FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories')) <> (SELECT count(DISTINCT x) FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories') x) THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023';
 END IF;
 FOR idx IN 0..n-1 LOOP
   c := p_rules->'components'->idx; k := c->>'kind';
   IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR coalesce(k,'') <> ALL(kinds)
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(c) x WHERE x NOT IN ('kind','rate','unit','client_id','vehicle_type','bands')) THEN
     RAISE EXCEPTION 'DRIVER_PAY_INVALID_COMPONENT' USING ERRCODE='22023';
   END IF;
   IF c ? 'client_id' THEN
     IF jsonb_typeof(c->'client_id') IS DISTINCT FROM 'string' OR c->>'client_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLIENT_SCOPE' USING ERRCODE='22023'; END IF;
     client := (c->>'client_id')::uuid;
     IF NOT EXISTS (SELECT 1 FROM public.clients x WHERE x.id=client AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLIENT_SCOPE' USING ERRCODE='22023'; END IF;
   END IF;
   IF c ? 'vehicle_type' AND (jsonb_typeof(c->'vehicle_type') IS DISTINCT FROM 'string' OR length(c->>'vehicle_type') NOT BETWEEN 1 AND 100 OR c->>'vehicle_type' <> lower(btrim(c->>'vehicle_type'))) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_VEHICLE_SCOPE' USING ERRCODE='22023'; END IF;
   IF c ? 'bands' THEN
     IF k <> 'per_mile' OR c ? 'rate' OR c->>'unit' IS DISTINCT FROM 'graduated_miles' OR jsonb_typeof(c->'bands') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
     bands_count:=jsonb_array_length(c->'bands'); last_bound:=0;
     IF bands_count NOT BETWEEN 2 AND 30 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
     FOR j IN 0..bands_count-1 LOOP
       b:=c->'bands'->j;
       IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(b) x WHERE x NOT IN ('up_to','rate')) OR NOT (b ? 'up_to') OR NOT driver_pay.valid_rate(b->'rate') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
       IF j=bands_count-1 THEN
         IF b->'up_to' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
       ELSE
         IF NOT driver_pay.valid_rate(b->'up_to') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
         next_bound:=(b->>'up_to')::numeric;
         IF next_bound<=last_bound THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
         last_bound:=next_bound;
       END IF;
     END LOOP;
   ELSE
     IF NOT driver_pay.valid_rate(c->'rate') OR NOT coalesce(CASE k
       WHEN 'per_mile' THEN c->>'unit'='mile'
       WHEN 'per_job' THEN c->>'unit'='job'
       WHEN 'per_day' THEN c->>'unit'='day'
       WHEN 'hourly' THEN c->>'unit'='hour'
       WHEN 'retainer' THEN c->>'unit' IN ('week','month')
       WHEN 'minimum_job' THEN c->>'unit'='job'
       WHEN 'daily_guarantee' THEN c->>'unit'='day'
       WHEN 'waiting' THEN c->>'unit'='hour'
       WHEN 'weekend_uplift' THEN c->>'unit' IN ('percent','job')
       WHEN 'bank_holiday_uplift' THEN c->>'unit' IN ('percent','job')
       WHEN 'overnight' THEN c->>'unit'='night'
       WHEN 'urgent' THEN c->>'unit' IN ('percent','job')
       WHEN 'repositioning' THEN c->>'unit'='mile'
       ELSE false END,false) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_RATE_OR_UNIT' USING ERRCODE='22023'; END IF;
   END IF;
   specificity := (c ? 'client_id')::int + (c ? 'vehicle_type')::int;
   IF k = ANY(base_kinds) AND specificity > 0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_rules->'components') x WHERE x->>'kind'=k AND NOT(x ? 'client_id') AND NOT(x ? 'vehicle_type')) THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_BASE_FALLBACK' USING ERRCODE='22023'; END IF;
   IF idx > 0 THEN
     FOR j IN 0..idx-1 LOOP
       d:=p_rules->'components'->j;
       IF d->>'kind' <> k THEN CONTINUE; END IF;
       other_specificity := (d ? 'client_id')::int + (d ? 'vehicle_type')::int;
       IF specificity=other_specificity AND (NOT(c ? 'client_id') OR NOT(d ? 'client_id') OR lower(c->>'client_id')=lower(d->>'client_id')) AND (NOT(c ? 'vehicle_type') OR NOT(d ? 'vehicle_type') OR c->>'vehicle_type'=d->>'vehicle_type') THEN
         RAISE EXCEPTION 'DRIVER_PAY_AMBIGUOUS_COMPONENT_SCOPE' USING ERRCODE='22023';
       END IF;
     END LOOP;
   END IF;
 END LOOP;
 SELECT count(DISTINCT x->>'kind') INTO base_count FROM jsonb_array_elements(p_rules->'components') x WHERE x->>'kind'=ANY(base_kinds);
 IF base_count=0 OR (base_count>1 AND p_rules->>'base_stack' <> 'additive') THEN RAISE EXCEPTION 'DRIVER_PAY_AMBIGUOUS_BASE_STACK' USING ERRCODE='22023'; END IF;
END $$;

-- The caller must select an organisation explicitly, including super admin.
CREATE OR REPLACE FUNCTION driver_pay.require_agreement_org(p_org_id uuid, p_permission text)
RETURNS TABLE(user_id uuid,role text,org_id uuid)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE a record;
BEGIN
 SELECT * INTO a FROM driver_pay.require_permission(p_permission);
 IF p_org_id IS NULL OR (a.role<>'super_admin' AND a.org_id IS DISTINCT FROM p_org_id) OR NOT EXISTS (SELECT 1 FROM public.organisations o WHERE o.id=p_org_id) THEN
   RAISE EXCEPTION 'DRIVER_PAY_ORGANISATION_NOT_FOUND' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT a.user_id,a.role,p_org_id;
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_activate_agreement_version(
 p_org_id uuid,p_driver_profile_id uuid,p_effective_from timestamptz,p_verified_reference text,
 p_currency text,p_currency_exponent smallint,p_vat_mode text,p_vat_rate numeric,p_settlement_cycle text,p_rules jsonb,p_reason text,p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; ag driver_pay.agreements%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE; last_version integer; last_effective timestamptz;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 -- Serialise concurrent activation for the same organisation and request ID.
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_ID_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':'||p_request_id::text,0));
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
   IF ROW(v.driver_profile_id,v.requested_effective_from,v.verified_reference,v.currency,v.currency_exponent,v.vat_mode,v.vat_rate,v.settlement_cycle,v.rules,v.reason)
      IS DISTINCT FROM ROW(p_driver_profile_id,p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason)) THEN
      RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505';
   END IF;
   RETURN to_jsonb(v);
 END IF;
 IF p_effective_from IS NOT NULL AND (NOT isfinite(p_effective_from) OR p_effective_from<transaction_timestamp()) THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_IN_PAST' USING ERRCODE='22023'; END IF;
 IF p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFICATION_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2) OR p_vat_mode IS NULL OR p_vat_mode NOT IN ('none','exclusive','inclusive') OR p_vat_rate IS NULL OR NOT(p_vat_rate BETWEEN 0 AND 100) OR (p_vat_mode='none' AND p_vat_rate<>0) OR p_settlement_cycle IS NULL OR p_settlement_cycle NOT IN ('weekly','monthly') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGREEMENT_TERMS' USING ERRCODE='22023'; END IF;
 -- Lock the stable payee to prevent concurrent version creation and org drift.
 PERFORM 1 FROM public.driver_profiles dp JOIN public.user_profiles up ON up.auth_user_id=dp.user_id WHERE dp.id=p_driver_profile_id AND dp.org_id=p_org_id AND dp.is_active AND dp.archived_at IS NULL AND up.account_status='active' AND up.org_id=p_org_id FOR UPDATE OF dp;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.validate_agreement_rules(p_org_id,p_rules);
 INSERT INTO driver_pay.agreements(org_id,driver_profile_id,created_by) VALUES(p_org_id,p_driver_profile_id,a.user_id) ON CONFLICT(org_id,driver_profile_id) DO NOTHING;
 SELECT * INTO ag FROM driver_pay.agreements x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id FOR UPDATE;
 SELECT x.version_no,x.effective_from INTO last_version,last_effective FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id ORDER BY x.version_no DESC LIMIT 1;
 IF last_effective IS NOT NULL AND coalesce(p_effective_from,transaction_timestamp())<=last_effective THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.agreement_versions(agreement_id,org_id,driver_profile_id,version_no,effective_from,requested_effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
 VALUES(ag.id,p_org_id,p_driver_profile_id,coalesce(last_version,0)+1,coalesce(p_effective_from,transaction_timestamp()),p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO v;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'agreement_version',v.id,'activated',v.reason,to_jsonb(v));
 RETURN to_jsonb(v);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_agreement_versions(p_org_id uuid,p_driver_profile_id uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.view');
 IF p_driver_profile_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT to_jsonb(v) FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id ORDER BY v.version_no DESC;
END $$;

-- Future part 1b uses this resolver inside an authorised assignment transaction.
-- A missing version must remain missing/blocked; never use legacy rates.
CREATE OR REPLACE FUNCTION driver_pay.resolve_agreement_at(p_org_id uuid,p_driver_profile_id uuid,p_assignment_at timestamptz)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT v.id FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id AND v.effective_from<=p_assignment_at ORDER BY v.effective_from DESC LIMIT 1
$$;

REVOKE ALL ON FUNCTION driver_pay.reject_agreement_mutation(),driver_pay.valid_rate(jsonb),driver_pay.validate_agreement_rules(uuid,jsonb),driver_pay.require_agreement_org(uuid,text),driver_pay.resolve_agreement_at(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_list_agreement_versions(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_list_agreement_versions(uuid,uuid) TO authenticated;

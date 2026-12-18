-- =====================================================================
-- Batch 00B — N-01: legacy driver pay terms were readable AND writable by
-- the driver themself through PostgREST:
--   * policy driver_profiles_update_admin_super_same_org USING/WITH CHECK
--     (user_id = auth.uid() OR ...) lets a driver PATCH their own row,
--     including pay_rate / pay_basis / payout_terms / bank_captured /
--     employment_type (verified on production catalogue 18 Dec 2026);
--   * policy driver_profiles_select_self_admin_super returns those columns
--     to the driver; anon also holds a table-level SELECT grant.
--
-- Remediation (read AND write):
--   1. New private schema driver_pay (no USAGE for anon/authenticated, not an
--      API schema). Sensitive financial tables live here; access only through
--      narrowly scoped SECURITY DEFINER RPCs in public that verify identity,
--      active status, driver_pay.* permission and organisation.
--   2. pay_rate / pay_basis / payout_terms are COPIED to
--      driver_pay.legacy_pay_terms with verification_status
--      'unverified_legacy' (never treated as a verified agreement), then
--      cleared on driver_profiles and pinned NULL by a CHECK constraint, so
--      `select *` (DriverProfileForm, DriverReadOnlyProfile, Digital ID, …)
--      keeps working but can no longer disclose or accept them.
--      The columns are NOT dropped in this migration (compatibility phase).
--   3. A BEFORE INSERT/UPDATE guard stops non-admin callers changing the
--      remaining admin-controlled financial fields (bank_captured,
--      employment_type) on driver_profiles.
--   4. Append-only financial audit (driver_pay.audit_events), super-admin
--      read only, no delete path.
--   5. driver_pay.* permissions added to the existing catalogue/templates.
--   6. anon loses every privilege on driver_profiles / active_driver_profiles
--      (it had SELECT/TRUNCATE/…; RLS gave anon no rows, TRUNCATE is not
--      RLS-governed). authenticated loses TRUNCATE/TRIGGER/REFERENCES.
-- Rollback: supabase/rollback/20261218100000_driver_pay_n01_restrict_legacy_pay_terms.down.sql
-- =====================================================================

-- 1. Private schema ----------------------------------------------------
CREATE SCHEMA IF NOT EXISTS driver_pay;
REVOKE ALL ON SCHEMA driver_pay FROM PUBLIC;
DO $r$ BEGIN
  EXECUTE 'REVOKE ALL ON SCHEMA driver_pay FROM anon, authenticated';
EXCEPTION WHEN undefined_object THEN NULL; END $r$;
COMMENT ON SCHEMA driver_pay IS
  'Axentra Driver Pay & Settlements: sensitive financial storage. Not an API schema. '
  'No anon/authenticated privileges; access only via audited public.driver_pay_* RPCs.';
-- Functions created here must not inherit PUBLIC EXECUTE.
ALTER DEFAULT PRIVILEGES IN SCHEMA driver_pay REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 2. Append-only financial audit ---------------------------------------
CREATE TABLE IF NOT EXISTS driver_pay.audit_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid,                      -- NULL = migration/system
  actor_role    text,
  org_id        uuid,
  entity_type   text NOT NULL,
  entity_id     uuid,
  action        text NOT NULL,
  reason        text,
  old_values    jsonb,
  new_values    jsonb,
  legal_hold    boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON driver_pay.audit_events (entity_type, entity_id, occurred_at);
CREATE INDEX IF NOT EXISTS audit_events_org_idx ON driver_pay.audit_events (org_id, occurred_at);
COMMENT ON TABLE driver_pay.audit_events IS
  'Append-only. UPDATE/DELETE/TRUNCATE are rejected by trigger for every role. '
  'Retention/legal-hold columns are prepared; no destructive retention job exists.';

CREATE OR REPLACE FUNCTION driver_pay.reject_audit_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $f$
BEGIN
  RAISE EXCEPTION 'DRIVER_PAY_AUDIT_APPEND_ONLY' USING ERRCODE = '42501',
    HINT = 'driver_pay.audit_events is append-only; record a compensating event instead';
END $f$;
DROP TRIGGER IF EXISTS audit_events_no_update_delete ON driver_pay.audit_events;
CREATE TRIGGER audit_events_no_update_delete BEFORE UPDATE OR DELETE ON driver_pay.audit_events
  FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_audit_mutation();
DROP TRIGGER IF EXISTS audit_events_no_truncate ON driver_pay.audit_events;
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON driver_pay.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_audit_mutation();

-- 3. Permissions (existing catalogue + templates) -----------------------
ALTER TABLE public.permissions_catalog DROP CONSTRAINT IF EXISTS permissions_catalog_category_check;
ALTER TABLE public.permissions_catalog ADD CONSTRAINT permissions_catalog_category_check
  CHECK (category = ANY (ARRAY['jobs','users','drivers','expenses','reports','pod','organisation','system','platform','driver_pay']));
INSERT INTO public.permissions_catalog (key, label, category, description, is_sensitive, created_at) VALUES
  ('driver_pay.legacy_terms.view',   'View legacy driver pay terms',   'driver_pay', 'Read unverified legacy pay rate/basis/payout terms (profitability estimates only)', true, now()),
  ('driver_pay.legacy_terms.manage', 'Edit legacy driver pay terms',   'driver_pay', 'Change unverified legacy pay terms; every change is audited', true, now()),
  ('driver_pay.audit.view',          'View driver pay financial audit', 'driver_pay', 'Super-admin only: read the append-only driver pay audit trail', true, now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.role_permission_templates (role, permission_key, is_allowed, created_at) VALUES
  ('admin',       'driver_pay.legacy_terms.view',   true,  now()),
  ('admin',       'driver_pay.legacy_terms.manage', true,  now()),
  ('admin',       'driver_pay.audit.view',          false, now()),
  ('super_admin', 'driver_pay.legacy_terms.view',   true,  now()),
  ('super_admin', 'driver_pay.legacy_terms.manage', true,  now()),
  ('super_admin', 'driver_pay.audit.view',          true,  now()),
  ('driver',      'driver_pay.legacy_terms.view',   false, now()),
  ('driver',      'driver_pay.legacy_terms.manage', false, now()),
  ('driver',      'driver_pay.audit.view',          false, now())
ON CONFLICT DO NOTHING;

-- Actor context: identity + ACTIVE account + role + org, one place.
CREATE OR REPLACE FUNCTION driver_pay.actor()
RETURNS TABLE (user_id uuid, role text, org_id uuid)
LANGUAGE sql STABLE SET search_path = '' AS $f$
  SELECT up.auth_user_id, up.role, up.org_id
    FROM public.user_profiles up
   WHERE up.auth_user_id = auth.uid()
     AND up.account_status = 'active'
   LIMIT 1
$f$;

CREATE OR REPLACE FUNCTION driver_pay.require_permission(p_permission text)
RETURNS TABLE (user_id uuid, role text, org_id uuid)
LANGUAGE plpgsql STABLE SET search_path = '' AS $f$
DECLARE a record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM driver_pay.actor();
  IF a.user_id IS NULL THEN
    RAISE EXCEPTION 'ACTOR_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;
  -- Admin-only module (initial release): drivers/clients never qualify even
  -- if an override were mis-granted.
  IF a.role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'DRIVER_PAY_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF NOT public.user_has_permission(a.user_id, p_permission) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED: %', p_permission USING ERRCODE = '42501';
  END IF;
  IF a.role <> 'super_admin' AND a.org_id IS NULL THEN
    RAISE EXCEPTION 'ACTOR_HAS_NO_ORGANISATION' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.user_id, a.role, a.org_id;
END $f$;

-- 4. Restricted legacy pay terms ----------------------------------------
CREATE TABLE IF NOT EXISTS driver_pay.legacy_pay_terms (
  driver_profile_id   uuid PRIMARY KEY REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
  org_id              uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
  pay_rate            numeric CHECK (pay_rate IS NULL OR pay_rate >= 0),
  pay_basis           text CHECK (pay_basis IS NULL OR pay_basis IN ('per_job', 'per_mile', 'hourly')),
  payout_terms        text,
  -- Legacy terms are estimates for profitability only. They are never a
  -- verified financial agreement; Batch 01 agreements live elsewhere.
  verification_status text NOT NULL DEFAULT 'unverified_legacy'
                      CHECK (verification_status IN ('unverified_legacy', 'admin_entered_unverified')),
  source              text NOT NULL CHECK (source IN ('legacy_driver_profiles_import', 'admin_rpc')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid
);
COMMENT ON TABLE driver_pay.legacy_pay_terms IS
  'Relocated from public.driver_profiles (N-01). UNVERIFIED: never import into or treat as a driver pay agreement without admin review.';

-- Copy before clearing; keep exact values (unconstrained numeric).
INSERT INTO driver_pay.legacy_pay_terms (driver_profile_id, org_id, pay_rate, pay_basis, payout_terms, verification_status, source)
SELECT dp.id, dp.org_id, dp.pay_rate, dp.pay_basis, NULLIF(btrim(dp.payout_terms), ''), 'unverified_legacy', 'legacy_driver_profiles_import'
  FROM public.driver_profiles dp
 WHERE dp.pay_rate IS NOT NULL OR dp.pay_basis IS NOT NULL OR NULLIF(btrim(dp.payout_terms), '') IS NOT NULL
ON CONFLICT (driver_profile_id) DO NOTHING;

INSERT INTO driver_pay.audit_events (actor_user_id, actor_role, org_id, entity_type, entity_id, action, reason, old_values, new_values)
SELECT NULL, 'migration', t.org_id, 'legacy_pay_terms', t.driver_profile_id, 'legacy_import',
       'N-01: relocated from public.driver_profiles; unverified', NULL,
       jsonb_build_object('pay_rate', t.pay_rate, 'pay_basis', t.pay_basis, 'payout_terms', t.payout_terms)
  FROM driver_pay.legacy_pay_terms t
 WHERE t.source = 'legacy_driver_profiles_import'
   AND NOT EXISTS (SELECT 1 FROM driver_pay.audit_events e
                    WHERE e.entity_type = 'legacy_pay_terms' AND e.entity_id = t.driver_profile_id AND e.action = 'legacy_import');

-- Clear the exposed copies without touching updated_at / Digital ID triggers.
ALTER TABLE public.driver_profiles DISABLE TRIGGER update_driver_profiles_updated_at;
UPDATE public.driver_profiles dp
   SET pay_rate = NULL, pay_basis = NULL, payout_terms = NULL
 WHERE dp.pay_rate IS NOT NULL OR dp.pay_basis IS NOT NULL OR dp.payout_terms IS NOT NULL;
ALTER TABLE public.driver_profiles ENABLE TRIGGER update_driver_profiles_updated_at;

ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS driver_profiles_legacy_pay_fields_relocated;
ALTER TABLE public.driver_profiles ADD CONSTRAINT driver_profiles_legacy_pay_fields_relocated
  CHECK (pay_rate IS NULL AND pay_basis IS NULL AND payout_terms IS NULL);
COMMENT ON COLUMN public.driver_profiles.pay_rate IS 'DEPRECATED (N-01): always NULL. Use public.driver_pay_list_legacy_terms().';
COMMENT ON COLUMN public.driver_profiles.pay_basis IS 'DEPRECATED (N-01): always NULL. Use public.driver_pay_list_legacy_terms().';
COMMENT ON COLUMN public.driver_profiles.payout_terms IS 'DEPRECATED (N-01): always NULL. Use public.driver_pay_list_legacy_terms().';

-- 5. Guard remaining admin-controlled financial fields --------------------
CREATE OR REPLACE FUNCTION public.guard_driver_profile_financial_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $f$
BEGIN
  -- Only API callers are restricted; service_role/postgres (edge functions,
  -- migrations) keep their existing behaviour.
  IF current_user NOT IN ('authenticated', 'anon') OR public.is_admin_or_super_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.bank_captured IS DISTINCT FROM false
       OR NEW.employment_type IS DISTINCT FROM 'contractor' THEN
      RAISE EXCEPTION 'DRIVER_FINANCIAL_FIELDS_ADMIN_ONLY' USING ERRCODE = '42501',
        HINT = 'bank_captured and employment_type are set by an admin';
    END IF;
  ELSIF NEW.bank_captured IS DISTINCT FROM OLD.bank_captured
     OR NEW.employment_type IS DISTINCT FROM OLD.employment_type THEN
    RAISE EXCEPTION 'DRIVER_FINANCIAL_FIELDS_ADMIN_ONLY' USING ERRCODE = '42501',
      HINT = 'bank_captured and employment_type are set by an admin';
  END IF;
  IF NEW.pay_rate IS NOT NULL OR NEW.pay_basis IS NOT NULL OR NEW.payout_terms IS NOT NULL THEN
    RAISE EXCEPTION 'LEGACY_PAY_FIELDS_RELOCATED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_driver_profile_financial_fields() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_driver_profile_financial_fields ON public.driver_profiles;
CREATE TRIGGER guard_driver_profile_financial_fields BEFORE INSERT OR UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_driver_profile_financial_fields();

-- 6. Narrow grants ------------------------------------------------------
REVOKE ALL ON TABLE public.driver_profiles FROM anon;
REVOKE ALL ON TABLE public.active_driver_profiles FROM anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.driver_profiles FROM authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES, DELETE, INSERT, UPDATE ON TABLE public.active_driver_profiles FROM authenticated;

-- 7. RPCs ---------------------------------------------------------------
-- SECURITY DEFINER is required: callers have no privilege on driver_pay.
-- Each function: fixed empty search_path, fully-qualified names, actor
-- identity + active + role + permission + organisation checks, entity
-- validation, EXECUTE granted to authenticated only.
CREATE OR REPLACE FUNCTION public.driver_pay_list_legacy_terms(p_driver_profile_ids uuid[] DEFAULT NULL)
RETURNS TABLE (driver_profile_id uuid, org_id uuid, pay_rate numeric, pay_basis text, payout_terms text,
               verification_status text, source text, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE a record;
BEGIN
  SELECT * INTO a FROM driver_pay.require_permission('driver_pay.legacy_terms.view');
  IF p_driver_profile_ids IS NOT NULL AND cardinality(p_driver_profile_ids) > 1000 THEN
    RAISE EXCEPTION 'TOO_MANY_IDS' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT t.driver_profile_id, t.org_id, t.pay_rate, t.pay_basis, t.payout_terms,
         t.verification_status, t.source, t.updated_at
    FROM driver_pay.legacy_pay_terms t
   WHERE (p_driver_profile_ids IS NULL OR t.driver_profile_id = ANY (p_driver_profile_ids))
     AND (a.role = 'super_admin' OR t.org_id = a.org_id);
END $f$;

CREATE OR REPLACE FUNCTION public.driver_pay_set_legacy_terms(
  p_driver_profile_id uuid, p_pay_rate numeric, p_pay_basis text, p_payout_terms text, p_reason text)
RETURNS TABLE (driver_profile_id uuid, pay_rate numeric, pay_basis text, payout_terms text, verification_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE
  a record;
  v_org uuid;
  v_old driver_pay.legacy_pay_terms;
  v_terms text := NULLIF(btrim(p_payout_terms), '');
BEGIN
  SELECT * INTO a FROM driver_pay.require_permission('driver_pay.legacy_terms.manage');
  IF p_driver_profile_id IS NULL THEN RAISE EXCEPTION 'DRIVER_REQUIRED' USING ERRCODE = '22023'; END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = '22023'; END IF;
  IF p_pay_basis IS NOT NULL AND p_pay_basis NOT IN ('per_job', 'per_mile', 'hourly') THEN
    RAISE EXCEPTION 'INVALID_PAY_BASIS' USING ERRCODE = '22023';
  END IF;
  IF p_pay_rate IS NOT NULL AND (p_pay_rate < 0 OR p_pay_rate >= 100000) THEN
    RAISE EXCEPTION 'INVALID_PAY_RATE' USING ERRCODE = '22023';
  END IF;
  IF (p_pay_rate IS NULL) <> (p_pay_basis IS NULL) THEN
    RAISE EXCEPTION 'RATE_AND_BASIS_TOGETHER' USING ERRCODE = '22023',
      HINT = 'A rate without a basis (or vice versa) is ambiguous';
  END IF;
  SELECT dp.org_id INTO v_org FROM public.driver_profiles dp WHERE dp.id = p_driver_profile_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'DRIVER_NOT_FOUND' USING ERRCODE = '02000'; END IF;
  IF a.role <> 'super_admin' AND v_org IS DISTINCT FROM a.org_id THEN
    RAISE EXCEPTION 'DRIVER_NOT_FOUND' USING ERRCODE = '02000';  -- no cross-org oracle
  END IF;

  SELECT * INTO v_old FROM driver_pay.legacy_pay_terms t WHERE t.driver_profile_id = p_driver_profile_id FOR UPDATE;
  INSERT INTO driver_pay.legacy_pay_terms AS t
    (driver_profile_id, org_id, pay_rate, pay_basis, payout_terms, verification_status, source, updated_at, updated_by)
  VALUES (p_driver_profile_id, v_org, p_pay_rate, p_pay_basis, v_terms, 'admin_entered_unverified', 'admin_rpc', now(), a.user_id)
  ON CONFLICT ON CONSTRAINT legacy_pay_terms_pkey DO UPDATE
     SET pay_rate = EXCLUDED.pay_rate, pay_basis = EXCLUDED.pay_basis, payout_terms = EXCLUDED.payout_terms,
         verification_status = 'admin_entered_unverified', source = 'admin_rpc',
         updated_at = now(), updated_by = a.user_id;

  INSERT INTO driver_pay.audit_events (actor_user_id, actor_role, org_id, entity_type, entity_id, action, reason, old_values, new_values)
  VALUES (a.user_id, a.role, v_org, 'legacy_pay_terms', p_driver_profile_id, 'legacy_terms_set', btrim(p_reason),
          CASE WHEN v_old.driver_profile_id IS NULL THEN NULL
               ELSE jsonb_build_object('pay_rate', v_old.pay_rate, 'pay_basis', v_old.pay_basis, 'payout_terms', v_old.payout_terms,
                                       'verification_status', v_old.verification_status) END,
          jsonb_build_object('pay_rate', p_pay_rate, 'pay_basis', p_pay_basis, 'payout_terms', v_terms));

  RETURN QUERY SELECT t.driver_profile_id, t.pay_rate, t.pay_basis, t.payout_terms, t.verification_status
    FROM driver_pay.legacy_pay_terms t WHERE t.driver_profile_id = p_driver_profile_id;
END $f$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_audit_events(
  p_entity_type text DEFAULT NULL, p_entity_id uuid DEFAULT NULL, p_limit integer DEFAULT 200)
RETURNS TABLE (id bigint, occurred_at timestamptz, actor_user_id uuid, actor_role text, org_id uuid,
               entity_type text, entity_id uuid, action text, reason text, old_values jsonb, new_values jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE a record;
BEGIN
  SELECT * INTO a FROM driver_pay.require_permission('driver_pay.audit.view');
  -- Exclusive governance permission: a mis-granted override is not enough.
  IF a.role <> 'super_admin' THEN
    RAISE EXCEPTION 'SUPER_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT e.id, e.occurred_at, e.actor_user_id, e.actor_role, e.org_id, e.entity_type, e.entity_id,
         e.action, e.reason, e.old_values, e.new_values
    FROM driver_pay.audit_events e
   WHERE (p_entity_type IS NULL OR e.entity_type = p_entity_type)
     AND (p_entity_id IS NULL OR e.entity_id = p_entity_id)
   ORDER BY e.id DESC
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
END $f$;

REVOKE ALL ON FUNCTION driver_pay.actor() FROM PUBLIC;
REVOKE ALL ON FUNCTION driver_pay.require_permission(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION driver_pay.reject_audit_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.driver_pay_list_legacy_terms(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.driver_pay_set_legacy_terms(uuid, numeric, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.driver_pay_list_audit_events(text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_pay_list_legacy_terms(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_pay_set_legacy_terms(uuid, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_pay_list_audit_events(text, uuid, integer) TO authenticated;

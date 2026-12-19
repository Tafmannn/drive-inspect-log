-- Rollback of 20261218100000_driver_pay_n01_restrict_legacy_pay_terms.sql
-- Apply AFTER 20261218100100_driver_pay_f01_expense_ownership.down.sql.
--
-- Restores the legacy columns on public.driver_profiles from the restricted
-- copy and removes the new access interfaces. This RE-OPENS N-01 (driver
-- read/write of their own pay terms) — use only as an incident containment
-- step, then re-apply the fix.
-- DATA IS PRESERVED: schema driver_pay, driver_pay.legacy_pay_terms and the
-- append-only driver_pay.audit_events are kept (no automatic deletion of
-- financial audit). Admin-entered values are copied back too.
-- Reverse dependent Batch 01 migrations first; never tear out their security gate.
DO $$ BEGIN
 IF to_regclass('driver_pay.agreements') IS NOT NULL THEN
   RAISE EXCEPTION 'DRIVER_PAY_BATCH_01_DEPENDENCY: reverse unused Batch 01 foundation first';
 END IF;
END $$;
ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS driver_profiles_legacy_pay_fields_relocated;
DROP TRIGGER IF EXISTS guard_driver_profile_financial_fields ON public.driver_profiles;
DROP FUNCTION IF EXISTS public.guard_driver_profile_financial_fields();

ALTER TABLE public.driver_profiles DISABLE TRIGGER update_driver_profiles_updated_at;
UPDATE public.driver_profiles dp
   SET pay_rate = t.pay_rate, pay_basis = t.pay_basis, payout_terms = t.payout_terms
  FROM driver_pay.legacy_pay_terms t
 WHERE t.driver_profile_id = dp.id;
ALTER TABLE public.driver_profiles ENABLE TRIGGER update_driver_profiles_updated_at;
INSERT INTO driver_pay.audit_events (actor_user_id, actor_role, org_id, entity_type, entity_id, action, reason)
SELECT NULL, 'migration', t.org_id, 'legacy_pay_terms', t.driver_profile_id, 'rollback_restore_to_driver_profiles',
       'N-01 rollback: values copied back to public.driver_profiles'
  FROM driver_pay.legacy_pay_terms t;

COMMENT ON COLUMN public.driver_profiles.pay_rate IS
  'Driver payout rate, interpreted per pay_basis. NULL = not yet set; profitability views treat labour cost as unknown, never zero.';
COMMENT ON COLUMN public.driver_profiles.pay_basis IS
  'per_job | per_mile | hourly. hourly is accepted but not yet computable per-job (no hours-worked source) — UI surfaces it as missing input rather than guessing.';
COMMENT ON COLUMN public.driver_profiles.payout_terms IS NULL;

DROP FUNCTION IF EXISTS public.driver_pay_list_audit_events(text, uuid, integer);
DROP FUNCTION IF EXISTS public.driver_pay_set_legacy_terms(uuid, numeric, text, text, text);
DROP FUNCTION IF EXISTS public.driver_pay_list_legacy_terms(uuid[]);
DROP FUNCTION IF EXISTS driver_pay.require_permission(text);
DROP FUNCTION IF EXISTS driver_pay.actor();

DELETE FROM public.user_permission_overrides WHERE permission_key LIKE 'driver_pay.%';
DELETE FROM public.role_permission_templates WHERE permission_key LIKE 'driver_pay.%';
DELETE FROM public.permissions_catalog WHERE key LIKE 'driver_pay.%';
ALTER TABLE public.permissions_catalog DROP CONSTRAINT IF EXISTS permissions_catalog_category_check;
ALTER TABLE public.permissions_catalog ADD CONSTRAINT permissions_catalog_category_check
  CHECK (category = ANY (ARRAY['jobs','users','drivers','expenses','reports','pod','organisation','system','platform']));

-- Baseline grants (re-opens the defence-in-depth gap; RLS still governs rows).
GRANT SELECT, REFERENCES, TRIGGER, TRUNCATE ON TABLE public.driver_profiles TO anon;
GRANT ALL ON TABLE public.active_driver_profiles TO anon;
GRANT TRUNCATE, TRIGGER, REFERENCES ON TABLE public.driver_profiles TO authenticated;
GRANT ALL ON TABLE public.active_driver_profiles TO authenticated;

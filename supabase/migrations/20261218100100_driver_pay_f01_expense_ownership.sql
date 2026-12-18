-- =====================================================================
-- Batch 00B — F-01: expense ownership was derived from the job's CURRENT
-- assignment (public.driver_owns_job) and the only claimant field,
-- expenses.driver_id, is free text the client may set (and never does).
-- Consequences (verified against the production catalogue, 18 Dec 2026):
--   * after reassignment the NEW driver can read/edit/delete the previous
--     driver's un-invoiced expenses and their receipts, and the original
--     driver loses access;
--   * nothing records who submitted an expense or whose money it was;
--   * an admin can attach an expense to a job of ANOTHER organisation
--     (RLS checks expenses.org_id, not the job's org).
--
-- This migration adds explicit, server-stamped ownership:
--   submitted_by_user_id           authenticated submitter (always auth.uid())
--   claimant_driver_profile_id     who claims the expense (driver: themself, forced)
--   incurred_by_driver_profile_id  driver who incurred it (driver: themself, forced)
--   run_id                         job run at submission (jobs.current_run_id, forced)
--   job_segment_id                 reserved for split-job segments (Batch 01; NULL)
--   funded_by                      'unknown' until classified; company-funded
--                                  expenses are operational costs, never reimbursed
--   ownership_source               how ownership was established
-- Historical rows are NOT backfilled from current assignment: they are marked
-- 'legacy_unattributed' and keep their existing read rule; edits become
-- admin-only until an admin attributes them.
-- No approval/reimbursement state is introduced here: reimbursement requires
-- an explicit admin/super-admin approval record (Batch 01). Nothing is
-- auto-approved.
-- Rollback: supabase/rollback/20261218100100_driver_pay_f01_expense_ownership.down.sql
-- =====================================================================

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS claimant_driver_profile_id uuid REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS incurred_by_driver_profile_id uuid REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS run_id uuid,
  ADD COLUMN IF NOT EXISTS job_segment_id uuid,
  ADD COLUMN IF NOT EXISTS funded_by text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS ownership_source text NOT NULL DEFAULT 'legacy_unattributed';

-- Existing rows got 'legacy_unattributed' from the column default above (no
-- inference from current assignment). New rows are stamped by the trigger.
ALTER TABLE public.expenses ALTER COLUMN ownership_source DROP DEFAULT;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_funded_by_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_funded_by_check
  CHECK (funded_by IN ('unknown', 'driver_personal', 'company_card', 'company_account', 'customer', 'third_party'));
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_ownership_source_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_ownership_source_check
  CHECK (ownership_source IN ('legacy_unattributed', 'driver_self', 'admin_on_behalf', 'admin_company_cost', 'admin_attributed', 'system'));
-- A driver-submitted expense always names its claimant.
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_driver_self_has_claimant;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_driver_self_has_claimant
  CHECK (ownership_source NOT IN ('driver_self', 'admin_on_behalf', 'admin_attributed') OR claimant_driver_profile_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_expenses_claimant ON public.expenses (claimant_driver_profile_id) WHERE claimant_driver_profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_run_id ON public.expenses (run_id);

COMMENT ON COLUMN public.expenses.driver_id IS 'DEPRECATED free text, never set by the app. Use claimant_driver_profile_id.';
COMMENT ON COLUMN public.expenses.funded_by IS 'unknown until classified. company_* / customer / third_party are operational costs and are never reimbursable to a driver.';

-- Ownership audit (append-only, driver_pay schema).
CREATE TABLE IF NOT EXISTS driver_pay.expense_ownership_events (
  id                            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at                   timestamptz NOT NULL DEFAULT now(),
  expense_id                    uuid NOT NULL,
  org_id                        uuid NOT NULL,
  actor_user_id                 uuid,
  actor_role                    text,
  action                        text NOT NULL CHECK (action IN ('created', 'ownership_changed', 'funding_changed', 'job_changed')),
  ownership_source              text,
  claimant_driver_profile_id    uuid,
  incurred_by_driver_profile_id uuid,
  funded_by                     text,
  job_id                        uuid,
  run_id                        uuid,
  previous                      jsonb
);
CREATE INDEX IF NOT EXISTS expense_ownership_events_expense_idx ON driver_pay.expense_ownership_events (expense_id, occurred_at);
DROP TRIGGER IF EXISTS expense_ownership_events_append_only ON driver_pay.expense_ownership_events;
CREATE TRIGGER expense_ownership_events_append_only BEFORE UPDATE OR DELETE ON driver_pay.expense_ownership_events
  FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_audit_mutation();
DROP TRIGGER IF EXISTS expense_ownership_events_no_truncate ON driver_pay.expense_ownership_events;
CREATE TRIGGER expense_ownership_events_no_truncate BEFORE TRUNCATE ON driver_pay.expense_ownership_events
  FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_audit_mutation();

-- Caller's driver profile in the caller's organisation (active, not archived).
CREATE OR REPLACE FUNCTION public.caller_driver_profile_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT dp.id
    FROM public.driver_profiles dp
    JOIN public.user_profiles up ON up.auth_user_id = dp.user_id
   WHERE dp.user_id = auth.uid()
     AND dp.org_id = up.org_id
     AND up.account_status = 'active'
     AND COALESCE(dp.is_active, true)
     AND dp.archived_at IS NULL
   LIMIT 1
$f$;
REVOKE ALL ON FUNCTION public.caller_driver_profile_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_driver_profile_id() TO authenticated;

-- Server-side ownership stamping + anti-spoofing.
CREATE OR REPLACE FUNCTION driver_pay.enforce_expense_ownership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE
  -- SECURITY DEFINER changes current_user, so read the API role PostgREST set
  -- (SET LOCAL ROLE authenticated/anon). service_role/postgres are trusted.
  v_api      boolean := COALESCE(current_setting('role', true), '') IN ('authenticated', 'anon');
  v_admin    boolean := public.is_admin_or_super_admin();
  v_super    boolean := public.is_super_admin();
  v_uid      uuid := auth.uid();
  v_self_dp  uuid := public.caller_driver_profile_id();
  v_job_org  uuid;
  v_job_run  uuid;
  v_dp_org   uuid;
  v_dp_user  uuid;
  v_role     text;
BEGIN
  SELECT up.role INTO v_role FROM public.user_profiles up WHERE up.auth_user_id = v_uid;
  SELECT j.org_id, j.current_run_id INTO v_job_org, v_job_run FROM public.jobs j WHERE j.id = NEW.job_id;
  IF v_job_org IS NULL THEN
    RAISE EXCEPTION 'EXPENSE_JOB_NOT_FOUND' USING ERRCODE = '23503';
  END IF;
  -- The expense always belongs to the job's organisation (closes the
  -- cross-organisation attach gap for every caller, including admins).
  IF NEW.org_id IS DISTINCT FROM v_job_org THEN
    RAISE EXCEPTION 'EXPENSE_ORG_MISMATCH' USING ERRCODE = '42501';
  END IF;
  -- Named drivers must belong to the expense's organisation.
  IF NEW.claimant_driver_profile_id IS NOT NULL THEN
    SELECT dp.org_id, dp.user_id INTO v_dp_org, v_dp_user FROM public.driver_profiles dp WHERE dp.id = NEW.claimant_driver_profile_id;
    IF v_dp_org IS DISTINCT FROM NEW.org_id THEN RAISE EXCEPTION 'EXPENSE_CLAIMANT_INVALID' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NEW.incurred_by_driver_profile_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = NEW.incurred_by_driver_profile_id AND dp.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'EXPENSE_INCURRED_BY_INVALID' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_api THEN
      -- service_role / migrations: keep provided values, mark the source.
      NEW.ownership_source := COALESCE(NEW.ownership_source, 'system');
      NEW.run_id := COALESCE(NEW.run_id, v_job_run);
      RETURN NEW;
    END IF;
    NEW.submitted_by_user_id := v_uid;           -- never client-controlled
    NEW.run_id := v_job_run;                      -- never client-controlled
    NEW.job_segment_id := NULL;                   -- reserved until Batch 01
    IF v_admin THEN
      IF NEW.claimant_driver_profile_id IS NULL THEN
        IF NEW.funded_by = 'driver_personal' THEN
          RAISE EXCEPTION 'EXPENSE_CLAIMANT_REQUIRED' USING ERRCODE = '23514',
            HINT = 'A driver-funded expense must name the claimant driver';
        END IF;
        NEW.ownership_source := 'admin_company_cost';
        NEW.incurred_by_driver_profile_id := NEW.incurred_by_driver_profile_id;
      ELSE
        NEW.incurred_by_driver_profile_id := COALESCE(NEW.incurred_by_driver_profile_id, NEW.claimant_driver_profile_id);
        NEW.ownership_source := CASE WHEN v_dp_user = v_uid THEN 'driver_self' ELSE 'admin_on_behalf' END;
      END IF;
    ELSE
      IF v_self_dp IS NULL THEN
        RAISE EXCEPTION 'EXPENSE_SUBMITTER_NOT_ACTIVE_DRIVER' USING ERRCODE = '42501';
      END IF;
      IF NEW.claimant_driver_profile_id IS DISTINCT FROM NULL AND NEW.claimant_driver_profile_id <> v_self_dp THEN
        RAISE EXCEPTION 'EXPENSE_CLAIMANT_SPOOF' USING ERRCODE = '42501',
          HINT = 'A driver can only submit expenses for themself';
      END IF;
      IF NEW.incurred_by_driver_profile_id IS DISTINCT FROM NULL AND NEW.incurred_by_driver_profile_id <> v_self_dp THEN
        RAISE EXCEPTION 'EXPENSE_CLAIMANT_SPOOF' USING ERRCODE = '42501';
      END IF;
      NEW.claimant_driver_profile_id := v_self_dp;
      NEW.incurred_by_driver_profile_id := v_self_dp;
      NEW.ownership_source := 'driver_self';
      -- A driver cannot declare company/customer funding for themselves.
      IF NEW.funded_by NOT IN ('unknown', 'driver_personal') THEN
        RAISE EXCEPTION 'EXPENSE_FUNDING_ADMIN_ONLY' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE ---------------------------------------------------------------
  IF NOT v_api THEN RETURN NEW; END IF;
  IF NEW.submitted_by_user_id IS DISTINCT FROM OLD.submitted_by_user_id
     OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.job_segment_id IS DISTINCT FROM OLD.job_segment_id THEN
    RAISE EXCEPTION 'EXPENSE_PROVENANCE_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF NOT v_admin THEN
    IF NEW.claimant_driver_profile_id IS DISTINCT FROM OLD.claimant_driver_profile_id
       OR NEW.incurred_by_driver_profile_id IS DISTINCT FROM OLD.incurred_by_driver_profile_id
       OR NEW.ownership_source IS DISTINCT FROM OLD.ownership_source
       OR NEW.job_id IS DISTINCT FROM OLD.job_id
       OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
      RAISE EXCEPTION 'EXPENSE_OWNERSHIP_ADMIN_ONLY' USING ERRCODE = '42501';
    END IF;
    IF NEW.funded_by IS DISTINCT FROM OLD.funded_by AND NEW.funded_by NOT IN ('unknown', 'driver_personal') THEN
      RAISE EXCEPTION 'EXPENSE_FUNDING_ADMIN_ONLY' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- Admin changes: claimant attribution/correction is allowed but explicit.
  IF NEW.claimant_driver_profile_id IS DISTINCT FROM OLD.claimant_driver_profile_id THEN
    NEW.ownership_source := CASE WHEN NEW.claimant_driver_profile_id IS NULL THEN 'admin_company_cost' ELSE 'admin_attributed' END;
    NEW.incurred_by_driver_profile_id := COALESCE(NEW.incurred_by_driver_profile_id, NEW.claimant_driver_profile_id);
  ELSIF NEW.ownership_source IS DISTINCT FROM OLD.ownership_source THEN
    RAISE EXCEPTION 'EXPENSE_OWNERSHIP_SOURCE_SERVER_SET' USING ERRCODE = '42501';
  END IF;
  IF NEW.claimant_driver_profile_id IS NULL AND NEW.funded_by = 'driver_personal' THEN
    RAISE EXCEPTION 'EXPENSE_CLAIMANT_REQUIRED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION driver_pay.enforce_expense_ownership() FROM PUBLIC;

CREATE OR REPLACE FUNCTION driver_pay.record_expense_ownership_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE v_role text; v_action text;
BEGIN
  SELECT up.role INTO v_role FROM public.user_profiles up WHERE up.auth_user_id = auth.uid();
  IF TG_OP = 'INSERT' THEN
    v_action := 'created';
  ELSIF NEW.claimant_driver_profile_id IS DISTINCT FROM OLD.claimant_driver_profile_id
     OR NEW.incurred_by_driver_profile_id IS DISTINCT FROM OLD.incurred_by_driver_profile_id
     OR NEW.ownership_source IS DISTINCT FROM OLD.ownership_source THEN
    v_action := 'ownership_changed';
  ELSIF NEW.funded_by IS DISTINCT FROM OLD.funded_by THEN
    v_action := 'funding_changed';
  ELSIF NEW.job_id IS DISTINCT FROM OLD.job_id THEN
    v_action := 'job_changed';
  ELSE
    RETURN NULL;
  END IF;
  INSERT INTO driver_pay.expense_ownership_events
    (expense_id, org_id, actor_user_id, actor_role, action, ownership_source, claimant_driver_profile_id,
     incurred_by_driver_profile_id, funded_by, job_id, run_id, previous)
  VALUES (NEW.id, NEW.org_id, auth.uid(), COALESCE(v_role, current_user::text), v_action, NEW.ownership_source,
          NEW.claimant_driver_profile_id, NEW.incurred_by_driver_profile_id, NEW.funded_by, NEW.job_id, NEW.run_id,
          CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object(
            'ownership_source', OLD.ownership_source, 'claimant_driver_profile_id', OLD.claimant_driver_profile_id,
            'incurred_by_driver_profile_id', OLD.incurred_by_driver_profile_id, 'funded_by', OLD.funded_by, 'job_id', OLD.job_id)
          END);
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION driver_pay.record_expense_ownership_event() FROM PUBLIC;

DROP TRIGGER IF EXISTS expenses_enforce_ownership ON public.expenses;
CREATE TRIGGER expenses_enforce_ownership BEFORE INSERT OR UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION driver_pay.enforce_expense_ownership();
DROP TRIGGER IF EXISTS expenses_record_ownership_event ON public.expenses;
CREATE TRIGGER expenses_record_ownership_event AFTER INSERT OR UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION driver_pay.record_expense_ownership_event();

-- Access helpers: read vs modify ------------------------------------------
-- Read: the claimant, or (legacy rows only) the currently assigned driver —
-- exactly the pre-existing rule, so no driver loses sight of legacy rows.
CREATE OR REPLACE FUNCTION public.driver_can_read_expense(p_expense_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = p_expense_id
       AND e.org_id = public.user_org_id()
       AND ( (e.claimant_driver_profile_id IS NOT NULL AND e.claimant_driver_profile_id = public.caller_driver_profile_id())
          OR (e.ownership_source = 'legacy_unattributed' AND public.driver_owns_job(e.job_id)) )
  )
$f$;
-- Modify: only the claimant, never via current assignment, never once invoiced.
CREATE OR REPLACE FUNCTION public.driver_can_modify_expense(p_expense_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = p_expense_id
       AND e.org_id = public.user_org_id()
       AND e.claimant_driver_profile_id IS NOT NULL
       AND e.claimant_driver_profile_id = public.caller_driver_profile_id()
       AND NOT public.expense_is_invoiced(e.id)
  )
$f$;
-- Keep the existing (text) helper name used by storage/receipt policies; it
-- now means READ access.
CREATE OR REPLACE FUNCTION public.driver_can_access_expense(p_expense_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT CASE WHEN p_expense_id ~ '^[0-9a-fA-F-]{36}$'
              THEN public.driver_can_read_expense(p_expense_id::uuid) ELSE false END
$f$;
CREATE OR REPLACE FUNCTION public.driver_can_modify_expense_text(p_expense_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
  SELECT CASE WHEN p_expense_id ~ '^[0-9a-fA-F-]{36}$'
              THEN public.driver_can_modify_expense(p_expense_id::uuid) ELSE false END
$f$;
REVOKE ALL ON FUNCTION public.driver_can_read_expense(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.driver_can_modify_expense(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.driver_can_access_expense(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.driver_can_modify_expense_text(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_can_read_expense(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_can_modify_expense(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_can_access_expense(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_can_modify_expense_text(text) TO authenticated;

-- Expense policies: admin branches unchanged; driver branches use ownership.
DROP POLICY IF EXISTS expenses_select_scoped ON public.expenses;
CREATE POLICY expenses_select_scoped ON public.expenses FOR SELECT TO authenticated USING (
  public.is_super_admin()
  OR (org_id = public.user_org_id() AND (public.is_admin_or_super_admin() OR public.driver_can_read_expense(id))));
DROP POLICY IF EXISTS expenses_insert_scoped ON public.expenses;
CREATE POLICY expenses_insert_scoped ON public.expenses FOR INSERT TO authenticated WITH CHECK (
  public.is_super_admin()
  OR (org_id = public.user_org_id() AND (public.is_admin_or_super_admin() OR public.driver_owns_job(job_id))));
DROP POLICY IF EXISTS expenses_update_scoped ON public.expenses;
CREATE POLICY expenses_update_scoped ON public.expenses FOR UPDATE TO authenticated USING (
  public.is_super_admin()
  OR (org_id = public.user_org_id() AND (public.is_admin_or_super_admin() OR public.driver_can_modify_expense(id))))
WITH CHECK (
  public.is_super_admin()
  OR (org_id = public.user_org_id() AND (public.is_admin_or_super_admin()
      OR (claimant_driver_profile_id IS NOT NULL AND claimant_driver_profile_id = public.caller_driver_profile_id()))));
DROP POLICY IF EXISTS expenses_delete_scoped ON public.expenses;
CREATE POLICY expenses_delete_scoped ON public.expenses FOR DELETE TO authenticated USING (
  public.is_super_admin()
  OR (org_id = public.user_org_id() AND (public.is_admin_or_super_admin() OR public.driver_can_modify_expense(id))));

-- Receipt rows: read via read helper; write via modify helper.
DROP POLICY IF EXISTS expense_receipts_insert_scoped ON public.expense_receipts;
CREATE POLICY expense_receipts_insert_scoped ON public.expense_receipts FOR INSERT TO authenticated WITH CHECK (
  public.is_super_admin()
  OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_receipts.expense_id AND e.org_id = public.user_org_id()))
  OR public.driver_can_modify_expense(expense_id));
DROP POLICY IF EXISTS expense_receipts_update_scoped ON public.expense_receipts;
CREATE POLICY expense_receipts_update_scoped ON public.expense_receipts FOR UPDATE TO authenticated USING (
  public.is_super_admin()
  OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_receipts.expense_id AND e.org_id = public.user_org_id()))
  OR public.driver_can_modify_expense(expense_id))
WITH CHECK (
  public.is_super_admin()
  OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_receipts.expense_id AND e.org_id = public.user_org_id()))
  OR public.driver_can_modify_expense(expense_id));
DROP POLICY IF EXISTS expense_receipts_delete_scoped ON public.expense_receipts;
CREATE POLICY expense_receipts_delete_scoped ON public.expense_receipts FOR DELETE TO authenticated USING (
  public.is_super_admin()
  OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_receipts.expense_id AND e.org_id = public.user_org_id()))
  OR public.driver_can_modify_expense(expense_id));
-- expense_receipts_select_scoped keeps using driver_can_access_expense (= read).

-- Receipt objects in Storage: upload/delete need modify rights; read unchanged.
DROP POLICY IF EXISTS expense_receipts_insert_org ON storage.objects;
CREATE POLICY expense_receipts_insert_org ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'expense-receipts' AND (
    public.is_super_admin()
    OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e
          WHERE e.id::text = split_part(objects.name, '/', 1) AND e.org_id = public.user_org_id()))
    OR public.driver_can_modify_expense_text(split_part(name, '/', 1))));
DROP POLICY IF EXISTS expense_receipts_delete_org ON storage.objects;
CREATE POLICY expense_receipts_delete_org ON storage.objects FOR DELETE TO authenticated USING (
  bucket_id = 'expense-receipts' AND (
    public.is_super_admin()
    OR (public.is_admin_or_super_admin() AND EXISTS (SELECT 1 FROM public.expenses e
          WHERE e.id::text = split_part(objects.name, '/', 1) AND e.org_id = public.user_org_id()))
    OR public.driver_can_modify_expense_text(split_part(name, '/', 1))));

-- Defence in depth on the financial table (TRUNCATE is not governed by RLS).
REVOKE ALL ON TABLE public.expenses FROM anon;
REVOKE ALL ON TABLE public.expense_receipts FROM anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.expenses FROM authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.expense_receipts FROM authenticated;

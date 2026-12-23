-- Rollback of 20261223210000_driver_pay_07_agreement_workflow.sql.
-- Drafts are discarded (they were never payable). Cancelled versions are
-- financial history: their archive table is dropped only when it is empty.
DROP FUNCTION IF EXISTS public.driver_pay_agreement_upcoming_jobs(uuid,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_agreement_history(uuid,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_discard_agreement_draft(uuid,uuid,integer);
DROP FUNCTION IF EXISTS public.driver_pay_save_agreement_draft(uuid,uuid,jsonb,integer);
DROP FUNCTION IF EXISTS public.driver_pay_cancel_agreement_version(uuid,uuid,text,uuid);
DROP TRIGGER IF EXISTS agreement_versions_immutable ON driver_pay.agreement_versions;
CREATE TRIGGER agreement_versions_immutable BEFORE UPDATE OR DELETE ON driver_pay.agreement_versions FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
-- Batch 01 definition.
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
DROP FUNCTION IF EXISTS driver_pay.guard_agreement_version();
DROP FUNCTION IF EXISTS driver_pay.require_abort_policy(jsonb);
DROP FUNCTION IF EXISTS driver_pay.staff_name(uuid);
DROP TABLE IF EXISTS driver_pay.agreement_drafts;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM driver_pay.cancelled_agreement_versions) THEN DROP TABLE driver_pay.cancelled_agreement_versions;
 ELSE RAISE NOTICE 'driver_pay.cancelled_agreement_versions kept: it holds cancellation history'; END IF;
END $$;

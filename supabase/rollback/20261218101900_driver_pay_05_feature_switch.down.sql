-- Rollback for 20261218101900: restore the ungated definitions. Holds no data.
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

CREATE OR REPLACE FUNCTION driver_pay.run_draft_scheduler() RETURNS integer
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cfg driver_pay.automation_settings%ROWTYPE; m jsonb; n integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('driver_pay:scheduled_drafts:v1',0)) THEN RETURN 0; END IF;
 FOR cfg IN SELECT latest.* FROM (
  SELECT DISTINCT ON(org_id,driver_profile_id) * FROM driver_pay.automation_settings ORDER BY org_id,driver_profile_id,revision DESC
 ) latest LEFT JOIN driver_pay.automation_health h USING(org_id,driver_profile_id)
 WHERE latest.enabled ORDER BY h.checked_at NULLS FIRST,latest.org_id,latest.driver_profile_id LIMIT 20 LOOP
  BEGIN
   m:=driver_pay.prepare_scheduled_draft(cfg);
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR unique_violation THEN
   -- Expected holds are visible without exposing raw SQL, PII or provider data.
   m:=jsonb_build_object('status','held','code',CASE WHEN SQLERRM LIKE 'DRIVER_PAY_%' THEN split_part(SQLERRM,':',1) ELSE 'review_required' END);
  WHEN OTHERS THEN
   m:=jsonb_build_object('status','error','code','scheduler_error_'||SQLSTATE);
  END;
  INSERT INTO driver_pay.automation_health(org_id,driver_profile_id,setting_id,checked_at,period_start,status,code)
  VALUES(cfg.org_id,cfg.driver_profile_id,cfg.id,clock_timestamp(),(m->>'period_start')::date,m->>'status',m->>'code')
  ON CONFLICT(org_id,driver_profile_id) DO UPDATE SET setting_id=excluded.setting_id,checked_at=excluded.checked_at,period_start=excluded.period_start,status=excluded.status,code=excluded.code;
  IF m->>'status'='prepared' THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.statement_actor_allowed(p_actor uuid,p_org uuid,p_permission text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_profiles x WHERE x.auth_user_id=p_actor AND x.account_status='active' AND x.role IN ('admin','super_admin')
 AND (x.role='super_admin' OR x.org_id=p_org) AND public.user_has_permission(p_actor,p_permission))
$$;

REVOKE ALL ON FUNCTION driver_pay.require_agreement_org(uuid,text),driver_pay.run_draft_scheduler(),driver_pay.statement_actor_allowed(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
DROP FUNCTION IF EXISTS driver_pay.feature_enabled();

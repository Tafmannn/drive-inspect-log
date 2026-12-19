-- Batch 03: opted-in, draft-only scheduler and live confidential review inbox.
-- No enablement is inserted by this migration. A scheduler never attests
-- evidence, approves pay, sends messages, or initiates a transfer.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.automation.view','View finance review inbox','driver_pay','View pending finance review and automation health',true,now()),
 ('driver_pay.automation.configure','Configure draft automation','driver_pay','Super-admin opt-in for a verified pilot driver',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.key,r.role='super_admin' OR (r.role='admin' AND k.key='driver_pay.automation.view'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.automation.view'),('driver_pay.automation.configure')) k(key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.automation_settings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,driver_profile_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),enabled boolean NOT NULL,cycle text NOT NULL CHECK(cycle IN ('weekly','monthly')),
 first_starts_on date NOT NULL CHECK(isfinite(first_starts_on)),overdue_days integer NOT NULL CHECK(overdue_days BETWEEN 0 AND 90),
 reason text NOT NULL,configured_by uuid NOT NULL,configured_at timestamptz NOT NULL DEFAULT clock_timestamp(),request_id uuid NOT NULL,
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,driver_profile_id,revision),UNIQUE(org_id,request_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.automation_health (
 org_id uuid NOT NULL,driver_profile_id uuid NOT NULL,setting_id uuid NOT NULL REFERENCES driver_pay.automation_settings(id),
 checked_at timestamptz NOT NULL,period_start date,status text NOT NULL CHECK(status IN ('prepared','caught_up','held','error')),
 code text,PRIMARY KEY(org_id,driver_profile_id),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT
);
ALTER TABLE driver_pay.automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.automation_health ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.automation_settings,driver_pay.automation_health FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS automation_settings_immutable ON driver_pay.automation_settings;
CREATE TRIGGER automation_settings_immutable BEFORE UPDATE OR DELETE ON driver_pay.automation_settings FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS automation_settings_no_truncate ON driver_pay.automation_settings;
CREATE TRIGGER automation_settings_no_truncate BEFORE TRUNCATE ON driver_pay.automation_settings FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
-- A scheduled draft has no human creator. The audit entry records the
-- scheduler and the precise enabling settings revision, never a fake JWT.
ALTER TABLE driver_pay.settlement_periods ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE driver_pay.settlement_drafts ALTER COLUMN created_by DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.driver_pay_configure_automation(p_org_id uuid,p_driver_profile_id uuid,p_enabled boolean,p_cycle text,p_first_starts_on date,p_overdue_days integer,p_reason text,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; cfg driver_pay.automation_settings%ROWTYPE; previous driver_pay.automation_settings%ROWTYPE; cutoff date; v driver_pay.agreement_versions%ROWTYPE; bounds jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.configure');
 IF actor.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_enabled IS NULL OR p_overdue_days IS NULL OR p_overdue_days NOT BETWEEN 0 AND 90 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AUTOMATION_SETTINGS' USING ERRCODE='22023'; END IF;
 bounds:=driver_pay.period_bounds(p_cycle,p_first_starts_on);
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':automation:'||p_request_id::text,0));
 SELECT * INTO cfg FROM driver_pay.automation_settings WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(cfg.driver_profile_id,cfg.enabled,cfg.cycle,cfg.first_starts_on,cfg.overdue_days,cfg.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_enabled,p_cycle,p_first_starts_on,p_overdue_days,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(cfg);
 END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO previous FROM driver_pay.automation_settings WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id ORDER BY revision DESC LIMIT 1;
 IF p_enabled THEN
  IF cutoff >= (bounds->>'ends_before')::date OR p_first_starts_on > (now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_AUTOMATION_START_OUTSIDE_CUTOFF' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id WHERE d.id=p_driver_profile_id AND d.org_id=p_org_id AND d.is_active AND d.archived_at IS NULL AND u.org_id=p_org_id AND u.account_status='active') THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
  SELECT * INTO v FROM driver_pay.agreement_versions WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND effective_from<=now() ORDER BY effective_from DESC LIMIT 1;
  IF NOT FOUND OR v.settlement_cycle<>p_cycle OR NOT EXISTS(SELECT 1 FROM driver_pay.opening_balances b WHERE b.org_id=p_org_id AND b.driver_profile_id=p_driver_profile_id AND b.currency=v.currency AND b.currency_exponent=v.currency_exponent) THEN RAISE EXCEPTION 'DRIVER_PAY_AUTOMATION_AGREEMENT_AND_OPENING_REQUIRED' USING ERRCODE='22023'; END IF;
 END IF;
 INSERT INTO driver_pay.automation_settings(org_id,driver_profile_id,revision,enabled,cycle,first_starts_on,overdue_days,reason,configured_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,coalesce(previous.revision,0)+1,p_enabled,p_cycle,p_first_starts_on,p_overdue_days,btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO cfg;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,old_values,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'automation_setting',cfg.id,'configured',cfg.reason,to_jsonb(previous),to_jsonb(cfg));
 RETURN to_jsonb(cfg);
END $$;

-- Private owner-only worker. Never refresh a staff-reviewed draft. Prepare
-- the earliest missing closed period (including a zero draft to establish
-- the carry-forward boundary), one per enabled driver each run.
CREATE OR REPLACE FUNCTION driver_pay.prepare_scheduled_draft(cfg driver_pay.automation_settings) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cur driver_pay.automation_settings%ROWTYPE; starts date; ends date; today date:=(now() AT TIME ZONE 'Europe/London')::date;
 c date; v driver_pay.agreement_versions%ROWTYPE; p driver_pay.settlement_periods%ROWTYPE; d driver_pay.settlement_drafts%ROWTYPE; m jsonb; bounds jsonb;
BEGIN
 PERFORM driver_pay.ledger_lock(cfg.org_id,cfg.driver_profile_id);
 SELECT * INTO cur FROM driver_pay.automation_settings WHERE org_id=cfg.org_id AND driver_profile_id=cfg.driver_profile_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR cur.id<>cfg.id OR NOT cur.enabled THEN RETURN jsonb_build_object('status','held','code','settings_changed'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x JOIN public.user_profiles u ON u.auth_user_id=x.user_id WHERE x.id=cfg.driver_profile_id AND x.org_id=cfg.org_id AND x.is_active AND x.archived_at IS NULL AND u.org_id=cfg.org_id AND u.account_status='active') THEN
 RETURN jsonb_build_object('status','held','code','driver_inactive'); END IF;
 SELECT starts_on INTO c FROM driver_pay.settlement_cutoffs WHERE org_id=cfg.org_id AND driver_profile_id=cfg.driver_profile_id;
 starts:=cfg.first_starts_on;
 -- No unbounded catch-up or suppression of earlier missing cycles.
 FOR step IN 1..1200 LOOP
  bounds:=driver_pay.period_bounds(cfg.cycle,starts); ends:=(bounds->>'ends_before')::date;
  IF ends>today THEN RETURN jsonb_build_object('status','caught_up','period_start',starts); END IF;
  EXIT WHEN NOT EXISTS(SELECT 1 FROM driver_pay.settlement_periods x JOIN driver_pay.settlement_drafts y ON y.period_id=x.id WHERE x.org_id=cfg.org_id AND x.driver_profile_id=cfg.driver_profile_id AND x.cycle=cfg.cycle AND x.starts_on=starts);
  starts:=ends;
 END LOOP;
 IF ends<=starts THEN RETURN jsonb_build_object('status','held','code','catchup_limit'); END IF;
 SELECT * INTO v FROM driver_pay.agreement_versions WHERE org_id=cfg.org_id AND driver_profile_id=cfg.driver_profile_id AND effective_from<(ends::timestamp AT TIME ZONE 'Europe/London') ORDER BY effective_from DESC LIMIT 1;
 IF NOT FOUND OR v.settlement_cycle<>cfg.cycle OR NOT EXISTS(SELECT 1 FROM driver_pay.opening_balances b WHERE b.org_id=cfg.org_id AND b.driver_profile_id=cfg.driver_profile_id AND b.currency=v.currency AND b.currency_exponent=v.currency_exponent)
 OR EXISTS(SELECT 1 FROM driver_pay.agreement_versions x WHERE x.org_id=cfg.org_id AND x.driver_profile_id=cfg.driver_profile_id AND x.effective_from>=(greatest(c,starts)::timestamp AT TIME ZONE 'Europe/London') AND x.effective_from<(ends::timestamp AT TIME ZONE 'Europe/London') AND x.settlement_cycle<>cfg.cycle)
 THEN RETURN jsonb_build_object('status','held','period_start',starts,'code','agreement_cycle_or_opening_review'); END IF;
 m:=driver_pay.draft_candidate(cfg.org_id,cfg.driver_profile_id,cfg.cycle,starts);
 SELECT * INTO p FROM driver_pay.settlement_periods WHERE org_id=cfg.org_id AND driver_profile_id=cfg.driver_profile_id AND cycle=cfg.cycle AND starts_on=starts;
 IF NOT FOUND THEN
  INSERT INTO driver_pay.settlement_periods(org_id,driver_profile_id,cycle,starts_on,ends_before,starts_at,ends_at,created_by)
  VALUES(cfg.org_id,cfg.driver_profile_id,cfg.cycle,starts,ends,(bounds->>'starts_at')::timestamptz,(bounds->>'ends_at')::timestamptz,NULL) RETURNING * INTO p;
 END IF;
 INSERT INTO driver_pay.settlement_drafts(org_id,period_id,revision,fingerprint,snapshot,reason,created_by,request_id)
 VALUES(cfg.org_id,p.id,1,m->>'fingerprint',m,'Scheduled draft only; staff review required',NULL,gen_random_uuid()) RETURNING * INTO d;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(NULL,'system',cfg.org_id,'settlement_draft',d.id,'scheduled',d.reason,jsonb_build_object('settings_id',cfg.id,'draft',to_jsonb(d)));
 RETURN jsonb_build_object('status','prepared','period_start',starts,'draft_id',d.id);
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

CREATE OR REPLACE FUNCTION public.driver_pay_list_automation(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.view');
 RETURN QUERY SELECT to_jsonb(cfg)||jsonb_build_object('health',to_jsonb(h))
 FROM (SELECT DISTINCT ON(driver_profile_id) * FROM driver_pay.automation_settings WHERE org_id=p_org_id ORDER BY driver_profile_id,revision DESC) cfg
 LEFT JOIN driver_pay.automation_health h ON h.org_id=cfg.org_id AND h.driver_profile_id=cfg.driver_profile_id AND h.setting_id=cfg.id;
END $$;

-- Live review tasks, not monetary postings or external notifications. Only
-- the current scoped operational run and current assignment are eligible.
CREATE OR REPLACE FUNCTION public.driver_pay_review_inbox(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY WITH tasks AS (
 SELECT 'job' kind,j.id source_id,j.driver_id driver_profile_id,j.job_date service_date,
 CASE WHEN j.status IN ('new','assigned','ready_for_pickup') THEN 'financial_plan_required' ELSE 'job_evidence_or_plan_required' END code
 FROM public.jobs j JOIN driver_pay.settlement_cutoffs c ON c.org_id=j.org_id AND c.driver_profile_id=j.driver_id
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.job_date>=c.starts_on AND j.current_run_id IS NOT NULL
 AND j.status IN ('new','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted')
 AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id)
 UNION ALL
 SELECT 'segment',s.id,a.driver_profile_id,j.job_date,
 CASE WHEN s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id THEN 'assignment_review_required' WHEN a.agreement_version_id IS NULL THEN 'missing_agreement' WHEN s.route_source='unavailable' THEN 'route_review_required' ELSE 'evidence_review_required' END
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL (SELECT x.* FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 JOIN driver_pay.settlement_cutoffs c ON c.org_id=s.org_id AND c.driver_profile_id=a.driver_profile_id
 WHERE s.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.job_date>=c.starts_on
 AND (s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id OR a.agreement_version_id IS NULL OR s.route_source='unavailable' OR j.status IN ('delivery_complete','pod_ready','completed','aborted') AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals e JOIN driver_pay.work_records w ON w.id=e.work_record_id WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)='current'))
 UNION ALL
 SELECT 'expense',e.id,e.claimant_driver_profile_id,e.date,'expense_approval_required'
 FROM public.expenses e JOIN driver_pay.settlement_cutoffs c ON c.org_id=e.org_id AND c.driver_profile_id=e.claimant_driver_profile_id
 WHERE e.org_id=p_org_id AND NOT e.is_hidden AND NOT e.is_test AND e.date>=c.starts_on AND e.funded_by IN ('driver_personal','unknown') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
 UNION ALL
 SELECT 'draft',d.id,p.driver_profile_id,p.starts_on,CASE WHEN jsonb_array_length(d.snapshot->'exceptions')>0 THEN 'draft_exceptions' ELSE 'draft_ready_for_review' END
 FROM driver_pay.settlement_periods p JOIN LATERAL(SELECT x.* FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id ORDER BY x.revision DESC LIMIT 1) d ON true
 WHERE p.org_id=p_org_id AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.period_id=p.id) AND (jsonb_array_length(d.snapshot->'items')>0 OR jsonb_array_length(d.snapshot->'exceptions')>0)
 UNION ALL
 SELECT 'settlement',s.id,s.driver_profile_id,(s.approved_at AT TIME ZONE 'Europe/London')::date,
 CASE WHEN driver_pay.unreversed_hold(s.id) THEN 'locked_source_hold'
 WHEN cfg.enabled AND (s.approved_at AT TIME ZONE 'Europe/London')::date+cfg.overdue_days<(now() AT TIME ZONE 'Europe/London')::date THEN 'payment_overdue' ELSE 'payment_outstanding' END
 FROM driver_pay.locked_settlements s LEFT JOIN LATERAL(SELECT x.* FROM driver_pay.automation_settings x WHERE x.org_id=s.org_id AND x.driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1) cfg ON true
 WHERE s.org_id=p_org_id AND ((driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric>0 OR driver_pay.unreversed_hold(s.id))
 )
 SELECT to_jsonb(t) FROM tasks t ORDER BY service_date NULLS LAST,kind,source_id LIMIT 500;
END $$;

REVOKE ALL ON FUNCTION public.driver_pay_configure_automation(uuid,uuid,boolean,text,date,integer,text,uuid),driver_pay.prepare_scheduled_draft(driver_pay.automation_settings),driver_pay.run_draft_scheduler(),public.driver_pay_list_automation(uuid),public.driver_pay_review_inbox(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_configure_automation(uuid,uuid,boolean,text,date,integer,text,uuid),public.driver_pay_list_automation(uuid),public.driver_pay_review_inbox(uuid) TO authenticated;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='driver-pay-draft-scheduler') THEN
  PERFORM cron.schedule('driver-pay-draft-scheduler','17 * * * *','SELECT driver_pay.run_draft_scheduler();');
 END IF;
END $$;

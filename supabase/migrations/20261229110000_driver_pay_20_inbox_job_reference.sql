-- Extend each task with the same job reference as Job Details. Keep source_id for task identity.
CREATE OR REPLACE FUNCTION public.driver_pay_review_inbox(p_org_id uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '30s'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY WITH unplanned AS MATERIALIZED (
  SELECT j.* FROM public.jobs j WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.current_run_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id)
 ), tasks AS (
 SELECT 'job' kind,j.id source_id,j.driver_id driver_profile_id,driver_pay.service_day(j) service_date,
 CASE WHEN j.status IN ('new','assigned','ready_for_pickup') THEN 'financial_plan_required' ELSE 'job_evidence_or_plan_required' END code, j.external_job_number AS job_reference, j.id AS job_id
 FROM unplanned x JOIN public.jobs j ON j.id=x.id JOIN driver_pay.effective_cutoffs c ON c.org_id=j.org_id AND c.driver_profile_id=j.driver_id
 WHERE (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL)
 AND j.status IN ('new','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted')
 UNION ALL
 SELECT 'segment',s.id,a.driver_profile_id,driver_pay.service_day(j),
 CASE WHEN s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id THEN 'assignment_review_required' WHEN a.agreement_version_id IS NULL THEN 'missing_agreement' WHEN s.route_source='unavailable' THEN 'route_review_required' ELSE 'evidence_review_required' END, j.external_job_number, j.id
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 LEFT JOIN driver_pay.evidence_checks k ON k.kind='segment' AND k.source_id=s.id
 JOIN LATERAL (SELECT x.* FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 JOIN driver_pay.effective_cutoffs c ON c.org_id=s.org_id AND c.driver_profile_id=a.driver_profile_id
 WHERE s.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND (s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id OR a.agreement_version_id IS NULL OR s.route_source='unavailable' OR j.status IN ('delivery_complete','pod_ready','completed','aborted') AND k.clear IS NOT TRUE AND NOT driver_pay.segment_clear(s.id))
 AND NOT (driver_pay.paid_outside(s.id,a.driver_profile_id) AND j.driver_id IS NOT DISTINCT FROM a.driver_profile_id)
 AND (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL)
 UNION ALL
 SELECT 'expense',e.id,coalesce(e.claimant_driver_profile_id,ej.driver_id),e.date,'expense_approval_required', ej.external_job_number, ej.id
 FROM public.expenses e JOIN public.jobs ej ON ej.id=e.job_id AND ej.org_id=e.org_id AND NOT ej.is_test AND NOT ej.is_hidden LEFT JOIN driver_pay.effective_cutoffs c ON c.org_id=e.org_id AND c.driver_profile_id=e.claimant_driver_profile_id
 WHERE e.org_id=p_org_id AND NOT e.is_hidden AND NOT e.is_test AND (e.funded_by='unknown' OR e.date>=c.starts_on) AND e.funded_by IN ('driver_personal','unknown') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
 UNION ALL
 SELECT 'draft',d.id,p.driver_profile_id,p.starts_on,CASE WHEN jsonb_array_length(d.snapshot->'exceptions')>0 THEN 'draft_exceptions' ELSE 'draft_ready_for_review' END, NULL::text, NULL::uuid
 FROM driver_pay.settlement_periods p JOIN LATERAL(SELECT x.* FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id ORDER BY x.revision DESC LIMIT 1) d ON true
 WHERE p.org_id=p_org_id AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.period_id=p.id) AND (jsonb_array_length(d.snapshot->'items')>0 OR jsonb_array_length(d.snapshot->'exceptions')>0)
 UNION ALL
 SELECT 'settlement',s.id,s.driver_profile_id,(s.approved_at AT TIME ZONE 'Europe/London')::date,
 CASE WHEN h.held THEN 'locked_source_hold'
 WHEN cfg.enabled AND (s.approved_at AT TIME ZONE 'Europe/London')::date+cfg.overdue_days<(now() AT TIME ZONE 'Europe/London')::date THEN 'payment_overdue' ELSE 'payment_outstanding' END, NULL::text, NULL::uuid
 FROM driver_pay.locked_settlements s LEFT JOIN LATERAL(SELECT x.* FROM driver_pay.automation_settings x WHERE x.org_id=s.org_id AND x.driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1) cfg ON true
 LEFT JOIN driver_pay.evidence_checks k ON k.kind='settlement' AND k.source_id=s.id
 CROSS JOIN LATERAL(SELECT (driver_pay.settlement_balance(s.id)).due>0 owed OFFSET 0) b
 -- Live for anything owed, held or not yet checked. Fully paid pay uses its last background check.
 CROSS JOIN LATERAL(SELECT CASE WHEN k.clear AND NOT b.owed THEN false ELSE driver_pay.unreversed_hold(s.id) END held OFFSET 0) h
 WHERE s.org_id=p_org_id AND (h.held OR b.owed)
 UNION ALL
 -- Never let an old result pass as current: say so if the background check has stopped.
 SELECT 'check',p_org_id,NULL,(min(k.checked_at) AT TIME ZONE 'Europe/London')::date,'paid_work_check_delayed', NULL::text, NULL::uuid
 FROM driver_pay.evidence_checks k WHERE k.org_id=p_org_id HAVING min(k.checked_at)<now()-interval '1 day'
 )
 SELECT to_jsonb(t) FROM tasks t ORDER BY service_date NULLS LAST,kind,source_id LIMIT 500;
END $function$;

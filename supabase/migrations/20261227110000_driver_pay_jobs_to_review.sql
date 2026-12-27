-- Earnings lists planned jobs by date, so a finished job still waiting for its evidence review
-- leaves the screen when the month changes, and one with no date never reaches it. Add a list of
-- every waiting job whatever its date. Read only: no pay record, amount or approval changes.

-- One job as Driver Pay shows it, moved out of driver_pay_workspace_jobs so both lists agree. Same result, quicker.
CREATE OR REPLACE FUNCTION driver_pay.workspace_job(j public.jobs)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('id',j.id,'run_id',j.current_run_id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'vehicle_reg',j.vehicle_reg,
 'job_date',driver_pay.service_day(j),'status',j.status,'driver_profile_id',j.driver_id,'planned_miles',CASE WHEN s.n>0 AND s.known=s.n THEN s.total::text
  WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN j.route_distance_miles::text ELSE NULL END,
 'planned_source',CASE WHEN s.n>0 AND s.known=s.n THEN 'locked_segments' WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN 'operational_route_only' ELSE 'unknown' END,
 'odometer_miles',CASE WHEN i.pn=1 AND i.dn=1 AND i.pickup>=0 AND i.delivery>=i.pickup THEN (i.delivery::numeric-i.pickup)::text ELSE NULL END,
 'segment_count',s.n,'segments',s.rows,'direct_earnings',coalesce(cost.rows,'[]'::jsonb),'logged_expenses',coalesce(exp.rows,'[]'::jsonb))
 FROM (SELECT count(*) n,count(z.planned_road_miles) known,sum(z.planned_road_miles) total,
 coalesce(jsonb_agg(jsonb_build_object('id',z.id,'segment_no',z.segment_no,'planned_miles',z.planned_road_miles::text,
 'pickup_address',z.pickup_address,'delivery_address',z.delivery_address,'route_source',z.route_source,'driver_profile_id',a.driver_profile_id,'agreement_version_id',a.agreement_version_id) ORDER BY z.segment_no),'[]') rows
 FROM driver_pay.job_segments z LEFT JOIN LATERAL (SELECT x.driver_profile_id,x.agreement_version_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 WHERE z.org_id=j.org_id AND z.job_id=j.id AND z.run_id=j.current_run_id) s
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE x.type='pickup') pn,count(*) FILTER(WHERE x.type='delivery') dn,
 max(x.odometer) FILTER(WHERE x.type='pickup') pickup,max(x.odometer) FILTER(WHERE x.type='delivery') delivery
 FROM public.inspections x WHERE x.org_id=j.org_id AND x.job_id=j.id AND x.run_id=j.current_run_id AND x.archived_at IS NULL) i
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent) rows FROM
   (SELECT (own.e).currency,(own.e).currency_exponent,sum((own.e).gross_minor)::text gross_minor
   -- OFFSET 0: find this job's earnings first. Checking the state of every earning for every job takes seconds.
   FROM (SELECT e FROM driver_pay.earning_events e JOIN driver_pay.evidence_approvals ap ON ap.id=e.approval_id AND ap.org_id=e.org_id
    JOIN driver_pay.work_records w ON w.id=ap.work_record_id AND w.org_id=e.org_id
    WHERE e.org_id=j.org_id AND w.job_id=j.id AND w.run_id=j.current_run_id OFFSET 0) own
   WHERE driver_pay.earning_state(own.e)='payable'
   GROUP BY 1,2) t) cost ON true
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency) rows FROM
  (SELECT e.currency,sum(e.amount)::text amount FROM public.expenses e WHERE e.org_id=j.org_id AND e.job_id=j.id AND NOT e.is_hidden AND NOT e.is_test GROUP BY e.currency) t) exp ON true
$function$;
REVOKE ALL ON FUNCTION driver_pay.workspace_job(public.jobs) FROM public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.driver_pay_workspace_jobs(p_org_id uuid, p_from date, p_to date)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>366 THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_DATE_FILTER' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 SELECT driver_pay.workspace_job(j) FROM public.jobs j
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND driver_pay.service_day(j) BETWEEN p_from AND p_to
 ORDER BY driver_pay.service_day(j) DESC NULLS LAST,j.id;
END $function$;

-- Finished work with a leg that has no current work record, longest waiting first.
CREATE OR REPLACE FUNCTION public.driver_pay_jobs_to_review(p_org_id uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN QUERY
 SELECT driver_pay.workspace_job(j) FROM public.jobs j
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id
  AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w WHERE w.segment_id=s.id AND driver_pay.current_work_state(w)='current'))
 ORDER BY driver_pay.service_day(j) NULLS LAST,j.id;
END $function$;
REVOKE ALL ON FUNCTION public.driver_pay_jobs_to_review(uuid) FROM public,anon,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_jobs_to_review(uuid) TO authenticated;

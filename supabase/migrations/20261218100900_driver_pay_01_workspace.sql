-- Part 6: narrow staff-facing indexes and monitoring-only mileage.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at)
VALUES('driver_pay.workspace.view','View driver pay workspace','driver_pay','Open the private staff workspace for an explicit organisation',true,now()) ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,'driver_pay.workspace.view',r.role IN ('admin','super_admin'),now() FROM (VALUES('admin'),('super_admin'),('driver')) r(role) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.driver_pay_workspace_drivers(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 RETURN QUERY SELECT jsonb_build_object('id',d.id,'name',d.full_name,'active',coalesce(d.is_active,true) AND d.archived_at IS NULL)
 FROM public.driver_profiles d WHERE d.org_id=p_org_id ORDER BY d.full_name,d.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_workspace_cutoffs(p_org_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT to_jsonb(c) FROM driver_pay.settlement_cutoffs c WHERE c.org_id=p_org_id ORDER BY c.driver_profile_id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_workspace_jobs(p_org_id uuid,p_from date,p_to date) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>366 THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_DATE_FILTER' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 SELECT jsonb_build_object('id',j.id,'run_id',j.current_run_id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'vehicle_reg',j.vehicle_reg,
 'job_date',j.job_date,'status',j.status,'driver_profile_id',j.driver_id,'planned_miles',CASE WHEN s.n>0 AND s.known=s.n THEN s.total::text
  WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN j.route_distance_miles::text ELSE NULL END,
 'planned_source',CASE WHEN s.n>0 AND s.known=s.n THEN 'locked_segments' WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN 'operational_route_only' ELSE 'unknown' END,
 'odometer_miles',CASE WHEN i.pn=1 AND i.dn=1 AND i.pickup>=0 AND i.delivery>=i.pickup THEN (i.delivery::numeric-i.pickup)::text ELSE NULL END,
 'segment_count',s.n,'segments',s.rows,'direct_earnings',coalesce(cost.rows,'[]'::jsonb),'logged_expenses',coalesce(exp.rows,'[]'::jsonb))
 FROM public.jobs j
 CROSS JOIN LATERAL (SELECT count(*) n,count(z.planned_road_miles) known,sum(z.planned_road_miles) total,
 coalesce(jsonb_agg(jsonb_build_object('id',z.id,'segment_no',z.segment_no,'planned_miles',z.planned_road_miles::text,
 'pickup_address',z.pickup_address,'delivery_address',z.delivery_address,'route_source',z.route_source,'driver_profile_id',a.driver_profile_id,'agreement_version_id',a.agreement_version_id) ORDER BY z.segment_no),'[]') rows
 FROM driver_pay.job_segments z LEFT JOIN LATERAL (SELECT x.driver_profile_id,x.agreement_version_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 WHERE z.org_id=p_org_id AND z.job_id=j.id AND z.run_id=j.current_run_id) s
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE x.type='pickup') pn,count(*) FILTER(WHERE x.type='delivery') dn,
 max(x.odometer) FILTER(WHERE x.type='pickup') pickup,max(x.odometer) FILTER(WHERE x.type='delivery') delivery
 FROM public.inspections x WHERE x.org_id=p_org_id AND x.job_id=j.id AND x.run_id=j.current_run_id AND x.archived_at IS NULL) i
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent) rows FROM
   (SELECT e.currency,e.currency_exponent,sum(e.gross_minor)::text gross_minor
   FROM driver_pay.earning_events e JOIN driver_pay.evidence_approvals ap ON ap.id=e.approval_id AND ap.org_id=e.org_id
   JOIN driver_pay.work_records w ON w.id=ap.work_record_id AND w.org_id=e.org_id
   WHERE e.org_id=p_org_id AND w.job_id=j.id AND w.run_id=j.current_run_id AND driver_pay.earning_state(e)='payable'
   GROUP BY e.currency,e.currency_exponent) t) cost ON true
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency) rows FROM
  (SELECT e.currency,sum(e.amount)::text amount FROM public.expenses e WHERE e.org_id=p_org_id AND e.job_id=j.id AND NOT e.is_hidden AND NOT e.is_test GROUP BY e.currency) t) exp ON true
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND (j.job_date BETWEEN p_from AND p_to OR (j.completed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to)
 ORDER BY j.job_date DESC NULLS LAST,j.id;
END $$;
-- Display candidate document identifiers, never file URLs. The existing
-- operational job evidence screen remains responsible for opening the file.
CREATE OR REPLACE FUNCTION public.driver_pay_workspace_leg_documents(p_org_id uuid,p_segment_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT jsonb_build_object('id',e.id,'stage',e.stage,'captured_at',e.captured_at,'review_status',e.review_status)
 FROM driver_pay.job_segments s
 JOIN LATERAL (SELECT a.driver_profile_id FROM driver_pay.segment_assignments a WHERE a.segment_id=s.id ORDER BY a.assignment_no DESC LIMIT 1) assignment ON true
 JOIN public.driver_profiles d ON d.id=assignment.driver_profile_id AND d.org_id=s.org_id
 JOIN public.evidence_items e ON e.job_id=s.job_id AND e.run_id=s.run_id AND e.org_id=s.org_id AND e.captured_by=d.user_id
 WHERE s.id=p_segment_id AND s.org_id=p_org_id AND e.category='document' AND e.evidence_type='photo' AND e.archived_at IS NULL
 ORDER BY e.captured_at DESC,e.id;
END $$;
REVOKE ALL ON FUNCTION public.driver_pay_workspace_drivers(uuid),public.driver_pay_workspace_cutoffs(uuid),public.driver_pay_workspace_jobs(uuid,date,date),public.driver_pay_workspace_leg_documents(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_workspace_drivers(uuid),public.driver_pay_workspace_cutoffs(uuid),public.driver_pay_workspace_jobs(uuid,date,date),public.driver_pay_workspace_leg_documents(uuid,uuid) TO authenticated;

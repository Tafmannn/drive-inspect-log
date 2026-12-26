-- Transactional rollback only before the revision, funding and addenda ledgers are used.
do $$ begin
 if exists(select from driver_pay.cutoff_revisions) or exists(select from driver_pay.evidence_addenda)
 or exists(select from driver_pay.funding_reviews) or exists(select from driver_pay.audit_events where entity_type in ('standard_batch','historical_receipt','historical_void'))
 then raise exception 'Reconciliation history exists. Use a forward correction.'; end if;
end $$;
drop function public.driver_pay_history_review(uuid,uuid,text,uuid,date,text,text,text,jsonb,uuid,boolean);
drop function public.driver_pay_history_register(uuid);
drop trigger require_signed_delivery_submission on public.inspections;
drop function driver_pay.check_delivery_signatures();
drop function public.driver_pay_approve_standard(uuid,uuid,jsonb,text,uuid);
drop function public.driver_pay_standard_review(uuid,uuid,uuid[]);
drop function public.driver_pay_confirm_funding(uuid,uuid,uuid,text,text,text,uuid);
drop function public.driver_pay_review_additions(uuid,uuid,text,uuid,text);
drop function public.driver_pay_preview_segment(uuid,uuid,text,jsonb);
drop function public.driver_pay_job_costs(uuid[]);
drop function public.driver_pay_amend_unused_cutoff(uuid,uuid,uuid,date,text,text,uuid);
drop function driver_pay.additions_only(jsonb,jsonb);
CREATE OR REPLACE FUNCTION driver_pay.draft_candidate(p_org_id uuid, p_driver_id uuid, p_cycle text, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE bounds jsonb; ending date; cutoff date; p driver_pay.settlement_periods%ROWTYPE; item jsonb; source_day date;
 included jsonb:='[]'; exceptions jsonb:='[]'; reconciliation jsonb; totals jsonb; snapshot jsonb; prior_draft boolean; reserved boolean;
BEGIN
 bounds:=driver_pay.period_bounds(p_cycle,p_start); ending:=(bounds->>'ends_before')::date;
 IF (bounds->>'ends_at')::timestamptz>now() THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_id;
 IF NOT FOUND OR cutoff>=ending THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM driver_pay.settlement_periods x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.cycle=p_cycle AND x.starts_on=p_start;
 IF EXISTS(SELECT 1 FROM driver_pay.settlement_periods x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.id IS DISTINCT FROM p.id AND x.starts_on<ending AND p_start<x.ends_before) THEN
  RAISE EXCEPTION 'DRIVER_PAY_OVERLAPPING_PERIOD_REVIEW_REQUIRED' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT x FROM driver_pay.draft_sources(p_org_id,p_driver_id,ending) x ORDER BY x->>'source_date',x->>'kind',x->>'source_id' LOOP
  source_day:=(item->>'source_date')::date;
  IF (item->>'service_start')::date<cutoff THEN CONTINUE; END IF;
  IF item->>'eligibility'='approved_aggregate_source' THEN CONTINUE; END IF;
  SELECT EXISTS(SELECT 1 FROM driver_pay.settlement_periods q JOIN LATERAL
    (SELECT d.snapshot FROM driver_pay.settlement_drafts d WHERE d.period_id=q.id ORDER BY revision DESC LIMIT 1) latest ON true
    CROSS JOIN LATERAL jsonb_array_elements(latest.snapshot->'items') li
    WHERE q.org_id=p_org_id AND q.driver_profile_id=p_driver_id AND q.id IS DISTINCT FROM p.id AND li->>'kind'=item->>'kind' AND li->>'source_id'=item->>'source_id') INTO reserved;
  IF reserved THEN CONTINUE; END IF;
  -- Carry prior-period unallocated items forward only when an earlier draft
  -- exists and the source became approved after its first draft was made.
  -- A current draft can be refreshed; no settlement has been locked.
  IF source_day<p_start THEN
   SELECT EXISTS(SELECT 1 FROM driver_pay.settlement_periods q JOIN driver_pay.settlement_drafts d ON d.period_id=q.id
    WHERE q.org_id=p_org_id AND q.driver_profile_id=p_driver_id AND q.starts_on<=source_day AND q.ends_before>source_day AND q.ends_before<=p_start AND d.revision=1
    AND d.created_at<(item->>'approved_at')::timestamptz) INTO prior_draft;
   IF NOT prior_draft THEN
    exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','earlier_period_review_required')); CONTINUE;
   END IF;
  END IF;
  IF item->>'cycle'<>p_cycle THEN exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','agreement_cycle_review_required')); CONTINUE; END IF;
  IF item->>'eligibility'<>'payable' THEN exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','source_held_or_superseded')); CONTINUE; END IF;
  included:=included||jsonb_build_array(item||jsonb_build_object('carried_forward',source_day<p_start));
 END LOOP;
 -- Current, unapproved work is surfaced but never counted.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','work','source_id',w.id,'source_date',w.work_date,'exception','evidence_approval_required') ORDER BY w.id)
  FROM driver_pay.work_records w WHERE w.org_id=p_org_id AND w.driver_profile_id=p_driver_id AND w.work_date>=greatest(cutoff,p_start) AND w.work_date<ending
  AND driver_pay.current_work_state(w)='current' AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id)),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(x ORDER BY x->>'source_id') FROM driver_pay.draft_expense_exceptions(p_org_id,p_driver_id,greatest(cutoff,p_start),ending) x),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','job','source_id',j.id,'source_date',j.job_date,'exception','job_evidence_or_agreement_review_required') ORDER BY j.id)
  FROM public.jobs j WHERE j.org_id=p_org_id AND j.driver_id=p_driver_id AND j.current_run_id IS NOT NULL AND j.job_date>=greatest(cutoff,p_start) AND j.job_date<ending
  AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN driver_pay.work_records w ON w.segment_id=z.id JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]'::jsonb);
 -- Split legs must not disappear just because the operational job has a
 -- different primary driver. A closed cycle must surface every current leg.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','segment','source_id',s.id,'source_date',j.job_date,'exception','split_leg_evidence_review_required') ORDER BY s.id)
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true
 WHERE s.org_id=p_org_id AND a.driver_profile_id=p_driver_id AND j.driver_id IS DISTINCT FROM p_driver_id AND NOT j.is_hidden AND NOT j.is_test
 AND j.status IN ('delivery_complete','pod_ready','completed','aborted') AND j.job_date>=greatest(cutoff,p_start) AND j.job_date<ending
 AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals e ON e.work_record_id=w.id WHERE w.segment_id=s.id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]');
 -- A zero segment earning or a hybrid direct earning does not establish
 -- that its daily guarantee/retainer was reviewed. Never omit a due aggregate.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','aggregate','source_id',w.id,'source_date',w.work_date,'exception','aggregate_entitlement_review_required') ORDER BY w.id,k.kind)
 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions v ON v.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(v.rules->'components') r
 WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer') AND (r->>'kind'<>'retainer' OR (CASE r->>'unit' WHEN 'week' THEN date_trunc('week',w.work_date)+interval '7 days' WHEN 'month' THEN date_trunc('month',w.work_date)+interval '1 month' ELSE w.work_date+1 END)::date<=ending)) k
 WHERE w.org_id=p_org_id AND w.driver_profile_id=p_driver_id AND w.event='segment' AND w.work_date>=cutoff AND w.work_date<ending AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.event_kind=k.kind AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')),'[]');
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent),'[]') INTO totals FROM (
  SELECT x->>'currency' AS currency,(x->>'currency_exponent')::int AS currency_exponent,
   sum((x->>'net_minor')::numeric)::text AS net_minor,sum((x->>'vat_minor')::numeric)::text AS vat_minor,sum((x->>'gross_minor')::numeric)::text AS gross_minor
  FROM jsonb_array_elements(included) x GROUP BY 1,2) t;
 -- Preserve a proposed reversal for items removed from any prior draft.
 -- This is a draft reconciliation entry only, NEVER an earning or cash
 -- transaction. Locked-settlement balancing entries require Batch 02's
 -- authoritative allocation and lock ledger. Stable across repeated refreshes.
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',old_item->>'kind','source_id',old_item->>'source_id',
  'currency',old_item->>'currency','currency_exponent',old_item->'currency_exponent',
  'gross_minor',(-(old_item->>'gross_minor')::numeric)::text,'original_draft_id',original_id,
  'state','draft_removal_review') ORDER BY old_item->>'kind',old_item->>'source_id'),'[]') INTO reconciliation
 FROM (SELECT DISTINCT ON (li->>'kind',li->>'source_id') li AS old_item,d.id AS original_id
       FROM driver_pay.settlement_drafts d CROSS JOIN LATERAL jsonb_array_elements(d.snapshot->'items') li
       WHERE d.period_id=p.id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(included) fresh WHERE fresh->>'kind'=li->>'kind' AND fresh->>'source_id'=li->>'source_id')
       ORDER BY li->>'kind',li->>'source_id',d.revision DESC) removed;
 snapshot:=jsonb_build_object('period',bounds,'cutoff',cutoff,'driver_profile_id',p_driver_id,'items',included,'exceptions',exceptions,'totals',totals,'reconciliation',reconciliation);
 RETURN snapshot||jsonb_build_object('fingerprint',driver_pay.pay_hash(snapshot));
END $function$;
CREATE OR REPLACE FUNCTION driver_pay.draft_expense_exceptions(p_org_id uuid, p_driver_id uuid, p_start date, p_end date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('kind','expense','source_id',e.id,'source_date',e.date,
 'exception',CASE WHEN e.funded_by='unknown' THEN 'expense_funding_review_required' ELSE 'expense_approval_required' END)
 FROM public.expenses e WHERE e.org_id=p_org_id AND e.claimant_driver_profile_id=p_driver_id AND e.date>=p_start AND e.date<p_end
 AND NOT e.is_test AND NOT e.is_hidden AND e.funded_by IN ('unknown','driver_personal') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
$function$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_earnings(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT driver_pay.earning_json(e)||jsonb_build_object('eligibility',driver_pay.earning_state(e)) FROM driver_pay.earning_events e
 WHERE e.org_id=p_org_id AND (p_driver_profile_id IS NULL OR e.driver_profile_id=p_driver_profile_id) ORDER BY e.created_at DESC,e.id;
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_expense_reviews(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN QUERY SELECT jsonb_build_object('id',e.id,'job_id',e.job_id,'run_id',e.run_id,'driver_profile_id',e.claimant_driver_profile_id,
 'date',e.date,'category',e.category,'amount',e.amount::text,'currency',e.currency,'funded_by',e.funded_by,'ownership_source',e.ownership_source,
 'receipt_count',(SELECT count(*) FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL),
 'segment_ids',coalesce((SELECT jsonb_agg(s.id ORDER BY s.segment_no) FROM driver_pay.job_segments s WHERE s.job_id=e.job_id AND s.org_id=e.org_id AND s.run_id=e.run_id
  AND EXISTS(SELECT 1 FROM driver_pay.segment_assignments a2 WHERE a2.segment_id=s.id AND a2.driver_profile_id=e.claimant_driver_profile_id)),'[]'::jsonb),
 'approval',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text,'eligibility',driver_pay.expense_eligibility(a)) END,
 'state',CASE WHEN a.id IS NOT NULL THEN driver_pay.expense_eligibility(a) WHEN e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' THEN 'not_reimbursable' ELSE 'pending_review' END)
 FROM public.expenses e LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=e.org_id
 WHERE e.org_id=p_org_id AND NOT e.is_test AND NOT e.is_hidden AND (p_driver_profile_id IS NULL OR e.claimant_driver_profile_id=p_driver_profile_id)
 ORDER BY e.date DESC,e.id;
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_work_records(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT to_jsonb(w)||jsonb_build_object('source_state',driver_pay.current_work_state(w),'review_state',CASE WHEN EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) THEN 'approved' ELSE 'pending' END)
 FROM driver_pay.work_records w WHERE w.org_id=p_org_id AND (p_driver_profile_id IS NULL OR w.driver_profile_id=p_driver_profile_id) ORDER BY w.recorded_at DESC,w.id;
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_profitability(p_org_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE lines jsonb; rows jsonb; totals jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.profitability.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>92 OR p_to>(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.jobs j WHERE j.org_id=p_org_id AND coalesce(j.job_date,(j.completed_at AT TIME ZONE 'Europe/London')::date) BETWEEN p_from AND p_to)>2000 THEN RAISE EXCEPTION 'DRIVER_PAY_NARROW_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'job_id',x->>'driver_profile_id'),'[]') INTO lines FROM driver_pay.profitability_lines(p_org_id,p_from,p_to) x;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY driver_profile_id NULLS LAST),'[]') INTO rows FROM (
 SELECT x->>'driver_profile_id' driver_profile_id,sum((x->>'revenue_minor')::numeric)::text revenue_minor,sum((x->>'remuneration_minor')::numeric)::text remuneration_minor,
 sum((x->>'expenses_minor')::numeric)::text expenses_minor,sum((x->>'contribution_minor')::numeric)::text contribution_minor,
 count(DISTINCT x->>'job_id') jobs,count(DISTINCT x->>'job_id') FILTER(WHERE jsonb_array_length(x->'issues')>0) jobs_with_issues
 FROM jsonb_array_elements(lines) x GROUP BY 1) r;
 SELECT jsonb_build_object('revenue_minor',coalesce(sum((x->>'revenue_minor')::numeric),0)::text,'remuneration_minor',coalesce(sum((x->>'remuneration_minor')::numeric),0)::text,
 'expenses_minor',coalesce(sum((x->>'expenses_minor')::numeric),0)::text,'contribution_minor',coalesce(sum((x->>'contribution_minor')::numeric),0)::text,
 'jobs',count(DISTINCT x->>'job_id'),'jobs_with_issues',count(DISTINCT x->>'job_id') FILTER(WHERE jsonb_array_length(x->'issues')>0))
 INTO totals FROM jsonb_array_elements(lines) x;
 RETURN jsonb_build_object('from',p_from,'to',p_to,'currency','GBP','currency_exponent',2,'basis','operational_job_date','revenue_method','planned_road_miles','aggregate_cost_method','equal_verified_work_records','rows',rows,'totals',totals,'lines',lines);
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_inbox(p_org_id uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_segment_evidence(p_org_id uuid, p_segment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m jsonb; v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.evidence_candidate(p_org_id,p_segment_id);
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=(m->>'agreement_version_id')::uuid AND x.org_id=p_org_id;
 -- Guidance for the reviewer, outside the fingerprinted evidence.
 RETURN m||jsonb_build_object('abort_stage_required',m->>'event'='abort' AND v.rules->'abort' ? 'stage',
  'abort_from_status',(SELECT b.from_status FROM public.job_aborts b WHERE b.id=(m->>'abort_id')::uuid),
  'waiting_free_minutes',driver_pay.calc_v1_component(v.rules,'waiting',m)->>'free_minutes');
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_set_pilot_cutoff(p_org_id uuid, p_driver_profile_id uuid, p_starts_on date, p_verified_reference text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a record; c driver_pay.settlement_cutoffs%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.cutoff');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR p_starts_on IS NULL OR NOT isfinite(p_starts_on) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CUTOFF' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_profile_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||p_driver_profile_id::text,0));
 SELECT * INTO c FROM driver_pay.settlement_cutoffs x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(c.driver_profile_id,c.starts_on,c.verified_reference,c.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(c);
 END IF;
 IF p_starts_on<(now() AT TIME ZONE 'Europe/London')::date-366 THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_TOO_OLD' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'configured',c.reason,to_jsonb(c));
 RETURN to_jsonb(c);
END $function$;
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
END $function$;
CREATE OR REPLACE FUNCTION driver_pay.profitability_lines(p_org uuid, p_from date, p_to date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
WITH jobs AS MATERIALIZED (
 SELECT j.id,j.current_run_id,j.driver_id,j.job_date,
 CASE WHEN j.status='aborted' THEN (SELECT b.approved_amount FROM public.job_aborts b WHERE b.org_id=j.org_id AND b.job_id=j.id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND b.finance_status='approved')
 ELSE p.total_price END price
 FROM public.jobs j LEFT JOIN public.job_pricing p ON p.job_id=j.id AND p.org_id=j.org_id
 WHERE j.org_id=p_org AND NOT j.is_hidden AND NOT j.is_test AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND coalesce(j.job_date,(j.completed_at AT TIME ZONE 'Europe/London')::date) BETWEEN p_from AND p_to
), legs AS (
 SELECT j.id job_id,j.driver_id primary_driver,s.segment_no,a.driver_profile_id,s.planned_road_miles,
 count(*) OVER(PARTITION BY j.id) n,count(a.driver_profile_id) OVER(PARTITION BY j.id) known_drivers,
 count(s.planned_road_miles) OVER(PARTITION BY j.id) known_miles,sum(s.planned_road_miles) OVER(PARTITION BY j.id) total_miles,
 first_value(a.driver_profile_id) OVER(PARTITION BY j.id ORDER BY s.segment_no) first_driver
 FROM jobs j JOIN driver_pay.job_segments s ON s.org_id=p_org AND s.job_id=j.id AND s.run_id=j.current_run_id
 LEFT JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x JOIN public.driver_profiles d ON d.id=x.driver_profile_id AND d.org_id=x.org_id WHERE x.segment_id=s.id AND x.org_id=p_org ORDER BY x.assignment_no DESC LIMIT 1) a ON true
), weighted AS (
 SELECT l.*,CASE WHEN n=1 THEN 1::numeric ELSE planned_road_miles END weight,CASE WHEN n=1 THEN 1::numeric ELSE total_miles END denominator
 FROM legs l WHERE known_drivers=n AND first_driver=primary_driver AND (n=1 OR known_miles=n AND total_miles>0)
), cumulative AS (
 SELECT w.*,sum(weight) OVER(PARTITION BY job_id ORDER BY segment_no ROWS UNBOUNDED PRECEDING) cum FROM weighted w
), revenue AS (
 SELECT j.id job_id,w.driver_profile_id,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN div(j.price*100*w.cum,w.denominator)-div(j.price*100*(w.cum-w.weight),w.denominator) ELSE NULL END amount,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN NULL ELSE 'unknown_revenue' END issue
 FROM jobs j JOIN cumulative w ON w.job_id=j.id
 UNION ALL
 SELECT j.id,NULL,CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN trunc(j.price*100) ELSE NULL END,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN 'unallocated_revenue' ELSE 'unknown_revenue' END
 FROM jobs j WHERE NOT EXISTS(SELECT 1 FROM weighted w WHERE w.job_id=j.id)
), roots AS (
 SELECT e.*,coalesce(r.approval_id,e.approval_id) root_approval,coalesce(r.source_manifest,e.source_manifest) root_manifest,coalesce(r.event_kind,e.event_kind) root_kind
 FROM driver_pay.earning_events e LEFT JOIN driver_pay.earning_events r ON r.id=e.related_earning_id AND r.org_id=e.org_id
 WHERE e.org_id=p_org
 AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
), targets AS (
 SELECT e.id earning_id,e.driver_profile_id,w.job_id,w.run_id,w.id work_id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e JOIN driver_pay.evidence_approvals a ON a.id=e.root_approval AND a.org_id=p_org
 JOIN driver_pay.work_records w ON w.id=a.work_record_id AND w.org_id=p_org
 UNION ALL
 SELECT e.id,e.driver_profile_id,w.job_id,w.run_id,w.id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.root_kind IN ('day','retainer') THEN coalesce(e.root_manifest->'work_sources','[]') ELSE '[]' END) src
 JOIN driver_pay.work_records w ON w.id=(src->>'work_record_id')::uuid AND w.org_id=p_org
), share AS (
 SELECT t.*,row_number() OVER(PARTITION BY earning_id ORDER BY work_id) rn,count(*) OVER(PARTITION BY earning_id) n FROM targets t
), remuneration AS (
 SELECT t.job_id,t.driver_profile_id,CASE WHEN t.currency='GBP' AND t.currency_exponent=2 AND driver_pay.source_current(p_org,'earning',e.id)='payable' THEN div(t.gross_minor*t.rn,t.n)-div(t.gross_minor*(t.rn-1),t.n)
 WHEN t.currency='GBP' AND t.currency_exponent=2 AND driver_pay.source_current(p_org,'earning',e.id)='approved_aggregate_source' THEN 0 ELSE NULL END amount,
 CASE WHEN t.currency<>'GBP' OR t.currency_exponent<>2 THEN 'non_gbp_earning_excluded'
 WHEN driver_pay.source_current(p_org,'earning',e.id) NOT IN ('payable','approved_aggregate_source') THEN 'held_earning_excluded' ELSE NULL END issue
 FROM share t JOIN jobs j ON j.id=t.job_id AND j.current_run_id=t.run_id JOIN driver_pay.earning_events e ON e.id=t.earning_id AND e.org_id=p_org
), expense AS (
 SELECT j.id job_id,
 CASE WHEN e.funded_by='driver_personal' THEN a.driver_profile_id
 WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN e.incurred_by_driver_profile_id ELSE NULL END driver_profile_id,
 CASE WHEN e.currency<>'GBP' THEN NULL
 WHEN e.funded_by IN ('company_card','company_account') THEN trunc(e.amount*100)
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND driver_pay.source_current(p_org,'expense',a.id)='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN driver_pay.corrected_gross(p_org,'expense',a.id,a.gross_minor) ELSE NULL END amount,
 CASE WHEN e.currency<>'GBP' THEN 'non_gbp_expense_excluded'
 WHEN e.funded_by IN ('company_card','company_account') THEN CASE WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN NULL ELSE 'unallocated_company_expense' END
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND driver_pay.source_current(p_org,'expense',a.id)='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN NULL
 ELSE 'expense_review_required' END issue
 FROM jobs j JOIN public.expenses e ON e.job_id=j.id AND e.org_id=p_org AND NOT e.is_test AND NOT e.is_hidden
 LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=p_org
 WHERE e.funded_by IN ('company_card','company_account','driver_personal','unknown')
), pending AS (
 SELECT j.id job_id,l.driver_profile_id,'work_review_required' issue
 FROM jobs j JOIN legs l ON l.job_id=j.id
 WHERE NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
 JOIN driver_pay.job_segments s ON s.id=w.segment_id AND s.segment_no=l.segment_no
 WHERE w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id AND w.driver_profile_id=l.driver_profile_id AND driver_pay.current_work_state(w)='current')
 UNION ALL
 SELECT j.id,w.driver_profile_id,'aggregate_review_required'
 FROM jobs j JOIN driver_pay.work_records w ON w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id
 JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions av ON av.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(av.rules->'components') r WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer')) k
 WHERE w.event='segment' AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org AND e.driver_profile_id=w.driver_profile_id AND e.event_kind=k.kind AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')
), facts AS (
 SELECT job_id,driver_profile_id,amount revenue,0::numeric remuneration,0::numeric expenses,issue FROM revenue
 UNION ALL SELECT job_id,driver_profile_id,0,amount,0,issue FROM remuneration
 UNION ALL SELECT job_id,driver_profile_id,0,0,amount,issue FROM expense
 UNION ALL SELECT job_id,driver_profile_id,0,0,0,issue FROM pending
), grouped AS (
 SELECT job_id,driver_profile_id,trunc(coalesce(sum(revenue),0)) revenue,trunc(coalesce(sum(remuneration),0)) remuneration,trunc(coalesce(sum(expenses),0)) expenses,
 coalesce(jsonb_agg(DISTINCT issue ORDER BY issue) FILTER(WHERE issue IS NOT NULL),'[]') issues
 FROM facts GROUP BY job_id,driver_profile_id
)
SELECT jsonb_build_object('job_id',g.job_id,'driver_profile_id',g.driver_profile_id,
 'revenue_minor',g.revenue::text,'remuneration_minor',g.remuneration::text,'expenses_minor',g.expenses::text,'contribution_minor',(g.revenue-g.remuneration-g.expenses)::text,'issues',g.issues)
FROM grouped g ORDER BY g.job_id,g.driver_profile_id NULLS LAST
$function$;
CREATE OR REPLACE FUNCTION driver_pay.current_work_state(w driver_pay.work_records)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE manifest jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=w.job_id AND j.org_id=w.org_id AND j.current_run_id=w.run_id) THEN RETURN 'superseded'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.work_records x WHERE x.segment_id=w.segment_id AND x.record_no>w.record_no) THEN RETURN 'superseded'; END IF;
 BEGIN
  manifest:=driver_pay.evidence_candidate(w.org_id,w.segment_id);
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' THEN RETURN 'held:'||SQLERRM;
 END;
 IF manifest->>'fingerprint' IS DISTINCT FROM w.evidence_fingerprint THEN RETURN 'held:DRIVER_PAY_EVIDENCE_CHANGED'; END IF;
 RETURN 'current';
END $function$;
CREATE OR REPLACE FUNCTION driver_pay.expense_candidate(p_org_id uuid, p_expense_id uuid, p_segment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE e public.expenses%ROWTYPE; s driver_pay.job_segments%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE;
 v driver_pay.agreement_versions%ROWTYPE; m jsonb; receipts jsonb; minor numeric; repaid numeric; share jsonb; incurred timestamptz; c int;
BEGIN
 SELECT * INTO e FROM public.expenses x WHERE x.id=p_expense_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' OR e.ownership_source NOT IN ('driver_self','admin_on_behalf','admin_attributed') OR e.run_id IS NULL OR e.is_hidden OR e.is_test OR e.amount<=0 OR NOT isfinite(e.date) OR e.date>(now() AT TIME ZONE 'Europe/London')::date THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_ELIGIBLE' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=e.claimant_driver_profile_id AND x.org_id=p_org_id) OR NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=e.job_id AND j.org_id=p_org_id AND NOT j.is_test) THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SCOPE_INVALID' USING ERRCODE='42501';
 END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id AND x.job_id=e.job_id AND x.run_id=e.run_id;
 IF NOT FOUND OR (e.job_segment_id IS NOT NULL AND e.job_segment_id<>s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SEGMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Use the claimant's historical assignment, not the job's latest driver.
 -- A date-only claim with multiple matching rate locks is ambiguous.
 incurred:=CASE WHEN e.time IS NULL THEN (e.date+1)::timestamp AT TIME ZONE 'Europe/London' ELSE (e.date+e.time) AT TIME ZONE 'Europe/London' END;
 SELECT count(DISTINCT x.agreement_version_id) INTO c FROM driver_pay.segment_assignments x
 WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred;
 IF c<>1 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_AGREEMENT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred ORDER BY x.assignment_no DESC LIMIT 1;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=a.agreement_version_id AND x.org_id=p_org_id AND x.driver_profile_id=e.claimant_driver_profile_id;
 IF NOT FOUND OR e.currency<>v.currency OR NOT (v.rules->'expense_policy'->'allowed_categories' ? e.category) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_POLICY_NOT_ELIGIBLE' USING ERRCODE='22023'; END IF;
 minor:=e.amount*power(10::numeric,v.currency_exponent);
 IF minor<>trunc(minor) OR minor>99999999999999 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_CURRENCY_PRECISION' USING ERRCODE='22023'; END IF;
 share:=v.rules->'expense_policy'->'repaid_percent'->e.category;
 repaid:=CASE WHEN share IS NULL THEN minor ELSE driver_pay.calc_v1_round_ratio(minor*(share #>> '{}')::numeric,100) END;
 IF repaid<=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOTHING_TO_REPAY' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'hash',driver_pay.pay_hash(to_jsonb(r)),
 'identity',driver_pay.pay_hash(jsonb_build_array(r.backend,coalesce(nullif(btrim(r.backend_ref),''),r.url)))) ORDER BY r.id),'[]'::jsonb)
 INTO receipts FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL;
 IF (v.rules->'expense_policy'->>'receipt_required')::boolean AND jsonb_array_length(receipts)=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_RECEIPT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Identity hashes permit duplicate detection without copying receipt URLs.
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals x CROSS JOIN LATERAL jsonb_array_elements(x.manifest->'receipts') old_r
   CROSS JOIN LATERAL jsonb_array_elements(receipts) new_r WHERE x.org_id=p_org_id AND x.expense_id<>e.id AND old_r->>'identity'=new_r->>'identity') THEN
  RAISE EXCEPTION 'DRIVER_PAY_RECEIPT_ALREADY_REIMBURSED' USING ERRCODE='23505';
 END IF;
 m:=jsonb_build_object('expense_id',e.id,'org_id',p_org_id,'job_id',e.job_id,'run_id',e.run_id,'segment_id',s.id,'assignment_id',a.id,
  'driver_profile_id',e.claimant_driver_profile_id,'agreement_version_id',v.id,'expense_date',e.date,'category',e.category,'currency',v.currency,'currency_exponent',v.currency_exponent,
  'gross_minor',trunc(repaid)::text,'reported_expense_vat',e.vat_amount,'source_hash',driver_pay.pay_hash(to_jsonb(e)),'receipts',receipts);
 -- Added only when the agreement has the rule, so earlier approvals keep
 -- their fingerprints.
 IF share IS NOT NULL THEN m:=m||jsonb_build_object('claimed_minor',trunc(minor)::text,'repaid_percent',share); END IF;
 IF v.rules->'expense_policy'->'prior_approval' ? e.category THEN m:=m||jsonb_build_object('prior_approval_required',true); END IF;
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $function$;
CREATE OR REPLACE FUNCTION public.driver_pay_verify_opening_balance(p_org_id uuid, p_driver_profile_id uuid, p_currency text, p_currency_exponent smallint, p_signed_minor text, p_reference text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor record; b driver_pay.opening_balances%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; cutoff date; amount numeric; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.opening.configure');
 IF actor.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_signed_minor IS NULL OR p_signed_minor !~ '^(0|-?[1-9][0-9]{0,14})$' OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 1 AND 500
 OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2)
 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_OPENING_BALANCE' USING ERRCODE='22023'; END IF;
 amount:=p_signed_minor::numeric;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 SELECT * INTO b FROM driver_pay.opening_balances WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(b.driver_profile_id,b.currency,b.currency_exponent,b.signed_minor,b.reference,b.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_currency,p_currency_exponent,amount,btrim(p_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(b)||jsonb_build_object('signed_minor',b.signed_minor::text);
 END IF;
 PERFORM driver_pay.ledger_open_date(p_org_id,cutoff);
 IF NOT EXISTS(SELECT 1 FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id AND v.currency=p_currency AND v.currency_exponent=p_currency_exponent AND v.effective_from<=now() AND v.effective_from<((cutoff+1)::timestamp AT TIME ZONE 'Europe/London')) THEN RAISE EXCEPTION 'DRIVER_PAY_OPENING_AGREEMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 OR EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 OR EXISTS(SELECT 1 FROM driver_pay.opening_balances WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id AND currency=p_currency AND currency_exponent=p_currency_exponent)
 THEN RAISE EXCEPTION 'DRIVER_PAY_OPENING_ALREADY_ESTABLISHED' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
 VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,amount,cutoff,btrim(p_reference),btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO b;
 IF amount>0 THEN
  m:=jsonb_build_object('opening_balance_id',b.id,'cutoff',cutoff,'signed_minor',amount::text,'reference',b.reference);
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,p_driver_profile_id,'opening_balance',p_currency,p_currency_exponent,amount,0,amount,m,driver_pay.pay_hash(m),b.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO s;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,s.id,'opening_balance',b.id,m||jsonb_build_object('source_date',cutoff,'event_kind','opening_balance'),amount,0,amount);
 ELSIF amount<0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,'opening_credit',b.id,-amount);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'opening_balance',b.id,'verified',b.reason,to_jsonb(b));
 RETURN to_jsonb(b)||jsonb_build_object('signed_minor',b.signed_minor::text);
END $function$;
do $$
declare f record;
begin
 for f in select p.oid from pg_proc p where p.pronamespace in ('driver_pay'::regnamespace,'public'::regnamespace)
 and p.proname in ('driver_pay_workspace_cutoffs','urgent_candidate','driver_pay_record_payment','driver_pay_apply_available_credits',
 'prepare_scheduled_draft','driver_pay_configure_automation','final_candidate','capture_operational_assignment')
 and p.prosrc like '%driver_pay.effective_cutoffs%'
 loop
   execute replace(pg_get_functiondef(f.oid),'driver_pay.effective_cutoffs','driver_pay.settlement_cutoffs');
 end loop;
end $$;
drop function driver_pay.scoped_lines(uuid,date,date,uuid[]);
drop function driver_pay.service_day(public.jobs);
drop view driver_pay.effective_cutoffs;
drop table driver_pay.evidence_addenda;
drop table driver_pay.cutoff_revisions;
drop table driver_pay.funding_reviews;

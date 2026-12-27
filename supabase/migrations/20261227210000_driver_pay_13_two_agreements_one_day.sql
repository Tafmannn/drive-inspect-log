-- Driver Pay 13: one day, or one retainer period, with jobs planned under two agreements
-- (owner request, 27 Dec 2026).
--
-- A new rate starts at midnight, but a job can already be planned, or collected overnight,
-- under the old agreement. If its day also had a job under the new one, the day was refused
-- and the driver's whole pay period could not be approved.
--
--  * The day is paid once, on the agreement in force when that day began. A retainer works the
--    same way for its week or month.
--  * Each job keeps its own mileage, job or hourly pay from the agreement it was planned under.
--  * If only one of the agreements pays by the day, that one pays the day.
--  * A daily guarantee counts the job pay from both agreements.
--  * Still refused: a guarantee across different currencies or VAT bases, and a retainer that
--    had already ended before the period began.
--  * Corrections use the agreement that paid the day.
--
-- Unchanged: a day whose jobs all share one agreement. Its amount and fingerprint are the same,
-- so nothing already approved goes on hold.
-- Forward-only. Rollback: supabase/rollback/20261227210000_driver_pay_13_two_agreements_one_day.down.sql

CREATE OR REPLACE FUNCTION driver_pay.period_agreement(p_org uuid, p_versions uuid[], p_kind text, p_start date)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE began timestamptz:=p_start::timestamp AT TIME ZONE 'Europe/London'; chosen driver_pay.agreement_versions%ROWTYPE; current_id uuid;
BEGIN
 -- The agreement in force when the day or period began, of those its jobs were planned under.
 SELECT v.id INTO current_id FROM driver_pay.agreement_versions v WHERE v.org_id=p_org AND v.id=ANY(p_versions)
 ORDER BY v.effective_from<=began DESC,CASE WHEN v.effective_from<=began THEN v.effective_from END DESC,v.effective_from LIMIT 1;
 -- Of those, only the ones that pay by the day, or this retainer.
 SELECT v.* INTO chosen FROM driver_pay.agreement_versions v WHERE v.org_id=p_org AND v.id=ANY(p_versions)
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE CASE WHEN p_kind='day' THEN c->>'kind' IN ('per_day','daily_guarantee') ELSE c->>'kind'='retainer' AND c->>'unit'=p_kind END)
 ORDER BY v.effective_from<=began DESC,CASE WHEN v.effective_from<=began THEN v.effective_from END DESC,v.effective_from LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 -- A retainer that had already ended is never paid because of one job left over from it.
 IF p_kind<>'day' AND chosen.id<>current_id THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_RETAINER_ENDED' USING ERRCODE='22023'; END IF;
 -- A daily guarantee adds up job pay, so every agreement must use the same money and VAT basis.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(chosen.rules->'components') c WHERE p_kind='day' AND c->>'kind'='daily_guarantee')
  AND EXISTS(SELECT 1 FROM driver_pay.agreement_versions v WHERE v.id=ANY(p_versions) AND ((v.currency,v.currency_exponent)<>(chosen.currency,chosen.currency_exponent)
   OR ('inclusive' IN (v.vat_mode,chosen.vat_mode) AND (v.vat_mode,v.vat_rate)<>(chosen.vat_mode,chosen.vat_rate))))
 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_MONEY' USING ERRCODE='22023'; END IF;
 RETURN chosen.id;
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.aggregate_candidate(p_org_id uuid, p_driver_id uuid, p_kind text, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE finish date; today date:=(now() AT TIME ZONE 'Europe/London')::date; source jsonb; w driver_pay.work_records%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; chosen_version uuid; chosen_client jsonb; chosen_vehicle jsonb; scoped boolean; base numeric:=0; count_rows int:=0;
 ctx jsonb; source_rows jsonb:='[]'::jsonb; target_kinds text[]; state text;
 versions uuid[]:='{}'; mismatch boolean:=false; any_scoped boolean:=false; missing boolean; unpriced boolean;
BEGIN
 IF p_start IS NULL OR NOT isfinite(p_start) OR p_kind IS NULL OR p_kind NOT IN ('day','week','month') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGGREGATE_PERIOD' USING ERRCODE='22023'; END IF;
 finish:=CASE p_kind WHEN 'day' THEN p_start WHEN 'week' THEN p_start+6 ELSE (p_start+INTERVAL '1 month -1 day')::date END;
 IF (p_kind='week' AND extract(isodow FROM p_start)<>1) OR (p_kind='month' AND extract(day FROM p_start)<>1) OR finish>=today THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Include scheduled jobs, actual delivery and abort dates, and existing work
 -- records. Do not let missing segment planning silently remove an earning.
 -- A job already paid outside Axentra may have been marked without an amount.
 SELECT coalesce(bool_or(NOT q.outside),false),coalesce(bool_or(q.outside),false) INTO missing,unpriced FROM (
  SELECT j.status IN ('delivery_complete','pod_ready','completed','aborted') AND EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
   AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND NOT driver_pay.paid_outside(z.id,p_driver_id)) outside
  FROM public.jobs j WHERE j.org_id=p_org_id
   -- Only this driver's jobs can match below. Reading them by index first keeps
   -- one day's check from walking every job the organisation has ever had.
   AND j.id IN (SELECT mine.id FROM public.jobs mine WHERE mine.driver_id=p_driver_id
    UNION SELECT z.job_id FROM driver_pay.segment_assignments x JOIN driver_pay.job_segments z ON z.id=x.segment_id WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id)
   AND (j.driver_id=p_driver_id OR EXISTS(
   SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id))
   AND j.status NOT IN ('draft','incomplete','cancelled','failed')
   AND (j.job_date BETWEEN p_start AND finish OR
    EXISTS(SELECT 1 FROM public.inspections i WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND (i.inspected_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.job_aborts b WHERE b.job_id=j.id AND b.org_id=p_org_id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND (b.confirmed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.evidence_items i JOIN public.driver_profiles dp ON dp.user_id=i.captured_by AND dp.org_id=p_org_id
      WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND i.category='document'
        AND dp.id=p_driver_id AND (i.captured_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish))
   AND (NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
    OR EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
       WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id
       AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records x JOIN driver_pay.evidence_approvals a ON a.work_record_id=x.id JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE x.segment_id=z.id AND x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND driver_pay.current_work_state(x)='current')))
 ) q;
 IF missing THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
 target_kinds:=CASE WHEN p_kind='day' THEN ARRAY['per_day','daily_guarantee'] ELSE ARRAY['retainer'] END;
 FOR w IN SELECT x.* FROM driver_pay.work_records x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.work_date BETWEEN p_start AND finish AND x.event='segment'
  AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records y WHERE y.segment_id=x.segment_id AND y.record_no>x.record_no) ORDER BY x.id LOOP
  state:=driver_pay.current_work_state(w);
  IF state='superseded' THEN CONTINUE; END IF;
  IF NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id AND a.org_id=p_org_id) AND driver_pay.paid_outside(w.segment_id,p_driver_id) THEN unpriced:=true; CONTINUE; END IF;
  IF state<>'current' THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_HELD' USING ERRCODE='22023'; END IF;
  SELECT y.* INTO e FROM driver_pay.evidence_approvals a JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE a.work_record_id=w.id AND a.org_id=p_org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
  SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=w.agreement_version_id;
  IF count_rows=0 THEN chosen_client:=w.calculation_context->'client_id';chosen_vehicle:=w.calculation_context->'vehicle_type'; END IF;
  IF NOT v.id=ANY(versions) THEN versions:=versions||v.id; END IF;
  mismatch:=mismatch OR chosen_client IS DISTINCT FROM w.calculation_context->'client_id' OR chosen_vehicle IS DISTINCT FROM w.calculation_context->'vehicle_type';
  scoped:=EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds) AND (c ? 'client_id' OR c ? 'vehicle_type'));
  any_scoped:=any_scoped OR scoped;
  IF any_scoped AND mismatch THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_SCOPE' USING ERRCODE='22023'; END IF;
  SELECT base+coalesce(sum((c->>'amount_minor')::numeric),0) INTO base FROM jsonb_array_elements(e.calculation_result->'lines') c WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
  source_rows:=source_rows||jsonb_build_object('work_record_id',w.id,'earning_id',e.id,'evidence_fingerprint',w.evidence_fingerprint);
  count_rows:=count_rows+1;
 END LOOP;
 IF count_rows=0 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NO_APPROVED_SERVICE' USING ERRCODE='22023'; END IF;
 -- One agreement: that one. Jobs planned under different agreements: the day or
 -- period is still paid once, on the agreement in force when it began.
 IF cardinality(versions)=1 THEN chosen_version:=versions[1]; ELSE chosen_version:=driver_pay.period_agreement(p_org_id,versions,p_kind,p_start); END IF;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=chosen_version;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds)) THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 -- A daily guarantee tops up what the day's jobs earned, so it cannot be worked out while one of those amounts is unknown.
 IF unpriced AND p_kind='day' AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'='daily_guarantee') THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
 ctx:=jsonb_build_object('event',CASE WHEN p_kind='day' THEN 'day' ELSE 'retainer' END,'client_id',chosen_client,'vehicle_type',chosen_vehicle,'scope_confirmed',true);
 IF p_kind='day' THEN ctx:=ctx||jsonb_build_object('day_other_base_minor',round(base,0)::text); ELSE ctx:=ctx||jsonb_build_object('retainer_period',p_kind); END IF;
 source:=jsonb_build_object('org_id',p_org_id,'driver_profile_id',p_driver_id,'agreement_version_id',chosen_version,'period_kind',p_kind,'period_start',p_start,'period_end',finish,'work_sources',source_rows,'context',ctx);
 -- Added only when there are several, so days on one agreement keep their fingerprints.
 IF cardinality(versions)>1 THEN source:=source||jsonb_build_object('agreement_versions',(SELECT jsonb_agg(x ORDER BY x) FROM unnest(versions) x)); END IF;
 RETURN source||jsonb_build_object('fingerprint',driver_pay.pay_hash(source));
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.correction_periods(w driver_pay.work_records, revised jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE v driver_pay.agreement_versions%ROWTYPE; av driver_pay.agreement_versions%ROWTYPE; a driver_pay.earning_events%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; m jsonb; ctx jsonb; calc jsonb; periods jsonb:='[]';
 need_day boolean; need_retainer boolean; base_delta numeric; item record; leg jsonb; checks jsonb; linked jsonb; prior driver_pay.earning_correction_proposals%ROWTYPE; old_line uuid; prior_gross numeric; dep driver_pay.locked_settlement_lines%ROWTYPE;
BEGIN
 SELECT * INTO STRICT v FROM driver_pay.agreement_versions WHERE id=w.agreement_version_id AND org_id=w.org_id;
 SELECT x.* INTO STRICT e FROM driver_pay.earning_events x JOIN driver_pay.evidence_approvals y ON y.id=x.approval_id
 WHERE y.work_record_id=w.id AND x.org_id=w.org_id;
 SELECT bool_or(c->>'kind' IN ('per_day','daily_guarantee')),bool_or(c->>'kind'='retainer')
 INTO need_day,need_retainer FROM jsonb_array_elements(v.rules->'components') c;
 SELECT coalesce(sum(t.sign*(c->>'amount_minor')::numeric),0) INTO base_delta
 FROM (VALUES(1,revised),(-1,e.calculation_result)) t(sign,result)
 CROSS JOIN LATERAL jsonb_array_elements(t.result->'lines') c
 WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
 FOR a IN SELECT * FROM driver_pay.earning_events x WHERE x.org_id=w.org_id AND x.driver_profile_id=w.driver_profile_id
 AND x.event_kind IN ('day','retainer') AND w.work_date BETWEEN x.period_start AND x.period_end ORDER BY x.id LOOP
  -- The day or period may be paid on a later agreement than this job. Its own sources must still include the job.
  SELECT * INTO STRICT av FROM driver_pay.agreement_versions WHERE id=a.agreement_version_id AND org_id=w.org_id;
  IF w.event<>'segment' OR (av.id=v.id AND ((a.event_kind='day' AND NOT need_day) OR (a.event_kind='retainer' AND NOT need_retainer)))
  THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_AGREEMENTS' USING ERRCODE='22023'; END IF;
  m:=driver_pay.aggregate_candidate(w.org_id,w.driver_profile_id,a.source_manifest->>'period_kind',a.period_start);
  IF m IS DISTINCT FROM a.source_manifest OR NOT (m->'work_sources' @> jsonb_build_array(jsonb_build_object('earning_id',e.id)))
  THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_CHANGED' USING ERRCODE='22023'; END IF;
  checks:='[]';
  FOR item IN SELECT x.segment_id,(s->>'earning_id')::uuid earning_id FROM jsonb_array_elements(m->'work_sources') s
   JOIN driver_pay.work_records x ON x.id=(s->>'work_record_id')::uuid AND x.org_id=w.org_id ORDER BY x.id LOOP
   leg:=driver_pay.split_leg_status(w.org_id,item.segment_id);
   IF leg->>'status' NOT IN ('verified','not_split') THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_VERIFICATION_REQUIRED' USING ERRCODE='22023'; END IF;
   checks:=checks||jsonb_build_array(leg);
   -- Fixed adjustments are separate entitlements, never guarantee base.
   IF EXISTS(SELECT 1 FROM driver_pay.earning_events z JOIN driver_pay.earning_events y ON y.id=z.related_earning_id AND y.org_id=z.org_id JOIN driver_pay.agreement_versions zv ON zv.id=y.agreement_version_id
   WHERE z.org_id=w.org_id AND z.related_earning_id IN (a.id,item.earning_id)
   AND (z.agreement_version_id<>zv.id OR z.event_kind<>'adjustment' OR z.calculation_result IS DISTINCT FROM
    driver_pay.calculate_v1(zv.rules,zv.currency,zv.currency_exponent,zv.vat_mode,trim_scale(zv.vat_rate)::text,z.calculation_context)))
   THEN RAISE EXCEPTION 'DRIVER_PAY_ADJUSTMENT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections sc ON sc.line_id=l.id
     WHERE l.org_id=w.org_id AND l.source_kind='earning' AND l.source_id IN (a.id,item.earning_id)
     AND NOT driver_pay.correction_evidence_current(w.org_id,sc.id))
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_HAS_RELATED_CORRECTION' USING ERRCODE='22023'; END IF;
   IF a.event_kind='day' AND item.earning_id<>e.id THEN
    SELECT id INTO old_line FROM driver_pay.locked_settlement_lines WHERE org_id=w.org_id AND source_kind='earning' AND source_id=item.earning_id;
    prior:=driver_pay.prior_earning_proposal(w.org_id,old_line);
    IF prior.id IS NOT NULL THEN
     SELECT base_delta+coalesce(sum(t.sign*(c->>'amount_minor')::numeric),0) INTO base_delta
     FROM (VALUES(1,prior.source_snapshot->'calculation_result'),(-1,(SELECT calculation_result FROM driver_pay.earning_events WHERE id=item.earning_id))) t(sign,result)
     CROSS JOIN LATERAL jsonb_array_elements(t.result->'lines') c WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
    END IF;
   END IF;
  END LOOP;
  ctx:=m->'context';
  IF a.event_kind='day' THEN
   need_day:=false;
   ctx:=ctx||jsonb_build_object('day_fraction',a.calculation_context->'day_fraction',
     'day_other_base_minor',trim_scale((ctx->>'day_other_base_minor')::numeric+base_delta)::text);
  ELSE need_retainer:=false; END IF;
  calc:=driver_pay.calculate_v1(av.rules,av.currency,av.currency_exponent,av.vat_mode,trim_scale(av.vat_rate)::text,ctx);
  linked:='{}';
  prior_gross:=driver_pay.corrected_gross(w.org_id,'earning',a.id,a.gross_minor);
  IF (calc->>'gross_minor')::numeric<>prior_gross THEN
   SELECT l.* INTO dep FROM driver_pay.locked_settlement_lines l JOIN driver_pay.locked_settlements s ON s.id=l.settlement_id AND s.org_id=l.org_id
   WHERE l.org_id=w.org_id AND l.source_kind='earning' AND l.source_id=a.id AND a.event_kind='day'
   AND (s.driver_profile_id,s.currency,s.currency_exponent,l.net_minor,l.vat_minor,l.gross_minor)=
       (w.driver_profile_id,av.currency,av.currency_exponent,a.net_minor,a.vat_minor,a.gross_minor);
   IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_LINKED_PERIOD_LOCK_REQUIRED' USING ERRCODE='22023'; END IF;
   dep:=driver_pay.effective_lock_line(w.org_id,dep.id);
   IF ((calc->>'gross_minor')::numeric-dep.gross_minor)*((revised->>'gross_minor')::numeric-driver_pay.corrected_gross(w.org_id,'earning',e.id,e.gross_minor))>=0
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
   linked:=jsonb_build_object('linked',jsonb_build_object('line_id',dep.id,'settlement_id',dep.settlement_id,
     'original',jsonb_build_object('net_minor',dep.net_minor::text,'vat_minor',dep.vat_minor::text,'gross_minor',dep.gross_minor::text),
     'corrected',calc,'net_minor',((calc->>'net_minor')::numeric-dep.net_minor)::text,
     'vat_minor',((calc->>'vat_minor')::numeric-dep.vat_minor)::text,'gross_minor',((calc->>'gross_minor')::numeric-dep.gross_minor)::text));
  END IF;
  periods:=periods||(linked||jsonb_build_object('id',a.id,'period_kind',m->>'period_kind','period_start',a.period_start,
   'period_end',a.period_end,'source',m->>'fingerprint','checks',checks,'context',ctx,'result',calc));
 END LOOP;
 IF need_day OR need_retainer THEN RAISE EXCEPTION 'DRIVER_PAY_APPROVED_PERIOD_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN periods;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_aggregate(p_org_id uuid, p_driver_profile_id uuid, p_period_kind text, p_period_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.aggregate_candidate(p_org_id,p_driver_profile_id,p_period_kind,p_period_start);
 -- Guidance for the reviewer, outside the fingerprinted sources: a day whose
 -- only work is a job collected the day before still earns its own daily pay.
 RETURN m||jsonb_build_object('overnight_only',p_period_kind='day' AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(m->'work_sources') s JOIN driver_pay.work_records w ON w.id=(s->>'work_record_id')::uuid AND w.org_id=p_org_id
  WHERE coalesce(driver_pay.collected_on(p_org_id,w.evidence_manifest),w.work_date)>=p_period_start))
 -- Jobs planned under more than one agreement: show each agreement and which one pays the day or period.
 ||jsonb_build_object('agreements',coalesce((SELECT jsonb_agg(jsonb_build_object('version_no',v.version_no,'starts_on',(v.effective_from AT TIME ZONE 'Europe/London')::date,
   'pays_period',v.id::text=m->>'agreement_version_id',
   'jobs',(SELECT count(*) FROM jsonb_array_elements(m->'work_sources') s JOIN driver_pay.work_records w ON w.id=(s->>'work_record_id')::uuid WHERE w.agreement_version_id=v.id),
   'rates',(SELECT jsonb_agg(jsonb_build_object('kind',c->>'kind','unit',c->>'unit','rate',c->>'rate') ORDER BY c->>'kind',c->>'rate') FROM jsonb_array_elements(v.rules->'components') c
    WHERE CASE WHEN p_period_kind='day' THEN c->>'kind' IN ('per_day','daily_guarantee') ELSE c->>'kind'='retainer' END),
   'currency',v.currency,'currency_exponent',v.currency_exponent) ORDER BY v.effective_from)
  FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.id::text IN (SELECT jsonb_array_elements_text(m->'agreement_versions'))),'[]'));
END $function$;

REVOKE ALL ON FUNCTION driver_pay.period_agreement(uuid,uuid[],text,date) FROM PUBLIC,anon,authenticated,service_role;

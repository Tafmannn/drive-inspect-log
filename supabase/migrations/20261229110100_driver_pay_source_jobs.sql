-- Read display labels without modifying saved drafts, final reviews or their fingerprints.
CREATE OR REPLACE FUNCTION public.driver_pay_source_jobs(p_org_id uuid, p_sources jsonb)
RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '10s'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sources)>200 THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_SOURCES';
 END IF;
 IF EXISTS (SELECT FROM jsonb_array_elements(p_sources) x WHERE x->>'kind'<>'segment') THEN
   PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
   PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
   PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 END IF;
 RETURN QUERY
 WITH sources AS (
   SELECT DISTINCT kind, source_id FROM jsonb_to_recordset(p_sources) AS x(kind text, source_id uuid)
 ), linked AS (
   SELECT x.kind, x.source_id, CASE
     WHEN x.kind='job' THEN x.source_id
     WHEN x.kind='segment' THEN s.job_id
     WHEN x.kind='expense' THEN e.job_id
     ELSE w.job_id END AS job_id, s.segment_no
   FROM sources x
   LEFT JOIN driver_pay.job_segments s ON x.kind='segment' AND s.org_id=p_org_id AND s.id=x.source_id
   LEFT JOIN driver_pay.expense_approvals a ON x.kind='expense' AND a.org_id=p_org_id AND a.id=x.source_id
   LEFT JOIN public.expenses e ON x.kind='expense' AND e.org_id=p_org_id AND e.id=coalesce(a.expense_id,x.source_id)
     AND NOT e.is_hidden AND NOT e.is_test
   LEFT JOIN driver_pay.earning_events ev ON x.kind='earning' AND ev.org_id=p_org_id AND ev.id=x.source_id
   LEFT JOIN driver_pay.work_records w ON w.org_id=p_org_id AND w.id=CASE
     WHEN x.kind IN ('work','aggregate') THEN x.source_id
     WHEN x.kind='earning' THEN (ev.source_manifest->>'work_record_id')::uuid END
 )
 SELECT jsonb_build_object('kind',l.kind,'source_id',l.source_id,
   'job_reference',nullif(btrim(j.external_job_number),''),'segment_no',l.segment_no)
 FROM linked l JOIN public.jobs j ON j.id=l.job_id AND j.org_id=p_org_id
 WHERE NOT j.is_hidden AND NOT j.is_test;
END $function$;
REVOKE ALL ON FUNCTION public.driver_pay_source_jobs(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_source_jobs(uuid,jsonb) TO authenticated;

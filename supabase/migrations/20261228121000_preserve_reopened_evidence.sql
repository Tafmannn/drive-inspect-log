CREATE OR REPLACE FUNCTION public.reopen_job(p_job_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_org_id uuid;
  v_from_status text;
  v_run uuid;
  v_target text;
  v_pickup boolean;
  v_delivery boolean;
  v_abort_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_or_super_admin() THEN
    RAISE EXCEPTION 'ADMIN_OR_SUPER_ADMIN_ONLY'
      USING ERRCODE = '42501',
            HINT = 'Only an admin or super-admin can reopen a job';
  END IF;

  SELECT org_id, status, current_run_id INTO v_org_id, v_from_status, v_run
    FROM public.jobs WHERE id = p_job_id FOR UPDATE;

  IF v_org_id IS NULL OR NOT (public.is_super_admin() OR v_org_id = public.user_org_id()) THEN
    RAISE EXCEPTION 'JOB_NOT_FOUND' USING ERRCODE = '02000';
  END IF;

  IF v_from_status = 'aborted' THEN
    -- A billed Abort stays as it is: reopening would leave an invoice for a job that is
    -- running again. Book a linked replacement job instead.
    PERFORM pg_advisory_xact_lock(hashtextextended('invoice-job:' || p_job_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.invoice_items ii
                WHERE ii.job_id = p_job_id AND NOT COALESCE(ii.voided, false))
       OR EXISTS (SELECT 1 FROM public.invoices i
                   WHERE i.job_id = p_job_id AND i.status <> 'cancelled'
                     AND COALESCE(i.document_type, 'invoice') = 'invoice') THEN
      RAISE EXCEPTION 'ABORT_INVOICED'
        USING ERRCODE = '23514',
              HINT = 'This Abort has been invoiced. Create a linked replacement job instead of reopening';
    END IF;

    UPDATE public.job_aborts SET reopened_at = now(), reopened_by = auth.uid()
     WHERE job_id = p_job_id AND reopened_at IS NULL
     RETURNING id INTO v_abort_id;

    IF v_abort_id IS NOT NULL THEN
      INSERT INTO public.job_abort_events (org_id, job_id, abort_id, actor_id, action, note)
      VALUES (v_org_id, p_job_id, v_abort_id, auth.uid(), 'reopened', left(p_notes, 500));
    END IF;
  END IF;

  -- Any request left over from the previous run no longer applies.
  UPDATE public.job_abort_requests
     SET status = 'superseded', resolved_at = now(), resolved_by = auth.uid()
   WHERE job_id = p_job_id AND status = 'pending';

  -- Resume the same movement. A different movement needs its own booking.
  SELECT coalesce(bool_or(type = 'pickup'),false), coalesce(bool_or(type = 'delivery'),false)
    INTO v_pickup, v_delivery
    FROM public.inspections
   WHERE job_id=p_job_id AND archived_at IS NULL AND inspected_at IS NOT NULL
     AND (run_id IS NULL OR run_id=v_run);
  v_target := CASE WHEN v_delivery THEN 'delivery_complete'
                   WHEN v_pickup THEN 'pickup_complete' ELSE 'ready_for_pickup' END;
  PERFORM set_config('axentra.abort_workflow','on',true);
  UPDATE public.jobs SET status=v_target, has_pickup_inspection=v_pickup,
    has_delivery_inspection=v_delivery, completed_at=NULL, updated_at=now()
    WHERE id=p_job_id;
  PERFORM set_config('axentra.abort_workflow','off',true);
  DELETE FROM public.customer_notifications WHERE job_id=p_job_id AND status='pending' AND created_at=now();
  INSERT INTO public.job_activity_log(job_id,org_id,action,from_status,to_status,notes)
    VALUES(p_job_id,v_org_id,'job_reopened',v_from_status,v_target,coalesce(p_notes,'Reopened with saved evidence'));
  RETURN jsonb_build_object('runId',v_run,'fromStatus',v_from_status,'toStatus',v_target);
END;
$function$;

-- Keep submission replay handling and all existing permissions. Never let a
-- rolled-back status send a completed inspection through destructive resubmission.
DO $guard$
DECLARE
  body text := pg_get_functiondef('public.submit_inspection(uuid,text,jsonb,jsonb,uuid)'::regprocedure);
  needle text := 'IF v_existing_inspected_at IS NOT NULL
     AND v_current_status = ANY(v_blocking_statuses) THEN';
BEGIN
  IF strpos(body,needle)=0 THEN RAISE EXCEPTION 'Review submit_inspection guard before applying'; END IF;
  EXECUTE replace(body,needle,'IF v_existing_inspected_at IS NOT NULL THEN');
END;
$guard$;

CREATE OR REPLACE FUNCTION public.complete_missing_signatures(
  p_job uuid, p_inspection uuid, p_version timestamptz, p_batch uuid,
  p_driver boolean, p_customer boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $repair$
DECLARE
  j public.jobs%rowtype;
  i public.inspections%rowtype;
  base text;
  role_name text;
  prefix constant text := 'supabase-sig://vehicle-signatures/';
  target text;
BEGIN
  SELECT * INTO STRICT j FROM public.jobs WHERE id=p_job FOR UPDATE;
  IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin() OR
    (j.org_id=public.user_org_id() AND (public.is_admin_or_super_admin() OR
      (j.status <> 'completed' AND EXISTS (SELECT 1 FROM public.driver_profiles dp
        WHERE dp.id=j.driver_id AND dp.user_id=auth.uid())))),false)
    THEN RAISE EXCEPTION 'NOT_AUTHORISED' USING ERRCODE='42501'; END IF;
  SELECT * INTO STRICT i FROM public.inspections WHERE id=p_inspection AND job_id=j.id
    AND org_id=j.org_id AND archived_at IS NULL AND inspected_at IS NOT NULL
    AND (run_id IS NULL OR run_id=j.current_run_id) FOR UPDATE;
  IF j.status NOT IN ('assigned','ready_for_pickup','pickup_in_progress','pickup_complete',
      'in_transit','delivery_in_progress','delivery_complete','pod_ready','completed')
     OR (i.type='delivery' AND NOT j.has_pickup_inspection AND NOT public.is_admin_or_super_admin())
     OR i.updated_at IS DISTINCT FROM p_version OR p_batch IS NULL
     OR p_driver IS DISTINCT FROM (nullif(trim(i.driver_signature_url),'') IS NULL)
     OR p_customer IS DISTINCT FROM (nullif(trim(i.customer_signature_url),'') IS NULL)
     OR (p_driver AND nullif(trim(i.inspected_by_name),'') IS NULL)
     OR (p_customer AND nullif(trim(i.customer_name),'') IS NULL)
    THEN RAISE EXCEPTION 'CHECK_INSPECTION_AND_SIGNERS'; END IF;
  base := 'jobs/'||j.id||'/signatures/'||i.type||'/'||i.id||'/'||p_batch||'/';
  FOREACH role_name IN ARRAY ARRAY['driver','customer'] LOOP
    IF (role_name='driver' AND p_driver) OR (role_name='customer' AND p_customer) THEN
      IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='vehicle-signatures'
        AND o.name=base||role_name||'.png' AND o.owner_id=auth.uid()::text
        AND o.metadata->>'mimetype'='image/png' AND (o.metadata->>'size')::bigint>0)
        THEN RAISE EXCEPTION 'UPLOAD_NOT_CONFIRMED'; END IF;
    END IF;
  END LOOP;
  target := CASE WHEN j.status='delivery_in_progress' AND i.type='delivery' THEN 'delivery_complete'
                 WHEN j.status='pickup_in_progress' AND i.type='pickup' THEN 'pickup_complete'
                 ELSE j.status END;
  IF NOT p_driver AND NOT p_customer AND target=j.status THEN RETURN; END IF;
  IF p_driver OR p_customer THEN
    UPDATE public.inspections SET
      driver_signature_url=CASE WHEN p_driver THEN prefix||base||'driver.png' ELSE driver_signature_url END,
      customer_signature_url=CASE WHEN p_customer THEN prefix||base||'customer.png' ELSE customer_signature_url END,
      updated_at=now() WHERE id=i.id;
  END IF;
  UPDATE public.jobs SET status=target,updated_at=now() WHERE id=j.id;
  DELETE FROM public.customer_notifications WHERE job_id=j.id AND status='pending' AND created_at=now();
  INSERT INTO public.job_activity_log(job_id,org_id,action,from_status,to_status,notes)
    VALUES(j.id,j.org_id,'inspection_evidence_confirmed',j.status,target,
      format('%s inspection %s confirmed by %s. Added driver signature %s, customer signature %s',
        i.type,i.id,auth.uid(),p_driver,p_customer));
END;
$repair$;
REVOKE ALL ON FUNCTION public.complete_missing_signatures(uuid,uuid,timestamptz,uuid,boolean,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_missing_signatures(uuid,uuid,timestamptz,uuid,boolean,boolean) TO authenticated;

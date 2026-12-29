-- Rollback of 20261228230000_driver_pay_19_overrides_carry_through.sql. Deliveries already confirmed stay confirmed.
-- Pay on a job whose status was overridden is held again. The same edits as the migration, taken back out.
do $$
declare edit record; body text;
begin
 for edit in select * from (select row_number() over () n,* from (values
  -- Only a super admin's override brings a delivered job back to this status: the app never does.
  ('public.submit_inspection(uuid,text,jsonb,jsonb,uuid)',
   '     AND v_current_status = ANY(v_blocking_statuses) THEN',
   '     AND v_current_status = ANY(v_blocking_statuses)
     AND NOT (p_type = ''delivery'' AND v_current_status = ''delivery_in_progress'') THEN'),
  -- Correcting an inspection doesn't change the day the work was done, which is the day it is paid for.
  ('public.submit_inspection(uuid,text,jsonb,jsonb,uuid)',
   '           inspected_at       = now(),',
   '           inspected_at       = COALESCE(inspected_at, now()),'),
  -- Undoing a failed correction must not archive the inspection it corrected.
  ('public.rollback_inspection_submission(uuid,uuid,text)',
   '  v_target_status text;',
   '  v_target_status text;
  v_sent_at timestamptz;'),
  ('public.rollback_inspection_submission(uuid,uuid,text)',
   '  SELECT id, type INTO v_inspection',
   '  SELECT id, type, created_at INTO v_inspection'),
  ('public.rollback_inspection_submission(uuid,uuid,text)',
   '  IF v_inspection.id IS NOT NULL THEN
    UPDATE public.inspections
       SET archived_at = now(), updated_at = now()',
   '  SELECT max(created_at) INTO v_sent_at FROM public.job_activity_log
   WHERE job_id = p_job_id AND notes = jsonb_build_object(''submission_session_id'', p_submission_session_id)::text;
  IF v_inspection.id IS NOT NULL AND v_inspection.created_at < v_sent_at THEN
    UPDATE public.damage_items SET archived_at = NULL
     WHERE inspection_id = v_inspection.id AND archived_at = v_sent_at
       AND submission_session_id IS DISTINCT FROM p_submission_session_id;
    UPDATE public.inspections i
       SET submission_session_id = NULL, updated_at = now(),
           has_damage = EXISTS (SELECT 1 FROM public.damage_items d WHERE d.inspection_id = i.id AND d.archived_at IS NULL)
     WHERE i.id = v_inspection.id;
  ELSIF v_inspection.id IS NOT NULL THEN
    UPDATE public.inspections
       SET archived_at = now(), updated_at = now()'),
  -- Notes are often plain words, and reading those as JSON stopped the undo.
  ('public.rollback_inspection_submission(uuid,uuid,text)',
   '     AND notes IS NOT NULL
     AND notes::jsonb->>''submission_session_id'' = p_submission_session_id::text',
   '     AND notes = jsonb_build_object(''submission_session_id'', p_submission_session_id)::text'),
  -- Only an admin can complete a job, so a completed job has been looked at since any override.
  ('driver_pay.evidence_candidate(uuid,uuid)',
   ' IF EXISTS(SELECT 1 FROM public.job_status_overrides o WHERE',
   ' IF j.status<>''completed'' AND EXISTS(SELECT 1 FROM public.job_status_overrides o WHERE'),
  ('public.super_admin_override_job_status(uuid,text,text)',
   '  v_removed      integer := 0;',
   '  v_removed      integer := 0;
  v_confirmed    boolean := false;'),
  ('public.super_admin_override_job_status(uuid,text,text)',
   '  RETURN jsonb_build_object(
    ''fromStatus'', v_from_status,',
   '  IF p_new_status = ''completed'' THEN
    v_confirmed := driver_pay.accept_unsigned_close(p_job_id, v_reason);
  END IF;

  RETURN jsonb_build_object(
    ''deliveryConfirmed'', v_confirmed,
    ''fromStatus'', v_from_status,')
 ) x(fn,was,now)) v order by n desc loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  if position(edit.now in body)=0 then raise exception 'Expected edit missing from %',edit.fn; end if;
  execute replace(body,edit.now,edit.was);
 end loop;
end $$;
drop function public.complete_job_with_override(uuid,text);
drop function driver_pay.accept_unsigned_close(uuid,text);

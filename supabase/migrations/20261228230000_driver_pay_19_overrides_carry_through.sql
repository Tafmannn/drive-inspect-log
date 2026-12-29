-- Driver Pay 19: reopened jobs can be delivered again, and an admin's override reaches driver pay.
--
-- 1. A super admin could put a job back to "delivery in progress", but the database went on refusing a second
--    delivery for it, so new signatures were never saved and the status never moved on.
-- 2. Any status override held the job's pay for good (DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED), with no way
--    to clear it. The hold now ends when an admin closes the job.
-- 3. Closing a job without its signatures was not passed on to driver pay. It now is, with the admin's reason.
--
-- Pay is still approved by a person, and every other evidence check still applies.

-- Each edit must match exactly once, so a function that has changed since this was written stops the migration.
do $$
declare edit record; body text; hits integer;
begin
 for edit in select * from (values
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
 ) v(fn,was,now) loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  continue when position(edit.now in body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  if hits<>1 then raise exception 'Expected one match in %, found %: %',edit.fn,hits,edit.was; end if;
  execute replace(body,edit.was,edit.now);
 end loop;
end $$;

-- Tells driver pay that an admin closed this job without its delivery signatures. True when pay now has that
-- on record. It never stops the job closing: without pay access, or for a split job, the pay page still asks.
create or replace function driver_pay.accept_unsigned_close(p_job uuid,p_reason text) returns boolean
language plpgsql set search_path='' as $$
declare actor record; j public.jobs%rowtype; d public.inspections%rowtype; latest driver_pay.unsigned_deliveries%rowtype; saved driver_pay.unsigned_deliveries%rowtype;
begin
 select * into j from public.jobs where id=p_job;
 if not found or j.status<>'completed' or j.is_test or j.is_hidden then return false; end if;
 select * into d from public.inspections x where x.job_id=j.id and x.org_id=j.org_id and x.run_id=j.current_run_id
  and x.type='delivery' and x.archived_at is null and x.inspected_at is not null;
 if not found or (nullif(btrim(d.driver_signature_url),'') is not null and nullif(btrim(d.customer_signature_url),'') is not null) then return false; end if;
 if (select count(*) from driver_pay.job_segments s where s.job_id=j.id and s.run_id=j.current_run_id)>1 then return false; end if;
 begin
  select * into actor from driver_pay.require_agreement_org(j.org_id,'driver_pay.earnings.approve');
 exception when insufficient_privilege then return false;
 end;
 if actor.role is null or actor.role not in ('admin','super_admin') then return false; end if;
 if j.driver_id is not null then perform driver_pay.ledger_lock(j.org_id,j.driver_id); end if;
 select * into latest from driver_pay.unsigned_deliveries u where u.inspection_id=d.id order by u.entry_no desc limit 1;
 if latest.action='confirmed' then return true; end if;
 insert into driver_pay.unsigned_deliveries(org_id,job_id,run_id,inspection_id,entry_no,action,proof,reason,request_id,recorded_by)
 values(j.org_id,j.id,j.current_run_id,d.id,coalesce(latest.entry_no,0)+1,'confirmed','other',left(btrim(p_reason),1000),gen_random_uuid(),actor.user_id)
 returning * into saved;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,j.org_id,'unsigned_delivery',saved.id,saved.action,saved.reason,to_jsonb(saved));
 return true;
end $$;
revoke all on function driver_pay.accept_unsigned_close(uuid,text) from public,anon,authenticated,service_role;

-- Close a job after POD review although some of its evidence is missing. Same people and same statuses as
-- complete_job, plus a reason, which is kept on the job and passed to driver pay.
create or replace function public.complete_job_with_override(p_job_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; v_reason text:=btrim(coalesce(p_reason,''));
begin
 if auth.uid() is null or not public.is_admin_or_super_admin() then raise exception 'ADMIN_OR_SUPER_ADMIN_ONLY' using errcode='42501'; end if;
 if char_length(v_reason)<5 or char_length(v_reason)>1000 then raise exception 'REASON_REQUIRED' using errcode='23514'; end if;
 select * into j from public.jobs where id=p_job_id for update;
 if not found or not (public.is_super_admin() or j.org_id=public.user_org_id()) then raise exception 'JOB_NOT_FOUND' using errcode='02000'; end if;
 if j.status='completed' then return jsonb_build_object('status',j.status,'deliveryConfirmed',false); end if;
 j:=public.complete_job(p_job_id,'Closed with admin override: '||v_reason);
 return jsonb_build_object('status',j.status,'deliveryConfirmed',driver_pay.accept_unsigned_close(p_job_id,v_reason));
end $$;
revoke all on function public.complete_job_with_override(uuid,text) from public,anon,service_role;
grant execute on function public.complete_job_with_override(uuid,text) to authenticated;

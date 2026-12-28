-- Rollback of 20261227183000_driver_pay_paid_outside.sql. Without the rule a marked job would go back into
-- settlements and could be paid twice, so this refuses to run once any job has been marked.
do $$ begin
 if exists(select from driver_pay.paid_outside_entries) then raise exception 'Jobs have been marked as already paid. Use a forward correction.'; end if;
end $$;
drop function public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid);
drop function public.driver_pay_undo_paid_outside(uuid,uuid,text,uuid);
drop function public.driver_pay_list_paid_outside(uuid);
-- The same edits as the migration, taken back out.
do $$
declare edit record; body text;
begin
 for edit in select * from (values
  ('driver_pay.draft_sources(uuid,uuid,date)',
   'e.driver_profile_id=p_driver_id AND e.period_end<p_end',
   'e.driver_profile_id=p_driver_id AND e.period_end<p_end AND NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)'),
  ('driver_pay.draft_sources(uuid,uuid,date)',
   '''approved_at'',e.created_at',
   '''approved_at'',greatest(e.created_at,(SELECT max(n.recorded_at) FROM driver_pay.paid_outside_entries n WHERE n.segment_id=driver_pay.earning_segment(e) AND n.action=''undone''))'),
  ('driver_pay.draft_candidate(uuid,uuid,text,date)',
   'NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id)),',
   'NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) AND NOT driver_pay.paid_outside(w.segment_id,p_driver_id)),'),
  ('driver_pay.draft_candidate(uuid,uuid,text,date)',
   'WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)=''current'')),',
   'WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)=''current'')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND driver_pay.paid_outside(z.id,p_driver_id))),'),
  ('driver_pay.final_candidate(uuid,uuid,date)',
   'j.status NOT IN (''draft'',''incomplete'',''cancelled'',''failed'')',
   'j.status NOT IN (''draft'',''incomplete'',''cancelled'',''failed'')
 AND NOT (j.status IN (''delivery_complete'',''pod_ready'',''completed'',''aborted'') AND EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND driver_pay.paid_outside(z.id,p_driver)))'),
  ('public.driver_pay_review_inbox(uuid)',
   'WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)=''current''))',
   'WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)=''current''))
 AND NOT (driver_pay.paid_outside(s.id,a.driver_profile_id) AND j.driver_id IS NOT DISTINCT FROM a.driver_profile_id)'),
  ('public.driver_pay_jobs_to_review(uuid)',
   'WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id',
   'WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id AND NOT driver_pay.paid_outside(s.id,j.driver_id)'),
  ('public.driver_pay_list_earnings(uuid,uuid)',
   '''eligibility'',driver_pay.earning_state(e)',
   '''eligibility'',driver_pay.earning_state(e),''segment_id'',driver_pay.earning_segment(e),''paid_outside'',driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)')
 ) v(fn,was,now) loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  if position(edit.now in body)=0 then raise exception 'Expected edit missing from %',edit.fn; end if;
  execute replace(body,edit.now,edit.was);
 end loop;
end $$;
drop function driver_pay.earning_segment(driver_pay.earning_events);
drop function driver_pay.paid_outside(uuid,uuid);
drop table driver_pay.paid_outside_entries;

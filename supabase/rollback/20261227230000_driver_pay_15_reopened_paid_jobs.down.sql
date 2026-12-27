-- Rollback of 20261227230000_driver_pay_15_reopened_paid_jobs.sql.
-- No records are touched, but a job paid before it was reopened could then be paid again without a warning.
-- Refuse while any pay is being held for that reason.
-- A job marked as already paid after its settlement line was reversed keeps its mark; only its cost leaves the profit report.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE driver_pay.payable_state(e) IN ('held:DRIVER_PAY_PAID_BEFORE_REOPEN','held:DRIVER_PAY_SETTLED_BEFORE_REOPEN')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_REOPENED_PAID_JOBS_ON_HOLD' USING ERRCODE='22023'; END IF;
END $$;
DO $$ DECLARE edit record; body text; BEGIN
 FOR edit IN SELECT * FROM (VALUES
  ('driver_pay.draft_sources(uuid,uuid,date)','''eligibility'',driver_pay.earning_state(e)','''eligibility'',driver_pay.payable_state(e)'),
  ('driver_pay.draft_sources(uuid,uuid,date)','NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)
','NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id) AND NOT driver_pay.run_replaced(e)
'),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)','''eligibility'',driver_pay.earning_state(e)','''eligibility'',driver_pay.payable_state(e)'),
  ('public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid)','raise exception ''DRIVER_PAY_PAID_OUTSIDE_SETTLED''; end if;
','raise exception ''DRIVER_PAY_PAID_OUTSIDE_SETTLED''; end if;
  if driver_pay.paid_before_reopen(leg.id,p_driver_profile_id)=''settlement'' then raise exception ''DRIVER_PAY_SETTLED_BEFORE_REOPEN''; end if;
'),
  ('public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid)','driver_pay.earning_segment(e)=leg.id) then raise exception ''DRIVER_PAY_PAID_OUTSIDE_SETTLED''','driver_pay.earning_segment(e)=leg.id and not driver_pay.line_reversed(l.id)) then raise exception ''DRIVER_PAY_PAID_OUTSIDE_SETTLED'''),
  ('driver_pay.scoped_lines(uuid,date,date,uuid[])',' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind=''earning'' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
',' AND (NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind=''earning'' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
  OR driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id))
'),
  ('public.driver_pay_list_paid_outside(uuid)','''reason'',n.reason,','''reason'',n.reason,''reopened'',j.current_run_id<>s.run_id,'),
  ('public.driver_pay_list_paid_outside(uuid)','join public.jobs j on j.id=n.job_id and j.org_id=n.org_id and j.current_run_id=s.run_id',
   'join public.jobs j on j.id=n.job_id and j.org_id=n.org_id and (j.current_run_id=s.run_id
  or not exists(select from driver_pay.job_segments z where z.job_id=j.id and z.run_id=j.current_run_id and driver_pay.paid_outside(z.id,n.driver_profile_id)))')
 ) v(fn,was,now) LOOP
  body:=pg_get_functiondef(edit.fn::regprocedure);
  IF position(edit.now IN body)=0 THEN RAISE EXCEPTION 'Expected edit missing from %',edit.fn; END IF;
  EXECUTE replace(body,edit.now,edit.was);
 END LOOP;
END $$;
DROP FUNCTION driver_pay.payable_state(driver_pay.earning_events);
DROP FUNCTION driver_pay.run_replaced(driver_pay.earning_events);
DROP FUNCTION driver_pay.paid_before_reopen(uuid,uuid);
DROP FUNCTION driver_pay.line_reversed(uuid);

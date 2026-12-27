-- Driver Pay 15: a job paid once, then reopened, is not paid again without a person deciding.
--
-- Reopening a finished job starts a new run, and pay belongs to a run. So a job already paid, in cash, by
-- bank transfer or in an approved settlement, could be driven or approved again and go into the next
-- settlement in full, with nothing to say it had been paid before.
--
--  * Pay for the new run is held out of settlements while the earlier run still counts as paid to the same
--    driver. The settlement shows it as an exception, as it does for any other held pay.
--  * It is released by saying what happened: mark the new run as already paid, undo the earlier mark, or
--    reverse the earlier settlement line with a correction.
--  * A job marked as already paid stays on the Already paid list after it is reopened.
--  * Pay approved for a run that was reopened before it was settled no longer blocks the driver's settlement
--    for good. It is left out once pay for the new run has been approved, not before. An adjustment on the
--    old run is not dropped: it stays an exception for a person to settle.
--
-- Unchanged: every amount, approval, settlement, payment and mark already recorded.
-- Forward-only. Rollback: supabase/rollback/20261227230000_driver_pay_15_reopened_paid_jobs.down.sql
CREATE OR REPLACE FUNCTION driver_pay.payable_state(e driver_pay.earning_events) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN q.state='payable' AND EXISTS(
  SELECT 1 FROM driver_pay.job_segments this JOIN driver_pay.job_segments was ON was.org_id=this.org_id AND was.job_id=this.job_id AND was.run_id<>this.run_id
  WHERE this.id=driver_pay.earning_segment(e) AND (driver_pay.paid_outside(was.id,e.driver_profile_id)
   OR EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a JOIN driver_pay.earning_events x ON x.approval_id=a.id AND x.org_id=a.org_id
    JOIN driver_pay.locked_settlement_lines l ON l.org_id=x.org_id AND l.source_kind='earning' AND l.source_id=x.id
    WHERE a.segment_id=was.id AND x.driver_profile_id=e.driver_profile_id
    -- Fully reversed. A partial correction does not undo the payment.
    AND NOT EXISTS(SELECT 1 FROM driver_pay.settlement_corrections c WHERE c.line_id=l.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)))))
 THEN 'held:DRIVER_PAY_PAID_BEFORE_REOPEN' ELSE q.state END FROM (SELECT driver_pay.earning_state(e) state) q
$$;
CREATE OR REPLACE FUNCTION driver_pay.run_replaced(e driver_pay.earning_events) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.event_kind IN ('segment','abort') AND EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a JOIN driver_pay.job_segments s ON s.id=a.segment_id AND s.org_id=a.org_id
  JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id<>s.run_id
  JOIN driver_pay.job_segments z ON z.job_id=j.id AND z.org_id=j.org_id AND z.run_id=j.current_run_id
  JOIN driver_pay.evidence_approvals b ON b.segment_id=z.id JOIN driver_pay.earning_events y ON y.approval_id=b.id
  WHERE a.id=e.approval_id AND a.org_id=e.org_id)
$$;
REVOKE ALL ON FUNCTION driver_pay.payable_state(driver_pay.earning_events),driver_pay.run_replaced(driver_pay.earning_events) FROM PUBLIC,anon,authenticated,service_role;

-- Each edit must match exactly once, so a function that has changed since stops this instead of losing a rule.
DO $$ DECLARE edit record; body text; hits integer; BEGIN
 FOR edit IN SELECT * FROM (VALUES
  ('driver_pay.draft_sources(uuid,uuid,date)','''eligibility'',driver_pay.earning_state(e)','''eligibility'',driver_pay.payable_state(e)'),
  ('driver_pay.draft_sources(uuid,uuid,date)','NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)
','NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id) AND NOT driver_pay.run_replaced(e)
'),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)','''eligibility'',driver_pay.earning_state(e)','''eligibility'',driver_pay.payable_state(e)'),
  ('public.driver_pay_list_paid_outside(uuid)','''reason'',n.reason,','''reason'',n.reason,''reopened'',j.current_run_id<>s.run_id,'),
  ('public.driver_pay_list_paid_outside(uuid)','join public.jobs j on j.id=n.job_id and j.org_id=n.org_id and j.current_run_id=s.run_id',
   'join public.jobs j on j.id=n.job_id and j.org_id=n.org_id and (j.current_run_id=s.run_id
  or not exists(select from driver_pay.job_segments z where z.job_id=j.id and z.run_id=j.current_run_id and driver_pay.paid_outside(z.id,n.driver_profile_id)))')
 ) v(fn,was,now) LOOP
  body:=pg_get_functiondef(edit.fn::regprocedure);
  CONTINUE WHEN position(edit.now IN body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  IF hits<>1 THEN RAISE EXCEPTION 'Expected one match in %, found %: %',edit.fn,hits,edit.was; END IF;
  EXECUTE replace(body,edit.was,edit.now);
 END LOOP;
END $$;

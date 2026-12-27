-- Rollback for Driver Pay 16: back to earnings in the chosen dates only.
-- Loses no records. Unsettled pay from other dates is hidden again until its dates are chosen.
DO $$ DECLARE edit record; body text; BEGIN
 FOR edit IN SELECT * FROM (VALUES
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)',' RETURN QUERY SELECT driver_pay.earning_json(e)',' RETURN QUERY WITH waiting AS MATERIALIZED (SELECT w.id FROM driver_pay.earnings_to_settle(p_org_id,p_driver_profile_id) w(id))
 SELECT driver_pay.earning_json(e)'),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)','''eligibility'',driver_pay.payable_state(e),''segment_id''',
   '''eligibility'',driver_pay.payable_state(e),''settled'',EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=e.org_id AND l.source_kind=''earning'' AND l.source_id=e.id),''to_settle'',e.id IN (SELECT id FROM waiting),''segment_id'''),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)',' AND (p_from IS NULL OR x.period_end>=p_from) AND (p_to IS NULL OR x.period_end<=p_to) ORDER BY',
   ' AND ((p_from IS NULL OR x.period_end>=p_from) AND (p_to IS NULL OR x.period_end<=p_to) OR x.id IN (SELECT id FROM waiting)) ORDER BY')
 ) v(fn,was,now) LOOP
  body:=pg_get_functiondef(edit.fn::regprocedure);
  IF position(edit.now IN body)=0 THEN RAISE EXCEPTION 'Expected edit missing from %',edit.fn; END IF;
  EXECUTE replace(body,edit.now,edit.was);
 END LOOP;
END $$;
DROP FUNCTION driver_pay.earnings_to_settle(uuid,uuid);

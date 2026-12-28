-- Driver Pay 16: approved pay that has not been settled is listed whatever dates are chosen.
--
-- Batch 12 let the Earnings page ask for one range of dates, so a large fleet's whole ledger is not read each
-- time. The page opens on the current month, so on the 1st it showed nothing owed while last month's approved
-- pay was still waiting. Work waiting for approval and settlements still owed were already listed whatever
-- their date; this does the same for earnings.
--
--  * driver_pay.earnings_to_settle lists the earnings a settlement still has to deal with. It follows the
--    settlement's own rule: not in a settlement, not paid outside Axentra, not replaced by a newer run, and not
--    before the driver's first pay date. A job covered by a day rate or retainer has no amount of its own, so
--    it stays with its date: the day or retainer is the pay.
--  * driver_pay_list_earnings returns those as well as the chosen dates, and says for each earning whether it is
--    'settled' and 'to_settle'. Without that the page would add settled pay to what is still owed.
--
-- Unchanged: every amount, approval, settlement and payment, and what a settlement includes. Reading only.
-- Forward-only. Rollback: supabase/rollback/20261227233000_driver_pay_16_unsettled_earnings_any_date.down.sql
-- One query for the whole ledger, with settled pay ruled out before the slower checks. Asked one earning at a
-- time, six months of history took several seconds.
CREATE OR REPLACE FUNCTION driver_pay.earnings_to_settle(p_org_id uuid,p_driver_id uuid DEFAULT NULL) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH unsettled AS MATERIALIZED (
  SELECT e FROM driver_pay.earning_events e LEFT JOIN driver_pay.effective_cutoffs c ON c.org_id=e.org_id AND c.driver_profile_id=e.driver_profile_id
  WHERE e.org_id=p_org_id AND (p_driver_id IS NULL OR e.driver_profile_id=p_driver_id) AND (c.starts_on IS NULL OR e.period_start>=c.starts_on)
   AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id)
   AND NOT (e.event_kind IN ('segment','abort') AND jsonb_array_length(e.calculation_result->'lines')=0))
 SELECT (u.e).id FROM unsettled u WHERE NOT driver_pay.paid_outside(driver_pay.earning_segment(u.e),(u.e).driver_profile_id) AND NOT driver_pay.run_replaced(u.e)
$$;
REVOKE ALL ON FUNCTION driver_pay.earnings_to_settle(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Each edit must match exactly once, so a function that has changed since stops this instead of losing a rule.
DO $$ DECLARE edit record; body text; hits integer; BEGIN
 FOR edit IN SELECT * FROM (VALUES
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)',' RETURN QUERY SELECT driver_pay.earning_json(e)',' RETURN QUERY WITH waiting AS MATERIALIZED (SELECT w.id FROM driver_pay.earnings_to_settle(p_org_id,p_driver_profile_id) w(id))
 SELECT driver_pay.earning_json(e)'),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)','''eligibility'',driver_pay.payable_state(e),''segment_id''',
   '''eligibility'',driver_pay.payable_state(e),''settled'',EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=e.org_id AND l.source_kind=''earning'' AND l.source_id=e.id),''to_settle'',e.id IN (SELECT id FROM waiting),''segment_id'''),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)',' AND (p_from IS NULL OR x.period_end>=p_from) AND (p_to IS NULL OR x.period_end<=p_to) ORDER BY',
   ' AND ((p_from IS NULL OR x.period_end>=p_from) AND (p_to IS NULL OR x.period_end<=p_to) OR x.id IN (SELECT id FROM waiting)) ORDER BY')
 ) v(fn,was,now) LOOP
  body:=pg_get_functiondef(edit.fn::regprocedure);
  CONTINUE WHEN position(edit.now IN body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  IF hits<>1 THEN RAISE EXCEPTION 'Expected one match in %, found %: %',edit.fn,hits,edit.was; END IF;
  EXECUTE replace(body,edit.was,edit.now);
 END LOOP;
END $$;

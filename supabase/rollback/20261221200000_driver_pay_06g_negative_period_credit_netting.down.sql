-- Rollback of 20261221200000_driver_pay_06g_negative_period_credit_netting.sql.
-- Restores the 06f definitions: only correction credits are netted and block
-- cash. Credit allocations already made stay valid ledger entries (a credit
-- allocation means the same thing under either definition), so no data moves.
CREATE OR REPLACE FUNCTION driver_pay.net_available_credits(p_org uuid,p_driver uuid,p_currency text,p_exp integer,p_corrections_only boolean) RETURNS numeric
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE; c record; due numeric; amt numeric; total numeric:=0;
BEGIN
 FOR s IN SELECT x.* FROM driver_pay.locked_settlements x WHERE x.org_id=p_org AND x.driver_profile_id=p_driver
  AND x.currency=p_currency AND x.currency_exponent=p_exp AND NOT driver_pay.unreversed_hold(x.id) ORDER BY x.approved_at,x.id LOOP
  due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
  CONTINUE WHEN due<=0;
  FOR c IN SELECT a.* FROM driver_pay.available_credits(p_org,p_driver,p_currency,p_exp) a
   WHERE (NOT p_corrections_only OR EXISTS(SELECT 1 FROM driver_pay.driver_credits dc WHERE dc.id=a.id AND dc.source_kind='correction'))
   AND NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id) LOOP
   EXIT WHEN due<=0;
   amt:=least(due,c.remaining);
   INSERT INTO driver_pay.credit_allocations VALUES(p_org,c.id,s.id,amt);
   due:=due-amt; total:=total+amt;
  END LOOP;
 END LOOP;
 RETURN total;
END $$;
DROP TRIGGER IF EXISTS correction_credit_netting ON driver_pay.driver_credits;
CREATE TRIGGER correction_credit_netting AFTER INSERT ON driver_pay.driver_credits
 FOR EACH ROW WHEN (NEW.source_kind='correction') EXECUTE FUNCTION driver_pay.net_correction_credit();
CREATE OR REPLACE FUNCTION driver_pay.guard_payment_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE;
BEGIN
 SELECT * INTO STRICT s FROM driver_pay.locked_settlements WHERE id=NEW.settlement_id AND org_id=NEW.org_id;
 IF EXISTS(SELECT 1 FROM driver_pay.available_credits(s.org_id,s.driver_profile_id,s.currency,s.currency_exponent) a
  JOIN driver_pay.driver_credits dc ON dc.id=a.id AND dc.source_kind='correction'
  WHERE NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_UNUSED_CREDIT_AVAILABLE' USING ERRCODE='22023',
  HINT='Apply the driver''s available correction credit before recording cash against this settlement.'; END IF;
 RETURN NEW;
END $$;
DROP FUNCTION IF EXISTS driver_pay.netting_credit(uuid);

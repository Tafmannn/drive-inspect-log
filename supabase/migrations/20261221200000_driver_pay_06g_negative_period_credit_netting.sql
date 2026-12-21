-- Batch 06g: a negative period credit is netted like a correction credit
-- (owner decision, 21 Dec 2026, following the Driver Pay audit).
--
-- When a locked settlement nets below zero (for example a period whose
-- negative adjustment exceeds the work done), apply_lock_credits records the
-- shortfall as a 'negative_settlement' credit. Until now that credit only
-- offset the driver's NEXT lock, and cash could still be recorded against an
-- older outstanding settlement, paying the driver while the ledger already
-- showed money owed back: the same gap 06f closed for correction credits.
-- Now, exactly as for correction credits:
--   * a new negative period credit is applied straight away to the driver's
--     outstanding unheld settlements, oldest first;
--   * a payment allocation is refused with DRIVER_PAY_UNUSED_CREDIT_AVAILABLE
--     while an unused negative period credit could pay that settlement.
-- A negative period credit whose own settlement is held (its source changed)
-- is neither spent automatically nor allowed to block cash; it waits for
-- review. Advance and opening credits are unchanged. Existing unapplied
-- credits are not moved by this migration: the payment guard sends the admin
-- to "Apply available credit" (driver_pay_apply_available_credits), which is
-- audited. Production held no driver credits when this was written.
--
-- Forward-only. Rollback: supabase/rollback/20261221200000_driver_pay_06g_negative_period_credit_netting.down.sql

-- True for a credit that is netted automatically and blocks cash while unused.
CREATE OR REPLACE FUNCTION driver_pay.netting_credit(p_credit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM driver_pay.driver_credits c WHERE c.id=p_credit
  AND (c.source_kind='correction' OR (c.source_kind='negative_settlement' AND NOT driver_pay.unreversed_hold(c.source_id))))
$$;
REVOKE ALL ON FUNCTION driver_pay.netting_credit(uuid) FROM PUBLIC, anon, authenticated;

-- Apply usable credit to outstanding, unheld obligations, oldest first.
-- p_corrections_only (name kept for compatibility) now means "netting credits
-- only": correction credits and unheld negative period credits.
CREATE OR REPLACE FUNCTION driver_pay.net_available_credits(p_org uuid,p_driver uuid,p_currency text,p_exp integer,p_corrections_only boolean) RETURNS numeric
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE; c record; due numeric; amt numeric; total numeric:=0;
BEGIN
 FOR s IN SELECT x.* FROM driver_pay.locked_settlements x WHERE x.org_id=p_org AND x.driver_profile_id=p_driver
  AND x.currency=p_currency AND x.currency_exponent=p_exp AND NOT driver_pay.unreversed_hold(x.id) ORDER BY x.approved_at,x.id LOOP
  due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
  CONTINUE WHEN due<=0;
  FOR c IN SELECT a.* FROM driver_pay.available_credits(p_org,p_driver,p_currency,p_exp) a
   WHERE (NOT p_corrections_only OR driver_pay.netting_credit(a.id))
   AND NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id) LOOP
   EXIT WHEN due<=0;
   amt:=least(due,c.remaining);
   INSERT INTO driver_pay.credit_allocations VALUES(p_org,c.id,s.id,amt);
   due:=due-amt; total:=total+amt;
  END LOOP;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION driver_pay.net_available_credits(uuid,uuid,text,integer,boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION driver_pay.net_correction_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 -- A held (stale) correction credit is never spent; leave netting for later.
 BEGIN
  PERFORM driver_pay.net_available_credits(NEW.org_id,NEW.driver_profile_id,NEW.currency,NEW.currency_exponent,true);
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS correction_credit_netting ON driver_pay.driver_credits;
CREATE TRIGGER correction_credit_netting AFTER INSERT ON driver_pay.driver_credits
 FOR EACH ROW WHEN (NEW.source_kind IN ('correction','negative_settlement')) EXECUTE FUNCTION driver_pay.net_correction_credit();

CREATE OR REPLACE FUNCTION driver_pay.guard_payment_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE;
BEGIN
 SELECT * INTO STRICT s FROM driver_pay.locked_settlements WHERE id=NEW.settlement_id AND org_id=NEW.org_id;
 IF EXISTS(SELECT 1 FROM driver_pay.available_credits(s.org_id,s.driver_profile_id,s.currency,s.currency_exponent) a
  WHERE driver_pay.netting_credit(a.id)
  AND NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_UNUSED_CREDIT_AVAILABLE' USING ERRCODE='22023',
  HINT='Apply the driver''s available correction or negative period credit before recording cash against this settlement.'; END IF;
 RETURN NEW;
END $$;

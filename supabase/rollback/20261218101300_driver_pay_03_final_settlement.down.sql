DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.final_reviews) OR EXISTS(SELECT 1 FROM driver_pay.locked_settlements WHERE kind='final') THEN RAISE EXCEPTION 'DRIVER_PAY_FINAL_HISTORY_REQUIRES_FORWARD_FIX'; END IF;
END $$;
DROP FUNCTION IF EXISTS public.driver_pay_list_final_reviews(uuid);
DROP FUNCTION IF EXISTS public.driver_pay_approve_final_settlement(uuid,uuid,date,text,text,text,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_review_final_settlement(uuid,uuid,date);
DROP FUNCTION IF EXISTS driver_pay.final_candidate(uuid,uuid,date);
DROP TABLE IF EXISTS driver_pay.final_reviews;
ALTER TABLE driver_pay.locked_settlements DROP CONSTRAINT IF EXISTS locked_settlements_kind_check;
ALTER TABLE driver_pay.locked_settlements ADD CONSTRAINT locked_settlements_kind_check CHECK(kind IN ('regular','urgent_reimbursement','correction','opening_balance'));
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.settlements.final';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.settlements.final';

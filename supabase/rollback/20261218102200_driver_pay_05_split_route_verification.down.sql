-- Rollback for 20261218102200. Refuses once any verification exists.
DO $$ BEGIN IF to_regclass('driver_pay.split_leg_verifications') IS NOT NULL AND EXISTS(SELECT 1 FROM driver_pay.split_leg_verifications) THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_VERIFICATION_HISTORY_REQUIRES_FORWARD_FIX'; END IF; END $$;
DROP TRIGGER IF EXISTS require_split_leg_verification ON driver_pay.evidence_approvals;
DROP FUNCTION IF EXISTS driver_pay.require_split_leg_verification();
DROP FUNCTION IF EXISTS public.driver_pay_list_split_legs(uuid,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_verify_split_leg(uuid,uuid,uuid,text,text,text,text,uuid);
DROP FUNCTION IF EXISTS driver_pay.split_leg_status(uuid,uuid);
DROP TABLE IF EXISTS driver_pay.split_leg_verifications;
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.split.verify';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.split.verify';

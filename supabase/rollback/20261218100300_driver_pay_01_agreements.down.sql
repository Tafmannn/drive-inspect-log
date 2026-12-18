-- Reverse calculation migration before reversing agreement foundation.
DO $$ BEGIN IF to_regprocedure('driver_pay.calculate_v1(jsonb,text,integer,text,text,jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_CALCULATION_ROLLBACK_REQUIRED'; END IF; END $$;
-- Only an unused foundation may be removed. Do not erase financial history.
DO $$ BEGIN
 IF to_regclass('driver_pay.job_segments') IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENTS_DEPENDENCY: reverse unused segment foundation first'; END IF;
 IF EXISTS (SELECT 1 FROM driver_pay.agreements) OR EXISTS (SELECT 1 FROM driver_pay.agreement_versions) OR EXISTS (SELECT 1 FROM driver_pay.audit_events WHERE entity_type='agreement_version') THEN
 RAISE EXCEPTION 'DRIVER_PAY_AGREEMENTS_CONTAIN_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid);
DROP FUNCTION public.driver_pay_list_agreement_versions(uuid,uuid);
DROP FUNCTION driver_pay.resolve_agreement_at(uuid,uuid,timestamptz);
DROP FUNCTION driver_pay.require_agreement_org(uuid,text);
DROP FUNCTION driver_pay.validate_agreement_rules(uuid,jsonb);
DROP FUNCTION driver_pay.valid_rate(jsonb);
DROP TABLE driver_pay.agreement_versions;
DROP TABLE driver_pay.agreements;
DROP FUNCTION driver_pay.reject_agreement_mutation();
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.agreements.view','driver_pay.agreements.manage');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.agreements.view','driver_pay.agreements.manage');

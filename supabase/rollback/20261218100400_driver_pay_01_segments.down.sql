-- Never erase real segment or assignment history. Reverse this before agreements.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM driver_pay.job_segments) OR EXISTS (SELECT 1 FROM driver_pay.segment_assignments) OR EXISTS (SELECT 1 FROM driver_pay.audit_events WHERE entity_type IN ('segment_plan','segment_assignment')) THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENTS_CONTAIN_HISTORY: use forward corrective migration'; END IF;
END $$;
DROP FUNCTION public.driver_pay_plan_job_segments(uuid,uuid,uuid,text,uuid,jsonb);
DROP FUNCTION public.driver_pay_rebind_segment(uuid,uuid,uuid,text,uuid);
DROP FUNCTION public.driver_pay_list_job_segments(uuid,uuid);
DROP FUNCTION driver_pay.add_segment_assignment(uuid,uuid,uuid,uuid,text,text,uuid);
DROP FUNCTION driver_pay.require_prework(uuid,uuid);
DROP TABLE driver_pay.segment_assignments;
DROP TABLE driver_pay.job_segments;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.segments.view','driver_pay.segments.manage');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.segments.view','driver_pay.segments.manage');

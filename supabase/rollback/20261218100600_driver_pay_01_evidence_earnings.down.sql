-- Never erase financial history, even pending work. Contain with grant
-- revocation and forward corrective migration instead.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.split_work_proofs) OR EXISTS(SELECT 1 FROM driver_pay.work_records) OR EXISTS(SELECT 1 FROM driver_pay.evidence_approvals) OR EXISTS(SELECT 1 FROM driver_pay.earning_events)
 OR EXISTS(SELECT 1 FROM driver_pay.audit_events WHERE entity_type IN ('split_work_proof','work_record','evidence_approval','earning_event')) THEN
  RAISE EXCEPTION 'DRIVER_PAY_EARNINGS_CONTAIN_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_list_earnings(uuid,uuid);
DROP FUNCTION public.driver_pay_list_work_records(uuid,uuid);
DROP FUNCTION public.driver_pay_approve_adjustment(uuid,uuid,text,text,text,uuid);
DROP FUNCTION public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid);
DROP FUNCTION public.driver_pay_review_aggregate(uuid,uuid,text,date);
DROP FUNCTION driver_pay.earning_state(driver_pay.earning_events);
DROP FUNCTION driver_pay.aggregate_candidate(uuid,uuid,text,date);
DROP FUNCTION public.driver_pay_approve_segment_evidence(uuid,uuid,text,text,uuid);
DROP FUNCTION driver_pay.earning_json(driver_pay.earning_events);
DROP FUNCTION driver_pay.post_earning(uuid,uuid,uuid,uuid,text,text,date,date,uuid,jsonb,jsonb,text,text,uuid,text,uuid);
DROP FUNCTION driver_pay.current_work_state(driver_pay.work_records);
DROP FUNCTION public.driver_pay_record_segment_work(uuid,uuid,text,jsonb,text,text,uuid);
DROP FUNCTION driver_pay.work_context(jsonb,jsonb);
DROP FUNCTION public.driver_pay_review_segment_evidence(uuid,uuid);
DROP FUNCTION driver_pay.evidence_candidate(uuid,uuid);
DROP FUNCTION public.driver_pay_register_split_evidence(uuid,uuid,uuid,uuid,text,text,uuid);
DROP FUNCTION driver_pay.split_document_manifest(uuid,uuid,uuid,uuid,uuid);
DROP FUNCTION driver_pay.pay_hash(jsonb);
DROP TABLE driver_pay.earning_events;
DROP TABLE driver_pay.evidence_approvals;
DROP TABLE driver_pay.work_records;
DROP TABLE driver_pay.split_work_proofs;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.earnings.view','driver_pay.earnings.record','driver_pay.earnings.approve');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.earnings.view','driver_pay.earnings.record','driver_pay.earnings.approve');

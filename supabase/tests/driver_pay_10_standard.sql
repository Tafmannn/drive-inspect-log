-- Invoked only from the disposable, rolled-back earnings suite using the 09 fixtures.
\ir ../migrations/20261226100000_driver_pay_reconciliation.sql
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$
DECLARE
  org uuid:=pg_temp.o9(); dr uuid:=pg_temp.d9(); seg uuid; review jsonb; items jsonb;
  request uuid:=gen_random_uuid(); reply jsonb; previous uuid; revised jsonb;
BEGIN
  SELECT (x->>'request_id')::uuid INTO STRICT previous FROM public.driver_pay_workspace_cutoffs(org) x WHERE x->>'driver_profile_id'=dr::text;
  revised:=public.driver_pay_amend_unused_cutoff(org,dr,previous,current_date-13,'Test reference','Reconciled payment history',gen_random_uuid());
  ASSERT (revised->>'starts_on')::date=current_date-13;
  ASSERT EXISTS(SELECT FROM public.driver_pay_workspace_cutoffs(org) x WHERE x->>'driver_profile_id'=dr::text AND (x->>'starts_on')::date=current_date-13);
  SELECT id INTO STRICT seg FROM seg9 WHERE job_id=pg_temp.job9(3);
  SELECT x INTO STRICT review FROM public.driver_pay_standard_review(org,dr,ARRAY[seg]) x;
  ASSERT review->>'issue' IS NULL AND review->'amount'->>'gross_minor' IS NOT NULL,review::text;
  items:=jsonb_build_array(jsonb_build_object('segment',seg,'amount',review->'amount','fingerprint',review->>'fingerprint'));
  BEGIN
    PERFORM public.driver_pay_approve_standard(org,dr,jsonb_set(items,'{0,amount,gross_minor}','"999999"'),'Invalid preview',gen_random_uuid());
    RAISE EXCEPTION 'Accepted a changed preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'DRIVER_PAY_BATCH_CHANGED' THEN RAISE; END IF;
  END;
  reply:=public.driver_pay_approve_standard(org,dr,items,'Handover verified',request);
  ASSERT reply=public.driver_pay_approve_standard(org,dr,items,'Handover verified',request);
  ASSERT (SELECT count(*) FROM public.driver_pay_list_earnings(org,dr))=2;
  ASSERT NOT EXISTS(SELECT FROM public.driver_pay_standard_review(org,dr,ARRAY[seg]));
  ASSERT EXISTS(SELECT FROM public.driver_pay_job_costs(ARRAY[pg_temp.job9(3)]) x WHERE x->>'remuneration_minor'=review->'amount'->>'gross_minor');
END $$;
RESET ROLE;
\echo PASS: DRIVER PAY RECONCILIATION PREVIEW, ATOMIC APPROVAL AND RETRY

-- Batch 00B — rollback rehearsal: down (F-01 then N-01) restores the previous
-- behaviour and keeps financial data; up re-applies cleanly. Rolled back.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO public.organisations (id, name) VALUES ('d0b10000-0000-0000-0000-000000000a01', 'Synthetic rollback org');
INSERT INTO auth.users (id, email) VALUES ('d0b10000-0000-0000-0000-0000000000d1', '00b-rb-driver@example.test');
INSERT INTO public.user_profiles (auth_user_id, org_id, role, account_status, email)
VALUES ('d0b10000-0000-0000-0000-0000000000d1', 'd0b10000-0000-0000-0000-000000000a01', 'driver', 'active', '00b-rb-driver@example.test')
ON CONFLICT (auth_user_id) DO UPDATE SET org_id = EXCLUDED.org_id, role = 'driver', account_status = 'active';
INSERT INTO public.driver_profiles (id, user_id, org_id, full_name)
VALUES ('d0b10000-0000-0000-0000-00000000dd01', 'd0b10000-0000-0000-0000-0000000000d1', 'd0b10000-0000-0000-0000-000000000a01', 'RB Driver');
INSERT INTO driver_pay.legacy_pay_terms (driver_profile_id, org_id, pay_rate, pay_basis, payout_terms, source)
VALUES ('d0b10000-0000-0000-0000-00000000dd01', 'd0b10000-0000-0000-0000-000000000a01', 95.5, 'per_job', 'weekly', 'legacy_driver_profiles_import');

\ir ../rollback/20261229110100_driver_pay_source_jobs.down.sql
\ir ../rollback/20261229110000_driver_pay_20_inbox_job_reference.down.sql
\ir ../rollback/20261228230000_driver_pay_19_overrides_carry_through.down.sql
\ir ../rollback/20261228090000_driver_pay_18_unsigned_deliveries.down.sql
\ir ../rollback/20261227235000_driver_pay_17_part_period_retainers.down.sql
\ir ../rollback/20261227233000_driver_pay_16_unsettled_earnings_any_date.down.sql
\ir ../rollback/20261227230000_driver_pay_15_reopened_paid_jobs.down.sql
\ir ../rollback/20261227220000_driver_pay_14_long_history.down.sql
\ir ../rollback/20261227210000_driver_pay_13_two_agreements_one_day.down.sql
\ir ../rollback/20261227200000_driver_pay_12_large_fleet_reads.down.sql
\ir ../rollback/20261227190000_driver_pay_11_overnight_jobs.down.sql
\ir ../rollback/20261227183000_driver_pay_paid_outside.down.sql
\ir ../rollback/20261227110000_driver_pay_jobs_to_review.down.sql
\ir ../rollback/20261226100000_driver_pay_reconciliation.down.sql
\ir ../rollback/20261224220000_driver_pay_09_backdated_agreements.down.sql
\ir ../rollback/20261224010000_driver_pay_07_statement_presentation.down.sql
\ir ../rollback/20261221200000_driver_pay_06g_negative_period_credit_netting.down.sql
\ir ../rollback/20261219110000_driver_pay_06_payment_credit_guard.down.sql
\ir ../rollback/20261224090000_driver_pay_08_subcontractor_terms.down.sql
\ir ../rollback/20261223230000_driver_pay_07b_agreement_rule_locks.down.sql
\ir ../rollback/20261223210000_driver_pay_07_agreement_workflow.down.sql
\ir ../rollback/20261219100500_driver_pay_06_revision_history.down.sql
\ir ../rollback/20261219095300_driver_pay_06_linked_guarantees.down.sql
\ir ../rollback/20261219094100_driver_pay_06_period_recalculation.down.sql
\ir ../rollback/20261219042513_driver_pay_06_verified_earnings.down.sql
\ir ../rollback/20261219033232_driver_pay_06_verified_corrections.down.sql
\ir ../rollback/20261218102200_driver_pay_05_split_route_verification.down.sql
\ir ../rollback/20261218102100_driver_pay_05_finance_alerts.down.sql
\ir ../rollback/20261218102000_driver_pay_05_partial_corrections.down.sql
\ir ../rollback/20261218101900_driver_pay_05_feature_switch.down.sql
\ir ../rollback/20261218101800_driver_pay_04_accounting_packages.down.sql
\ir ../rollback/20261218101700_driver_pay_04_reviewed_advance_reversal.down.sql
\ir ../rollback/20261218101600_driver_pay_03_statement_delivery.down.sql
\ir ../rollback/20261218101500_driver_pay_03_operational_gates.down.sql
\ir ../rollback/20261218101400_driver_pay_03_profitability.down.sql
\ir ../rollback/20261218101300_driver_pay_03_final_settlement.down.sql
\ir ../rollback/20261218101200_driver_pay_03_automation.down.sql
\ir ../rollback/20261218101100_driver_pay_02_finance_reporting.down.sql
\ir ../rollback/20261218101000_driver_pay_02_settlement_ledger.down.sql
\ir ../rollback/20261218100900_driver_pay_01_workspace.down.sql
\ir ../rollback/20261218100800_driver_pay_01_expense_reimbursement.down.sql
\ir ../rollback/20261218100700_driver_pay_01_settlement_drafts.down.sql
\ir ../rollback/20261218100600_driver_pay_01_evidence_earnings.down.sql
\ir ../rollback/20261218100500_driver_pay_01_calculation_engine.down.sql
\ir ../rollback/20261218100400_driver_pay_01_segments.down.sql
\ir ../rollback/20261218100300_driver_pay_01_agreements.down.sql
\ir ../rollback/20261218100100_driver_pay_f01_expense_ownership.down.sql
\ir ../rollback/20261218100000_driver_pay_n01_restrict_legacy_pay_terms.down.sql
DO $$ BEGIN
  ASSERT (SELECT pay_rate = 95.5 AND pay_basis = 'per_job' AND payout_terms = 'weekly' FROM public.driver_profiles WHERE id = 'd0b10000-0000-0000-0000-00000000dd01'), 'values restored';
  ASSERT to_regclass('driver_pay.audit_events') IS NOT NULL AND to_regclass('driver_pay.legacy_pay_terms') IS NOT NULL, 'financial data kept';
  ASSERT to_regprocedure('public.driver_pay_list_legacy_terms(uuid[])') IS NULL, 'RPC removed';
  ASSERT (SELECT count(*) FROM pg_trigger WHERE tgname IN ('expenses_enforce_ownership', 'guard_driver_profile_financial_fields')) = 0, 'guards removed';
  ASSERT (SELECT qual FROM pg_policies WHERE tablename = 'expenses' AND policyname = 'expenses_select_scoped') LIKE '%driver_owns_job(job_id)%', 'original policy restored';
  ASSERT (SELECT count(*) FROM public.permissions_catalog WHERE key LIKE 'driver_pay.%') = 0, 'permissions removed';
END $$;
-- Insert still works after rollback (ownership_source default restored).
INSERT INTO public.jobs (id, org_id, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour, pickup_contact_name, pickup_contact_phone,
  pickup_address_line1, pickup_city, pickup_postcode, delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode)
VALUES ('d0b10000-0000-0000-0000-000000000ca1', 'd0b10000-0000-0000-0000-000000000a01', 'RB1', 'T', 'C', 'G', 'P', '070', '1 St', 'Leeds', 'LS1 1AA', 'D', '071', '2 Rd', 'York', 'YO1 1AA');
INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status)
VALUES ('d0b10000-0000-0000-0000-000000000ca1', 'd0b10000-0000-0000-0000-000000000a01', current_date, 1, 'Fuel', 'uploaded');

-- Re-apply (up) after rollback: must succeed and re-protect the data.
\ir ../migrations/20261218100000_driver_pay_n01_restrict_legacy_pay_terms.sql
\ir ../migrations/20261218100100_driver_pay_f01_expense_ownership.sql
DO $$ BEGIN
  ASSERT (SELECT pay_rate IS NULL FROM public.driver_profiles WHERE id = 'd0b10000-0000-0000-0000-00000000dd01'), 're-applied: cleared again';
  ASSERT (SELECT count(*) FROM pg_trigger WHERE tgname IN ('expenses_enforce_ownership', 'guard_driver_profile_financial_fields')) = 2, 're-applied: guards back';
END $$;
\ir ../migrations/20261218100300_driver_pay_01_agreements.sql
\ir ../migrations/20261218100400_driver_pay_01_segments.sql
\ir ../migrations/20261218100500_driver_pay_01_calculation_engine.sql
\ir ../migrations/20261218100600_driver_pay_01_evidence_earnings.sql
\ir ../migrations/20261218100700_driver_pay_01_settlement_drafts.sql
\ir ../migrations/20261218100800_driver_pay_01_expense_reimbursement.sql
\ir ../migrations/20261218100900_driver_pay_01_workspace.sql
\ir ../migrations/20261218101000_driver_pay_02_settlement_ledger.sql
\ir ../migrations/20261218101100_driver_pay_02_finance_reporting.sql
\ir ../migrations/20261218101200_driver_pay_03_automation.sql
\ir ../migrations/20261218101300_driver_pay_03_final_settlement.sql
\ir ../migrations/20261218101400_driver_pay_03_profitability.sql
\ir ../migrations/20261218101500_driver_pay_03_operational_gates.sql
\ir ../migrations/20261218101600_driver_pay_03_statement_delivery.sql
\ir ../migrations/20261218101700_driver_pay_04_reviewed_advance_reversal.sql
\ir ../migrations/20261218101800_driver_pay_04_accounting_packages.sql
\ir ../migrations/20261218101900_driver_pay_05_feature_switch.sql
\ir ../migrations/20261218102000_driver_pay_05_partial_corrections.sql
\ir ../migrations/20261218102100_driver_pay_05_finance_alerts.sql
\ir ../migrations/20261218102200_driver_pay_05_split_route_verification.sql
\ir ../migrations/20261219033232_driver_pay_06_verified_corrections.sql
\ir ../migrations/20261219042513_driver_pay_06_verified_earnings.sql
\ir ../migrations/20261219094100_driver_pay_06_period_recalculation.sql
\ir ../migrations/20261219095300_driver_pay_06_linked_guarantees.sql
\ir ../migrations/20261219100500_driver_pay_06_revision_history.sql
\ir ../migrations/20261223210000_driver_pay_07_agreement_workflow.sql
\ir ../migrations/20261223230000_driver_pay_07b_agreement_rule_locks.sql
\ir ../migrations/20261224090000_driver_pay_08_subcontractor_terms.sql
\ir ../migrations/20261219110000_driver_pay_06_payment_credit_guard.sql
\ir ../migrations/20261221200000_driver_pay_06g_negative_period_credit_netting.sql
\ir ../migrations/20261224010000_driver_pay_07_statement_presentation.sql
\ir ../migrations/20261224220000_driver_pay_09_backdated_agreements.sql
\ir ../migrations/20261226100000_driver_pay_reconciliation.sql
\ir ../migrations/20261227110000_driver_pay_jobs_to_review.sql
\ir ../migrations/20261227183000_driver_pay_paid_outside.sql
\ir ../migrations/20261227190000_driver_pay_11_overnight_jobs.sql
\ir ../migrations/20261227200000_driver_pay_12_large_fleet_reads.sql
\ir ../migrations/20261227210000_driver_pay_13_two_agreements_one_day.sql
\ir ../migrations/20261227220000_driver_pay_14_long_history.sql
\ir ../migrations/20261227230000_driver_pay_15_reopened_paid_jobs.sql
\ir ../migrations/20261227233000_driver_pay_16_unsettled_earnings_any_date.sql
\ir ../migrations/20261227235000_driver_pay_17_part_period_retainers.sql
\ir ../migrations/20261228090000_driver_pay_18_unsigned_deliveries.sql
\ir ../migrations/20261228230000_driver_pay_19_overrides_carry_through.sql
\ir ../migrations/20261229110000_driver_pay_20_inbox_job_reference.sql
\ir ../migrations/20261229110100_driver_pay_source_jobs.sql
set local plpgsql.check_asserts=on;
do $$ declare j public.jobs; a jsonb:='{"photo_hashes":[{"id":"a","hash":"x"}],"work_date":"2026-12-24"}'; begin
  j.job_date:='2026-12-01'; j.completed_at:='2026-12-24T11:00:00Z';
  assert driver_pay.service_day(j)='2026-12-24'::date;
  assert driver_pay.additions_only(a,jsonb_set(a,'{photo_hashes,1}','{"id":"b","hash":"z"}'));
  assert not driver_pay.additions_only(a,jsonb_set(a,'{photo_hashes,0,hash}','"changed"'));
  assert not driver_pay.additions_only(a,a||'{"work_date":"2026-12-26"}');
  assert not has_function_privilege('anon','public.driver_pay_job_costs(uuid[])','execute');
  assert not has_function_privilege('authenticated','driver_pay.scoped_lines(uuid,date,date,uuid[])','execute');
  assert not exists(select from pg_proc where pronamespace in ('driver_pay'::regnamespace,'public'::regnamespace) and prosrc like '%driver_pay.settlement_cutoffs%' and proname<>'driver_pay_set_pilot_cutoff');
end $$;
select count(*) tested_lines from driver_pay.scoped_lines(gen_random_uuid(),current_date,current_date,null);
\echo PASS: DRIVER PAY 00B ROLLBACK AND RE-APPLY
ROLLBACK;

-- Rollback of 20261223230000_driver_pay_07b_agreement_rule_locks.sql. No data is touched.
DROP TRIGGER IF EXISTS agreement_versions_rule_locks ON driver_pay.agreement_versions;
DROP FUNCTION IF EXISTS driver_pay.check_agreement_version();
DROP FUNCTION IF EXISTS driver_pay.start_fits_periods(driver_pay.agreement_versions,driver_pay.agreement_versions);

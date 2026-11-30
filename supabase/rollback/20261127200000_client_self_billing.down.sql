-- Axentra client self-billing safe rollback.
-- IMPORTANT: keep clients.billing_method, invoices.self_billed and every recorded
-- self-billed invoice. They are accounting records (income already booked, jobs
-- already counted as invoiced) and the old app ignores both columns.
-- Do NOT use DROP COLUMN: that would erase recorded client invoices' flag and
-- silently turn paid self-billed invoices into ordinary ones.
-- This script stops any new self-billed invoice being recorded.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.record_self_billed_invoice(uuid, text, date, date, jsonb, text, text, text) FROM PUBLIC, anon, authenticated;
-- Retain trg_invoices_self_billed_flag / guard_invoice_self_billed_flag(): with the
-- function revoked they still block anyone setting or clearing invoices.self_billed
-- by direct write, so the flag stays tamper-proof while rolled back.
-- Retain clients_billing_method_check so billing_method cannot take a bad value.
COMMIT;
-- To re-enable after review: reapply the forward migration (it is re-runnable and
-- restores the authenticated EXECUTE grant).
-- The frontend must be rolled back with it, or self-billed clients will show as
-- "ready to bill" again.

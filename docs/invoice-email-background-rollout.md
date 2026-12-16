# Background invoice email — staged release

## Scope

This is a feature-flagged outbox for standard invoices with complete immutable PDF/ZIP packs, including drafts awaiting pack publication. It persists the recipient confirmation before rendering and uploads complete. The browser still renders first-time POD/invoice packs; it can continue during in-app navigation, but closing/locking the device can suspend rendering. Returning to invoices resumes a waiting request once; the menu also offers Resume email pack. Once the pack pointer is published, sending and retries no longer depend on the device. Credit notes and older issued PDF-only records retain the existing path.

The invoice and its lines cannot change while a request is active. Cancel a queued request before changing the invoice. Requests already being dispatched or with uncertain delivery cannot be cancelled in the app. The worker uses a single leased queue row, persist-before-send provider payload and the same Resend idempotency key. An identical resend within one minute of acceptance is coalesced; a deliberate resend after that remains possible. It never retries past 12 hours from first attempt or five claims; uncertain outcomes require manual review, not blind resend. A waiting pack expires after 24 hours if it is still missing. Resend acceptance and mailbox delivery are distinct. An accepted send stamps the invoice and records the provider ID in a single DB transaction.

## Staging only first

1. Apply the migration to the isolated staging project through the normal reviewed migration pipeline. Run `supabase/tests/invoice_email_outbox.test.sql` against staging/scratch only.
2. Deploy both edge functions `invoice-email-queue` and `send-invoice-email` to staging. Keep `INVOICE_BACKGROUND_EMAIL_ENABLED=false` until verified. Ensure the environment email guard only permits staging test recipients. No production credentials in staging.
3. Generate a high-entropy worker secret (at least 32 characters) in the secret manager. Set the Edge secret `INVOICE_EMAIL_WORKER_SECRET`. Enable pg_cron and pg_net on staging if available. Store the same secret and staging project URL in Vault under `invoice_email_worker_secret` and `invoice_email_project_url`. Do not include secrets in SQL history, logs, or the repo. Schedule one job:

```sql
select cron.schedule('invoice-email-outbox', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='invoice_email_project_url') || '/functions/v1/invoice-email-queue',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-invoice-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name='invoice_email_worker_secret')),
    body := '{"action":"drain"}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);
```

4. Verify the schedule exists and the secret-authenticated endpoint rejects an incorrect secret. Enable the flag on staging, verify capability version 1, and confirm the app's current build contains the queue UI. Do not enable on an older frontend. Verify staging recipient guard on To/CC/BCC. Test draft with missing pack, existing ready pack, close and reopen before upload, close after upload, duplicate click, cancel pending, simultaneous workers, storage fault, provider timeout and finalization failure. Reconcile actual provider IDs, audit rows and invoice state. Check both old and new clients cannot issue a duplicate. Measure click-to-confirm and upload-to-provider time on a physical iPhone; check normal POD and invoice downloads.
5. Only after successful staging and explicit production approval, repeat the coordinated rollout with production project URL/secrets. Deploy frontend and both edge functions before flag enablement. Drain any pre-existing direct requests before switching the flag. No new always-on paid server is required; verify project cron availability and usage limits first.

## Pause / rollback / review

Set the flag false to stop new queue requests and worker processing. Do not drop the table or migration while requests may exist; direct delivery refuses invoices with outstanding intents. Cancel not-yet-claimed queue requests through the authorised queue endpoint (or re-enable after repair). Existing queue rows remain durable. If reverting frontend or Edge code, do not restore an older direct sender until all active/ambiguous rows have been resolved. Keep the worker schedule disabled or flag false during repair. For `review_required`, inspect Resend logs for the exact invoice/recipient/time/idempotency key; only reconcile under reviewed operator procedure with verified provider evidence. Do not blindly clear or resend. If confirmed accepted, record the existing provider ID and stamp the invoice/audit atomically; if confirmed not accepted, record the evidence and mark failed under a reviewed maintenance transaction. No automated override is exposed.

Monitor queue states/age and cron execution after release. Signed provider payload is private and cleared on accepted/definitely failed requests. Review rows retain it only to reconcile the ambiguity. No production rollout or real customer send is part of development verification.

## Validation record — 16 December 2026

- PR #213's initial disposable Supabase database, release-validation and free-tier verification workflows passed. The initial Sonar gate flagged frontend complexity and nested conditionals; the follow-up separates queue submission, legacy dispatch and status messages without changing the send contract.
- The exact migration and SQL fixture scenarios were rehearsed twice on the isolated hosted staging project `mfedxybzajdgavzmajkl` inside a single transaction (five-second lock timeout, 30-second statement timeout, assertions enabled). Extended assertions proved tenant-scoped claim/cancel, expiring leases, stale-worker fencing, preserved provider payload, retry delay and manual review after exhaustion. Both transactions rolled back; the outbox remains absent. No provider call occurred.
- Hosted staging has Vault but does not currently have pg_cron/pg_net enabled. The queue function and migration have not been installed persistently. The reviewed sync script requires a verified current staging backup; no current backup/restore proof or staging CLI credentials were available in this session. Do not bypass the repository's migration ledger using the dashboard SQL editor or an ad hoc migration.
- Real worker execution, actual provider acceptance/delivery and physical iPhone timing remain **NOT TESTED**. Obtain the staging backup/restore proof, install via the approved staging pipeline, provision the worker secret through the secret manager and set up the scheduler before enabling the feature. Production is unchanged.

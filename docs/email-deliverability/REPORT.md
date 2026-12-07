# Axentra transactional email: deliverability and sender branding audit

Date: 30 Nov 2026 · Branch: `claude/axentra-email-deliverability-78sv2m` · Production touched: **no** (read-only queries only)

Status key: **VERIFIED** (seen in live evidence) · **FIXED** (code change on this branch) · **TESTED** (automated test) · **BLOCKED** · **REQUIRES USER ACTION**

---

## 1. Evidence collected (read-only)

| Source | What was read |
|---|---|
| Resend API | domains, all 9 sent emails, suppressions, webhooks, 30-day metrics |
| Gmail (business inbox `axentravehiclelogistics@gmail.com`) | raw headers of the delivered AX26-1011 email |
| Public DNS (dns.google) | MX, NS, SPF, DKIM, DMARC, BIMI for `axentravehicles.com` and `axentravehicles.co.uk` |
| Production Supabase (read-only SQL / function source) | org contact email, email-related tables, deployed edge function source vs `main` |
| Repository | every Resend call site and recipient dialog |

### 1.1 Sender configuration (VERIFIED)

| Item | Finding |
|---|---|
| Sending domain | **`axentravehicles.com`**, not `axentravehicles.co.uk`. `axentravehicles.co.uk` does **not resolve** (NXDOMAIN for NS, MX and TXT). |
| Resend domain status | `partially_verified`, region eu-west-1. DKIM ✅, SPF MX+TXT on `send.` ✅. Only the optional Forge CNAME `mail.axentravehicles.com → send.forge.rmta.net` is pending (not in DNS). Sending is unaffected. |
| Actual From (invoices) | `Axentra Vehicle Logistics <pod@axentravehicles.com>`. `INVOICE_EMAIL_FROM` is not set, so invoices fall back to `POD_EMAIL_FROM`. |
| Actual From (POD) | `pod@axentravehicles.com` |
| Actual From (invite / portal / password reset) | `invites@axentravehicles.com` |
| Return-Path | `<…@send.axentravehicles.com>` (Amazon SES via Resend) |
| Reply-To | POD + customer status emails: org `main_contact_email` = `info@axentravehicles.com`. **Invoice, credit note, invite and password-reset emails: none.** |
| Open / click tracking | **Off** on the domain (no tracking pixels or rewritten links). Nothing to remove. |
| Webhooks | None. No delivery events reach the app. |
| `onboarding@resend.dev` fallback | Present in 4 code paths. Not used in production today (env vars are set) but would silently switch sender if a secret were removed. |

### 1.2 DNS authentication (VERIFIED, dns.google, 30 Nov 2026)

```
axentravehicles.com            NS    ns-cloud-d{1..4}.googledomains.com
axentravehicles.com            MX    1 smtp.google.com                      (Google Workspace)
axentravehicles.com            TXT   v=spf1 include:_spf.google.com ~all
google._domainkey              TXT   v=DKIM1; k=rsa; p=MIIBIjAN…           (Workspace DKIM key)
resend._domainkey              TXT   p=MIGfMA0G…                            (Resend DKIM key)
send.axentravehicles.com       TXT   v=spf1 include:amazonses.com ~all
send.axentravehicles.com       MX    10 feedback-smtp.eu-west-1.amazonses.com
_dmarc.axentravehicles.com     TXT   (NXDOMAIN — no DMARC record)
default._bimi                  TXT   (NXDOMAIN — no BIMI record)
mail.axentravehicles.com       CNAME (NXDOMAIN — Forge record not added)
```

### 1.3 Received headers at Gmail (VERIFIED, AX26-1011, 30 Nov 2026 11:57 UTC)

```
Authentication-Results: mx.google.com;
  dkim=pass header.i=@axentravehicles.com header.s=resend      ← aligned with From
  dkim=pass header.i=@amazonses.com
  spf=pass smtp.mailfrom=…@send.axentravehicles.com            ← relaxed-aligned with From
  (no dmarc= result: Gmail found no DMARC record)
Labels: INBOX, CATEGORY_UPDATES                                 ← Inbox, Updates tab (not spam)
```

### 1.4 Sending history (VERIFIED, Resend)

9 emails ever sent: 8 delivered, 1 hard bounce (AX26-1011 to the mistyped `…losgistics@gmail.com`, now on Resend's suppression list), 0 complaints, 0 failures. That gives an 11% bounce rate on a sample of 9: one typo has an outsized effect at this volume.

---

## 2. Root causes of spam placement

### Verified
1. **No DMARC record for `axentravehicles.com`** (VERIFIED). Gmail's sender guidelines require DMARC for bulk senders and treat its absence as a negative signal for everyone. SPF and DKIM already pass *and align*, so publishing DMARC is low-risk.
2. **Brand-new, very low-volume sending identity** (VERIFIED). Only 9 messages across all of Resend's history means mailbox providers have almost no reputation data for `axentravehicles.com` via Resend. No configuration change fixes this; it builds with consistent, wanted mail over time.
3. **Inconsistent sender identity with no Reply-To on invoices** (VERIFIED, now FIXED in code / config action below). Invoices came from `pod@` with no Reply-To, while the body tells customers to contact `info@`.

### Suspected but not verified
- **Link domains that differ from the From domain** (present: `*.supabase.co` signed URLs with long JWT tokens, `axentra-app.vercel.app` logo, `axentraapp.lovable.app` redirect). Common in legitimate mail, but it can weigh against an unknown sender. It was not changed: the secure links must keep working, and a custom link domain needs DNS + hosting work (proposal in §8).
- **Actual customer spam placement.** No customer-side headers were available. The only received copy we could inspect landed in the **Inbox**. To confirm, ask an affected customer for Gmail → ⋮ → *Show original*, or Outlook → *View message source*.
- Resend's dashboard Deliverability Insights are not exposed through the API available here (BLOCKED). Open a message in the Resend dashboard → *Insights* to view them.

### Ruled out by evidence
SPF failure, DKIM failure, DKIM/SPF misalignment, tracking pixels / click rewriting, complaints, sandbox sender in production.

---

## 3. Changes on this branch

| # | Change | Files | Status |
|---|---|---|---|
| 1 | Removed every `onboarding@resend.dev` fallback. One shared resolver (same env-var priority as before) **fails closed** with `EMAIL_SENDER_NOT_CONFIGURED` instead of switching sender. | `supabase/functions/_shared/emailSender.ts` (new), `send-invoice-email`, `send-pod-email`, `notify-customers`, `_shared/brandedEmail.ts` | FIXED · TESTED |
| 2 | Invoice / credit note emails: **Reply-To = org `main_contact_email`** (same rule POD already uses → `info@axentravehicles.com`). | `send-invoice-email/index.ts` | FIXED · TESTED (Deno type-check) |
| 3 | Invite / portal / password-reset emails: **Reply-To = `info@axentravehicles.com`** (the support address already in their footer). | `_shared/brandedEmail.ts` | FIXED |
| 4 | Invoice / credit note emails: **explicit plain-text part** with the same facts and links (previously auto-derived by Resend). Template HTML unchanged except trimming a trailing space in the client name ("Revillo Automotive ,"). | `_shared/invoiceEmail.ts` | FIXED · TESTED |
| 5 | **Duplicate-send protection**: each opening of the confirm dialog creates a send-attempt ID, sent as a Resend `Idempotency-Key`. A retried or double-submitted request inside that attempt cannot email the client twice. A deliberate re-send later is unaffected. | `src/lib/sendAttemptId.ts` (new), `emailInvoice.ts`, `useInvoiceActions.tsx`, `_shared/invoiceDelivery.ts` (new) | FIXED · TESTED |
| 6 | **Resend message ID recorded** on every invoice email in the existing `admin_audit_log` (`action = invoice_emailed`; invoice id, recipient, provider id). No migration. | `send-invoice-email/index.ts` | FIXED |
| 7 | **"Check email delivery"** on sent invoices / credit notes: read-only lookup of Resend's latest event. Shows *Delivered / Not yet confirmed / Delivery failed* with an actionable hint (e.g. bounce → check spelling with client). It **never** changes invoice status. The success toast now says "accepted for delivery" rather than "emailed". | `send-invoice-email/index.ts`, `_shared/resendStatus.ts` (new), `emailInvoice.ts`, `useInvoiceActions.tsx`, `InvoiceList.tsx` | FIXED · TESTED |
| 8 | **Recipient safeguards**: the confirm dialog (invoice, credit note, POD) shows *"This email will be sent to <address>"* plus CC/BCC. A non-blocking *"Did you mean …@gmail.com? Use this address"* hint for common domain typos is shown there and on the client billing/contact email fields and the portal-invite field. The address is never changed without a click, and Send is never blocked by a suggestion. | `src/lib/emailTypo.ts` (new), `src/components/EmailTypoHint.tsx` (new), `PodEmailConfirmDialog.tsx`, `ClientFormModal.tsx`, `PortalAccessCard.tsx` | FIXED · TESTED |

Honest limit on #8: the AX26-1011 typo (`losgistics`) was **before** the `@`, in a valid `gmail.com` address. No domain check can catch that. The prominent recipient read-back and the bounce shown by "Check email delivery" are the safeguards for that class of error. A test asserts this case is *not* flagged.

Not changed (by design): invoice calculations, issued documents, PDF/ZIP generation and signed links, financial workflows, template designs, security checks (delivery guard, org ownership, admin-only invoicing).

---

## 4. Verification

| Check | Result |
|---|---|
| `npm test` (full suite) | **239 files / 2296 tests passed** |
| New/updated tests | `email-sender`, `invoice-email-delivery`, `email-typo`, `pod-email-confirm-dialog`, `invoice-list-actions`, `email-invoice` — all pass; `delivery-guard` (every send still behind the staging guard) passes |
| `npm run typecheck` | pass |
| `npm run build` | pass |
| ESLint on touched files | no new findings (remaining 5 errors / 2 warnings are pre-existing, identical at HEAD) |
| Deno type-check (`deno check`, std `serve` stubbed because deno.land is blocked here) | `send-invoice-email`, `send-pod-email`, `notify-customers`, `portal-access`, `request-password-reset`: pass. `user-lifecycle`: 2 pre-existing errors (identical at HEAD, untouched code) |
| Deployed production functions vs `main` | `send-invoice-email`, `portal-access` byte-identical to `main` → deploying this branch ships only this diff |
| Invoice PDF / ZIP links | unchanged code path; signed-URL generation untouched |
| Private document access | unchanged (org ownership check, pack-path validation, admin-only) |
| **Staging deploy + live test** | **BLOCKED.** I have no staging admin session to call the functions, and staging's delivery guard only delivers to `axentra-staging.test`. Steps in §6. |
| **Controlled inbox tests (Gmail/Outlook)** | **Before:** AX26-1011 to internal Gmail → **Inbox (Updates)**, dkim=pass, spf=pass, no DMARC. **After:** REQUIRES USER ACTION once DMARC is published (§5). No new test emails were sent, because nothing that affects authentication has changed yet. No Outlook mailbox was available. One inbox result is not proof that future mail avoids spam. |

---

## 5. Manual actions for the owner (REQUIRES USER ACTION, all £0)

### 5.1 Publish DMARC in monitoring mode (highest priority)
DNS host: Google Cloud DNS / Google Domains (`ns-cloud-d*.googledomains.com`), the same place the Resend records were added.

| Type | Name | Value | TTL |
|---|---|---|---|
| TXT | `_dmarc` (→ `_dmarc.axentravehicles.com`) | `v=DMARC1; p=none; rua=mailto:info@axentravehicles.com; adkim=r; aspf=r` | 3600 |

- Adds a new record only. **Do not edit** the existing root SPF, MX, `google._domainkey`, `resend._domainkey` or `send.` records.
- `p=none` changes nothing about delivery today. It turns on DMARC evaluation and daily aggregate reports to `info@`.
- **Before** moving to `p=quarantine`, confirm every service that sends as `@axentravehicles.com`. Known: Google Workspace (SPF include + Workspace DKIM key published; confirm *Admin console → Apps → Gmail → Authenticate email* shows DKIM **On**). Also known: Resend (aligned). Unknown: any accounting, CRM or booking tool that sends "from" Axentra. Watch reports for 2–4 weeks; only then consider `p=quarantine`.
- Rollback: delete the `_dmarc` TXT record.

### 5.2 Give invoices their own From (config only, no code)
Set the Supabase **production** secret `INVOICE_EMAIL_FROM` (Project Settings → Edge Functions → Secrets). Recommended: `Axentra Vehicle Logistics <info@axentravehicles.com>`, the existing monitored address customers are already told to use. Any address on the verified domain is authenticated, so no new mailbox or DNS is needed. Rollback: delete the secret (invoices revert to `pod@`).

### 5.3 Confirm the mailboxes
Confirm that `info@axentravehicles.com` is a real, monitored Workspace mailbox (it is now the Reply-To on every customer email). Also confirm what `pod@` and `invites@` are: a user, an alias, a group, or not provisioned. Replies to them go nowhere unless provisioned.

### 5.4 Optional, free
- Google Postmaster Tools (postmaster.google.com): add `axentravehicles.com` (one TXT verification record). Data appears only at meaningful Gmail volume, so expect it to stay empty for now.
- Resend dashboard → email → *Insights* for any message a customer reports as spam.
- Forge CNAME (`mail` → `send.forge.rmta.net`): Resend's newer sending infrastructure, free. It is not required, and nothing indicates the current path is a problem. Leave it until DMARC has been monitored.

---

## 6. Staging test and production deployment

**Staging (before production):**
1. Deploy the 6 email functions from this branch to `axentra-staging` (`mfedxybzajdgavzmajkl`): `send-invoice-email`, `send-pod-email`, `notify-customers`, `portal-access`, `request-password-reset`, `user-lifecycle`.
2. Ensure staging has `INVOICE_EMAIL_FROM`/`POD_EMAIL_FROM`/`INVITE_EMAIL_FROM` set to `…@axentravehicles.com`, and `STAGING_EMAIL_ALLOWLIST` set to an internal test mailbox only.
3. As a staging admin, email an invoice to the allow-listed address. Check: Reply-To = org contact, text part present, *Check email delivery* shows Delivered, and a double-click / retry sends one email.
4. Remove a sender secret on staging and confirm the send fails with `EMAIL_SENDER_NOT_CONFIGURED` (no resend.dev mail).

**Production (only after separate approval):** per `AGENTS.md`, merge to `main` (frontend deploys via the normal pipeline), then deploy the same 6 edge functions. No database migration is involved.

**Rollback:** revert the merge commit and redeploy the 6 functions from the reverted `main`. Audit-log rows written meanwhile are harmless and can stay. DNS rollback is per record (§5).

---

## 7. Stage 3: sender avatar (the grey circle in Gmail)

- That circle is Gmail's **sender avatar**, not the logo inside the email (which already renders from `axentra-app.vercel.app/axentra-logo.png`).
- **BIMI** (standards-based logo in Gmail) needs DMARC at enforcement (`p=quarantine`/`reject`, which Axentra doesn't have yet), an SVG Tiny PS logo (none exists), and for Gmail a **VMC or CMC certificate. Both are paid annual products**, so that route stops here (BLOCKED by cost). Publishing a BIMI record without a certificate will **not** make Gmail show the logo.
- **Free option (REQUIRES USER ACTION, not guaranteed):** `axentravehicles.com` is on Google Workspace. Gmail can show the Google Account profile photo of an authenticated sender to recipients, but this depends on the account, its visibility settings and the recipient's client. It is not guaranteed for every recipient. Steps:
  1. Send customer emails *From* a real Workspace **user** account, e.g. `info@` via §5.2 / `POD_EMAIL_FROM` / `INVITE_EMAIL_FROM`. Aliases and groups have no profile of their own.
  2. Sign in to that account → myaccount.google.com → *Personal info* → *Profile picture* → upload `public/axentra-logo.png` (1024×1024, unaltered).
  3. In Admin console, make sure profile photos are not restricted for that user.
- Nothing was purchased.

---

## 8. Proposal (not implemented, needs approval): persistent delivery tracking

Today's change gives on-demand status per invoice. Automatic tracking would need:

- **Migration**: `email_deliveries` (id, org_id, kind, subject_ref e.g. invoice_id, recipient, provider_id unique, last_event, last_event_at, error), RLS: admin-of-org read, service-role write. Separate from `invoices`; it never touches financial status.
- **Edge function** `resend-webhook` verifying the Svix signature (`RESEND_WEBHOOK_SECRET`), upserting `email.sent/delivered/bounced/complained/delivery_delayed/failed/suppressed`.
- **Resend webhook** pointed at that function. Free on Resend's current plan, within existing quota.
- **UI**: delivery badge on the invoice row plus an Attention Center exception for bounces.
- Cost £0. Risks: webhook endpoint is public (must verify signatures), event ordering. Acceptance: a bounce appears on the invoice within a minute with no change to invoice status. Apply via staging first.

Also optional later: serve signed document links through an `axentravehicles.com` subdomain so link domains match the sender. Needs DNS + hosting work. Not justified until customer headers show content-based filtering.

---

## 9. Cost

**£0.** No purchases, subscriptions, certificates or paid services. DNS records, Postmaster Tools, Workspace profile photo and Resend idempotency/webhooks are all free on the existing accounts.

## 10. Other observations (not changed)
- The driver ID card / onboarding fixtures print `www.axentravehicles.co.uk`, which does not resolve. If the real website is meant to be `.co.uk`, it needs DNS; otherwise update the company website setting to the live domain.
- Portal invite subjects showed a double space ("Axentra Vehicles  customer portal"), most likely from a trailing space in a stored name. Cosmetic only.
- The environment allowlist for this cloud session gained `dns.google` (read-only DNS lookups).

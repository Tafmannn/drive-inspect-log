# Future integrations

**Everything here is PROPOSED. None of it is built, connected or authorised**, except where "already there" says so.
Its purpose is to stop the next person starting from nothing, or building a second version of something that exists.

## What is already there

| Need | Already there | Gap |
|---|---|---|
| Reliable background queue | `invoice_email_outbox` and the `invoice-email-queue` function: saved requests, timed locks, retries, no double sending | Handles invoice email only |
| A clear "approved" moment | `complete_job`: only an admin can call it, after reviewing the proof of delivery | Nothing listens to it for filing |
| PDFs made on the server | `driver-statement` creates and archives driver statements | **Proof of delivery PDFs are made in the browser**, so they can't yet be filed without someone's device |
| Fixed document versions | Statement files and invoice packs | **A proof of delivery is overwritten each time it is emailed**; older versions aren't kept |
| Finance exports | `features/accounts`: accountant pack, VAT periods, Xero files | Downloaded by hand |
| Company separation | Organisation on each record, enforced by the database | No per-company Drive settings |
| Google Sheets | `google-sheets-sync` is **retired** because its access check was unsafe | Don't revive it |

## Filing approved proof of delivery to Google Drive

```
complete_job ─► filing queue ─► worker ─► make PDF on server ─► save fixed version ─► Google Drive
 (same database transaction)      │                                                      │
                                  └── retry, then alert in Attention Center ◄── failure ─┘
```

| Requirement | Proposed approach |
|---|---|
| Never lose a filing | Add the queue row in the same transaction as the approval, as customer status emails do |
| Safe to repeat | One row per document, version and destination, enforced by a unique rule |
| No duplicates in Drive | Save the Drive file id; before uploading again, look the document up by its Axentra id |
| Keep every version | New content makes a new numbered version. Never overwrite; keep a fingerprint of each |
| Recover from failure | Timed locks and growing retry delays; after the last try, alert a person |
| Don't delay the business | A Drive fault must never block a completion, a payment or an invoice |
| Limited access | One service identity, able to write to one shared drive only. Its key stays in Supabase secrets |
| Several companies later | Destination folder and credentials per organisation, never one shared default |
| MacBook copy | Google Drive for desktop makes the copy. Nothing may depend on the MacBook being on |

**Suggested order:** make the proof of delivery PDF on the server → keep versions → queue and worker with a test
destination → Drive on a test shared drive → production, behind a switch that is off by default.

## Other ideas

| Idea | Depends on | Notes |
|---|---|---|
| Axentra Digital Headquarters (company files) | Google Workspace, folder structure, who may see what | Axentra stays the source of truth; Drive holds copies |
| Financial document exports | The filing queue | File only issued invoices and closed periods, never drafts |
| Driver settlement statements | The filing queue | The archived PDF already exists; file that exact file |
| Automated operational reports | A schedule and agreed figures | Show missing figures as missing, never as zero |
| dot, the executive assistant | Read-only reports first | Any action (message, payment, job) needs a person to approve it |
| Shared engineering knowledge | | IMPLEMENTED: this folder |

## Decisions the owner needs to make first

1. Google Workspace edition and its cost, since shared drives need a suitable plan. Current rule: free tools only.
2. How long to keep proofs of delivery, statements and invoices, and who may open them.
3. Whether customers' personal details may be copied to Drive, and the privacy notice that goes with it.
4. Folder layout: by customer, by month or by job number.

# Contextual guidance: audit, reuse and baseline

Step 1 of the requirements specification v1.0 (26 December 2026). The audit itself changed no app behaviour,
database or setting. The owner then approved fixes for G-01, G-03, G-17, G-18, G-20 and G-21, on development branches and not released.
Everything else still needs the owner's go-ahead.

| Recorded | Value |
|---|---|
| Date | 26 December 2026 |
| Commit | `66b64896af5aca055fe32244cfff8a0e0e2c15a8` |
| Production database | 168 migrations, latest `20261224220000`; matches the repository |
| Staging database | 175 migration records, same latest. `driver_pay_07_statement_presentation` is recorded as `20261223090000` there and `20261224010000` in production |
| Driver Pay switch | On in production: 3 agreements, 2 earnings, 1 first pay date |
| Build and tests | Build passes; 348 test files, 4,152 tests pass |
| Driver Pay repeated | 27 December 2026, on `main` at `4cbccc8` with the fixes below. The lists and speed figures are from this run |

How each statement below was checked:

- **Seen**: reproduced in Chromium with invented data and a fake backend on the audit machine.
- **Read**: found in the code or a migration, not reproduced.
- **Not checked**: listed at the end.

## In short

1. **A weak signal could lock a working driver out of an inspection** (G-01) and move an admin off their page
   (G-17). Two related sign-in faults were found while fixing them (G-18, G-19).
   All four are fixed on the development branch.
2. **Seven kinds of screen report a failed load as "nothing here"**, including "All clear" (G-02).
3. Driver Pay approved earnings without showing the amount (G-03). Fixed on the development branch, with no
   database change.
4. The pay calculation matches the specification's worked example in the app and in the database.
5. The agreement wizard already explains locked options, compares old and new terms and tests a rate
   on real jobs. The pilot should extend it, not replace it.
6. There is no Help Centre, manual or training material to reconcile. It starts from nothing.

## Findings

Severity: **High** stops work or could lead to a wrong money or safety decision. **Medium** causes a
wrong turn or a support call. **Low** is unclear but harmless. Only G-01, G-03, G-17, G-18, G-19 and G-21 have been
fixed and retested. Line numbers here are for the commit above. Driver Pay changed on `main` after that commit (pull
requests 260 and 262), so its findings, G-03 to G-12, G-14 and G-15, were checked again on the new version.

### High

**G-01. A failed background check replaces a driver's inspection with "Account Being Set Up"**
- Who and where: any driver, on any driver screen including inspections. Defect; Seen in a production build with sign-in on.
- To reproduce: open a pickup inspection and type a reading. Leave the app for over a minute, then return
  while the phone shows a connection but the profile request fails.
- Expected: the inspection stays, or a message says the account could not be checked, with Try again.
- Observed: the inspection is replaced by "Account Being Set Up … Awaiting Setup", with Sign Out as the only
  action. It stays after the signal returns, until the app is left and opened again. The typed reading was
  still there afterwards. With no connection at all the inspection was unaffected.
- Cause: `src/hooks/useDriverGate.ts:38-62` ignores the error from its reads, so "could not check" becomes "no profile".
  `DriverOnboardingGate` in `src/App.tsx:254` then applies that to every driver screen.
- Remedy: treat a failed read as a failure, keep the last confirmed answer, and offer Try again when there is none.
  A driver whose access was removed must still be blocked as soon as a check succeeds.
- Evidence: `evidence/g01-driver-locked-out.png`
- **Fixed, not released.** A failed check now leaves the last confirmed answer in place. With nothing confirmed yet, the
  driver sees "Couldn't Check Your Account" with Try again (`evidence/g01-after-fix.png`). The same fault could also let
  a rejected driver in when the read that refuses them failed; that is closed too.
- Retest: the steps above on a new production build kept the inspection and the reading. Access removed later still
  blocked the driver at the next successful check. Tests: `src/test/driver-gate-failed-check.test.tsx`.

**G-17. The same weak signal moves an admin out of the admin pages**
- Who and where: admin and super admin, any admin page. Defect; Seen in a production build with sign-in on.
- To reproduce: open the Command Center, leave the app, then return while the account request fails.
- Observed: the admin is moved to the home page, which says "Account Being Set Up". Admin access returns at the next
  successful check, but on the home page, so the page they were on is lost.
- Cause: `handleSession` in `src/context/AuthContext.tsx` rebuilds the person's role each time and drops to driver when
  the read fails. Dropping to the least access is deliberate on first sign-in; here it also replaces a confirmed role.
- The same fault stopped a suspended person being blocked until the next successful check, and moved clients out of the portal.
- **Fixed, not released.** When a re-check fails, the same person's last confirmed role and status stand. With nothing
  confirmed yet, no page opens and they see "Couldn't Check Your Account". Try again returns them to the page they asked
  for. A failed read still never grants a role, and one person's access never passes to the next.
- Retest: on a new production build an admin stayed on Clients with their search text, and a suspended admin stayed
  blocked. A role removed later was still lost at the next successful check. Tests: `src/test/account-recheck-failed.test.tsx`.

**G-18. Opening the app on a weak signal can show the sign-in page to someone who is signed in**
- Who and where: everyone, when the app is opened more than an hour after it was last used. Defect; Seen in a production build.
- Observed: the saved sign-in needs renewing. When the renewal fails, the app shows the sign-in page. It signs the person
  back in by itself once the signal returns, but on the home page and not the page they opened.
- Cause: `handleSession` in `src/context/AuthContext.tsx` treats "couldn't renew" as "signed out".
- It also lost a driver's place: if the phone closed the app mid-inspection, they came back to the home page.
- **Fixed, not released.** When a saved sign-in can't be renewed, or start-up takes longer than 8 seconds, no page opens
  and the person sees "Couldn't Check Your Account". The page they asked for opens by itself when the signal returns, or
  on Try again. Saved inspections wait until then too: sent without a valid sign-in they would be refused and set aside as failed.
- Someone who isn't signed in, or whose saved sign-in the server refuses, still gets the sign-in page.
- Retest: on a new production build an admin came back to Clients and a driver to their open inspection, with and
  without Try again. Tests: `src/test/saved-sign-in-weak-signal.test.tsx`, on the real sign-in library with a fake network.

**G-19. Signing out with no signal didn't stick**
- Who and where: everyone, on every Sign Out button. Defect; Seen in a test on the real sign-in library. It matters most on a shared phone.
- Observed: the sign-in page appeared, but the sign-in stayed saved on the phone. The app signed the person back in later.
- Cause: when the server can't be reached, supabase-js stops before removing the saved sign-in, and `logout` ignored that.
- **Fixed, not released.** Sign Out now always removes it from the device. With no signal the server isn't told, so that
  sign-in isn't ended on the person's other devices, as it is when Sign Out can reach the server.
- Retest: signed out on a weak signal, a production build stayed on the sign-in page after the signal returned.

**G-02. Failed loads are shown as empty or all clear**
- Who and where: the phone and tablet designs, plus Digital ID at every size. Desktop pages handle this well. Defect; Seen.

| Screen (phone and tablet) | Shown when the load fails | Code |
|---|---|---|
| Command Center, attention list | "All clear. No operational exceptions require attention." and 0 exceptions | `AttentionQueue.tsx`, used at `ControlOverview.tsx:318` |
| Super Admin attention | "All clear", every count 0 | `AttentionCenter.tsx:31` |
| Super Admin control centre | 0 organisations, 0 users, 0 active jobs, "All clear" | `ControlSuperAdmin.tsx:174` |
| Clients | 0 clients, "Create your first client profile." | `ControlClients.tsx:55` |
| Driver onboarding | "No onboarding records found" | `AdminOnboarding.tsx:60` |
| User management | "0 users. No users found." | `UserIndex.tsx:46` |
| Digital ID | "Your driver profile hasn't been set up yet. Contact your administrator." | `DriverDigitalId.tsx:71` |

- Drivers, Invoice Prep and the phone home page show an error but also a "0" or "No …" line beside it.
- Remedy: use the existing `ListLoadError` ("This does not mean there are no records") and show a dash, not 0.
- Evidence: `evidence/g02-clients-failed-read.png`

**G-03. Approving an earning posted it without showing the amount**
- Who and where: admin, Driver Pay, Earnings. Missing safeguard; Seen.
- Observed: the row showed driver, date and status, with no amount. Typing any reason enabled Approve earning, and one
  click posted it. Only a correction can change it afterwards. Approve entitlement, for day and retainer pay, was the same.
  `main` has since added the job to the row, and an estimate at the earlier evidence review step, but not here.
- **Fixed, not released.** Both approvals now show the amount, how it is made up and any VAT, and the button carries the
  amount. If it can't be worked out, approval waits, and the screen says what is missing and offers Try again.
- How: `driver_pay_preview_agreement`, already in production, runs the calculation that posting uses, on the same saved
  inputs. In production it gives the same figure, to the penny, as both earnings posted from evidence so far (read-only check).
- Approving now also needs the "Preview driver pay calculations" permission. Every admin has it by default, and nobody
  had a Driver Pay permission changed when this was checked.
- Retest: desktop and phone with invented data. Tests: `src/features/driver-pay/EarningApprovalAmount.test.tsx`.
- Evidence: `evidence/g03-approve-without-amount.png` (before), `evidence/g03-after-fix.png`

**G-04. A failed settings read says Driver Pay is switched off**
- Who and where: admin and super admin, Driver Pay, both designs. Defect; Seen.
- Observed: "Driver Pay is switched off. A super admin can turn it on", while it is on. The wrong answer is kept for five minutes.
- Cause: `src/lib/featureFlags.ts:57` ignores the read error and records the load as successful. The same applies to every feature switch.
- Remedy: stay closed, but say the setting could not be checked and offer Try again.

### Medium

| ID | Where | Observed | Status | Remedy |
|---|---|---|---|---|
| G-05 | Earnings, Adjustment | "Signed adjustment" does not say that a minus reduces pay, shows no resulting total and asks for no confirmation | Seen | Choose add or deduct, then show before, after and difference |
| G-06 | Settlements, first pay date | Today's date is already filled in and nothing confirms the first choice. `main` now lets it be changed, with a confirmation, but only until a balance, settlement or automation exists | Seen | Start blank, summarise the effect and require an acknowledgement |
| G-07 | Payments, allocation | A settlement on hold is left out without a word (`PaymentHistoryPanel.tsx`, `!s.has_hold`) | Seen | List it as held, with the reason and a link |
| G-08 | Earnings, job list | A job without a pay plan is missing from the list and nothing says why | Seen | Say how many are missing and link to Pay plans |
| G-09 | Driver Pay buttons | 10 of 10 disabled buttons on the opening view of each section had no reason linked to them. Across the other screens, 39 of 39 on desktop and 39 of 39 on phone | Seen | One shared "what's missing" line, as the agreement wizard has |
| G-10 | Driver Pay permissions | An admin with a pay permission removed still sees the control, then gets "permission denied: driver pay.earnings.approve". The server does enforce it | Message Seen with a made-up refusal; the rest Read | Hide or explain the control; put refusals in plain English |
| G-11 | Driver Pay errors | 234 of 270 server codes have no written explanation (235 of 253 before). Bulk drafts now explain an unfinished period in plain English | Bulk drafts Seen; count Read | Explain the codes a user can cause, with a plain fallback |
| G-12 | Expenses on a phone | "No matching expenses." both when there are none and when a filter hides them | Seen | Separate messages, with Clear filter |
| G-13 | Labels for screen readers | 15 controls on 4 desktop screens and 38 on 15 phone screens have no accessible name; mostly filters and search boxes, plus the profile and invoice forms | Seen | Link the visible label or add one |
| G-20 | Earnings, evidence review | A finished job waiting for review is listed only while its date is inside the dates chosen, which start at the 1st of this month. On 1 January all 13 waiting in production would have left the list. A job with no date is never listed. Found on staging, 27 December | Seen | List every waiting job, whatever its date. Fix in a separate pull request, as it needs a database change |

### Low

| ID | Where | Observed | Status |
|---|---|---|---|
| G-14 | Driver Pay tables | Internal words such as "segment" and "current"; "(exclusive)" end dates; 8-character codes used as references. `main` has fixed the dates in the earnings ledger | Seen |
| G-15 | Phone Driver Pay | The one-line section descriptions on desktop are missing | Read |
| G-16 | Installed app size | An 846 kB original plate image that no screen uses is saved on every phone | Read |
| G-21 | Phone Driver Pay, date boxes | The text field covered the top and bottom of the box's outline. **Fixed, not released** | Seen |

Known already: most per-person permission overrides are recorded but not enforced. The app says so
(`src/lib/permissionEffect.ts`), and Driver Pay permissions are the main exception.

## What can be reused

| Need in the specification | Already in the app | Decision |
|---|---|---|
| Locked option with a visible reason | `LockText`, `Segmented` and `agreementLocks.ts` in the agreement wizard | Move to shared components |
| Old and new terms side by side | `changesBetween`, `ConfirmSheet` | Extend with £ and % |
| Try a rate on real jobs | `RateCalculator` (one distance, or the latest 50 jobs) | Extend: chosen period, excluded records and why; stop it changing the draft |
| Same calculation as real pay | `calculate_v1`, `calculationV1.ts`, `driver_pay_preview_agreement` | Use as they are |
| Fields, disabled buttons and empty states in Driver Pay | `PayShared.tsx` | Add help here once; every section gets it |
| Failed load message | `ListLoadError` | Use on every list |
| Pinned help on desktop, bottom sheet on a phone | `Popover` and the agreement wizard's `Sheet` | Combine into one help control |
| Hover preview | `Tooltip` is mounted but unused, and would be cut off inside scrolling panels | Fix before use |
| What is left to do | `VerifyCard`, `todo()` in `pay.ts` | Extend |
| Preferences across devices | Nothing. Theme is saved on each device only | New table |
| Help content, versions and approval | Nothing | New, in the publishing stage |
| Audit record | `admin_audit_log` | Reuse |

## Baseline

Repeat with the commands in `scripts/guidance-baseline.mjs`. Middle value of five runs, served from the audit
machine, so compare later runs with these figures and not with live timings. Full output: `baseline.json`.

| Measure | Phone (slow 4G, slowed processor) | Desktop |
|---|---|---|
| Driver Pay, first open | 8.8 s (8.8 to 8.9) | 0.83 s (0.83 to 0.83) |
| Driver Pay, opened again from the installed copy | 1.6 s | 0.34 s |
| Slowest change of section | 0.16 s | 0.03 s |
| Files for first open | 912 kB | 931 kB |

On 26 December the phone's first open was 8.2 s (8.2 to 8.8) with 901 kB. Everything else was within 0.02 s.

The installed app takes 12.83 MB on the device and about 9.4 MB to download, against the 25 MB limit.

Every image and script in the build is saved on every phone and can be read by anyone who can load the app.
Help screenshots, manuals and restricted text must therefore live outside the build.

**The app today** (`inventory/`, from `scripts/guidance-inventory.mjs`): 72 addresses, 104 screens, 1,340 controls,
271 empty states. Driver Pay has 365 of the controls. 603 controls have some text nearby, which does not mean
they are explained. Use the lists to find places to look, not as a score.

**Worked example:** £25 covering 50 miles, then 30p or 35p a mile. The app and staging both give £25.00/£25.00 at
50 miles, £25.30/£25.35 at 51, £62.50/£68.75 at 175 and £70.00/£77.50 at 200.

## Gaps in priority order

| Order | Work | Findings | Database change |
|---|---|---|---|
| Done | Lock-outs, lost pages and sign-out on a weak signal (not released) | G-01, G-17, G-18, G-19 | No |
| Done | Amount shown before an earning is approved, and whole date boxes (not released) | G-03, G-21 | No |
| Next | Every job waiting for review listed in Earnings | G-20 | One read-only function |
| 1 | Honest failed loads | G-02, G-04 | No |
| 2 | Pilot: Driver Pay guidance, desktop and phone | G-05 to G-12, G-14, G-15 | No |
| 3 | Missing labels | G-13 | No |
| 4 | Guided, Standard and Compact saved per person | | New table |
| 5 | Other screens, in the specification's order | | No |
| 6 | Publishing, Help Centre, Academy, simulations | | New tables |

## Proposed pilot

Path: agreement, job eligibility, earnings, costs, settlement review. Desktop and phone. Behind a new feature
switch that is off by default, so turning it off returns today's screens.

1. Shared help control, option explanations, disabled reasons and a before-and-after summary.
2. Text in one typed file with a fixed ID for each entry, ready to move into the database for publishing.
3. Acknowledgements for G-05 and G-06. Server rules stay as they are.
4. Proposed limits: at most 30 kB more to download on Driver Pay, nothing more on driver screens, and first open
   within 5% of the baseline.

It is ready to review when the specification's section 9 checks pass on staging for a new administrator, conditional
controls, a restricted user, the financial preview, empty states, keyboard, screen reader and both themes.

## Decisions for the owner

| Decision | Recommendation |
|---|---|
| Release the G-01, G-03, G-17, G-18 and G-19 fixes before the pilot? | Yes, together, after a check on staging |
| Where does help text live? | Field help in the app, since it says no more than the screen does. Manuals, screenshots and restricted articles in the database, under the same access rules as the screens |
| Which actions need an acknowledgement? | Start with first pay date, adjustments and approving an earning |
| Save the guidance mode across devices during the pilot? | Wait until the pilot text is agreed, as it needs a new table |

## Not checked

- A signed-in run on staging, or the real refusal shown to an admin whose pay permission was removed.
- Screens with a job, driver, client or invoice in the address, apart from the one inspection in G-01. Their code is in the inventory.
- The all-screens browser check used empty data, so controls that appear only with records were not tested.
- The G-01, G-03, G-17, G-18, G-19 and G-21 fixes on staging or a real phone.
- Photos taken just before the lock-out in G-01, and how often it has happened to real drivers.
- Real phones, screen readers and colour contrast.
- Every line of the final settlement, accounting package and statement delivery panels, and the standard job review and
  past payments panels that `main` added on 26 December.

# Dashboard and duplication audit

Reviewed against main fa3223c and the accompanying changes. This is a source review with targeted automated tests. No production records were edited.

## Findings and changes

| Area | Finding | Resolution |
| --- | --- | --- |
| Super Admin | Two addresses used the same desktop overview and different narrow layouts. Only the standalone narrow layout contained health. | Keep one guarded Command Centre entry and redirect the old overview with history replacement, preserving search, fragment and navigation state. All detail addresses stay valid. Both layouts render System Health. |
| Organisation and user creation | The Command Centre organisation action opened a list. A direct user creation shortcut was missing. Two copies of the dialog shortcut logic could diverge. | Share the one-use shortcut hook, keep Manage Users separate, and expose creation, Settings and Errors directly. |
| Jobs Monitor | The narrow Active filter omitted collected and in-transit jobs. Unassigned checks also differed for blank names. | Use the dispatch selectors for filtering and badges. The list still filters the newest 200 visible jobs. A total across all jobs may exceed this list. |
| Driver job progress | Card and detail separately mapped statuses to steps. | One display module and tests for 11 states. No workflow transitions or payment calculations changed. |

## Other routes

The inventory covered 72 paths, including redirects, development pages and the catch-all. After consolidation the inventory reports 102 route/layout entries, down from 104. These entries are not a count of separate implementations. Some screens choose their own layouts internally. Regenerate with `node scripts/guidance-inventory.mjs /tmp/axentra-inventory`.

- Admin, user management and Super Admin have different scopes. The user lists already use UserManagementPanel. The small-screen admin dashboard provides operational queues while Command Centre Admin provides user management. Keep the two actions distinct.
- Admin jobs, finance, drivers and POD review already forward old links. The job record, driver list of assigned work and dispatch views have different permissions and tasks.
- Driver Pay has separate responsive layouts using the same feature switch and usePayWorkspace. Keep shared calculations and test both layouts when changing payment actions. This review did not rerun payroll.
- Job create/edit, expense create/edit, invoice creation with or without a job, and desktop corrections reuse components with different parameters. Retain the distinct entry points.
- The static scan matched 69 distinct literal navigation paths to route patterns. The navigation integrity test checks additional links including template literals. Neither method proves that every dynamic destination loads successfully for every role.

## Remaining repeated code

The scan compared 844 non-test TypeScript and TSX files in src and supabase/functions after the changes. No two entire files matched after trimming. TypeScript function bodies of at least 250 source characters and 220 whitespace-normalised characters yielded 12 repeated groups. This heuristic misses near-matches and smaller copies and can flag intentional similarities.

| Area | Groups | Recommended treatment |
| --- | ---: | --- |
| Onboarding profiles and wizards | 5 | Share Field, ToggleRow, SectionCard and KeyVal when changing these screens. Test client and organisation actions independently before sharing the repeated callback. |
| Address and business inputs and JobForm | 3 | Test selection, clearing and focus on both pickup and delivery before sharing keyboard handling and input setters. |
| Control overview and POD review | 1 | Share the cell renderer when updating both tables. |
| Invoice receipt file extension | 1 | Add client and server parity fixtures. Browser and edge runtimes package code separately. |
| Evidence and submission channels | 1 | Preserve separate channel names, lifetimes and recovery behaviour. |
| Three storage and OCR edge functions | 1 | Keep deployment boundaries until all three integrations can be validated together. |

## Verification boundaries

Test both old and current overview links at widths below and above 1024 CSS pixels. Verify that only a Super Admin sees the health panel, creation opens once, Back does not loop, and direct links to personal, financial and organisation pages remain protected. The automated tests cover individual components, redirects, selectors and route targets. Signed-in device testing and a production rollout are separate steps.

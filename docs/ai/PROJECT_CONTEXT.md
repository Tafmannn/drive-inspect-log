# Project context

Axentra is a UK vehicle logistics business. This application runs its vehicle movements: booking, driver assignment,
collection and delivery inspections with photos and signatures, proof of delivery, expenses, driver pay, invoicing
and the customer portal.

## Who uses it

| Role | Where | Sees |
|---|---|---|
| Driver | Phone (installed web app) | Their own jobs, inspections, expenses and pay |
| Admin | Phone and desktop, `/control` | Their own organisation |
| Super admin (owner) | The same screens plus Platform | Every organisation |
| Client | `/portal` | Their own jobs, evidence and issued invoices |

## Technology

| Part | What | Version source |
|---|---|---|
| App | React 18, Vite 6, TypeScript, Tailwind 3, shadcn/Radix, React Query, React Router 7 | `package.json` |
| Offline | Hand-written service worker (`src/service-worker.ts`) and IndexedDB queues | `vite.config.ts` |
| Backend | Supabase: Postgres 17 with row-level security, Auth, Storage, Edge Functions (Deno) | `supabase/config.toml` |
| Photos | Google Cloud Storage through the `gcs-upload` and `gcs-proxy` functions | `supabase/functions` |
| Hosting | Vercel, from `main` | `vercel.json` |
| Email, vehicle and map data | Resend, DVLA, DVSA, Google Maps and Vision, all from Edge Functions | `supabase/functions/_shared` |
| Tests | Vitest, SQL scenarios, Playwright scripts, a release-validation suite | [TESTING](TESTING.md) |

## Conventions

- Roles come from `user_profiles`, never from the sign-in token's metadata. The database enforces access; the screen only hides.
- Pure logic lives in small tested modules, apart from screens and data fetching.
- Migrations are written "expand first", so the live app keeps working before and after they apply.
- Colours, spacing and motion follow `docs/visual-refinement/DESIGN_SYSTEM.md` and `.claude/design-engineering.md`.

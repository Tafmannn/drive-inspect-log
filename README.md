# Axentra

Vehicle movement management for a UK logistics business: bookings, driver assignment, collection and delivery
inspections, proof of delivery, expenses, driver pay, invoicing and a customer portal.

React, Vite and TypeScript, with Supabase, deployed by Vercel.

## Start here

| You want to | Read |
|---|---|
| Set up a computer and run the app | [docs/ai/DEVELOPMENT_SETUP.md](docs/ai/DEVELOPMENT_SETUP.md) |
| Know the rules before changing anything | [AGENTS.md](AGENTS.md) |
| Find your way around | [docs/ai/README.md](docs/ai/README.md) |
| Release, preview or roll back | [docs/deployment-control.md](docs/deployment-control.md) |
| Rebuild a lost computer | [docs/ai/RECOVERY.md](docs/ai/RECOVERY.md) |

## Quick start

Needs Node 22. Use npm only.

```bash
npm ci
```

```bash
node scripts/dev/doctor.mjs
```

```bash
node scripts/dev/check.mjs
```

`npm run dev` on its own refuses to start, because the committed `.env` names production. Use `scripts/dev/app.mjs`.

**Merging to `main` is a production release**, including database changes.

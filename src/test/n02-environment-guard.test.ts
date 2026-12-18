// Batch 00B — N-02 regression tests: mutation-capable workflows fail closed on
// production or unrecognised Supabase projects.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { checkDevServerTarget, PRODUCTION_REF, STAGING_REF } from "@/lib/supabaseTarget";

const committed = readFileSync(".env", "utf8");
const val = (k: string) => new RegExp(`${k}="([^"]+)"`).exec(committed)?.[1];
const jwt = (claims: object) =>
  "eyJhbGciOiJIUzI1NiJ9." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig";

describe("N-02 dev server target", () => {
  it("refuses the committed production .env by default", () => {
    const r = checkDevServerTarget({
      url: val("VITE_SUPABASE_URL"),
      key: val("VITE_SUPABASE_PUBLISHABLE_KEY"),
      projectId: val("VITE_SUPABASE_PROJECT_ID"),
    });
    expect(r.kind).toBe("production");
    expect(r.ok).toBe(false);
  });

  it("accepts production only with the exact acknowledgement ref", () => {
    const base = { url: val("VITE_SUPABASE_URL"), key: val("VITE_SUPABASE_PUBLISHABLE_KEY"), projectId: val("VITE_SUPABASE_PROJECT_ID") };
    expect(checkDevServerTarget({ ...base, allowProduction: "yes" }).ok).toBe(false);
    expect(checkDevServerTarget({ ...base, allowProduction: PRODUCTION_REF }).ok).toBe(true);
  });

  it("accepts a local Supabase without hosted identity", () => {
    expect(checkDevServerTarget({ url: "http://127.0.0.1:54321", key: "local-anon" }).ok).toBe(true);
  });

  it("refuses local URL mixed with production project id (half-overridden .env.local)", () => {
    const r = checkDevServerTarget({ url: "http://127.0.0.1:54321", key: "x", projectId: PRODUCTION_REF });
    expect(r.ok).toBe(false);
  });

  it("refuses staging URL with a production publishable key", () => {
    const r = checkDevServerTarget({
      url: `https://${STAGING_REF}.supabase.co`,
      key: jwt({ ref: PRODUCTION_REF, role: "anon" }),
    });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/conflicting/);
  });

  it("refuses unrecognised projects and service-role keys", () => {
    expect(checkDevServerTarget({ url: "https://abcdefghijabcdefghij.supabase.co", key: "k" }).ok).toBe(false);
    expect(checkDevServerTarget({ url: `https://${STAGING_REF}.supabase.co`, key: jwt({ ref: STAGING_REF, role: "service_role" }) }).ok).toBe(false);
  });

  it("allows fixture-only CI on a reserved never-resolvable host (retina-brand-qa)", () => {
    const r = checkDevServerTarget({ url: "http://fake-supabase.test", key: "fake-key", projectId: PRODUCTION_REF });
    expect(r).toMatchObject({ ok: true, kind: "fixture" });
    expect(checkDevServerTarget({ url: "http://fake-supabase.test", key: "sb_secret_x" }).ok).toBe(false);
    // Look-alikes are not fixtures.
    expect(checkDevServerTarget({ url: "https://fake.test.supabase.co", key: "k" }).ok).toBe(false);
    expect(checkDevServerTarget({ url: "https://example.com", key: "k" }).ok).toBe(false);
  });
});

describe("N-02 test network guard", () => {
  it("rejects fetches to hosted Supabase from unit tests", async () => {
    await expect(fetch(`https://${PRODUCTION_REF}.supabase.co/rest/v1/jobs`)).rejects.toThrow(/TEST NETWORK GUARD/);
    await expect(fetch(`https://${STAGING_REF}.supabase.co/auth/v1/user`)).rejects.toThrow(/TEST NETWORK GUARD/);
  });
});

describe("N-02 database mutation guard (scripts/env-guard/target-guard.mjs)", () => {
  const run = (env: Record<string, string>) => {
    try {
      execFileSync("node", ["scripts/env-guard/target-guard.mjs", "--mutation"], {
        env: { PATH: process.env.PATH ?? "", ...env },
        stdio: "pipe",
      });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };

  it("passes its own self-test", () => {
    expect(() => execFileSync("node", ["scripts/env-guard/target-guard.mjs", "--self-test"], { stdio: "pipe" })).not.toThrow();
  });

  it("refuses the committed .env (production) for seed/API mutations", () => {
    expect(run({ AXENTRA_GUARD_INCLUDE_APP_ENV: "1", VITE_SUPABASE_URL: val("VITE_SUPABASE_URL")!, VITE_SUPABASE_PROJECT_ID: val("VITE_SUPABASE_PROJECT_ID")! })).toBe(2);
  });

  it("refuses production DB URLs, unapproved staging and unknown hosts; allows declared loopback", () => {
    expect(run({ SUPABASE_DB_URL: `postgresql://postgres:x@db.${PRODUCTION_REF}.supabase.co:5432/postgres` })).toBe(2);
    expect(run({ STAGING_DB_URL: `postgresql://postgres:x@db.${STAGING_REF}.supabase.co:5432/postgres` })).toBe(2);
    expect(run({ DATABASE_URL: "postgresql://postgres:x@203.0.113.9:5432/postgres", AXENTRA_DISPOSABLE_DB: "YES" })).toBe(2);
    expect(run({ PGHOST: "127.0.0.1", PGPORT: "54322", AXENTRA_DISPOSABLE_DB: "YES" })).toBe(0);
  });

  it("every repository script that writes to a database calls the guard", () => {
    for (const f of [
      "scripts/free-tier/restore-production-baseline.sh",
      "scripts/free-tier/run-local-scenarios.sh",
      "scripts/free-tier/local-backup-restore-probe.sh",
      "scripts/sync-staging-migrations.sh",
      "scripts/staging/apply-phase1-staging.sh",
      "scripts/supabase-safe.sh",
    ]) {
      expect(readFileSync(f, "utf8"), f).toMatch(/target-guard\.mjs" --mutation/);
    }
    expect(readFileSync("scripts/staging/seed-staging.sql", "utf8")).toMatch(/axentra-local-disposable/);
  });

  it("every CI workflow that starts a local DB marks it disposable before guarded scripts run", () => {
    const dir = ".github/workflows";
    const flows = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    let checked = 0;
    for (const f of flows) {
      const src = readFileSync(`${dir}/${f}`, "utf8");
      const start = src.indexOf("supabase db start");
      if (start < 0) continue;
      checked++;
      const mark = src.indexOf("mark-local-disposable.sh", start);
      expect(mark, `${f} must run mark-local-disposable.sh after supabase db start`).toBeGreaterThan(start);
      for (const guarded of ["restore-production-baseline.sh", "run-local-scenarios.sh"]) {
        const use = src.indexOf(`bash scripts/free-tier/${guarded}`);
        if (use >= 0) expect(use, `${f}: ${guarded} runs before the DB is marked`).toBeGreaterThan(mark);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  });
});

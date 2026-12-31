import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appEnv, parseEnvLines } from "../../scripts/dev/app.mjs";
import { explain, lintable } from "../../scripts/dev/check.mjs";
import { atLeast, isCloudSynced, lockDrift } from "../../scripts/dev/doctor.mjs";
import { assertLoopback, LOCAL_USERS } from "../../scripts/dev/local-users.mjs";
import { checkDevServerTarget, PRODUCTION_REF } from "@/lib/supabaseTarget";

const target = (env: Record<string, string | undefined>) =>
  checkDevServerTarget({
    url: env.VITE_SUPABASE_URL,
    key: env.VITE_SUPABASE_PUBLISHABLE_KEY,
    projectId: env.VITE_SUPABASE_PROJECT_ID,
    allowProduction: env.AXENTRA_ALLOW_PRODUCTION_DEV,
  });

// A shell set up, by accident or on purpose, to reach production.
const productionShell = {
  PATH: "/bin",
  AXENTRA_ALLOW_PRODUCTION_DEV: PRODUCTION_REF,
  VITE_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`,
  VITE_SUPABASE_PROJECT_ID: PRODUCTION_REF,
  VITE_APP_ENV: "production",
};

describe("local app launcher", () => {
  it("drops every production setting inherited from the shell", () => {
    for (const env of [
      appEnv("fixture", { base: productionShell }),
      appEnv("local", { base: productionShell, stack: { API_URL: "http://127.0.0.1:54321", ANON_KEY: "local" } }),
    ]) {
      expect(JSON.stringify(env)).not.toContain(PRODUCTION_REF);
      expect(env.VITE_APP_ENV).toBeUndefined();
      expect(env.PATH).toBe("/bin");
      // Blank, so the committed .env can't put production's project id back.
      expect(env.VITE_SUPABASE_PROJECT_ID).toBe("");
      expect(target(env).ok).toBe(true);
    }
  });

  it("refuses to start when the local stack is missing or is not on this computer", () => {
    expect(() => appEnv("local", {})).toThrow(/isn't running/);
    expect(() => appEnv("local", { stack: { API_URL: `https://${PRODUCTION_REF}.supabase.co` } })).toThrow();
    expect(() => appEnv("local", { stack: { API_URL: "http://127.0.0.1.evil.test" } })).toThrow();
    expect(() => appEnv("staging")).toThrow(/local or fixture/);
  });

  it("reads the CLI's NAME=\"value\" output", () => {
    expect(parseEnvLines('A_URL="http://127.0.0.1:1"\nKEY=abc\nnoise')).toEqual({ A_URL: "http://127.0.0.1:1", KEY: "abc" });
  });
});

describe("local test users", () => {
  it("are only ever created on this computer", () => {
    expect(assertLoopback("http://127.0.0.1:54321")).toBeTruthy();
    for (const bad of [`https://${PRODUCTION_REF}.supabase.co`, "http://127.0.0.1.evil.test", "", undefined]) {
      expect(() => assertLoopback(bad)).toThrow(/REFUSED/);
    }
  });

  it("use a reserved domain that can never receive email", () => {
    expect(LOCAL_USERS.every((e: string) => e.endsWith(".test"))).toBe(true);
  });

  it("the seed refuses a database without the disposable marker", () => {
    const sql = readFileSync("scripts/dev/local-seed.sql", "utf8");
    expect(sql.indexOf("axentra-local-disposable")).toBeGreaterThan(-1);
    expect(sql.indexOf("REFUSED")).toBeLessThan(sql.indexOf("INSERT INTO"));
  });
});

describe("readiness report", () => {
  it("compares versions as numbers", () => {
    expect(atLeast("22.9.0", "22.13.0")).toBe(false);
    expect(atLeast("22.13.0", "22.13.0")).toBe(true);
    expect(atLeast("24.1", "22.13.0")).toBe(true);
  });

  it("finds packages that differ from the lockfile, ignoring platform-only ones", () => {
    const lock = { packages: { "": {}, "node_modules/a": { version: "2.0.0" }, "node_modules/b": { version: "1.0.0" }, "node_modules/mac": { version: "1.0.0", optional: true } } };
    expect(lockDrift(lock, { packages: { "node_modules/a": { version: "1.0.0" } } })).toEqual([
      "node_modules/a 1.0.0, lockfile 2.0.0",
      "node_modules/b missing",
    ]);
  });

  it("spots checkouts inside synced folders", () => {
    expect(isCloudSynced("/Users/x/Documents/app", "/Users/x")).toBe(true);
    expect(isCloudSynced("/Users/x/Library/Mobile Documents/app", "/Users/x")).toBe(true);
    expect(isCloudSynced("/Users/x/Developer/Axentra/drive-inspect-log", "/Users/x")).toBe(false);
  });
});

describe("check runner", () => {
  it("lints changed TypeScript that still exists, once each", () => {
    const exists = (p: string) => !p.endsWith("gone.ts");
    expect(lintable(["src/a.ts", "src/a.ts", "src/b.tsx", "src/gone.ts", "README.md"], exists)).toEqual(["src/a.ts", "src/b.tsx"]);
  });

  it("shows the lines that explain a failure", () => {
    expect(explain("noise\n FAIL  src/x.test.ts\nmore noise")).toBe(" FAIL  src/x.test.ts");
  });
});

describe("offer calculator", () => {
  // It once stopped working unnoticed: the app's Vite config refuses production, and it was loading that config.
  it("runs from the command line without the app's config", () => {
    const dir = mkdtempSync(join(tmpdir(), "offer-"));
    try {
      const file = join(dir, "offer.json");
      writeFileSync(file, JSON.stringify({
        offeredPrice: 150, startConfirmed: true, positioning: { minutes: 60, cost: 12 },
        loaded: { minutes: 180, fuelPolicy: "recharged" }, returnLeg: { minutes: 150, cost: 45 }, inspectionMinutes: 40,
      }));
      const out = execFileSync(process.execPath, [
        "node_modules/vite-node/vite-node.mjs", "-c", "scripts/vite-node.config.mjs", "scripts/offer-check.ts", "--", file, "--json",
      ], { encoding: "utf8" });
      expect(JSON.parse(out).result).toMatchObject({ directCosts: 57, contribution: 93 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("shared instructions", () => {
  const docs = ["AGENTS.md", "CLAUDE.md", "README.md", ...readdirSync("docs/ai").map((f) => `docs/ai/${f}`)];

  it("link only to files that exist", () => {
    const broken = docs.flatMap((doc) =>
      [...readFileSync(doc, "utf8").matchAll(/\]\((?!https?:|#)([^)#]+)/g)]
        .filter(([, link]) => !existsSync(join(dirname(doc), link)))
        .map(([, link]) => `${doc}: ${link}`));
    expect(broken).toEqual([]);
  });

  it("name only files that exist", () => {
    // Paths in backticks that start at the repository root; <name> and * are patterns, not files.
    const missing = docs.flatMap((doc) =>
      [...readFileSync(doc, "utf8").matchAll(/`(?:node |bash )?((?:docs|scripts|src|supabase|release-validation|\.claude|\.github)\/[^\s`]+)/g)]
        .map(([, path]) => path.replace(/[:,;.]+$/, ""))
        .filter((path) => !/[<>*{]/.test(path) && !path.startsWith("supabase/.temp") && !existsSync(path))
        .map((path) => `${doc}: ${path}`));
    expect(missing).toEqual([]);
  });

  it("Claude Code reads the same rules as Codex", () => {
    expect(readFileSync("CLAUDE.md", "utf8")).toMatch(/^@AGENTS\.md$/m);
  });
});

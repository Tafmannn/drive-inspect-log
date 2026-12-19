import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/vercel-ignore-unscoped-preview.sh");
const STAGING = "https://mfedxybzajdgavzmajkl.supabase.co";
const PRODUCTION = "https://lynkvfduzqdyvlzgriyh.supabase.co";

// Vercel ignored build step: exit 0 skips the build, exit 1 builds.
function run(ref: string, url?: string) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", VERCEL_GIT_COMMIT_REF: ref };
  if (url !== undefined) env.VITE_SUPABASE_URL = url;
  return spawnSync("bash", [script], { env, encoding: "utf8" }).status;
}

describe("vercel ignored build step", () => {
  it("is wired into vercel.json", () => {
    const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
    expect(config.ignoreCommand).toBe("bash scripts/vercel-ignore-unscoped-preview.sh");
  });

  it("always builds main, whatever its Supabase settings", () => {
    expect(run("main", PRODUCTION)).toBe(1);
  });

  it("builds a deploy-preview branch scoped to staging", () => {
    expect(run("deploy-preview/staging", STAGING)).toBe(1);
    expect(run("deploy-preview/driver-pay", STAGING)).toBe(1);
  });

  it("skips a deploy-preview branch that would use production or nothing", () => {
    expect(run("deploy-preview/new-thing", PRODUCTION)).toBe(0);
    expect(run("deploy-preview/new-thing")).toBe(0);
    expect(run("deploy-preview/new-thing", "")).toBe(0);
  });

  it("leaves other branches to deploymentEnabled", () => {
    expect(run("claude/some-work", PRODUCTION)).toBe(1);
  });
});

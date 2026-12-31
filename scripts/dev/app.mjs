#!/usr/bin/env node
// Runs the Axentra app on this computer without touching staging or production.
//
//   node scripts/dev/app.mjs local              against scripts/dev/local-stack.sh (real sign-in)
//   node scripts/dev/app.mjs fixture            against a host that doesn't exist, sign-in off
//   node scripts/dev/app.mjs fixture --auth     the same with sign-in on
//   … --port 8081                               another port (default 8080)
//
// Stop it with Ctrl-C. "fixture" is for the Playwright scripts in
// scripts/mobile-viewport, which answer every request with made-up data.
//
// The committed .env names production. Values set here win over .env, and
// vite.config.ts still refuses to start if the target is wrong.
import { execFileSync, spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The variables for a mode. Pure, so src/test/dev-tooling.test.ts can check it. */
export function appEnv(mode, { auth = false, stack = {}, base = {} } = {}) {
  const env = { ...base };
  // Never inherit a production acknowledgement or another target from the shell.
  delete env.AXENTRA_ALLOW_PRODUCTION_DEV;
  for (const k of Object.keys(env)) if (k.startsWith("VITE_")) delete env[k];
  // Blank, not absent: .env holds production's project id and would fill the gap.
  env.VITE_SUPABASE_PROJECT_ID = "";
  if (mode === "fixture") {
    env.VITE_SUPABASE_URL = "http://fake-supabase.test";
    env.VITE_SUPABASE_PUBLISHABLE_KEY = "fake-key";
    env.VITE_ENABLE_AUTH = auth ? "true" : "false";
    return env;
  }
  if (mode === "local") {
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(stack.API_URL ?? "")) {
      throw new Error("The local stack isn't running. Start it with: scripts/dev/local-stack.sh start");
    }
    env.VITE_SUPABASE_URL = stack.API_URL;
    env.VITE_SUPABASE_PUBLISHABLE_KEY = stack.PUBLISHABLE_KEY || stack.ANON_KEY;
    env.VITE_ENABLE_AUTH = "true";
    return env;
  }
  throw new Error("Choose a mode: local or fixture");
}

export function parseEnvLines(text) {
  return Object.fromEntries(
    [...text.matchAll(/^([A-Z0-9_]+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]),
  );
}

function stackStatus() {
  try {
    const out = execFileSync(
      process.env.AXENTRA_SUPABASE_BIN || "supabase",
      ["status", "--workdir", join(ROOT, "supabase/.temp/axentra-local"), "-o", "env"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return parseEnvLines(out);
  } catch {
    return {};
  }
}

function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const i = rest.indexOf("--port");
  const port = i >= 0 ? String(Number(rest[i + 1]) || 8080) : "8080";
  let env;
  try {
    env = appEnv(mode, { auth: rest.includes("--auth"), stack: mode === "local" ? stackStatus() : {}, base: process.env });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  // 127.0.0.1 rather than the config's "::", so other devices can't open it.
  const vite = spawn(
    process.execPath,
    [join(ROOT, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"],
    { cwd: ROOT, env, stdio: "inherit" },
  );
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => vite.kill(s));
  vite.on("exit", (code) => process.exit(code ?? 0));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

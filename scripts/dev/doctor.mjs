#!/usr/bin/env node
// Is this computer ready to develop Axentra? READ ONLY: it installs nothing,
// changes nothing, contacts nothing, and never prints a secret's value.
//
//   node scripts/dev/doctor.mjs          report, plus the commands that would fix each gap
//   node scripts/dev/doctor.mjs --json   the same, for a script or an assistant
//
// Exit code: 0 ready, 1 something required is missing or wrong.
// Uses only Node built-ins, so it runs before `npm ci`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statfsSync } from "node:fs";
import { arch, freemem, homedir, platform, release, totalmem } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REPO = /github\.com[/:]Tafmannn\/drive-inspect-log(\.git)?$/i;
const MAC = platform() === "darwin";
const HOME = homedir();

function run(cmd, args = [], opts = {}) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"], cwd: ROOT, ...opts }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || "").trim(), missing: e.code === "ENOENT" };
  }
}

/** a >= b for dotted versions. */
export function atLeast(a, b) {
  const x = String(a).split(".").map(Number);
  const y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
}

/** Installed top-level packages that differ from package-lock.json. */
export function lockDrift(lock, installed) {
  const out = [];
  for (const [path, want] of Object.entries(lock.packages ?? {})) {
    if (!path || want.optional || want.link) continue;
    const have = installed.packages?.[path];
    if (!have) out.push(`${path} missing`);
    else if (have.version !== want.version) out.push(`${path} ${have.version}, lockfile ${want.version}`);
  }
  return out;
}

/** Folders that iCloud, Drive, Dropbox or OneDrive sync, which corrupts Git and node_modules. */
export function isCloudSynced(path, home) {
  return /Mobile Documents|CloudStorage|Dropbox|OneDrive|Google Drive/i.test(path)
    || path.startsWith(join(home, "Documents")) || path.startsWith(join(home, "Desktop"));
}

/** Variables that move Claude Code or Codex from the subscription to pay-per-use billing. */
export const BILLING_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "OPENAI_API_KEY", "CODEX_API_KEY"];

// Places macOS tools live when the shell's PATH doesn't include them.
function offPath(bin) {
  const nvm = join(HOME, ".nvm/versions/node");
  const dirs = [
    "/opt/homebrew/bin", "/usr/local/bin", join(HOME, ".local/bin"), join(HOME, ".volta/bin"), join(HOME, ".npm-global/bin"),
    "/opt/homebrew/opt/libpq/bin", "/usr/local/opt/libpq/bin",
    "/Applications/Docker.app/Contents/Resources/bin", "/Applications/Visual Studio Code.app/Contents/Resources/app/bin",
    ...(existsSync(nvm) ? readdirSync(nvm).map((v) => join(nvm, v, "bin")) : []),
  ];
  return dirs.map((d) => join(d, bin)).find((p) => existsSync(p) && !(process.env.PATH || "").split(delimiter).includes(dirname(p)));
}

const results = [];
const add = (area, name, status, detail, fix) => results.push({ area, name, status, detail, ...(fix ? { fix } : {}) });

function tool(name, bin, { args = ["--version"], min, level = "required", fix, check } = {}) {
  const r = run(bin, args);
  if (!r.ok && r.missing) {
    const found = offPath(bin);
    if (found) return add("tools", name, "NOT ON PATH", found, `Add ${dirname(found)} to PATH in ~/.zshrc`);
    return add("tools", name, level === "required" ? "MISSING" : `MISSING (${level})`, "", fix);
  }
  const version = (r.out.match(/\d+\.\d+(\.\d+)?/) || [])[0] || "unknown";
  if (min && version !== "unknown" && !atLeast(version, min)) return add("tools", name, "TOO OLD", `${version}, needs ${min} or newer`, fix);
  const problem = check?.();
  if (problem) return add("tools", name, "MISCONFIGURED", `${version}: ${problem.detail}`, problem.fix);
  return add("tools", name, "OK", version);
}

function machine() {
  const os = MAC ? `macOS ${run("sw_vers", ["-productVersion"]).out}` : `${platform()} ${release()}`;
  const gb = (n) => `${Math.round(n / 1024 ** 3)} GB`;
  const fs = statfsSync(ROOT);
  const free = fs.bavail * fs.bsize;
  add("machine", "Computer", "OK", `${os}, ${arch()}, ${gb(totalmem())} memory (${gb(freemem())} free), shell ${process.env.SHELL || "unknown"}`);
  add("machine", "Disk", free > 25 * 1024 ** 3 ? "OK" : "LOW", `${gb(free)} free (the local backend's images need about 7 GB)`);
}

function tools() {
  if (MAC) {
    const clt = run("xcode-select", ["-p"]);
    add("tools", "Apple Command Line Tools", clt.ok ? "OK" : "MISSING", clt.out, "xcode-select --install");
    tool("Homebrew", "brew", { level: "recommended", fix: "See https://brew.sh" });
  }
  tool("Git", "git", { min: "2.30", fix: "xcode-select --install" });
  // .nvmrc and CI use Node 22; the lockfile's packages need 22.13 or newer.
  tool("Node.js", "node", {
    min: "22.13.0",
    fix: "brew install node@22   (or: nvm install)",
    check: () => (process.versions.node.startsWith("22.") ? null : { detail: "CI uses Node 22", fix: "nvm use   (or put node@22 first on PATH)" }),
  });
  tool("npm", "npm", { min: "10.0.0", fix: "Comes with Node.js" });
  tool("GitHub CLI", "gh", { level: "recommended", fix: "brew install gh, then: gh auth login" });
  tool("Docker", "docker", {
    level: "for the local backend",
    fix: "Install Docker Desktop (or OrbStack / Colima), then start it",
    check: () => (run("docker", ["info"]).ok ? null : { detail: "installed but not running", fix: "Start Docker" }),
  });
  tool("psql", "psql", { min: "16.0", level: "for the local backend", fix: "brew install libpq" });
  tool("Supabase CLI", process.env.AXENTRA_SUPABASE_BIN || "supabase", { level: "for the local backend", fix: "brew install supabase/tap/supabase" });
  tool("Playwright", "playwright", { level: "for browser checks", fix: "npm install -g playwright && playwright install chromium" });
  tool("Claude Code", "claude", { level: "assistant", fix: "See https://code.claude.com/docs" });
  tool("OpenAI Codex CLI", "codex", { level: "assistant", fix: "See https://developers.openai.com/codex" });
  tool("Visual Studio Code", "code", { level: "optional", fix: "In VS Code: Shell Command: Install 'code' command in PATH" });
  for (const n of ["pnpm", "Yarn", "Bun"]) add("tools", n, "NOT REQUIRED", "npm and package-lock.json are what CI and Vercel use");
  add("tools", "Vercel CLI", "NOT REQUIRED", "deployments come from Git; see AGENTS.md");
}

function repository() {
  const git = (...a) => run("git", a).out;
  const url = git("remote", "get-url", "origin").replace(/\/\/[^@/]*@/, "//");
  add("repository", "Remote", REPO.test(url) ? "OK" : "WRONG REPOSITORY", url || "no origin");
  add("repository", "Location", isCloudSynced(ROOT, HOME) ? "CLOUD SYNCED" : "OK", ROOT,
    isCloudSynced(ROOT, HOME) ? "Keep the checkout in ~/Developer/Axentra; move it only once all work is committed" : undefined);
  const branch = git("branch", "--show-current") || "(detached)";
  add("repository", "Branch", branch === "main" ? "ON MAIN" : "OK", `${branch} at ${git("rev-parse", "--short", "HEAD")}`,
    branch === "main" ? "git switch -c claude/<task>" : undefined);
  const count = (s) => s.split("\n").filter(Boolean).length;
  add("repository", "Unsaved work", "INFO", `${count(git("status", "--porcelain"))} changed files, ${count(git("stash", "list"))} stashes, ${count(git("worktree", "list"))} worktree(s)`);
  const behind = run("git", ["rev-list", "--count", "HEAD..origin/main"]);
  if (behind.ok) add("repository", "Behind main", behind.out === "0" ? "OK" : "INFO", `${behind.out} commits, as of the last git fetch`);
}

function dependencies() {
  const marker = join(ROOT, "node_modules/.package-lock.json");
  if (!existsSync(marker)) return add("dependencies", "node_modules", "MISSING", "", "npm ci");
  const drift = lockDrift(JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")), JSON.parse(readFileSync(marker, "utf8")));
  return add("dependencies", "node_modules", drift.length ? "OUT OF DATE" : "OK",
    drift.length ? `${drift.length} packages differ, e.g. ${drift[0]}` : "matches package-lock.json", drift.length ? "npm ci" : undefined);
}

function environment() {
  const billing = BILLING_VARS.filter((k) => process.env[k]);
  add("environment", "AI billing", billing.length ? "CHECK" : "OK",
    billing.length ? `set in this shell: ${billing.join(", ")} (values not shown). These can bill per use instead of your subscription.` : "no API-billing variables in this shell",
    billing.length ? "Remove them from ~/.zshrc if you didn't mean to set them, then run /status in Claude Code" : undefined);
  if (process.env.AXENTRA_ALLOW_PRODUCTION_DEV) {
    add("environment", "Production override", "UNSAFE", "AXENTRA_ALLOW_PRODUCTION_DEV is set, so the dev server may use production", "unset AXENTRA_ALLOW_PRODUCTION_DEV");
  }
  const linked = join(ROOT, "supabase/.temp/project-ref");
  add("environment", "Supabase CLI link", existsSync(linked) ? "LINKED" : "OK",
    existsSync(linked) ? "this checkout is linked to a hosted project" : "not linked to any hosted project", existsSync(linked) ? "supabase unlink" : undefined);
  const extra = readdirSync(ROOT).filter((f) => /^\.env\./.test(f) && f !== ".env.example");
  add("environment", "Local env files", "INFO", extra.length ? `${extra.join(", ")} (git-ignored; these override .env)` : "none; .env alone names production, so start the app with scripts/dev/app.mjs");
}

const BAD = new Set(["MISSING", "TOO OLD", "WRONG REPOSITORY", "OUT OF DATE", "UNSAFE", "NOT ON PATH"]);

function main() {
  [machine, tools, repository, dependencies, environment].forEach((f) => f());
  const failed = results.filter((r) => BAD.has(r.status));
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ ready: failed.length === 0, results }, null, 2));
  } else {
    let area = "";
    for (const r of results) {
      if (r.area !== area) console.log(`\n${(area = r.area).toUpperCase()}`);
      console.log(`  ${r.status.padEnd(16)} ${r.name}${r.detail ? `: ${r.detail}` : ""}${r.fix && r.status !== "OK" ? `\n${" ".repeat(19)}fix: ${r.fix}` : ""}`);
    }
    console.log(failed.length ? `\nNOT READY: ${failed.map((r) => r.name).join(", ")}` : "\nREADY");
  }
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

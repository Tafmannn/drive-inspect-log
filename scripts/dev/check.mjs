#!/usr/bin/env node
// Runs the project's own checks side by side and prints one line for each.
//
//   node scripts/dev/check.mjs           everything a pull request needs: types, all tests, build, lint
//   node scripts/dev/check.mjs --quick   while working: types, tests affected by your changes, lint
//
// Same commands as package.json; nothing is skipped or retried. Full output is
// kept in logs/dev-check/ (git-ignored). Exit code: 0 all passed, 1 otherwise.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LOGS = join(ROOT, "logs/dev-check");
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);

/** Files changed against main, committed or not, that ESLint covers. */
export function lintable(files, exists = existsSync) {
  return [...new Set(files)].filter((f) => /\.(ts|tsx)$/.test(f) && exists(join(ROOT, f)));
}

/** The tail that explains a failure, without the noise. */
export function explain(log) {
  const lines = log.replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter((l) => l.trim());
  const useful = lines.filter((l) => /FAIL|AssertionError|error TS|✘|Error:|\d+:\d+\s+error/.test(l));
  return (useful.length ? useful : lines).slice(0, 12).join("\n");
}

function job(name, bin, args) {
  const file = join(LOGS, `${name}.log`);
  const fd = openSync(file, "w");
  const started = Date.now();
  return new Promise((done) => {
    const p = spawn(process.execPath, [join(ROOT, "node_modules", bin), ...args], { cwd: ROOT, stdio: ["ignore", fd, fd] });
    p.on("close", (code) => {
      closeSync(fd);
      const secs = Math.round((Date.now() - started) / 1000);
      const log = readFileSync(file, "utf8");
      const count = (log.replace(/\u001b\[[0-9;]*m/g, "").match(/^\s+Tests\s+(.*)$/m) || [])[1];
      console.log(`${code === 0 ? "PASS" : "FAIL"}  ${name.padEnd(10)} ${String(secs).padStart(4)}s${count ? `  ${count.trim()}` : ""}`);
      if (code !== 0) console.log(`${explain(log)}\n      full log: ${file}`);
      done(code === 0);
    });
  });
}

async function main() {
  if (!existsSync(join(ROOT, "node_modules/vitest"))) {
    console.error("Dependencies are missing. Run: npm ci");
    process.exit(1);
  }
  mkdirSync(LOGS, { recursive: true });
  const quick = process.argv.includes("--quick");
  let base = "HEAD";
  try {
    [base] = git("merge-base", "HEAD", "origin/main");
  } catch {
    console.log("NOTE  origin/main not found; comparing with the last commit only");
  }
  const changed = lintable([...git("diff", "--name-only", base), ...git("ls-files", "--others", "--exclude-standard")]);
  const jobs = [["types", "typescript/bin/tsc", ["-b", "--noEmit"]]];
  if (changed.length) jobs.push(["lint", "eslint/bin/eslint.js", changed]);
  else console.log("SKIP  lint         no changed TypeScript files");
  // Vitest already spreads test files over the cores; leave one for the rest.
  const workers = `--maxWorkers=${Math.max(1, availableParallelism() - 1)}`;
  if (quick) {
    jobs.push(["tests", "vitest/vitest.mjs", ["run", "--changed", base, "--passWithNoTests", workers]]);
  } else {
    jobs.push(["tests", "vitest/vitest.mjs", ["run", workers]]);
    jobs.push(["build", "vite/bin/vite.js", ["build"]]);
  }
  const ok = await Promise.all(jobs.map((j) => job(...j)));
  process.exit(ok.every(Boolean) ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

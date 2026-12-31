#!/usr/bin/env node
// Prints a handover for the current branch, with the facts filled in from Git.
// Read only. Fill in the blanks, then replace the "Current" section of
// docs/ai/HANDOVER.md, or paste it to the next assistant.
//
//   node scripts/dev/handover.mjs "Short task name"
import { execFileSync } from "node:child_process";

const git = (...a) => {
  try {
    return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const base = git("merge-base", "HEAD", "origin/main");
const files = base ? git("diff", "--name-status", base, "HEAD") : "";
const dirty = git("status", "--short");
const upstream = git("rev-parse", "--abbrev-ref", "@{upstream}");
const unpushed = upstream ? git("rev-list", "--count", "@{upstream}..HEAD") : "";

console.log(`TASK: ${process.argv[2] || ""}
OWNER:
STATUS:
BRANCH: ${git("branch", "--show-current") || "(detached)"}
BASE COMMIT: ${base.slice(0, 8) || "unknown (run git fetch origin main)"}
LATEST COMMIT: ${git("log", "-1", "--format=%h %s")}
PUSHED: ${upstream ? (unpushed === "0" ? "yes" : `no, ${unpushed} local commit(s)`) : "no upstream branch"}

OBJECTIVE:

COMPLETED:
${base ? git("log", "--reverse", "--format=- %s", `${base}..HEAD`) : ""}

FILES CHANGED:
${files || "none committed"}
${dirty ? `\nNOT COMMITTED:\n${dirty}\n` : ""}
TESTS EXECUTED:

TEST RESULTS:

KNOWN LIMITATIONS:

OUTSTANDING WORK:

DEPLOYMENT STATUS:

NEXT ACTION:`);

import { join } from "node:path";
import { pass, fail, notExecuted } from "../lib/types.mjs";
import { run, which } from "../lib/exec.mjs";
import { liveEnv, missingLiveReason } from "../lib/env.mjs";

// Suite 13 — Cross-tenant isolation runtime proof (LIVE).
// Executes sql/org-isolation.sql against the staging DB and parses
// <check>|<PASS|FAIL>|<detail> tuples. Needs a seeded staging clone (real
// orgs/drivers/jobs). Driver identity is auto-selected unless STAGING_DRIVER_SUB
// / STAGING_ORG_A are provided. Gated to NOT_EXECUTED without a live DB/psql.
export default {
  id: "13",
  name: "Cross-tenant isolation — runtime proof (live DB)",
  critical: true,
  requiresLiveEnv: true,
  async run({ root }) {
    const env = liveEnv();
    const reason = missingLiveReason({ db: true });
    if (reason) return { checks: [notExecuted("Org isolation checks", reason)], note: reason };
    if (!which("psql"))
      return {
        checks: [notExecuted("Org isolation checks", "psql not installed in this environment")],
        note: "psql unavailable",
      };

    const sqlFile = join(root, "release-validation", "sql", "org-isolation.sql");
    const args = [
      env.dbUrl,
      "-At",
      "-F|",
      "-v",
      `driver_sub=${process.env.STAGING_DRIVER_SUB || ""}`,
      "-v",
      `org_a=${process.env.STAGING_ORG_A || ""}`,
      "-f",
      sqlFile,
    ];
    const r = run("psql", args, { timeoutMs: 120_000 });
    if (!r.ok)
      return { checks: [fail("psql execution", (r.stderr || r.error || "").slice(0, 800))] };

    return { checks: parseIsolationChecks(r.stdout) };
  },
};

export function parseIsolationChecks(stdout) {
  const expected = ["driver_rls_context", "driver_sees_only_own_org", "driver_no_cross_org_receipts"];
  const rows = stdout.split("\n").map(line => line.split("|"));
  return expected.map(name => {
    const matches = rows.filter(row => row[0] === name);
    if (!matches.length) return notExecuted(name, "No result returned by staging");
    if (matches.length !== 1) return fail(name, "Ambiguous staging results");
    const [, status, detail] = matches[0];
    if (status === "PASS") return pass(name, detail);
    if (status === "NOT_EXECUTED") return notExecuted(name, detail || "Fixture missing");
    return fail(name, detail || "Invalid or failed staging result");
  });
}

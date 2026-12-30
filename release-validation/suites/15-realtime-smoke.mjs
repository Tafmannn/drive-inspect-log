import { resolve } from "node:path";
import { run } from "../lib/exec.mjs";
import { pass, fail, notExecuted } from "../lib/types.mjs";
import { liveEnv, missingLiveReason } from "../lib/env.mjs";

// The socket smoke runs on ordinary validation. The explicit live integration
// uses the real admin hooks and a reversible dismissal on staging SAMPLE-1.
export default {
  id: "15",
  name: "Realtime reachability (live)",
  critical: false,
  requiresLiveEnv: true,
  async run({ root = process.cwd() } = {}) {
    const env = liveEnv();
    const reason = missingLiveReason({ http: true, anonKey: true });
    if (reason) return { checks: [notExecuted("Realtime endpoint reachable", reason)], note: reason };

    if (env.supabaseUrl.replace(/\/+$/, "") !== "https://mfedxybzajdgavzmajkl.supabase.co") {
      return { checks: [fail("Realtime target", "Expected Axentra staging")] };
    }
    const checks = [];
    const wsBase = env.supabaseUrl.replace(/^http/, "ws").replace(/\/+$/, "");
    const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(env.anonKey)}&vsn=1.0.0`;

    if (typeof WebSocket === "undefined") {
      return {
        checks: [
          notExecuted(
            "Realtime endpoint reachable",
            "global WebSocket not available in this Node runtime — run on Node 22+ or provide a ws polyfill",
          ),
        ],
        note: "no WebSocket global",
      };
    }

    const result = await new Promise((resolve) => {
      let settled = false;
      const done = (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      let sock;
      try {
        sock = new WebSocket(wsUrl);
      } catch (e) {
        return done({ ok: false, detail: String(e?.message || e) });
      }
      const t = setTimeout(() => {
        try {
          sock.close();
        } catch {}
        done({ ok: false, detail: "timed out waiting for websocket open (8s)" });
      }, 8000);
      sock.onopen = () => {
        clearTimeout(t);
        try {
          sock.close();
        } catch {}
        done({ ok: true, detail: "websocket upgrade accepted" });
      };
      sock.onerror = (e) => {
        clearTimeout(t);
        done({ ok: false, detail: `websocket error: ${e?.message || "connection failed"}` });
      };
    });

    checks.push(
      result.ok
        ? pass("Realtime endpoint reachable", result.detail)
        : fail("Realtime endpoint reachable", result.detail),
    );
    const name = "End-to-end attention_acknowledgements delivery";
    if (!result.ok || process.env.STAGING_VERIFY_ACK !== "1" || !process.env.STAGING_ADMIN_PASSWORD) {
      checks.push(notExecuted(name, "Requires a working socket and opt-in staging admin verification"));
    } else {
      const probe = run(process.execPath, [
        resolve(root, "node_modules/vitest/vitest.mjs"), "run",
        "--config", "release-validation/live/vitest.config.mjs", "--reporter=json",
      ], { cwd: root, timeoutMs: 155000 });
      // Keep auth/session output out of CI logs and uploaded reports.
      checks.push(probe.ok && verifiedAckResult(probe.stdout)
        ? pass(name, "Live admin count decreased and recovered on undo")
        : fail(name, "Live admin acknowledgement or cleanup was not confirmed"));
    }
    return { checks };
  },
};

export function verifiedAckResult(stdout) {
  try {
    const report = JSON.parse(stdout);
    const tests = report.testResults.flatMap(file => file.assertionResults);
    return report.success === true && tests.length === 1 && tests[0].status === "passed"
      && tests[0].title === "updates the live admin count on dismissal and undo without a reload";
  } catch {
    return false;
  }
}

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pass, fail, warn } from "../lib/types.mjs";

// Suite 06 — Edge-function authorization (STATIC).
// Every deployed function must enforce caller identity in-code, because the
// platform's verify_jwt is configured off for these. We detect the hardened
// path (authenticateCaller from _shared/auth.ts) or, at minimum, an explicit
// supabase.auth.getUser()/getClaims() check. A privileged function with NO
// auth marker is a release blocker.
//
// PRIVILEGED = mutates org data or brokers cross-tenant storage. These MUST
// authenticate. The remaining functions are external-data proxies (postcode,
// maps, vehicle/business lookup) — auth is reported but not required.
const PRIVILEGED = new Set([
  "assign-driver",
  "get-org-users",
  "user-lifecycle",
  "gcs-upload",
  "gcs-proxy",
  "resolve-signature-url",
  "vision-ocr",
  "movex-intake",
]);

// Deliberately public endpoints: allowed without caller auth ONLY if they are
// rate-limited in-code. Adding a name here is a security decision.
const PUBLIC_RATE_LIMITED = new Set([
  "request-password-reset", // forgot-password; enumeration-safe, 5/min/IP
]);

// Called by a script, not a signed-in person. It must refuse a request without a
// key, and find the organisation only by the hash of that key.
const KEYED = new Set(["movex-intake"]);

/** Classify one function's source. Exported for tests. */
export function classify(fn, src) {
  if (/authenticateCaller\s*\(/.test(src)) return { kind: "hardened", note: "uses authenticateCaller() (user_profiles authz)" };
  // Shared staff gate (_shared/staffAuth.ts: getClaims + user_profiles role/status).
  // Must be awaited and its denial returned, not merely imported.
  if (/const\s+(\w+)\s*=\s*await\s+checkStaff\s*\(\s*req\s*\)/.test(src)) {
    const v = src.match(/const\s+(\w+)\s*=\s*await\s+checkStaff\s*\(\s*req\s*\)/)[1];
    if (new RegExp(`if\\s*\\(\\s*${v}\\s*\\)`).test(src)) return { kind: "staff", note: "staff-only via checkStaff() (user_profiles role/status)" };
  }
  if (/auth\.getUser\s*\(|getClaims\s*\(/.test(src)) return { kind: "explicit", note: "explicit auth.getUser()/getClaims() check present" };
  // Retired stub: answers 410 and reaches nothing (no fetch, no Supabase client, no env).
  if (/status:\s*410/.test(src) && !/fetch\s*\(|createClient|Deno\.env/.test(src)) return { kind: "retired", note: "retired stub (HTTP 410, no data access)" };
  if (PUBLIC_RATE_LIMITED.has(fn) && /createIpRateLimiter\s*\(/.test(src) && /rateLimiter\.check\s*\(/.test(src)) {
    return { kind: "public", note: "intentionally public, rate-limited in-code" };
  }
  if (KEYED.has(fn) && /if\s*\(!KEY\.test\(key\)\)\s*return reply\(\{ error: "UNAUTHENTICATED" \}, 401\)/.test(src) &&
      /\.eq\("intake_key_hash", await sha256\(key\)\)/.test(src) && /if\s*\(!settings\)\s*return reply\(\{ error: "UNAUTHENTICATED" \}, 401\)/.test(src)) {
    return { kind: "keyed", note: "organisation intake key, checked by hash in-code" };
  }
  return { kind: "none", note: "" };
}

export default {
  id: "06",
  name: "Edge-function authorization (static)",
  critical: true,
  requiresLiveEnv: false,
  async run({ root }) {
    const base = join(root, "supabase", "functions");
    const checks = [];

    const fns = readdirSync(base).filter(
      (f) => f !== "_shared" && statSync(join(base, f)).isDirectory(),
    );

    for (const fn of fns.sort()) {
      const idx = join(base, fn, "index.ts");
      if (!existsSync(idx)) {
        checks.push(warn(fn, "no index.ts found"));
        continue;
      }
      const src = readFileSync(idx, "utf8");
      const c = classify(fn, src);
      const privileged = PRIVILEGED.has(fn);

      if (c.kind === "none") {
        checks.push(
          privileged
            ? fail(fn, "PRIVILEGED function with no in-code auth check")
            : warn(fn, "external-data proxy with no auth check (verify intentional)"),
        );
      } else if (privileged && (c.kind === "retired" || c.kind === "public")) {
        checks.push(fail(fn, `PRIVILEGED function must authenticate (${c.note})`));
      } else {
        checks.push(pass(fn, c.note));
      }
    }

    return { checks };
  },
};

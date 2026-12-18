import { pass, fail, notExecuted } from "../lib/types.mjs";
import { liveEnv } from "../lib/env.mjs";

// Live staging storage authorization. Prefer a fresh fixture session over a
// manually supplied short-lived JWT; never send a credential to another host.
const STAGING_URL = "https://mfedxybzajdgavzmajkl.supabase.co";
const FIXTURE_DRIVER_ID = "5f000000-0000-4000-8000-0000000000a2";
const FIXTURE_FOREIGN_JOB = "5f000000-0000-4000-8000-0000000b0001";

async function fixtureToken(base, anonKey, password) {
  const response = await fetch(base + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "zz-a-driver@axentra-staging.test", password }),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("Fixture sign-in returned HTTP " + response.status);
  const data = await response.json();
  if (data.user?.id !== FIXTURE_DRIVER_ID || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Fixture sign-in returned an unexpected identity");
  }
  return data.access_token;
}

export default {
  id: "14",
  name: "Storage IDOR path->org (live HTTP)",
  critical: true,
  requiresLiveEnv: true,
  async run() {
    const env = liveEnv();
    const base = env.supabaseUrl.replace(/\/+$/, "");
    if (env.pointsAtProd || (base && base !== STAGING_URL)) {
      return { checks: [fail("Staging target guard", "Refused non-staging endpoint")] };
    }

    const password = process.env.STAGING_FIXTURE_PASSWORD || "";
    let driverJwt = process.env.STAGING_DRIVER_A_JWT || "";
    const crossPath = process.env.STAGING_CROSS_ORG_PATH || (password ? "jobs/" + FIXTURE_FOREIGN_JOB + "/pickup/odometer/x.jpg" : "");
    const foreignJob = crossPath.match(/(?:^|\/)jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i)?.[1];
    // The resolver accepts signature paths, not an odometer/photo path.
    const signaturePath = foreignJob ? "jobs/" + foreignJob + "/signatures/pickup/driver.png" : "";

    const missing = [];
    if (!env.hasHttp) missing.push("STAGING_SUPABASE_URL");
    if (!env.anonKey) missing.push("STAGING_ANON_KEY");
    if (!password && !driverJwt) missing.push("STAGING_FIXTURE_PASSWORD or a fresh STAGING_DRIVER_A_JWT");
    if (!crossPath || !signaturePath) missing.push("STAGING_CROSS_ORG_PATH with a foreign fixture job UUID");
    if (missing.length) {
      const reason = "REQUIRES LIVE ENVIRONMENT — not provided: " + missing.join(", ");
      return { checks: [notExecuted("Cross-org storage read blocked", reason)], note: reason };
    }

    const checks = [];
    if (password) {
      try {
        driverJwt = await fixtureToken(base, env.anonKey, password);
        checks.push(pass("Fixture driver sign-in", "Fresh token for expected staging identity"));
      } catch {
        // Never print an auth response, token, password or request body.
        return { checks: [fail("Fixture driver sign-in", "Could not authenticate the expected staging driver")] };
      }
    }
    const headers = { apikey: env.anonKey, Authorization: "Bearer " + driverJwt };
    try {
      const res = await fetch(base + "/functions/v1/gcs-proxy?path=" + encodeURIComponent(crossPath), {
        headers, signal: AbortSignal.timeout(15000), redirect: "error",
      });
      checks.push(res.status === 403 ? pass("gcs-proxy cross-org = 403", "status 403") : fail("gcs-proxy cross-org = 403", "expected 403, got " + res.status));
    } catch {
      checks.push(fail("gcs-proxy cross-org = 403", "Request failed"));
    }
    try {
      const res = await fetch(base + "/functions/v1/resolve-signature-url", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ rawUrl: signaturePath }), signal: AbortSignal.timeout(15000), redirect: "error",
      });
      checks.push(res.status === 403 ? pass("resolve-signature-url cross-org = 403", "status 403") : fail("resolve-signature-url cross-org = 403", "expected 403, got " + res.status));
    } catch {
      checks.push(fail("resolve-signature-url cross-org = 403", "Request failed"));
    }
    return { checks };
  },
};

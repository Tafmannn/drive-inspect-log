// Fail-closed check of which Supabase project a build/runtime talks to.
// Pure (no Vite/Deno globals) so vite.config.ts, the browser client and tests
// share one rule set. See src/test/supabase-target.test.ts.
export const PRODUCTION_REF = "lynkvfduzqdyvlzgriyh";
export const STAGING_REF = "mfedxybzajdgavzmajkl";

export type TargetInput = {
  url?: string | null;
  key?: string | null;
  /** VITE_APP_ENV: "staging" | "production" | undefined */
  appEnv?: string | null;
  /** VERCEL_GIT_COMMIT_REF at build time (undefined in the browser) */
  gitBranch?: string | null;
  /** VERCEL_ENV provided by the build platform */
  deploymentEnv?: string | null;
};

function b64urlJson(part: string): Record<string, unknown> | null {
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64 + "===".slice((b64.length + 3) % 4);
    const txt = typeof atob === "function" ? atob(pad) : Buffer.from(pad, "base64").toString("utf8");
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

export function projectRefFromUrl(url?: string | null): string | null {
  try {
    const parsed = new URL(String(url ?? ""));
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(host);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export function checkSupabaseTarget(input: TargetInput): { ok: boolean; ref: string | null; errors: string[] } {
  const errors: string[] = [];
  const ref = projectRefFromUrl(input.url);
  const key = String(input.key ?? "");
  const appEnv = String(input.appEnv ?? "").trim().toLowerCase();
  const branch = String(input.gitBranch ?? "");
  const deploymentEnv = String(input.deploymentEnv ?? "").toLowerCase();
  if (deploymentEnv === "preview" && (appEnv !== "staging" || ref !== STAGING_REF)) {
    errors.push("Every Vercel preview must explicitly target staging; production fallback is forbidden");
  }
  if (deploymentEnv === "production" && ref !== PRODUCTION_REF) {
    errors.push("Vercel production must target the production project");
  }

  // Local dev/tests may use a local Supabase; a declared environment may not.
  if (!ref && appEnv) errors.push("VITE_SUPABASE_URL is not a https://<ref>.supabase.co URL");
  if (!key) errors.push("VITE_SUPABASE_PUBLISHABLE_KEY is missing");
  if (key.startsWith("sb_secret_")) errors.push("a secret key must never be bundled into the browser");
  if (key.split(".").length === 3) {
    const claims = b64urlJson(key.split(".")[1]);
    if (claims?.role === "service_role") errors.push("a service_role key must never be bundled into the browser");
    if (claims?.ref && ref && claims.ref !== ref) errors.push(`publishable key belongs to project ${claims.ref}, URL to ${ref}`);
  }
  if (/^(staging|deploy-preview\/staging)(\/|$)/.test(branch) && appEnv !== "staging") {
    errors.push(`branch ${branch} must build with VITE_APP_ENV=staging`);
  }
  if (appEnv === "staging" && ref !== STAGING_REF) {
    errors.push(`VITE_APP_ENV=staging requires the staging project (${STAGING_REF}), got ${ref ?? "none"}`);
  }
  if (appEnv === "production" && ref !== PRODUCTION_REF) {
    errors.push(`VITE_APP_ENV=production requires the production project, got ${ref ?? "none"}`);
  }
  if (appEnv && !["staging", "production"].includes(appEnv)) errors.push(`unsupported VITE_APP_ENV ${appEnv}`);
  return { ok: errors.length === 0, ref, errors };
}

export type DevServerInput = {
  url?: string | null;
  key?: string | null;
  /** VITE_SUPABASE_PROJECT_ID, if configured */
  projectId?: string | null;
  /** AXENTRA_ALLOW_PRODUCTION_DEV: must equal PRODUCTION_REF to acknowledge */
  allowProduction?: string | null;
};

/**
 * N-02: a local `vite` dev server is a mutation-capable workflow (it serves the
 * full app, which writes through the signed-in user). The committed .env targets
 * production, so a dev server must fail closed unless:
 *   - it targets a loopback Supabase (supabase start), or staging, and
 *   - the URL, project id and publishable key all name the same project;
 * or the operator explicitly acknowledges production by setting
 * AXENTRA_ALLOW_PRODUCTION_DEV to the production project ref.
 */
export function checkDevServerTarget(input: DevServerInput): { ok: boolean; ref: string | null; kind: string; errors: string[] } {
  const errors: string[] = [];
  const rawUrl = String(input.url ?? "");
  const ref = projectRefFromUrl(rawUrl);
  const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(rawUrl);
  // Reserved, never-resolvable TLDs (RFC 2606 / 6761): used by fixture-only CI
  // (retina-brand-qa) — nothing real can be reached, so no target to protect.
  const fixture = /^https?:\/\/[a-z0-9.-]+\.(test|invalid|example|localhost)(:\d+)?\/?$/i.test(rawUrl);
  const ids = new Set<string>();
  if (ref) ids.add(ref);
  if (input.projectId) ids.add(String(input.projectId));
  const key = String(input.key ?? "");
  if (key.split(".").length === 3) {
    const claims = b64urlJson(key.split(".")[1]);
    if (typeof claims?.ref === "string") ids.add(claims.ref);
    if (claims?.role === "service_role") errors.push("a service_role key must never be used by the dev server");
  }
  if (key.startsWith("sb_secret_")) errors.push("a secret key must never be used by the dev server");
  if (fixture) return { ok: errors.length === 0, ref: null, kind: "fixture", errors };
  if (loopback && ids.size > 0) errors.push(`loopback URL but hosted project identity ${[...ids].join(", ")} also configured`);
  if (ids.size > 1) errors.push(`conflicting project identities: ${[...ids].join(", ")}`);
  let kind = "unknown";
  if (loopback) kind = "local";
  else if (ref === PRODUCTION_REF) kind = "production";
  else if (ref === STAGING_REF) kind = "staging";
  if (kind === "unknown") errors.push(`unrecognised Supabase target ${rawUrl || "(unset)"}`);
  if (kind === "production" && input.allowProduction !== PRODUCTION_REF) {
    errors.push(
      "dev server targets the PRODUCTION project. Use a local Supabase (.env.local with http://127.0.0.1:54321) " +
        "or staging; to knowingly run against production set AXENTRA_ALLOW_PRODUCTION_DEV=" + PRODUCTION_REF,
    );
  }
  return { ok: errors.length === 0, ref, kind, errors };
}

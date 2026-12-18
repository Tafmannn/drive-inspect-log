#!/usr/bin/env node
// Fail-closed target guard for MUTATION-CAPABLE development, test, seed and
// migration workflows (Batch 00B, finding N-02).
//
// The committed .env deliberately points the *application* at production
// (public URL + publishable key only). That is correct for production builds,
// but it means any developer/agent command that writes to "the configured
// database" would write to production by default. This guard is the single
// rule set those commands call before they mutate anything.
//
// Rules (mutation mode):
//   * production project            -> REFUSED, always (no override exists here;
//                                      production changes go through the
//                                      production-release workflow only)
//   * staging project               -> REFUSED unless AXENTRA_STAGING_WRITE_APPROVAL
//                                      equals the staging project ref (explicit,
//                                      per-session owner approval)
//   * loopback disposable database  -> allowed only with AXENTRA_DISPOSABLE_DB=YES
//   * anything else / conflicting
//     identities                    -> REFUSED (unrecognised project)
//
// With --verify-live the guard also connects (read-only) and checks the
// database's identity marker (COMMENT ON DATABASE):
//   staging : 'axentra-staging:mfedxybzajdgavzmajkl' (set by staging reconcile)
//   local   : 'axentra-local-disposable'             (set by mark-local-disposable.sh)
// so a loopback port that is really an SSH tunnel to a hosted project, or a
// URL whose host and credentials disagree, is refused.
//
// Usage:
//   node scripts/env-guard/target-guard.mjs --mutation [--verify-live]
//   node scripts/env-guard/target-guard.mjs --self-test
// Inputs (first non-empty wins for the DB): AXENTRA_TARGET_DB_URL, SUPABASE_DB_URL,
// DATABASE_URL, STAGING_DB_URL, else PGHOST/PGPORT. Supabase API identity:
// VITE_SUPABASE_URL / VITE_SUPABASE_PROJECT_ID / VITE_SUPABASE_PUBLISHABLE_KEY are
// only considered when AXENTRA_GUARD_INCLUDE_APP_ENV=1 (seed/API scripts).
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PRODUCTION_REF = "lynkvfduzqdyvlzgriyh";
export const STAGING_REF = "mfedxybzajdgavzmajkl";
export const STAGING_MARKER = `axentra-staging:${STAGING_REF}`;
export const LOCAL_MARKER = "axentra-local-disposable";
// Set on production 18 Dec 2026 (owner-approved, Batch 00B B5).
export const PRODUCTION_MARKER = `axentra-production:${PRODUCTION_REF}`;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function refsFromDbUrl(raw) {
  const refs = [];
  let host = null;
  let port = null;
  try {
    const u = new URL(raw);
    host = u.hostname.toLowerCase();
    port = u.port || null;
    const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(host);
    if (direct) refs.push(direct[1]);
    const api = /^([a-z0-9]{20})\.supabase\.co$/.exec(host);
    if (api) refs.push(api[1]);
    // Supavisor pooler: user is postgres.<ref>
    const pooled = /^[a-z_]+\.([a-z0-9]{20})$/.exec(decodeURIComponent(u.username || ""));
    if (pooled) refs.push(pooled[1]);
    if (/pooler\.supabase\.com$/.test(host) && !pooled) refs.push("<pooler-without-ref>");
  } catch {
    return { refs: ["<unparseable-db-url>"], host: null, port: null };
  }
  return { refs, host, port };
}

function refFromSupabaseUrl(raw) {
  try {
    const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(new URL(raw).hostname.toLowerCase());
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function refFromJwt(key) {
  const parts = String(key || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const json = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof json.ref === "string" ? json.ref : null;
  } catch {
    return null;
  }
}

/** Pure classification. Never connects. */
export function classifyTarget(env) {
  const reasons = [];
  const refs = new Set();
  const dbUrl = env.AXENTRA_TARGET_DB_URL || env.SUPABASE_DB_URL || env.DATABASE_URL || env.STAGING_DB_URL || "";
  let host = null;
  let port = null;
  if (dbUrl) {
    const r = refsFromDbUrl(dbUrl);
    r.refs.forEach((x) => refs.add(x));
    host = r.host;
    port = r.port;
  } else if (env.PGHOST) {
    host = String(env.PGHOST).toLowerCase();
    port = env.PGPORT ? String(env.PGPORT) : null;
    const m = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(host);
    if (m) refs.add(m[1]);
    const pooled = /^[a-z_]+\.([a-z0-9]{20})$/.exec(String(env.PGUSER || ""));
    if (pooled) refs.add(pooled[1]);
  }
  if (env.AXENTRA_GUARD_INCLUDE_APP_ENV === "1") {
    const u = refFromSupabaseUrl(env.VITE_SUPABASE_URL);
    if (env.VITE_SUPABASE_URL && !u && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(env.VITE_SUPABASE_URL)) {
      refs.add("<unrecognised-supabase-url>");
    }
    if (u) refs.add(u);
    if (env.VITE_SUPABASE_PROJECT_ID) refs.add(String(env.VITE_SUPABASE_PROJECT_ID));
    const k = refFromJwt(env.VITE_SUPABASE_PUBLISHABLE_KEY);
    if (k) refs.add(k);
  }
  const refList = [...refs];
  if (host && LOOPBACK.has(host) && refList.length > 0) {
    reasons.push(`loopback database but hosted project identity ${refList.join(", ")} also configured`);
    return { kind: "conflict", refs: refList, host, port, reasons };
  }
  if (refList.length > 1) {
    reasons.push(`conflicting project identities: ${refList.join(", ")}`);
    return { kind: "conflict", refs: refList, host, port, reasons };
  }
  const ref = refList[0] || null;
  if (ref === PRODUCTION_REF) return { kind: "production", refs: refList, host, port, reasons };
  if (ref === STAGING_REF) return { kind: "staging", refs: refList, host, port, reasons };
  if (ref) {
    reasons.push(`unrecognised project ${ref}`);
    return { kind: "unknown", refs: refList, host, port, reasons };
  }
  if (host && LOOPBACK.has(host)) return { kind: "local", refs: refList, host, port, reasons };
  reasons.push(host ? `unrecognised database host ${host}` : "no database target configured");
  return { kind: "unknown", refs: refList, host, port, reasons };
}

/** Pure decision for a mutation-capable command. */
export function decideMutation(target, env) {
  switch (target.kind) {
    case "production":
      return { ok: false, why: "target is the PRODUCTION project; development/test/seed/migration writes are forbidden (use the production-release workflow with owner approval)" };
    case "staging":
      return env.AXENTRA_STAGING_WRITE_APPROVAL === STAGING_REF
        ? { ok: true, why: "staging write explicitly approved for this session" }
        : { ok: false, why: `target is shared STAGING; set AXENTRA_STAGING_WRITE_APPROVAL=${STAGING_REF} only after owner approval of the specific change` };
    case "local":
      return env.AXENTRA_DISPOSABLE_DB === "YES"
        ? { ok: true, why: "loopback disposable database" }
        : { ok: false, why: "loopback database not declared disposable (AXENTRA_DISPOSABLE_DB=YES)" };
    default:
      return { ok: false, why: `unrecognised target: ${target.reasons.join("; ")}` };
  }
}

/** Live, read-only identity check through psql. */
export function verifyLiveIdentity(target, run = defaultPsql) {
  const sql = "select coalesce(shobj_description(oid,'pg_database'),'') from pg_database where datname = current_database()";
  let marker;
  try {
    marker = run(sql).trim();
  } catch (e) {
    return { ok: false, why: `cannot read database identity marker: ${String(e.message || e).split("\n")[0]}` };
  }
  // Whatever the URL says, a database labelled as production is never written.
  if (marker.startsWith("axentra-production:")) {
    return { ok: false, why: "connected database is marked as PRODUCTION" };
  }
  if (target.kind === "staging") {
    return marker === STAGING_MARKER
      ? { ok: true, why: "staging identity marker verified" }
      : { ok: false, why: `connected database does not carry the staging marker (got '${marker}')` };
  }
  if (target.kind === "local") {
    if (marker === STAGING_MARKER) return { ok: false, why: "loopback connection reaches a database marked as STAGING (tunnel?)" };
    return marker === LOCAL_MARKER
      ? { ok: true, why: "local disposable marker verified" }
      : { ok: false, why: `loopback database is not marked '${LOCAL_MARKER}' (run scripts/env-guard/mark-local-disposable.sh on a fresh container)` };
  }
  return { ok: false, why: "live verification only defined for staging/local" };
}

function defaultPsql(sql) {
  const env = process.env;
  const dbUrl = env.AXENTRA_TARGET_DB_URL || env.SUPABASE_DB_URL || env.DATABASE_URL || env.STAGING_DB_URL || "";
  // Same connection the caller will use; the URL (if any) is passed as psql's
  // dbname argument and is never printed.
  const args = ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql];
  if (dbUrl) args.push(dbUrl);
  return execFileSync("psql", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function selfTest() {
  const cases = [
    [{ PGHOST: "127.0.0.1", PGPORT: "54322", AXENTRA_DISPOSABLE_DB: "YES" }, "local", true],
    [{ PGHOST: "127.0.0.1", PGPORT: "54322" }, "local", false],
    [{ SUPABASE_DB_URL: `postgresql://postgres:x@db.${PRODUCTION_REF}.supabase.co:5432/postgres` }, "production", false],
    [{ DATABASE_URL: `postgresql://postgres.${PRODUCTION_REF}:x@aws-0-eu-west-1.pooler.supabase.com:6543/postgres` }, "production", false],
    [{ STAGING_DB_URL: `postgresql://postgres:x@db.${STAGING_REF}.supabase.co:5432/postgres` }, "staging", false],
    [{ STAGING_DB_URL: `postgresql://postgres:x@db.${STAGING_REF}.supabase.co:5432/postgres`, AXENTRA_STAGING_WRITE_APPROVAL: STAGING_REF }, "staging", true],
    [{ STAGING_DB_URL: `postgresql://postgres:x@db.${STAGING_REF}.supabase.co:5432/postgres`, AXENTRA_STAGING_WRITE_APPROVAL: "yes" }, "staging", false],
    [{ DATABASE_URL: "postgresql://postgres:x@db.abcdefghijabcdefghij.supabase.co:5432/postgres" }, "unknown", false],
    [{ DATABASE_URL: "postgresql://postgres:x@10.0.0.5:5432/postgres", AXENTRA_DISPOSABLE_DB: "YES" }, "unknown", false],
    [{ DATABASE_URL: `postgresql://postgres.${PRODUCTION_REF}:x@db.${STAGING_REF}.supabase.co:5432/postgres`, AXENTRA_STAGING_WRITE_APPROVAL: STAGING_REF }, "conflict", false],
    [{ DATABASE_URL: "postgresql://postgres:x@aws-0-eu-west-1.pooler.supabase.com:6543/postgres" }, "unknown", false],
    [{}, "unknown", false],
    // App env is included for API/seed scripts: the committed .env is production.
    [{ AXENTRA_GUARD_INCLUDE_APP_ENV: "1", VITE_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`, PGHOST: "127.0.0.1", AXENTRA_DISPOSABLE_DB: "YES" }, "conflict", false],
    [{ AXENTRA_GUARD_INCLUDE_APP_ENV: "1", VITE_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co` }, "production", false],
    [{ AXENTRA_GUARD_INCLUDE_APP_ENV: "1", VITE_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`, VITE_SUPABASE_PROJECT_ID: PRODUCTION_REF, AXENTRA_STAGING_WRITE_APPROVAL: STAGING_REF }, "conflict", false],
  ];
  let n = 0;
  for (const [env, kind, ok] of cases) {
    const t = classifyTarget(env);
    const d = decideMutation(t, env);
    if (t.kind !== kind || d.ok !== ok) throw new Error(`self-test case ${n} failed: ${JSON.stringify({ env, got: t.kind, ok: d.ok })}`);
    n++;
  }
  const live = (marker) => () => marker;
  const checks = [
    [{ kind: "local" }, live(LOCAL_MARKER), true],
    [{ kind: "local" }, live(STAGING_MARKER), false],
    [{ kind: "local" }, live("default administrative connection database"), false],
    [{ kind: "staging" }, live(STAGING_MARKER), true],
    [{ kind: "staging" }, live(""), false],
    [{ kind: "production" }, live(""), false],
    [{ kind: "local" }, live(PRODUCTION_MARKER), false],
    [{ kind: "staging" }, live(PRODUCTION_MARKER), false],
  ];
  for (const [t, run, ok] of checks) {
    if (verifyLiveIdentity(t, run).ok !== ok) throw new Error(`live self-test failed for ${t.kind}`);
    n++;
  }
  console.log(`target-guard self-test: ${n} cases passed`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = new Set(process.argv.slice(2));
  if (args.has("--self-test")) {
    selfTest();
    process.exit(0);
  }
  if (!args.has("--mutation")) {
    console.error("usage: target-guard.mjs --mutation [--verify-live] | --self-test");
    process.exit(2);
  }
  const target = classifyTarget(process.env);
  const decision = decideMutation(target, process.env);
  if (!decision.ok) {
    console.error(`REFUSED [${target.kind}]: ${decision.why}`);
    process.exit(2);
  }
  if (args.has("--verify-live")) {
    const live = verifyLiveIdentity(target);
    if (!live.ok) {
      console.error(`REFUSED [${target.kind}]: ${live.why}`);
      process.exit(2);
    }
    console.log(`target-guard: ${target.kind} OK (${decision.why}; ${live.why})`);
  } else {
    console.log(`target-guard: ${target.kind} OK (${decision.why})`);
  }
}

// Axentra STAGING smoke test for the vehicle-lookup Edge Function (DVLA + DVSA).
// LIVE: calls the real providers through the deployed staging function using the
// synthetic fixture identities. Read-only — no database writes. Prints sanitised
// results only (statuses, identity fields, dates, counts); never tokens or keys.
//
//   STAGING_FIXTURE_PASSWORD=... node scripts/staging/regression/vehicle-lookup-smoke.mjs [REG] [--json out.json]
//
// REG defaults to the owner-authorised test vehicle; only that registration reaches
// the providers. Each run costs at most 1 DVLA + 1 DVSA call (the repeat is served
// from the function's 60 s reuse). Refused callers are stopped before any provider.
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "node:fs";

const STAGING_REF = "mfedxybzajdgavzmajkl";
const PROD_REF = "lynkvfduzqdyvlzgriyh";
const URL = process.env.STAGING_SUPABASE_URL || `https://${STAGING_REF}.supabase.co`;
const KEY = process.env.STAGING_PUBLISHABLE_KEY || "sb_publishable_QG0-o_bpRj2GzXRmA_H0mg_6zTH3Rbe";
const PASSWORD = process.env.STAGING_FIXTURE_PASSWORD;
if (new globalThis.URL(URL).hostname !== `${STAGING_REF}.supabase.co` || URL.includes(PROD_REF) || KEY.includes(PROD_REF)) {
  console.error("BLOCKED: staging URL/key required"); process.exit(2);
}
if (!PASSWORD) { console.error("BLOCKED: STAGING_FIXTURE_PASSWORD not set"); process.exit(2); }

const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const REG = (args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--json") || "YD66OWP").replace(/\s+/g, "").toUpperCase();
const FN = `${URL}/functions/v1/vehicle-lookup`;
const results = [];
const record = (name, pass, detail) => { results.push({ name, status: pass ? "VERIFIED PASS" : "VERIFIED FAIL", detail }); };

async function token(user) {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: `${user}@axentra-staging.test`, password: PASSWORD });
  if (error) return { error: error.message };
  return { token: data.session.access_token, signOut: () => c.auth.signOut() };
}
async function call(bearer, registration) {
  const started = performance.now();
  const res = await fetch(FN, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${bearer ?? KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ registration }) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ms: Math.round(performance.now() - started) };
}
const sessions = [];

// ── Access control ──
const anon = await call(null, REG);
record("unauthenticated caller refused", anon.status === 401, `HTTP ${anon.status} ${anon.body?.error ?? ""}`);
for (const [user, expect] of [["zz-a-client", 403], ["zz-a-suspended", 403]]) {
  const t = await token(user);
  if (t.error) { record(`${user} refused`, true, `cannot sign in (${t.error}) — refused before the function`); continue; }
  sessions.push(t);
  const r = await call(t.token, REG); // staff gate refuses before any provider call
  record(`${user} refused`, r.status === expect, `HTTP ${r.status} ${r.body?.error ?? ""}`);
}

// ── Live staff lookup ──
const staff = await token("zz-a-admin");
if (staff.error) { console.error("BLOCKED: staff sign-in failed:", staff.error); process.exit(2); }
sessions.push(staff);
const live = await call(staff.token, REG);
const b = live.body ?? {};
const h = b.motHistory ?? {};
const tests = Array.isArray(h.tests) ? h.tests : [];
const latest = tests[0];
const lastMileage = tests.find(t => t.mileage !== null);
const summary = {
  httpStatus: live.status, ms: live.ms,
  dvla: { status: b.dvlaStatus, registration: b.registration, make: b.make, colour: b.colour, year: b.year, fuelType: b.fuelType, engineCapacity: b.engineCapacity,
    taxStatus: b.taxStatus, taxDueDate: b.taxDueDate, motStatus: b.motStatus, motExpiryDate: b.motExpiryDate, markedForExport: b.markedForExport, markedAsScrapped: b.markedAsScrapped, checkedAt: b.checkedAt, error: b.error },
  dvsa: { status: h.status, registration: h.registration, make: h.make, model: h.model, colour: h.colour, fuelType: h.fuelType, engineSize: h.engineSize,
    firstUsedDate: h.firstUsedDate, registrationDate: h.registrationDate, manufactureDate: h.manufactureDate, outstandingRecall: h.outstandingRecall,
    testCount: tests.length, latestTest: latest ? { date: latest.completedDate?.slice(0, 10), result: latest.result, expiryDate: latest.expiryDate } : null,
    latestMileage: lastMileage ? `${lastMileage.mileage} ${lastMileage.unit} (${lastMileage.completedDate.slice(0, 10)})` : null,
    defectCounts: tests.flatMap(t => t.defects ?? []).reduce((a, d) => ({ ...a, [d.dangerous ? "DANGEROUS" : d.type]: (a[d.dangerous ? "DANGEROUS" : d.type] ?? 0) + 1 }), {}),
    checkedAt: h.checkedAt },
};
record("staff lookup returns HTTP 200", live.status === 200, `HTTP ${live.status} in ${live.ms} ms`);
record("DVLA verified", b.dvlaStatus === "available" && b.success === true, `dvlaStatus=${b.dvlaStatus}${b.error ? " error=" + b.error : ""}`);
record("DVSA history retrieved", h.status === "available", `motHistory.status=${h.status}`);
record("DVSA supplies a model", typeof h.model === "string" && h.model.length > 0, `model=${h.model ?? "none"}`);
record("providers agree on make", !b.make || !h.make || b.make.replace(/[^A-Z]/gi, "").toUpperCase() === h.make.replace(/[^A-Z]/gi, "").toUpperCase(), `DVLA=${b.make} DVSA=${h.make}`);

// ── Reuse / dedupe: an immediate repeat must not spend another provider call ──
const repeat = await call(staff.token, REG);
record("repeat within 60 s reuses the result", repeat.body?.checkedAt === b.checkedAt && repeat.body?.motHistory?.checkedAt === h.checkedAt, `first ${live.ms} ms, repeat ${repeat.ms} ms`);

// ── Validation (rejected by the function; no provider call) ──
const bad = await call(staff.token, "!!");
record("invalid registration rejected before providers", bad.status === 400, `HTTP ${bad.status} ${bad.body?.error ?? ""}`);

for (const s of sessions) await s.signOut().catch(() => {});
console.log(JSON.stringify({ registration: REG, summary, results }, null, 2));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ registration: REG, summary, results }, null, 2));
process.exit(results.every(r => r.status === "VERIFIED PASS") ? 0 : 1);

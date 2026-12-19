import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { checkStaff, verifiedStaffCaller } from "../_shared/staffAuth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { driverMayLookup, recordLookup, redactForDriver, ACTIVE_DRIVER_STATUSES, type EvidenceDb } from "../_shared/motEvidence.ts";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createDvsaClient } from "../_shared/dvsaMot.ts";
import { lookupDvla } from "../_shared/dvlaVes.ts";
import { createVehicleLookup } from "../_shared/vehicleLookupCore.ts";
import { createIpRateLimiter } from "../_shared/rateLimit.ts";

// Same per-IP throttle as the other lookup functions; protects the DVLA/DVSA quotas.
const rateLimiter = createIpRateLimiter(corsHeaders);

const dvsa = createDvsaClient({
  apiKey: Deno.env.get("DVSA_API_KEY"),
  clientId: Deno.env.get("DVSA_CLIENT_ID"),
  clientSecret: Deno.env.get("DVSA_CLIENT_SECRET"),
  scope: Deno.env.get("DVSA_SCOPE"),
  tokenUrl: Deno.env.get("DVSA_TOKEN_URL"),
});

// DVLA (tax, MOT status, identity) and DVSA (model, MOT history) run concurrently
// and fail independently; identical requests within a minute share one result.
const vehicleLookup = createVehicleLookup({
  dvla: (registration) => lookupDvla(registration, dvlaKey()),
  dvsa: (registration) => dvsa.lookup(registration),
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const limited = rateLimiter.check(req);
  if (limited) return limited;

  try {
    // ─── Staff only ───
    // Billed DVLA API: only active staff (driver/admin/super_admin with a
    // live profile) may call it. Customer-portal logins are refused — see
    // _shared/staffGate.ts.
    const denied = await checkStaff(req);
    if (denied) {
      return jsonResponse({ success: false, error: denied.error }, denied.status);
    }
    const caller = verifiedStaffCaller(req);
    if (!caller) return jsonResponse({ success: false, error: "PROFILE_LOOKUP_FAILED" }, 500);

    // ─── Input validation ───
    const body = await req.json().catch(() => null);
    if (!body?.registration || typeof body.registration !== "string") {
      return jsonResponse({ success: false, error: "BAD_REG" }, 400);
    }

    const registration = body.registration.replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(registration)) {
      return jsonResponse({ success: false, error: "Invalid registration" }, 400);
    }

    const jobId = typeof body.jobId === "string" && /^[0-9a-f-]{36}$/i.test(body.jobId) ? body.jobId : null;
    const db = evidenceDb();
    // Drivers may check only vehicles on their own active jobs (paid API, and vehicle evidence).
    if (!(await driverMayLookup(db, caller, registration))) {
      return jsonResponse({ success: false, error: "NOT_ASSIGNED_VEHICLE" }, 403);
    }

    const started = Date.now();
    const result = await vehicleLookup.lookup(registration);
    // Server-time evaluation, append-only evidence, failed attempts recorded separately.
    let outcome;
    try {
      outcome = await recordLookup(db, caller, result, registration, jobId, new Date());
    } catch {
      console.error("vehicle-lookup evidence write failed");
      outcome = { compliance: null, complianceSource: "none" as const };
    }
    // Status/timing only: no registration, vehicle data or credentials in logs.
    console.log(`vehicle-lookup dvla=${result.dvlaStatus} dvsa=${result.motHistory.status} evidence=${outcome.complianceSource} ms=${Date.now() - started}`);
    const payload = { ...result, ...outcome };
    return jsonResponse(caller.role === "driver" ? redactForDriver(payload) : payload);
  } catch {
    console.error("vehicle-lookup error");
    return jsonResponse({ success: false, error: "INTERNAL" }, 500);
  }
});

// Service-role persistence for MOT evidence. Only reached after the staff gate.
function evidenceDb(): EvidenceDb {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const norm = (v: string) => v.replace(/\s+/g, "").toUpperCase();
  return {
    async insertEvidence(row) {
      const { error } = await admin.from("vehicle_mot_evidence").upsert(row, { onConflict: "org_id,registration,source,verified_at", ignoreDuplicates: true });
      if (error) throw new Error("evidence");
    },
    async insertAttempt(row) {
      const { error } = await admin.from("vehicle_mot_lookup_attempts").insert(row);
      if (error) throw new Error("attempt");
    },
    async latestEvidence(orgId, registration) {
      const { data } = await admin.from("vehicle_mot_evidence").select("*").eq("org_id", orgId).eq("registration", registration)
        .order("verified_at", { ascending: false }).limit(1).maybeSingle();
      return data ?? null;
    },
    async driverActiveRegistrations(userId, orgId) {
      const { data: profile } = await admin.from("driver_profiles").select("id").eq("user_id", userId).maybeSingle();
      if (!profile?.id || !orgId) return [];
      const { data } = await admin.from("jobs").select("vehicle_reg").eq("driver_id", profile.id).eq("org_id", orgId)
        .in("status", ACTIVE_DRIVER_STATUSES).limit(200);
      return (data ?? []).map((j: { vehicle_reg: string }) => norm(j.vehicle_reg ?? ""));
    },
    async jobOrg(jobId) {
      const { data } = await admin.from("jobs").select("org_id, vehicle_reg, driver_id").eq("id", jobId).maybeSingle();
      if (!data) return null;
      let driverUserId: string | null = null;
      if (data.driver_id) {
        const { data: dp } = await admin.from("driver_profiles").select("user_id").eq("id", data.driver_id).maybeSingle();
        driverUserId = dp?.user_id ?? null;
      }
      return { orgId: data.org_id, registration: data.vehicle_reg ?? "", driverUserId };
    },
    async jobDecision(jobId) {
      const { data, error } = await admin.rpc("job_mot_decision_internal", { p_job_id: jobId });
      return error ? null : (data as Record<string, unknown> | null);
    },
  };
}

// Read only inside a lookup, i.e. after the staff gate above has passed.
function dvlaKey(): string | undefined {
  return Deno.env.get("DVLA_VES_API_KEY");
}

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { checkStaff } from "../_shared/staffAuth.ts";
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

    // ─── Input validation ───
    const body = await req.json().catch(() => null);
    if (!body?.registration || typeof body.registration !== "string") {
      return jsonResponse({ success: false, error: "BAD_REG" }, 400);
    }

    const registration = body.registration.replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(registration)) {
      return jsonResponse({ success: false, error: "Invalid registration" }, 400);
    }

    const started = Date.now();
    const result = await vehicleLookup.lookup(registration);
    // Status/timing only: no registration, vehicle data or credentials in logs.
    console.log(`vehicle-lookup dvla=${result.dvlaStatus} dvsa=${result.motHistory.status} ms=${Date.now() - started}`);
    return jsonResponse(result);
  } catch {
    console.error("vehicle-lookup error");
    return jsonResponse({ success: false, error: "INTERNAL" }, 500);
  }
});

// Read only inside a lookup, i.e. after the staff gate above has passed.
function dvlaKey(): string | undefined {
  return Deno.env.get("DVLA_VES_API_KEY");
}

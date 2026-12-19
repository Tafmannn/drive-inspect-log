// Staff-only gate for edge functions that call billed third-party APIs.
//
// Verifies the bearer token (getClaims, same as _shared/auth.ts), then loads
// the caller's role/org/status from user_profiles with the service role —
// never from JWT user_metadata — and applies the pure staffDecision rule.
// The anon key is not a user token: getClaims yields no `sub` for it, so
// signed-out ("public") calls are refused.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  DENY_LOOKUP_FAILED,
  DENY_UNAUTHENTICATED,
  staffDecision,
  type StaffDenial,
} from "./staffGate.ts";

export type { StaffDenial };

/** Returns null when the caller is active staff, else the denial to send. */
export async function checkStaff(req: Request): Promise<StaffDenial | null> {
  const result = await checkStaffCaller(req);
  return "denial" in result ? result.denial : null;
}

export type StaffCaller = { userId: string; role: "driver" | "admin" | "super_admin"; orgId: string | null };

// Callers verified for this request, so a function can read the caller after the standard
// `checkStaff(req)` gate without a second token or profile lookup.
const verifiedCallers = new WeakMap<Request, StaffCaller>();

/** The caller verified by checkStaff/checkStaffCaller for this request, or null if none passed. */
export function verifiedStaffCaller(req: Request): StaffCaller | null {
  return verifiedCallers.get(req) ?? null;
}

/** Like checkStaff, but also returns the verified caller (role/org from user_profiles, never the JWT). */
export async function checkStaffCaller(req: Request): Promise<{ denial: StaffDenial } | { caller: StaffCaller }> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return { denial: DENY_UNAUTHENTICATED };
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return { denial: DENY_UNAUTHENTICATED };
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anon = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
  const { data: claimsData, error: authError } = await anon.auth.getClaims(token);
  const userId = claimsData?.claims?.sub;
  if (authError || !userId) return { denial: DENY_UNAUTHENTICATED };
  const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: profile, error: profileError } = await admin
    .from("user_profiles").select("role, org_id, account_status").eq("auth_user_id", userId).maybeSingle();
  if (profileError) {
    console.error("checkStaff: profile lookup failed", profileError.message);
    return { denial: DENY_LOOKUP_FAILED };
  }
  const denial = staffDecision(profile);
  if (denial) return { denial };
  const caller: StaffCaller = { userId, role: profile!.role as StaffCaller["role"], orgId: profile!.org_id ?? null };
  verifiedCallers.set(req, caller);
  return { caller };
}

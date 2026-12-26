/**
 * Loads and saves one driver's set-up details. Shared by the step-by-step form
 * on a phone and the single page on a desktop, so both save the same way.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLegacyPayTerms, saveLegacyPayoutTermsIfChanged, type LegacyPayTerms } from "@/lib/driverPayLegacyTerms";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

type DriverRow = {
  id?: string;
  user_id: string;
  org_id: string;
  full_name: string;
  display_name: string | null;
  phone: string | null;
  date_of_birth: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  postcode: string | null;
  home_postcode: string | null;
  licence_number: string | null;
  licence_expiry: string | null;
  licence_categories: string[] | null;
  endorsements: string | null;
  right_to_work: string | null;
  trade_plate_number: string | null;
  employment_type: string | null;
  preferred_regions: string[] | null;
  unavailable_regions: string[] | null;
  max_daily_distance: number | null;
  ev_capable: boolean;
  prestige_approved: boolean;
  manual_capable: boolean;
  automatic_capable: boolean;
  availability_notes: string | null;
  payout_terms: string | null;
  bank_captured: boolean;
  notes: string | null;
};

export const EMPTY_DRIVER: Omit<DriverRow, "user_id" | "org_id"> = {
  full_name: "", display_name: "", phone: "", date_of_birth: "",
  emergency_contact_name: "", emergency_contact_phone: "",
  address_line1: "", address_line2: "", city: "", postcode: "",
  home_postcode: "", licence_number: "", licence_expiry: "",
  licence_categories: [], endorsements: "", right_to_work: "",
  trade_plate_number: "", employment_type: "contractor",
  preferred_regions: [], unavailable_regions: [], max_daily_distance: null,
  ev_capable: false, prestige_approved: false,
  manual_capable: true, automatic_capable: true,
  availability_notes: "", payout_terms: "", bank_captured: false, notes: "",
};

export type DriverSetUpData = typeof EMPTY_DRIVER;

export function useDriverSetUp(userId: string) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [termsUnknown, setTermsUnknown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [orgId, setOrgId] = useState<string>("");
  const [driverProfileId, setDriverProfileId] = useState<string>("");
  const legacyTermsRef = useRef<LegacyPayTerms | null>(null);
  const [data, setData] = useState<DriverSetUpData>(EMPTY_DRIVER);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      // Find this user's org via user_profiles
      const { data: prof, error: profError } = await supabase
        .from("user_profiles")
        .select("org_id")
        .eq("auth_user_id", userId)
        .maybeSingle();
      if (profError) throw profError;
      const resolvedOrg = prof?.org_id ?? "";
      setOrgId(resolvedOrg);

      const { data: dp, error: dpError } = await supabase
        .from("driver_profiles")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();

      // Without this, a failed read shows an empty form, and saving it would blank the driver's details.
      if (dpError) throw dpError;

      if (dp) {
        setDriverProfileId(dp.id);
        // N-01: payout terms are held in restricted storage (admin RPC), not on driver_profiles.
        let legacy: LegacyPayTerms | null = null;
        try {
          legacy = (await fetchLegacyPayTerms([dp.id])).get(dp.id) ?? null;
        } catch {
          setTermsUnknown(true);
          legacy = null; // shown as empty; saving a change will surface the permission error
        }
        legacyTermsRef.current = legacy;
        setData({
          full_name: dp.full_name ?? "",
          display_name: dp.display_name ?? "",
          phone: dp.phone ?? "",
          date_of_birth: dp.date_of_birth ?? "",
          emergency_contact_name: dp.emergency_contact_name ?? "",
          emergency_contact_phone: dp.emergency_contact_phone ?? "",
          address_line1: dp.address_line1 ?? "",
          address_line2: dp.address_line2 ?? "",
          city: dp.city ?? "",
          postcode: dp.postcode ?? "",
          home_postcode: dp.home_postcode ?? "",
          licence_number: dp.licence_number ?? "",
          licence_expiry: dp.licence_expiry ?? "",
          licence_categories: dp.licence_categories ?? [],
          endorsements: dp.endorsements ?? "",
          right_to_work: dp.right_to_work ?? "",
          trade_plate_number: dp.trade_plate_number ?? "",
          employment_type: dp.employment_type ?? "contractor",
          preferred_regions: dp.preferred_regions ?? [],
          unavailable_regions: dp.unavailable_regions ?? [],
          max_daily_distance: dp.max_daily_distance ?? null,
          ev_capable: dp.ev_capable ?? false,
          prestige_approved: dp.prestige_approved ?? false,
          manual_capable: dp.manual_capable ?? true,
          automatic_capable: dp.automatic_capable ?? true,
          availability_notes: dp.availability_notes ?? "",
          payout_terms: legacy?.payoutTerms ?? "",
          bank_captured: dp.bank_captured ?? false,
          notes: dp.notes ?? "",
        });
      }
    } catch (e) {
      setFailed(true);
      toast({ title: "Failed to load", description: String((e as Error).message ?? e), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  const set = useCallback(<K extends keyof DriverSetUpData>(k: K, v: DriverSetUpData[K]) => {
    setData(prev => ({ ...prev, [k]: v }));
  }, []);

  const persist = useCallback(async (): Promise<string | null> => {
    if (failed) {
      toast({ title: "Not saved", description: "This driver's details didn't load, so saving could wipe them. Reload the page first.", variant: "destructive" });
      return null;
    }
    if (!orgId) {
      toast({ title: "Missing organisation", description: "User has no org assigned.", variant: "destructive" });
      return null;
    }
    setSaving(true);
    try {
      const payload = {
        user_id: userId,
        org_id: orgId,
        full_name: data.full_name || "",
        display_name: data.display_name || null,
        phone: data.phone || null,
        date_of_birth: data.date_of_birth || null,
        emergency_contact_name: data.emergency_contact_name || null,
        emergency_contact_phone: data.emergency_contact_phone || null,
        address_line1: data.address_line1 || null,
        address_line2: data.address_line2 || null,
        city: data.city || null,
        postcode: data.postcode || null,
        home_postcode: data.home_postcode || null,
        licence_number: data.licence_number || null,
        licence_expiry: data.licence_expiry || null,
        licence_categories: data.licence_categories ?? [],
        endorsements: data.endorsements || null,
        right_to_work: data.right_to_work || null,
        trade_plate_number: data.trade_plate_number || null,
        employment_type: data.employment_type || "contractor",
        preferred_regions: data.preferred_regions ?? [],
        unavailable_regions: data.unavailable_regions ?? [],
        max_daily_distance: data.max_daily_distance,
        ev_capable: data.ev_capable,
        prestige_approved: data.prestige_approved,
        manual_capable: data.manual_capable,
        automatic_capable: data.automatic_capable,
        availability_notes: data.availability_notes || null,
        bank_captured: data.bank_captured,
        notes: data.notes || null,
      };

      const { data: saved, error } = await supabase
        .from("driver_profiles")
        .upsert(payload as never, { onConflict: "user_id,org_id" })
        .select("id")
        .single();
      if (error) throw error;
      if (saved?.id) setDriverProfileId(saved.id);
      const profileId = saved?.id ?? driverProfileId;
      // Payout terms changed? Save through the audited admin RPC, keeping the
      // existing (unverified) legacy rate/basis untouched.
      legacyTermsRef.current = await saveLegacyPayoutTermsIfChanged({
        driverProfileId: profileId,
        current: legacyTermsRef.current,
        nextPayoutTerms: data.payout_terms,
        reason: "Payout terms updated in driver onboarding wizard",
      });
      return profileId;
    } catch (e) {
      toast({ title: "Save failed", description: String((e as Error).message ?? e), variant: "destructive" });
      return null;
    } finally {
      setSaving(false);
    }
  }, [orgId, userId, data, driverProfileId, failed]);

  return { data, setData, set, persist, load, loading, failed, saving, orgId, driverProfileId, termsUnknown };
}

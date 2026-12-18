// Batch 00B — N-01 client compatibility: legacy pay terms are read/written
// only through the admin-scoped RPCs, never through driver_profiles.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
  fetchLegacyPayTerms,
  fetchLegacyPayTermsOrUnknown,
  saveLegacyPayoutTermsIfChanged,
  setLegacyPayTerms,
  type LegacyPayTerms,
} from "@/lib/driverPayLegacyTerms";

beforeEach(() => rpc.mockReset());

describe("legacy pay terms API", () => {
  it("does not call the server for an empty id list", async () => {
    expect((await fetchLegacyPayTerms([])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps RPC rows, preserving exact numeric values and unverified status", async () => {
    rpc.mockResolvedValue({
      data: [{ driver_profile_id: "d1", pay_rate: "0.8500", pay_basis: "per_mile", payout_terms: null, verification_status: "unverified_legacy" }],
      error: null,
    });
    const m = await fetchLegacyPayTerms(["d1", "d2"]);
    expect(rpc).toHaveBeenCalledWith("driver_pay_list_legacy_terms", { p_driver_profile_ids: ["d1", "d2"] });
    expect(m.get("d1")).toEqual({ driverProfileId: "d1", payRate: 0.85, payBasis: "per_mile", payoutTerms: null, verificationStatus: "unverified_legacy" });
    expect(m.has("d2")).toBe(false); // unknown stays unknown, never zero
  });

  it("keeps a null rate as null (unknown cost is not zero)", async () => {
    rpc.mockResolvedValue({ data: [{ driver_profile_id: "d1", pay_rate: null, pay_basis: null, payout_terms: "weekly", verification_status: "unverified_legacy" }], error: null });
    expect((await fetchLegacyPayTerms(["d1"])).get("d1")?.payRate).toBeNull();
  });

  it("surfaces permission errors instead of returning empty data", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "DRIVER_PAY_ADMIN_ONLY" } });
    await expect(fetchLegacyPayTerms(["d1"])).rejects.toThrow("DRIVER_PAY_ADMIN_ONLY");
  });

  it("sends a mandatory reason on writes", async () => {
    rpc.mockResolvedValue({ data: [{ driver_profile_id: "d1", pay_rate: 120, pay_basis: "per_job", payout_terms: "14 days", verification_status: "admin_entered_unverified" }], error: null });
    const t = await setLegacyPayTerms({ driverProfileId: "d1", payRate: 120, payBasis: "per_job", payoutTerms: "14 days", reason: "agreed" });
    expect(rpc).toHaveBeenCalledWith("driver_pay_set_legacy_terms", {
      p_driver_profile_id: "d1", p_pay_rate: 120, p_pay_basis: "per_job", p_payout_terms: "14 days", p_reason: "agreed",
    });
    expect(t.verificationStatus).toBe("admin_entered_unverified");
  });
});

describe("screen helpers", () => {
  const current: LegacyPayTerms = {
    driverProfileId: "d1", payRate: 0.85, payBasis: "per_mile", payoutTerms: "weekly", verificationStatus: "unverified_legacy",
  };

  it("leaves terms unknown (absent, never zero) when the lookup is refused", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "DRIVER_PAY_ADMIN_ONLY" } });
    const m = await fetchLegacyPayTermsOrUnknown(["d1"]);
    expect(m.size).toBe(0);
    expect(m.get("d1")?.payRate).toBeUndefined();
  });

  it("returns looked-up terms when permitted", async () => {
    rpc.mockResolvedValue({ data: [{ driver_profile_id: "d1", pay_rate: "120", pay_basis: "per_job", payout_terms: null, verification_status: "unverified_legacy" }], error: null });
    expect((await fetchLegacyPayTermsOrUnknown(["d1"])).get("d1")?.payRate).toBe(120);
  });

  it("does not write when payout terms are unchanged (ignoring whitespace)", async () => {
    const r = await saveLegacyPayoutTermsIfChanged({ driverProfileId: "d1", current, nextPayoutTerms: "  weekly ", reason: "x" });
    expect(r).toBe(current);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not write without a driver profile id", async () => {
    expect(await saveLegacyPayoutTermsIfChanged({ driverProfileId: null, current: null, nextPayoutTerms: "14 days", reason: "x" })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("saves changed terms with a reason, keeping the unverified rate and basis untouched", async () => {
    rpc.mockResolvedValue({ data: [{ pay_rate: "0.85", pay_basis: "per_mile", payout_terms: "14 days", verification_status: "admin_entered_unverified" }], error: null });
    const r = await saveLegacyPayoutTermsIfChanged({ driverProfileId: "d1", current, nextPayoutTerms: " 14 days ", reason: "wizard" });
    expect(rpc).toHaveBeenCalledWith("driver_pay_set_legacy_terms", {
      p_driver_profile_id: "d1", p_pay_rate: 0.85, p_pay_basis: "per_mile", p_payout_terms: "14 days", p_reason: "wizard",
    });
    expect(r?.payoutTerms).toBe("14 days");
  });

  it("clears terms to null (not empty string) and keeps an unknown rate null", async () => {
    rpc.mockResolvedValue({ data: [{ pay_rate: null, pay_basis: null, payout_terms: null, verification_status: "admin_entered_unverified" }], error: null });
    await saveLegacyPayoutTermsIfChanged({ driverProfileId: "d2", current: null, nextPayoutTerms: "", reason: "r" });
    expect(rpc).not.toHaveBeenCalled(); // "" vs no terms is not a change
    await saveLegacyPayoutTermsIfChanged({ driverProfileId: "d1", current: { ...current, payRate: null, payBasis: null }, nextPayoutTerms: "  ", reason: "r" });
    expect(rpc).toHaveBeenCalledWith("driver_pay_set_legacy_terms", expect.objectContaining({ p_pay_rate: null, p_pay_basis: null, p_payout_terms: null }));
  });
});

describe("no client code reads or writes the relocated driver_profiles columns", () => {
  const files = [
    "src/features/control/hooks/useControlProfitabilityData.ts",
    "src/features/control/hooks/useControlDriversData.ts",
    "src/features/onboarding/pages/DriverOnboardingWizard.tsx",
    "src/features/onboarding/pages/DriverProfileDetail.tsx",
    "src/components/DriverProfileForm.tsx",
  ];
  for (const f of files) {
    it(f, () => {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/from\("driver_profiles"\)[^;]*select\([^)]*(pay_rate|pay_basis|payout_terms)/s);
      expect(src).not.toMatch(/payout_terms:\s*data\.payout_terms/);
    });
  }
});

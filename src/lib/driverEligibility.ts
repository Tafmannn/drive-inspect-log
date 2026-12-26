/**
 * Can this driver be given a job at all? One rule for every place that assigns
 * a driver (the assign dialog and the desktop Command Center suggestions), so a
 * suggestion can never offer someone the dialog would refuse. Pure.
 */
export interface DriverEligibility {
  eligible: boolean;
  reason?: string;
}

const ONBOARDING_BLOCKS: Record<string, string> = {
  rejected: "Onboarding rejected",
  pending_review: "Pending review",
  draft: "Onboarding incomplete",
};

export function checkDriverEligibility(
  driver: { user_id: string; licence_expiry: string | null },
  onboardingByUser: ReadonlyMap<string, { status: string }>,
  today: string = new Date().toISOString().slice(0, 10),
): DriverEligibility {
  if (driver.licence_expiry && driver.licence_expiry < today) {
    return { eligible: false, reason: "Licence expired" };
  }
  const reason = ONBOARDING_BLOCKS[onboardingByUser.get(driver.user_id)?.status ?? ""];
  return reason ? { eligible: false, reason } : { eligible: true };
}

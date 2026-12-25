/** The choices on a driver's set-up form, the same on every screen size. */
import type { DocumentSlot } from "../hooks/useOnboardingDocuments";

export const DRIVER_DOC_SLOTS: DocumentSlot[] = [
  { documentType: "licence_front", label: "Driving licence (front)", required: true },
  { documentType: "licence_back", label: "Driving licence (back)", required: true },
  { documentType: "right_to_work", label: "Right to work proof", required: true, needsExpiry: true },
  { documentType: "proof_of_address", label: "Proof of address" },
  { documentType: "insurance", label: "Hire & reward insurance", needsExpiry: true },
  { documentType: "signed_agreement", label: "Signed contractor agreement" },
];

export const REGION_PRESETS = [
  "London", "South East", "South West", "East",
  "Midlands", "North West", "North East", "Scotland", "Wales",
];

export const LICENCE_CATEGORIES = ["B", "B+E", "C1", "C1+E", "C", "C+E", "D1", "D"];

export const RIGHT_TO_WORK = [
  { value: "british_citizen", label: "British citizen" },
  { value: "settled_status", label: "Settled status" },
  { value: "visa_with_right", label: "Visa with right to work" },
  { value: "not_verified", label: "Not verified" },
] as const;

export const PAYOUT_TERMS = [
  { value: "weekly", label: "Weekly" },
  { value: "fortnightly", label: "Fortnightly" },
  { value: "monthly", label: "Monthly" },
  { value: "per_job", label: "Per job" },
] as const;

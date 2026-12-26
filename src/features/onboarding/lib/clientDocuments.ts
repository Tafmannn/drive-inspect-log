/** The documents kept for a customer. */
import type { DocumentSlot } from "../hooks/useOnboardingDocuments";

export const CLIENT_DOC_SLOTS: DocumentSlot[] = [
  { documentType: "signed_terms", label: "Signed terms of business", required: true },
  { documentType: "rate_card", label: "Agreed rate card" },
  { documentType: "insurance_cert", label: "Insurance certificate", needsExpiry: true },
];

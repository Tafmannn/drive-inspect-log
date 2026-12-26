/** The documents an organisation can put on file. None is required to finish set-up. */
import type { DocumentSlot } from "../components/DocumentsUploader";

export const ORG_DOCUMENT_SLOTS: DocumentSlot[] = [
  { documentType: "incorporation", label: "Certificate of incorporation" },
  { documentType: "vat_certificate", label: "VAT certificate" },
  { documentType: "operator_licence", label: "Operator licence", needsExpiry: true },
];

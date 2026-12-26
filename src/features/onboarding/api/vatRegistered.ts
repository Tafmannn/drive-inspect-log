/** The business-level VAT switch. Off means invoices carry no VAT at all. */
import { supabase } from "@/integrations/supabase/client";

export async function saveVatRegistered(orgId: string, next: boolean): Promise<void> {
  const { error } = await supabase.from("organisations").update({ vat_registered: next }).eq("id", orgId);
  if (error) throw error;
}

export const vatSavedText = (next: boolean) => ({
  title: next ? "VAT turned on" : "VAT turned off",
  description: next
    ? "New invoices will charge VAT. Invoices already created are not changed."
    : "New invoices will not charge VAT. Invoices already created are not changed.",
});

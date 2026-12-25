/** A client's details as one form. Only what was changed is saved, so nothing else on the record is touched. */
import { useMemo, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { updateClient, upsertClientRateCard, type ClientRateCardRow, type ClientUpdate } from "@/lib/clientApi";
import { normaliseBillingMethod } from "@/lib/billingMethod";
import { normaliseFuelPolicy } from "@/lib/fuelPolicy";
import { looksLikeEmail } from "./clientWords";
import { clientName, invoiceAddress, mainPhone, type ClientRow } from "./clients";
import { useRefreshClients } from "./useClientsDesk";

const s = (v: string | number | null | undefined) => (v == null ? "" : String(v));

export function clientForm(row: ClientRow, rates: ClientRateCardRow | null | undefined) {
  return {
    company: clientName(row), trading_name: s(row.trading_name), client_type: s(row.client_type), company_number: s(row.company_number), vat_number: s(row.vat_number), website: s(row.website),
    contact_name: s(row.contact_name), contact_email: s(row.contact_email), contact_mobile: s(row.contact_mobile), main_phone: s(mainPhone(row)), email: s(row.email),
    billing_method: normaliseBillingMethod(row.billing_method) as string, billing_email: s(row.billing_email), billing_address: s(invoiceAddress(row)), payment_terms: s(row.payment_terms), credit_limit: s(row.credit_limit),
    po_required: row.po_required === true, fuel_policy: normaliseFuelPolicy(row.fuel_policy) as string,
    rate_type: s(row.rate_type), rate_value: s(row.rate_value), minimum_charge: s(row.minimum_charge),
    signature_required: row.signature_required === true, opening_hours: s(row.opening_hours), handover_requirements: s(row.handover_requirements), notes: s(row.notes),
    card_on: !!rates?.rate_card_active, card_mile: s(rates?.rate_per_mile), card_minimum: s(rates?.minimum_charge), card_flat: s(rates?.agreed_price), card_waiting: s(rates?.waiting_rate_per_hour), card_notes: s(rates?.rate_card_notes),
  };
}
export type ClientForm = ReturnType<typeof clientForm>;
export type TextKey = { [K in keyof ClientForm]: ClientForm[K] extends string ? K : never }[keyof ClientForm];

/** Money boxes, and what each is called when it can't be read. */
const AMOUNTS: Partial<Record<TextKey, string>> = { credit_limit: "credit limit", rate_value: "rate", minimum_charge: "minimum charge", card_mile: "rate per mile", card_minimum: "minimum charge for suggestions", card_flat: "fixed price", card_waiting: "waiting rate" };
const EMAILS: Partial<Record<TextKey, string>> = { billing_email: "email for invoices", contact_email: "contact email", email: "general email" };
const amount = (v: string) => (v.trim() ? Number(v) : null);

/** What stops it being saved, one line each. */
export function formProblems(form: ClientForm): string[] {
  const out = form.company.trim() ? [] : ["Add the company name."];
  for (const [key, label] of Object.entries(EMAILS)) { const v = form[key as TextKey].trim(); if (v && !looksLikeEmail(v)) out.push(`Check the ${label}.`); }
  for (const [key, label] of Object.entries(AMOUNTS)) { const n = amount(form[key as TextKey]); if (n != null && !(Number.isFinite(n) && n >= 0)) out.push(`The ${label} must be a number, and not below zero.`); }
  return out;
}

/** The changes, as they are stored. */
export function clientChanges(was: ClientForm, now: ClientForm, row: ClientRow): { client: Record<string, unknown>; ratesChanged: boolean } {
  const client: Record<string, unknown> = {};
  let ratesChanged = false;
  for (const key of Object.keys(now) as (keyof ClientForm)[]) {
    if (was[key] === now[key]) continue;
    if (key.startsWith("card_")) { ratesChanged = true; continue; }
    const value = now[key];
    const stored = typeof value === "boolean" ? value : key in AMOUNTS ? amount(value) : value.trim() || null;
    client[key] = stored;
    // Older screens keep these under a second name, and invoices fall back to it, so both change together.
    if (key === "main_phone") client.phone = stored;
    if (key === "billing_address") client.address = stored;
    if (key === "company" && (!row.name?.trim() || row.name.trim() === was.company)) client.name = stored;
  }
  return { client, ratesChanged };
}

export function useClientForm(row: ClientRow, rates: ClientRateCardRow | null | undefined) {
  const [was, setWas] = useState(() => clientForm(row, rates));
  const [form, setForm] = useState(was);
  const [saving, setSaving] = useState(false);
  const refresh = useRefreshClients();
  const { client, ratesChanged } = useMemo(() => clientChanges(was, form, row), [was, form, row]);
  const changed = Object.keys(client).length > 0 || ratesChanged;

  const save = async (): Promise<boolean> => {
    setSaving(true);
    try {
      if (Object.keys(client).length) await updateClient(row.id, client as ClientUpdate);
      if (ratesChanged) {
        await upsertClientRateCard(row.id, {
          rate_card_active: form.card_on, rate_per_mile: amount(form.card_mile), minimum_charge: amount(form.card_minimum), agreed_price: amount(form.card_flat),
          waiting_rate_per_hour: amount(form.card_waiting), rate_card_notes: form.card_notes.trim() || null,
        });
      }
      setWas(form);
      return true;
    } catch (err) {
      const said = (err as Error).message;
      toast({ title: "Not everything was saved", description: /billing_method/.test(said) ? "Self-billing isn't switched on in the database yet. Set them back to being invoiced by you, then save the rest." : said, variant: "destructive" });
      return false;
    } finally {
      setSaving(false);
      void refresh();
    }
  };
  return { form, setForm, changed, saving, save, undo: () => setForm(was), problems: formProblems(form) };
}

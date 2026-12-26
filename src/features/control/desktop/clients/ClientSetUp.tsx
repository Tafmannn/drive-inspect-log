/** A client's details on one page. The phone asks for the same things in steps. */
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { toast } from "@/hooks/use-toast";
import { BILLING_METHOD_HELP, BILLING_METHOD_LABEL, BILLING_METHODS, normaliseBillingMethod } from "@/lib/billingMethod";
import { FUEL_POLICIES, FUEL_POLICY_HELP, FUEL_POLICY_LABEL, normaliseFuelPolicy } from "@/lib/fuelPolicy";
import type { ClientRateCardRow } from "@/lib/clientApi";
import { CLIENT_DOC_SLOTS } from "@/features/onboarding/lib/clientDocuments";
import { ChoiceField, Field, FieldGroup, LongField, SaveRow } from "../admin/fields";
import { Card, Go } from "../job/parts";
import { Failed, Loading, Page } from "../platform/parts";
import { DocumentsCard } from "../records/DocumentsCard";
import { SaveBar, Tick } from "../records/parts";
import { useGoToHash } from "../records/useGoToHash";
import { CLIENT_TYPES, clientHref, clientName, CLIENTS, RATES, TERMS, type ClientRow } from "./clients";
import { useClientForm, type TextKey } from "./useClientForm";
import { useClientRecord } from "./useClientsDesk";

/** Keeps a value the list doesn't offer, so opening the form never changes it. */
const withSaved = (options: readonly (readonly [string, string])[], saved: string, blank: string) => [["", blank] as const, ...options, ...(saved && !options.some(([k]) => k === saved) ? [[saved, saved] as const] : [])];
const Hint = ({ children }: { children: string }) => <p className="mt-1 text-xs text-muted-foreground">{children}</p>;

function Form({ row, rates, isNew }: { row: ClientRow; rates: ClientRateCardRow | null | undefined; isNew: boolean }) {
  const navigate = useNavigate();
  const { form, setForm, changed, saving, save, undo, problems } = useClientForm(row, rates);
  const [tried, setTried] = useState(false);
  useGoToHash(true);
  const set = (key: keyof typeof form) => (v: string | boolean) => setForm((f) => ({ ...f, [key]: v }));
  const text = (key: TextKey, label: string, type?: string, required?: boolean) => <Field label={label} type={type} required={required} value={form[key]} onChange={set(key)} />;
  const email = (key: TextKey, label: string) => <div>{text(key, label, "email")}<EmailTypoHint value={form[key]} onAccept={set(key)} /></div>;
  const selfBilled = form.billing_method === "self_billed";
  const ratesUnknown = rates === undefined;
  const submit = async () => {
    setTried(true);
    if (problems.length || !(await save())) return;
    toast({ title: "Client details saved", variant: "success" });
    void navigate(clientHref(row.id), { replace: true });
  };
  return (
    <Page
      title={`${clientName(row)} details`} detail={isNew ? "They're on your list. Add what you have now and come back for the rest." : "Change what you need, then save once at the bottom."}
      tools={<Go to={clientHref(row.id)}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to client</Go>}
    >
      <Card title="The business">
        <div className="space-y-4">
          <FieldGroup>
            {text("company", "Company", undefined, true)}{text("trading_name", "Trades as")}
            <ChoiceField label="Type of client" value={form.client_type} onChange={set("client_type")} options={withSaved(CLIENT_TYPES, form.client_type, "Not set")} />{text("website", "Website", "url")}
            {text("company_number", "Company number")}{text("vat_number", "VAT number")}
          </FieldGroup>
          <FieldGroup title="Who to speak to">{text("contact_name", "Name")}{text("contact_mobile", "Mobile", "tel")}{email("contact_email", "Email")}{text("main_phone", "Main phone", "tel")}</FieldGroup>
        </div>
      </Card>
      <div id="invoicing" className="scroll-mt-4">
        <Card title="Invoicing">
          <div className="space-y-4">
            <FieldGroup>
              <div><ChoiceField label="Who raises the invoice" value={form.billing_method} onChange={set("billing_method")} options={BILLING_METHODS.map((m) => [m, BILLING_METHOD_LABEL[m]] as const)} /><Hint>{BILLING_METHOD_HELP[normaliseBillingMethod(form.billing_method)].replace(/ — record/, ". Record")}</Hint></div>
              <div><ChoiceField label="Fuel" value={form.fuel_policy} onChange={set("fuel_policy")} options={FUEL_POLICIES.map((p) => [p, FUEL_POLICY_LABEL[p]] as const)} /><Hint>{FUEL_POLICY_HELP[normaliseFuelPolicy(form.fuel_policy)]}</Hint></div>
              <div>{email("billing_email", "Email for invoices")}{!form.billing_email.trim() && <Hint>{form.email.trim() ? "Until you add one, invoices go to their general email." : selfBilled ? "Not needed while they raise the invoices." : "Without one, an invoice can't be emailed."}</Hint>}</div>
              {email("email", "General email")}
            </FieldGroup>
            <LongField label="Invoice address" value={form.billing_address} onChange={set("billing_address")} />
            <FieldGroup>
              <div><ChoiceField label="Payment terms" value={form.payment_terms} onChange={set("payment_terms")} options={withSaved(TERMS, form.payment_terms, "Not set")} /><Hint>Sets the due date on their invoices.</Hint></div>
              {text("credit_limit", "Credit limit (£)", "number")}
              <Tick label="They need a purchase order number" hint="An invoice can't be made without one." checked={form.po_required} onChange={set("po_required")} />
            </FieldGroup>
          </div>
        </Card>
      </div>
      <Card title="What you charge">
        <div className="space-y-4">
          <FieldGroup title="Agreed with them">
            <ChoiceField label="Charged" value={form.rate_type} onChange={set("rate_type")} options={withSaved(RATES, form.rate_type, "Not set")} />{text("rate_value", "Rate (£)", "number")}
            {text("minimum_charge", "Least you charge (£)", "number")}
          </FieldGroup>
          {ratesUnknown ? <p className="border-t pt-4 text-[13px] text-muted-foreground">The rates used for price suggestions couldn't be read, so they are left as they are.</p> : (
            <>
              <FieldGroup title="For price suggestions">
                <div className="col-span-2"><Tick label="Use these when suggesting a price" hint="They only change suggestions. Prices and invoices are never filled in from them." checked={form.card_on} onChange={set("card_on")} /></div>
                {text("card_mile", "Per mile (£)", "number")}{text("card_minimum", "Least for any job (£)", "number")}{text("card_flat", "Fixed price for every job (£)", "number")}{text("card_waiting", "Waiting, per hour (£)", "number")}
              </FieldGroup>
              <LongField label="Notes about these rates" value={form.card_notes} onChange={set("card_notes")} />
            </>
          )}
        </div>
      </Card>
      <Card title="Deliveries and notes">
        <div className="space-y-4">
          <FieldGroup>{text("opening_hours", "Opening hours")}<div className="self-end pb-2"><Tick label="Their customer must sign at delivery" checked={form.signature_required} onChange={set("signature_required")} /></div></FieldGroup>
          <LongField label="What they need at handover, such as keys or ID checks" value={form.handover_requirements} onChange={set("handover_requirements")} />
          <LongField label="Notes only admins see" value={form.notes} onChange={set("notes")} />
        </div>
      </Card>
      <DocumentsCard orgId={row.org_id} owner="client" id={row.id} slots={CLIENT_DOC_SLOTS} />
      <SaveBar>
        {tried && problems.length > 0 && <p role="alert" className="mb-2 text-[13px] font-semibold text-destructive">{problems.join(" ")}</p>}
        <SaveRow label="Save details" changed={changed} saving={saving} onSave={() => void submit()} onUndo={() => { undo(); setTried(false); }} />
      </SaveBar>
    </Page>
  );
}

export function ClientSetUp() {
  const { clientId = "" } = useParams();
  const [params] = useSearchParams();
  const { data, isError, refetch } = useClientRecord(clientId);
  const back = <Go to={CLIENTS}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All clients</Go>;
  if (isError && !data) return <Page title="Client details" tools={back}><Failed noun="this client's details" retry={refetch} /></Page>;
  if (!data) return <Page title="Client details" tools={back}><Loading rows={6} /></Page>;
  if (!data.record) return <Page title="This client isn't here" detail="They may have been removed, or the link is wrong." tools={back} />;
  return <Form key={data.record.id} row={data.record} rates={data.rates} isNew={params.get("created") === "1"} />;
}

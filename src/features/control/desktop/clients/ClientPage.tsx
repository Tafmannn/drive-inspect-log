/** One client: what they need, how they are invoiced and charged, their files, and who can sign in to the portal. */
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { useArchiveClient, useRestoreClient } from "@/hooks/useClients";
import { formatGbp } from "@/lib/formatDisplay";
import { normaliseFuelPolicy } from "@/lib/fuelPolicy";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { CLIENT_DOC_SLOTS } from "@/features/onboarding/lib/clientDocuments";
import { quiet } from "../JobAdvice";
import { inSentence } from "../jobs/jobLines";
import { Act, Card, Go, textLink } from "../job/parts";
import { Failed, Loading, Page, PanelLoading, PanelSection } from "../platform/parts";
import { dayText, listText } from "../platform/when";
import { DocumentsCard } from "../records/DocumentsCard";
import { Details } from "../records/parts";
import { ClientAdvice, ClientContact, ClientFacts } from "./ClientList";
import { clientEditHref, clientLine, clientName, CLIENTS, headingOf, invoiceAddress, RATES, termsText, typeText, type ClientLine } from "./clients";
import { suggestionRates } from "./clientWords";
import { PortalCard } from "./PortalCard";
import { useClientRecord, useClientsDesk, useRefreshClients } from "./useClientsDesk";

const money = (v: number | null | undefined) => (v == null ? null : formatGbp(Number(v)));

function ArchiveAction({ line }: { line: ClientLine }) {
  const archive = useArchiveClient();
  const restore = useRestoreClient();
  const refresh = useRefreshClients();
  const run = async (how: typeof archive, done: string, failed: string) => {
    try { await how.mutateAsync(line.id); toast({ title: done, variant: "success" }); } catch (e) { toast({ title: failed, description: (e as Error).message, variant: "destructive" }); }
    void refresh();
  };
  if (line.gone) return <Act disabled={restore.isPending} onClick={() => void run(restore, `${line.name} is back on your list`, "They weren't brought back")}>Bring them back</Act>;
  const open = [line.owed?.count && "money owed", line.bill?.jobs && "work to bill"].filter((v): v is string => !!v);
  return (
    <ConfirmAction
      title={`Archive ${line.name}?`} confirm="Archive"
      description={`They leave your current list and nobody new can be invited to their portal. Their jobs and invoices stay as they are, and you can bring them back.${open.length ? ` They still have ${listText(open)}.` : ""}`}
      onConfirm={() => void run(archive, `${line.name} is archived`, "They weren't archived")}
      trigger={<Button type="button" size="sm" variant="outline" className={quiet} disabled={archive.isPending}>Archive</Button>}
    />
  );
}

export function ClientPage() {
  const { clientId = "" } = useParams();
  const [params] = useSearchParams();
  const { lines, loading, failed, retry, missing, today } = useClientsDesk();
  const { data, isError, refetch } = useClientRecord(clientId);
  const to = resolveBackTarget(params, CLIENTS);
  const back = <Go to={to}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />{to.startsWith(CLIENTS) ? "All clients" : "Back"}</Go>;
  if (isError && !data) return <Page title="Client" tools={back}><Failed noun="this client" retry={refetch} /></Page>;
  if (!data || (loading && !failed)) return <Page title="Client" tools={back} panelLabel="What they need" panel={<PanelLoading />}><Loading rows={6} /></Page>;
  const { record, rates } = data;
  if (!record) return <Page title="This client isn't here" detail="They may have been removed, or the link is wrong." tools={back} />;

  const line = lines?.find((l) => l.id === clientId) ?? clientLine(record, null, null);
  const suggested = suggestionRates(rates);
  const email = record.billing_email?.trim() || null;
  const site = record.website?.trim();
  return (
    <Page
      title={clientName(record)} panelLabel="What they need"
      detail={[typeText(record.client_type), record.trading_name && `trades as ${record.trading_name}`, record.created_at && `added ${inSentence(dayText(record.created_at, today))}`, line.gone && "archived"].filter(Boolean).join(", ")}
      missing={failed ? [...missing, { text: "What they owe and what is ready to bill couldn't be checked.", retry }] : missing}
      tools={<>{back}<ArchiveAction line={line} /><Go to={clientEditHref(clientId)} main={!line.needs.length}>Edit details</Go></>}
      panel={<>
        <PanelSection><h3 className="text-[15px] font-semibold leading-5">{headingOf(line)}</h3><ClientFacts line={line} /><ClientAdvice line={line} /></PanelSection>
        <ClientContact line={line} />
      </>}
    >
      <Card title="Invoicing">
        <Details rows={[
          ["Who raises the invoice", line.selfBilled ? "They do, and send us the paid copy" : "We do"],
          ["Payment terms", termsText(record.payment_terms), "Not set, so invoices have no due date"],
          ["Email for invoices", email ?? (record.email?.trim() ? `${record.email.trim()}, their general email` : null)],
          ["Invoice address", invoiceAddress(record) && <span className="whitespace-pre-line">{invoiceAddress(record)}</span>],
          ["Purchase order", record.po_required ? "Needed on every invoice" : "Not needed"], ["Fuel", normaliseFuelPolicy(record.fuel_policy) === "included" ? "Included in the price" : "Added to the invoice"],
          ["Credit limit", money(record.credit_limit), "None set"], ["VAT number", record.vat_number],
        ]} />
      </Card>
      <Card title="What you charge">
        <Details rows={[
          ["Charged", RATES.find(([k]) => k === record.rate_type)?.[1] ?? record.rate_type, "Not set"], ["Rate", money(record.rate_value), "Not set"],
          ["Least you charge", money(record.minimum_charge), "Not set"], ["Used for price suggestions", suggested.known ? suggested.text : null, suggested.text],
        ]} />
      </Card>
      <Card title="The business and deliveries">
        <Details rows={[
          ["Company number", record.company_number], ["Website", site && <a className={textLink} href={/^https?:\/\//i.test(site) ? site : `https://${site}`} target="_blank" rel="noreferrer">{site.replace(/^https?:\/\//i, "")}</a>],
          ["Signature at delivery", record.signature_required ? "Their customer must sign" : "Not marked as needed"], ["Opening hours", record.opening_hours],
          ["At handover", record.handover_requirements, "Nothing noted"], ["Notes", record.notes, "None"],
        ]} />
      </Card>
      <DocumentsCard orgId={record.org_id} owner="client" id={record.id} slots={CLIENT_DOC_SLOTS} />
      <PortalCard clientId={record.id} name={record.contact_name} email={record.contact_email} />
    </Page>
  );
}

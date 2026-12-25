/** Every client, whoever owes money or can't be invoiced first, with the selected one at the side. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, Go, textLink } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Filter, Loading, Note, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { listText } from "../platform/when";
import { useListAddress } from "../platform/useListAddress";
import { billText, clientEditHref, clientFacts, clientHref, clientsHeadline, findClients, gapsOf, headingOf, LINK_JOBS, SHOW_CLIENTS, termsText, typeText, type ClientLine, type ShowClients } from "./clients";
import { NewClient } from "./NewClient";
import { useClientsDesk } from "./useClientsDesk";

const billHref = (id: string) => `/control/invoice-prep?clientId=${id}`;

export function ClientAdvice({ line }: { line: ClientLine }) {
  const gaps = gapsOf(line);
  const late = !!line.owed?.late;
  const bill = line.bill;
  if (late) {
    return (
      <Suggestion title="Ask them when it will be paid" reason={line.phone || line.email ? undefined : "There is no phone number or email on their record."}>
        {line.phone && <a className="inline-flex h-[34px] items-center rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90" href={`tel:${line.phone.replace(/\s/g, "")}`}>Call {line.phone}</a>}
        <Go to="/control/invoice-prep" main={!line.phone}>See the invoices</Go>
      </Suggestion>
    );
  }
  if (gaps.length) return <Suggestion title={`Add ${listText(gaps)}`} reason={bill?.jobs ? "They have finished work waiting to be billed." : "It saves holding up their next invoice."}><Go to={clientEditHref(line.id, "invoicing")} main>Add {gaps.length === 1 ? "it" : "them"} now</Go></Suggestion>;
  if (line.gone) return null;
  if (bill?.jobs) {
    const unpriced = bill.unpriced === bill.jobs;
    return (
      <Suggestion title={line.selfBilled ? "Record the invoice they raised" : unpriced ? "Set the prices, then bill them" : "Bill their finished work"} reason={line.selfBilled ? "Until then the income isn't in your accounts." : bill.unpriced && !unpriced ? `${plural(bill.unpriced, "job")} can't go on until a price is set.` : undefined}>
        <Go to={billHref(line.id)} main>{line.selfBilled ? "Record their invoice" : "Prepare invoice"}</Go>
      </Suggestion>
    );
  }
  return null;
}

export const ClientFacts = ({ line }: { line: ClientLine }) => <Facts>{clientFacts(line).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>;

export function ClientContact({ line }: { line: ClientLine }) {
  return (
    <PanelSection title="Contact">
      <dl className="space-y-2">
        <Pair label="Person" tone={line.person ? undefined : "muted"}>{line.person ?? <span className="font-normal">Not added</span>}</Pair>
        <Pair label="Phone" tone={line.phone ? undefined : "muted"}>{line.phone ? <a className={textLink} href={`tel:${line.phone.replace(/\s/g, "")}`}>{line.phone}</a> : <span className="font-normal">Not added</span>}</Pair>
        <Pair label="Email" tone={line.email ? undefined : "muted"}>{line.email ? <a className={textLink} href={`mailto:${line.email}`}>{line.email}</a> : <span className="font-normal">Not added</span>}</Pair>
      </dl>
    </PanelSection>
  );
}

function ClientPanel({ line, from }: { line: ClientLine; from: string }) {
  return (
    <>
      <PanelSection>
        <div className="mb-3 min-w-0">
          <p className="break-words text-[15px] font-semibold leading-5">{line.name}</p>
          <p className="text-xs text-muted-foreground">{[typeText(line.row.client_type), line.row.trading_name && `trading as ${line.row.trading_name}`, line.gone && "archived"].filter(Boolean).join(", ") || "Type not set"}</p>
        </div>
        <h3 className="text-[15px] font-semibold leading-5">{headingOf(line)}</h3>
        <ClientFacts line={line} />
        <ClientAdvice line={line} />
        <div className="flex flex-wrap gap-2"><Go to={clientHref(line.id, from)}>Open client</Go><Go to={clientEditHref(line.id)}>Edit details</Go></div>
      </PanelSection>
      <ClientContact line={line} />
    </>
  );
}

export function ClientList() {
  const { lines, loading, failed, retry, missing, checked, unattached, unlinked } = useClientsDesk();
  const { params, search, setSearch, show: showBy, from } = useListAddress();
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const show = (SHOW_CLIENTS.find(([k]) => k === params.get("show"))?.[0] ?? "active") as ShowClients;
  const ready = !loading && !!lines;
  const shown = findClients(lines ?? [], show, search);
  const current = shown.find((l) => l.id === picked) ?? shown[0];
  const head = ready ? clientsHeadline(lines, checked) : { title: failed ? "Clients" : "Checking every client", detail: "" };
  const columns: Column<ClientLine>[] = [
    { label: "Client", width: "w-[30%]", cell: (l) => (<><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span>{(l.gone || l.person) && <span className="block truncate text-xs text-muted-foreground">{l.gone ? "Archived" : l.person}</span>}</>) },
    { label: "What they need", cell: (l) => l.needs[0] ? (
      <><span className={cn("block font-semibold", TONE[l.needs[0].tone])}>{l.needs[0].text}</span>{l.needs.length > 1 && <span className="block text-xs text-muted-foreground">and {plural(l.needs.length - 1, "more thing")}</span>}</>
    ) : <span className="text-muted-foreground">Nothing</span> },
    { label: "To bill", width: "w-[20%]", cell: (l) => { const t = billText(l.bill); return <><span className={cn("block tabular-nums", !l.bill?.jobs && "text-muted-foreground")}>{t.main}</span>{t.sub && <span className="block text-xs text-muted-foreground">{t.sub}</span>}</>; } },
    { label: "Owes", width: "w-[17%]", cell: (l) => !l.owed ? <span className="text-muted-foreground">Not checked</span> : l.owed.count ? <><span className="block tabular-nums">{formatGbp(l.owed.total)}</span><span className="block text-xs text-muted-foreground">{plural(l.owed.count, "invoice")}</span></> : <span className="text-muted-foreground">Nothing</span> },
    { label: "Pays in", width: "w-[104px]", className: "cc-plat__setup", cell: (l) => l.selfBilled ? <span className="text-muted-foreground">Bills itself</span> : termsText(l.row.payment_terms) ?? <span className="text-muted-foreground">Not set</span> },
  ];
  const nobody: Record<ShowClients, string> = {
    active: "No current clients yet.", needs: "No client needs anything right now.", owes: checked.owed ? "Nobody owes anything." : "What they owe couldn't be checked.",
    bill: checked.bill ? "All finished work has been billed." : "Finished work couldn't be checked.", archived: "No clients are archived.",
  };
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected client" missing={missing}
      tools={<><Go to={LINK_JOBS}>Link jobs</Go><Act main onClick={() => setAdding(true)}><Plus aria-hidden className="h-3.5 w-3.5" />New client</Act></>}
      panel={failed ? null : !ready ? <PanelLoading /> : current ? <ClientPanel key={current.id} line={current} from={from} /> : undefined}
    >
      {ready && unlinked > 0 && <Note>{plural(unlinked, "finished job")} {unlinked === 1 ? "isn't" : "aren't"} linked to a client, so {unlinked === 1 ? "it isn't" : "they aren't"} in these figures. <Link to={LINK_JOBS} className={textLink}>Link {unlinked === 1 ? "it" : "them"}</Link></Note>}
      {ready && unattached > 0 && <Note>{plural(unattached, "unpaid invoice")} {unattached === 1 ? "isn't" : "aren't"} attached to a client record, so {unattached === 1 ? "it isn't" : "they aren't"} counted here. <Link to="/control/invoice-prep" className={textLink}>See invoices</Link></Note>}
      {failed ? <Failed noun="clients" retry={retry} /> : !ready ? <Loading rows={5} row="h-12" /> : (
        <TableCard
          title="Clients" rows={shown} rowId={(l) => l.id} name={(l) => `Open ${l.name}`} columns={columns} href={(l) => clientHref(l.id, from)}
          side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find a client" value={search} onChange={setSearch} /><Pick label="Which clients" value={show} onChange={(v) => showBy({ show: v === "active" ? "" : v })} options={[...SHOW_CLIENTS]} /></div>}
          selected={current?.id ?? null} onSelect={setPicked}
          empty={search.trim() ? `No client matches “${search.trim()}”.` : nobody[show]}
        />
      )}
      <NewClient open={adding} onOpenChange={setAdding} />
    </Page>
  );
}

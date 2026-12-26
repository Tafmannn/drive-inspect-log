/** Jobs with no client, grouped by what each one says, with the client each probably belongs to. Nothing is linked until it is pressed. */
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { LINK_JOBS_KEY, useLinkJobs } from "@/features/clients/hooks/useLinkJobs";
import { ukToday } from "@/lib/collectionDate";
import { getStatusStyle } from "@/lib/statusConfig";
import { ChoiceField } from "../admin/fields";
import { Fact, Facts, small } from "../JobAdvice";
import { Act, Go } from "../job/parts";
import { inSentence } from "../jobs/jobLines";
import { plural } from "../planTime";
import { Failed, Loading, Page, PanelLoading, PanelSection, TableCard, type Column } from "../platform/parts";
import { dayText } from "../platform/when";
import { clientName, CLIENTS } from "./clients";
import { linkHeadline, recordedAs, type Group } from "./clientWords";
import { NewClient } from "./NewClient";
import { useRefreshClients } from "./useClientsDesk";

const NONE = "none";
const keyOf = (g: Group) => g.key || NONE;
const reasonText = (g: Group) => (g.suggestion?.confidence === "exact" ? (g.suggestion.reason === "Same email address" ? "The email is the same" : "The company name is the same") : /contact/i.test(g.suggestion?.reason ?? "") ? "Only the contact's name matches, so check it" : "The name is spelt slightly differently, so check it");

function GroupPanel({ group, desk, onNew }: { group: Group; desk: ReturnType<typeof useLinkJobs>; onNew: () => void }) {
  const { clients, clientsById, clientFor, jobsFor, setChosenClient, setChosenJobs, link, linkAllExact } = desk;
  const refresh = useRefreshClients();
  const today = ukToday();
  const client = clientFor(group);
  const ticked = jobsFor(group);
  const all = ticked.length === group.jobs.length;
  const busy = link.isPending || linkAllExact.isPending;
  const chosen = clientsById.get(client);
  const flip = (id: string) => setChosenJobs((now) => ({ ...now, [group.key]: ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id] }));
  return (
    <>
      <PanelSection>
        <h3 className="break-words text-[15px] font-semibold leading-5">{recordedAs(group)}</h3>
        <Facts>
          {group.key && group.company && group.contact && <Fact tone="none">The contact on these jobs is {group.contact}</Fact>}
          {group.suggestion ? <Fact tone={group.suggestion.confidence === "exact" ? "ok" : "alert"}>{reasonText(group)}</Fact>
            : <Fact tone="none">{group.key ? "No client matches, so choose one or add it" : "Tick the jobs that belong to one client, then choose the client"}</Fact>}
        </Facts>
        <ChoiceField label="Link to" value={client} onChange={(v) => setChosenClient((now) => ({ ...now, [group.key]: v }))} options={[["", "Choose a client"], ...clients.map((c) => [c.id, `${clientName({ name: c.name ?? "", company: c.company })}${c.is_active === false ? " (archived)" : ""}`] as const)]} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" className={small} disabled={busy || !client || !ticked.length} onClick={() => link.mutate({ jobIds: ticked, clientId: client, groupKey: group.key }, { onSuccess: () => void refresh() })}>
            <span className="truncate">{link.isPending ? "Linking" : `Link ${plural(ticked.length, "job")}`}</span>
          </Button>
          <Act onClick={onNew} disabled={busy}>Add a new client</Act>
        </div>
        {chosen && ticked.length > 0 && <p className="text-xs text-muted-foreground">Anyone at {clientName({ name: chosen.name ?? "", company: chosen.company })} who can sign in to the portal will see {ticked.length === 1 ? "this job" : "these jobs"}.</p>}
      </PanelSection>
      <PanelSection title={plural(group.jobs.length, "job")}>
        {group.jobs.length > 1 && <button type="button" className="text-[13px] font-semibold text-primary hover:underline" onClick={() => setChosenJobs((now) => ({ ...now, [group.key]: all ? [] : group.jobs.map((j) => j.id) }))}>{all ? "Untick all" : "Tick all"}</button>}
        <ul className="divide-y">
          {group.jobs.map((j) => (
            <li key={j.id}>
              <label className="flex cursor-pointer items-start gap-2.5 py-2 text-[13px] leading-[18px]">
                <input type="checkbox" className="mt-px h-4 w-4 shrink-0 accent-primary" checked={ticked.includes(j.id)} onChange={() => flip(j.id)} />
                <span className="min-w-0">
                  <span className="font-semibold">{j.vehicle_reg || "No registration"}</span>{(j.vehicle_make || j.vehicle_model) && <span className="text-muted-foreground"> {[j.vehicle_make, j.vehicle_model].filter(Boolean).join(" ")}</span>}
                  <span className="block text-xs text-muted-foreground">{[j.external_job_number, j.pickup_city && j.delivery_city && `${j.pickup_city} to ${j.delivery_city}`, j.status && getStatusStyle(j.status).label.toLowerCase(), `added ${inSentence(dayText(ukToday(new Date(j.created_at)), today))}`].filter(Boolean).join(", ")}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </PanelSection>
    </>
  );
}

export function LinkJobs() {
  const desk = useLinkJobs();
  const { jobsQ, clientsQ, groups, clientFor, clientsById, setChosenClient, linkAllExact, link, exactJobCount, exactClientCount } = desk;
  const qc = useQueryClient();
  const refresh = useRefreshClients();
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState<Group | null>(null);
  const failed = (jobsQ.isError && !jobsQ.data) || (clientsQ.isError && !clientsQ.data);
  const ready = !!jobsQ.data && !!clientsQ.data;
  const current = groups.find((g) => keyOf(g) === picked) ?? groups[0];
  const head = ready ? linkHeadline(jobsQ.data!.length, exactJobCount) : { title: failed ? "Link jobs to clients" : "Checking every job", detail: "" };
  const columns: Column<Group>[] = [
    { label: "The job says", width: "w-[38%]", cell: (g) => <><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{recordedAs(g)}</span>{g.key && g.company && g.contact && <span className="block truncate text-xs text-muted-foreground">{g.contact}</span>}</> },
    { label: "Jobs", width: "w-[72px]", cell: (g) => <span className="tabular-nums">{g.jobs.length}</span> },
    { label: "Link to", cell: (g) => {
      const c = clientsById.get(clientFor(g));
      if (!c) return <span className="text-muted-foreground">{g.key ? "Nobody matches" : "Choose for each job"}</span>;
      const own = clientFor(g) !== g.suggestion?.clientId;
      return <><span className="block break-words font-semibold">{clientName({ name: c.name ?? "", company: c.company })}</span><span className={`block text-xs ${!own && g.suggestion?.confidence === "likely" ? "text-warning" : "text-muted-foreground"}`}>{own ? "Your choice" : g.suggestion?.confidence === "exact" ? "Exact match" : "Check this one"}</span></>;
    } },
  ];
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected jobs"
      tools={<>
        <Go to={CLIENTS}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All clients</Go>
        {exactJobCount > 0 && (
          <ConfirmAction
            title={`Link ${plural(exactJobCount, "job")} to ${exactClientCount === 1 ? "their client" : `${exactClientCount} clients`}?`} confirm={`Link ${plural(exactJobCount, "job")}`}
            description="Only the ones where the company name or email is exactly the same. Those clients will see the jobs in their portal. Anything you need to check is left alone."
            onConfirm={() => linkAllExact.mutate(undefined, { onSettled: () => void refresh() })}
            trigger={<Button type="button" size="sm" className={small} disabled={linkAllExact.isPending || link.isPending}>{linkAllExact.isPending ? "Linking" : `Link ${exactJobCount === 1 ? "the exact match" : `all ${exactJobCount} exact matches`}`}</Button>}
          />
        )}
      </>}
      panel={failed || (ready && !groups.length) ? null : !ready ? <PanelLoading /> : current && <GroupPanel key={keyOf(current)} group={current} desk={desk} onNew={() => setAdding(current)} />}
    >
      {failed ? <Failed noun="jobs without a client" retry={() => Promise.all([jobsQ.refetch(), clientsQ.refetch()])} /> : !ready ? <Loading rows={5} row="h-12" /> : groups.length > 0 && (
        <TableCard title="Jobs with no client" rows={groups} rowId={keyOf} name={recordedAs} columns={columns} selected={current ? keyOf(current) : null} onSelect={setPicked} />
      )}
      <NewClient
        open={!!adding} onOpenChange={(open) => { if (!open) setAdding(null); }} company={adding ? adding.company || adding.contact : ""}
        onCreated={(c) => { if (adding) { setChosenClient((now) => ({ ...now, [adding.key]: c.id })); } setAdding(null); void qc.invalidateQueries({ queryKey: LINK_JOBS_KEY }); }}
      />
    </Page>
  );
}

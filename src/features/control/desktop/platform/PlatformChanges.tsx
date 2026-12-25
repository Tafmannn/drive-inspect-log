/** Who changed what, across every organisation, with what it was before. */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { ChangePanel, ChangeTable } from "./ChangeViews";
import { findChanges } from "./changes";
import { Choice, Failed, Filter, Loading, Page, PanelLoading, Pick } from "./parts";
import { CHANGE_CHOICES, type Which } from "./paths";
import { CHANGE_LIMIT, useChanges, useOrgNames, useOrgRows, useToday } from "./usePlatform";

const STEP = 50;

export function PlatformChanges() {
  const { nowMs, today } = useToday();
  const { changes, loading, failed, full, retry, missing } = useChanges();
  const orgs = useOrgRows();
  const orgName = useOrgNames();
  const [params, setParams] = useSearchParams();
  const orgId = params.get("org") ?? "";
  const put = (changed: Record<string, string>) => setParams(Object.fromEntries(Object.entries({ org: orgId, search, ...changed }).filter(([, v]) => v)), { replace: true });
  const { search, setSearch } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term }));
  const [which, setWhich] = useState<Which>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [limit, setLimit] = useState(STEP);

  const found = findChanges(changes ?? [], { accessAndMoney: which === "key", orgId: orgId || null, search }, orgName);
  const shown = found.slice(0, limit);
  const current = shown.find((c) => c.id === picked) ?? shown[0];
  const filtered = !!(orgId || search.trim() || which === "key");
  const ready = !loading && !!changes;

  return (
    <Page
      title="Changes" detail="Accounts, access, settings, invoices emailed and job corrections, newest first" missing={missing} panelLabel="Selected change"
      tools={<>
        <Filter label="Filter changes" value={search} onChange={setSearch} />
        <Pick label="Organisation" value={orgId} onChange={(org) => put({ org })} options={[["", "Every organisation"], ...(orgs.data ?? []).map((o) => [o.id, o.name] as const)]} />
        <Choice<Which> label="Which changes" options={CHANGE_CHOICES} value={which} onChange={setWhich} />
      </>}
      panel={failed ? null : !ready ? <PanelLoading /> : current ? <ChangePanel key={current.id} change={current} today={today} nowMs={nowMs} /> : filtered ? undefined : null}
    >
      {failed ? <Failed noun="changes" retry={retry} /> : !ready ? <Loading rows={8} /> : (
        <ChangeTable
          title={found.length === 1 ? "1 change" : `${found.length} changes`} changes={shown} today={today} nowMs={nowMs} selected={current?.id ?? null} onSelect={setPicked}
          empty={filtered ? "No changes match." : "No changes recorded yet."}
          foot={found.length > limit
            ? <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setLimit((n) => n + STEP)}>Show more</button>
            : full ? <span className="text-muted-foreground">Only the latest {CHANGE_LIMIT} account changes and {CHANGE_LIMIT} job corrections are listed.</span> : null}
        />
      )}
    </Page>
  );
}

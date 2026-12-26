/** Every organisation, most urgent first, with the selected one at the side. */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { plural } from "../planTime";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { NewOrganisation } from "./NewOrganisation";
import { OrgPanel, OrgTable } from "./OrgViews";
import { Choice, Failed, Filter, Loading, Page, PanelLoading } from "./parts";
import { useCreateShortcut } from "./useCreateShortcut";
import { useOrgLines, useToday } from "./usePlatform";

export function PlatformOrganisations() {
  const { today } = useToday();
  const { lines, loading, failed, retry, missing } = useOrgLines();
  const [params, setParams] = useSearchParams();
  const { search, setSearch } = useAddressSearch(params.get("search") ?? "", (term) => setParams(term ? { search: term } : {}, { replace: true }));
  const [which, setWhich] = useState<"all" | "needs">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(useCreateShortcut());

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (lines ?? []).filter((l) => (which === "all" || l.needs.length > 0)
    && words.every((w) => `${l.name} ${l.org.legal_name ?? ""} ${l.org.company_number ?? ""} ${l.org.main_contact_name ?? ""} ${l.org.main_contact_email ?? ""}`.toLowerCase().includes(w)));
  const current = shown.find((l) => l.id === picked) ?? shown[0];
  const needing = lines?.filter((l) => l.needs.length).length ?? 0;
  const ready = !loading && !!lines;

  return (
    <Page
      title="Organisations" missing={missing} panelLabel="Selected organisation"
      detail={ready ? `${plural(lines.length, "organisation")}${needing ? `, ${needing} ${needing === 1 ? "needs" : "need"} something` : ""}` : ""}
      tools={<><Filter label="Filter organisations" value={search} onChange={setSearch} /><Choice<"all" | "needs"> label="Which organisations" options={[["all", "All"], ["needs", "Needs something"]]} value={which} onChange={setWhich} /></>}
      panel={failed ? null : !ready ? <PanelLoading /> : current ? <OrgPanel key={current.id} line={current} /> : lines.length ? undefined : null}
    >
      {failed ? <Failed noun="organisations" retry={retry} /> : !ready ? <Loading rows={4} row="h-12" />
        : <OrgTable lines={shown} today={today} selected={current?.id ?? null} onSelect={setPicked} side={shown.length > 1 ? "Most urgent first" : null}
            empty={!lines.length ? undefined : words.length ? `No organisation matches “${search.trim()}”.` : "Nothing needs you right now."} />}
      <NewOrganisation open={adding} onOpenChange={setAdding} />
    </Page>
  );
}

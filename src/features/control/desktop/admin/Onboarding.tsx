/** Every driver onboarding form, the ones waiting for a decision first, with the selected one at the side. */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { useUserList } from "@/hooks/useUserManagement";
import { EMPLOYMENT_TYPES } from "@/lib/driverProfileConstants";
import { cn } from "@/lib/utils";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, textLink } from "../job/parts";
import { inSentence } from "../jobs/jobLines";
import { Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { assessForm, byStage, findForms, formsHeadline, STAGES, type FormLine } from "./onboarding";
import { Decide, OnboardingForm, PhotoFrame } from "./OnboardingForm";
import { PEOPLE_LIMIT, useOnboardingRecords } from "./useAdmin";
import { useDecide } from "./useOnboardingForm";

const employment = (value: string | null) => EMPLOYMENT_TYPES.find((t) => t.value === value)?.label;

function FormPanel({ line, onOpen }: { line: FormLine; onOpen: () => void }) {
  const decide = useDecide(line.id);
  const { record } = line;
  const added = line.photos.filter((p) => p.url);
  return (
    <>
      <PanelSection>
        <p className="break-words text-xs text-muted-foreground">{line.name}</p>
        <h3 className="!mt-0 text-[15px] font-semibold leading-5">{line.need?.headline ?? line.statusText}</h3>
        {added.length > 0 && <div className="grid grid-cols-3 items-start gap-2">{added.map((p) => <div key={p.key} className="min-w-0 space-y-1"><PhotoFrame photo={p} /><p className="text-xs text-muted-foreground">{p.label}</p></div>)}</div>}
        <Facts>{line.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        {line.status === "draft" && <Suggestion title={line.need!.text} reason={line.missing.length ? "Open the form to add them." : "Open the form and send it, so it can be approved."}><Act main onClick={onOpen}>Open form</Act></Suggestion>}
        {line.status === "pending_review" && !line.missing.length && <Suggestion title="Look at the photos, then approve" reason={line.waiting}><Decide line={line} decide={decide} busy={decide.isPending} /></Suggestion>}
        {line.status === "pending_review" && line.missing.length > 0 && <Suggestion title="Add the missing photos, then approve" reason={line.waiting}><Act main onClick={onOpen}>Add photos</Act></Suggestion>}
        {line.status !== "draft" && !(line.status === "pending_review" && line.missing.length) && <div><Act main={!line.need} onClick={onOpen}>Open form</Act></div>}
      </PanelSection>
      <PanelSection title="Contact">
        <dl className="space-y-2">
          <Pair label="Email" tone={record.email ? undefined : "muted"}>{record.email ? <a className={textLink} href={`mailto:${record.email}`}>{record.email}</a> : <span className="font-normal">Not added</span>}</Pair>
          <Pair label="Phone" tone={record.phone ? undefined : "muted"}>{record.phone ? <a className={textLink} href={`tel:${record.phone.replace(/\s/g, "")}`}>{record.phone}</a> : <span className="font-normal">Not added</span>}</Pair>
        </dl>
      </PanelSection>
      {record.review_notes && <PanelSection title="Note"><p className="whitespace-pre-line break-words text-[13px] leading-[18px]">{record.review_notes}</p></PanelSection>}
    </>
  );
}

export function DesktopOnboarding() {
  const { today } = useToday();
  const { data, isLoading, isError, refetch } = useOnboardingRecords();
  const people = useUserList();
  // With a cut-off list, someone could have an account that isn't in it.
  const emails = useMemo(() => (people.data && people.data.length < PEOPLE_LIMIT ? new Set(people.data.map((u) => u.email)) : null), [people.data]);
  const lines = useMemo(() => data?.map((r) => assessForm(r, today, emails)).sort(byStage) ?? null, [data, today, emails]);
  const [params, setParams] = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const put = (changed: Record<string, string>, replace = true) => setParams((now) => {
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(changed)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace });
  const { search, setSearch, typed } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term.trim() }));
  const record = params.get("record");
  if (record) return <OnboardingForm key={record} id={record === "new" ? null : record} emails={emails} onBack={() => put({ record: "" })} onCreated={(id) => put({ record: id })} />;

  const stage = STAGES.find(([key]) => key === params.get("status"))?.[0] ?? "";
  const shown = findForms(lines ?? [], { stage, search });
  const current = shown.find((l) => l.id === picked) ?? shown[0];
  const open = (id: string) => put({ record: id, search: typed().trim() }, false);
  const failed = !data && isError;
  const head = lines ? formsHeadline(lines) : { title: "Driver onboarding", detail: "" };

  const columns: Column<FormLine>[] = [
    { label: "Driver", width: "w-[34%]", cell: (l) => <><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span>{employment(l.record.employment_type) && <span className="block text-xs text-muted-foreground">{employment(l.record.employment_type)}</span>}</> },
    { label: "What it needs", cell: (l) => (l.need ? <span className={cn("font-semibold", TONE[l.need.tone])}>{l.need.text}</span> : <span className={TONE[l.statusTone]}>{l.statusText}</span>) },
    { label: "Photos", width: "w-[92px]", className: "cc-plat__setup", cell: (l) => l.photoText },
    { label: "Started", width: "w-[116px]", cell: (l) => dayText(l.record.created_at, today) },
  ];
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected form"
      missing={isError && data ? [{ text: "Onboarding couldn't be refreshed. This is the last list that loaded.", retry: refetch }] : []}
      tools={<Act main onClick={() => open("new")}><Plus aria-hidden className="h-3.5 w-3.5" />New form</Act>}
      panel={failed || (lines && !lines.length) ? null : isLoading ? <PanelLoading /> : current ? <FormPanel key={current.id} line={current} onOpen={() => open(current.id)} /> : undefined}
    >
      {failed ? <Failed noun="onboarding" retry={refetch} /> : !lines ? <Loading rows={4} row="h-12" /> : (
        <TableCard
          title="Driver onboarding"
          side={lines.length > 0 && <div className="flex flex-wrap items-center gap-2"><Filter label="Find a driver" value={search} onChange={setSearch} /><Pick label="Which forms" value={stage} onChange={(v) => put({ status: v })} options={[...STAGES]} /></div>}
          rows={shown} rowId={(l) => l.id} name={(l) => `Open ${l.name}`} href={(l) => `?${new URLSearchParams({ ...Object.fromEntries(params), record: l.id })}`}
          selected={current?.id ?? null} onSelect={setPicked} columns={columns}
          empty={!lines.length ? "Forms you start appear here." : search.trim() ? `Nobody matches “${search.trim()}”.` : `Nothing is ${inSentence(STAGES.find(([k]) => k === stage)?.[1] ?? "").toLowerCase()} right now.`}
        />
      )}
    </Page>
  );
}

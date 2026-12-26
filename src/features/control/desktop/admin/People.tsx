/**
 * Everyone who can sign in, most urgent first, with the selected one at the
 * side. It is Admin's first page and Super Admin's Users page, so an admin and
 * the owner always get the same controls.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { useState } from "react";
import { UserAvatar } from "@/components/UserAvatar";
import { useAuth } from "@/context/AuthContext";
import { CreateUserModal } from "@/features/users/components/CreateUserModal";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { useSyncProfiles } from "@/hooks/useUserManagement";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { Fact, Facts } from "../JobAdvice";
import { Act, Go, textLink } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useCreateShortcut } from "../platform/useCreateShortcut";
import { driverHref, ONBOARDING, USERS } from "./paths";
import { findPeople, peopleHeadline, personHeading, ROLE_TEXT, SHOW, type PersonLine, type Show } from "./people";
import { PersonAdvice } from "./PersonAdvice";
import { PersonPage } from "./PersonPage";
import { PEOPLE_LIMIT, usePeopleLines } from "./useAdmin";

/** Organisation names, for the owner. Everyone else only ever sees their own. */
function useOrgList(wanted: boolean) {
  return useQuery({
    queryKey: ["organisations"],
    enabled: wanted,
    queryFn: async () => {
      const { data, error } = await supabase.from("organisations").select("id, name").order("name");
      if (error) throw error;
      return data ?? [];
    },
  }).data ?? [];
}

function PersonPanel({ line, orgName, onOpen, from }: { line: PersonLine; orgName: string | null; onOpen: () => void; from: string }) {
  const need = line.needs[0];
  return (
    <>
      <PanelSection>
        <div className="mb-3 flex items-center gap-3">
          <UserAvatar photoPath={line.photoPath} name={line.name} className="h-11 w-11 shrink-0 ring-1 ring-border" />
          <div className="min-w-0">
            <p className="break-words text-[15px] font-semibold leading-5">{line.name}</p>
            <p className="break-words text-xs text-muted-foreground">{line.roleText}{orgName ? `, ${orgName}` : ""}</p>
          </div>
        </div>
        <h3 className="text-[15px] font-semibold leading-5">{personHeading(line)}</h3>
        {!line.checked && <p className="text-[13px] leading-[18px] text-muted-foreground">Some checks didn't load, so this isn't the full picture.</p>}
        <Facts>{line.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        <PersonAdvice line={line} onEdit={onOpen} resend />
        <div className="flex flex-wrap gap-2">
          <Act main={!need} onClick={onOpen}>See and edit details</Act>
          {line.hasRecord && <Go to={driverHref(line.id, from)}>Driver record</Go>}
        </div>
      </PanelSection>
      <PanelSection title="Contact">
        <dl className="space-y-2">
          <Pair label="Email"><a className={textLink} href={`mailto:${line.email}`}>{line.email}</a></Pair>
          <Pair label="Phone" tone={line.phone ? undefined : "muted"}>{line.phone ? <a className={textLink} href={`tel:${line.phone.replace(/\s/g, "")}`}>{line.phone}</a> : <span className="font-normal">Not added</span>}</Pair>
        </dl>
      </PanelSection>
    </>
  );
}

function Needs({ line }: { line: PersonLine }) {
  const need = line.needs[0];
  const more = line.needs.length - 1;
  if (!need) return <span className="text-muted-foreground">{line.checked ? "Nothing" : "Not fully checked"}</span>;
  return (
    <>
      <span className={cn("block font-semibold", TONE[need.tone])}>{need.text}</span>
      {more > 0 && <span className="block text-xs text-muted-foreground">and {plural(more, "more thing")}</span>}
    </>
  );
}

/** Forms waiting for an admin sit under the people, since a driver may be stuck behind one. */
function ToCheck({ count }: { count: number }) {
  return (
    <p className="rounded-[14px] border bg-card [box-shadow:var(--shadow-card)] px-4 py-3 text-[13px] leading-[18px]">
      <span className="font-semibold">{plural(count, "onboarding form")} {count === 1 ? "is" : "are"} waiting for you to check. </span>
      <Link to={ONBOARDING} className={textLink}>Open driver onboarding</Link>
    </p>
  );
}

/** Admin's own first page, which opens with what needs doing. */
export const AdminHome = () => <People home />;
/** Super Admin's Users page. */
export const PlatformUsers = () => <People />;

function People({ home }: { home?: boolean }) {
  const { isSuperAdmin } = useAuth();
  const { lines, loading, failed, retry, missing, full, toCheck } = usePeopleLines();
  const orgs = useOrgList(isSuperAdmin);
  const sync = useSyncProfiles();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(useCreateShortcut());
  const [picked, setPicked] = useState<string | null>(null);
  const put = (changed: Record<string, string>, replace = true) => setParams((now) => {
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(changed)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace });
  const { search, setSearch, typed } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term.trim() }));
  const show = SHOW.find(([key]) => key === params.get("show"))?.[0] ?? "current";
  const role = params.get("role") ?? "";
  const org = params.get("org") ?? "";
  const person = params.get("person");

  if (person) return <PersonPage key={person} userId={person} orgs={orgs} onBack={() => put({ person: "" })} />;

  const ready = !loading && !!lines;
  const shown = findPeople(lines ?? [], { show, role, org, search });
  const current = shown.find((l) => l.id === picked) ?? shown[0];
  const orgName = (id: string | null) => orgs.find((o) => o.id === id)?.name ?? null;
  const several = isSuperAdmin && orgs.length > 1;
  const now = lines?.filter((l) => l.access !== "archived") ?? [];
  const needing = now.filter((l) => l.needs.length).length;
  const head = home && ready ? peopleHeadline(lines, toCheck) : home && !failed
    ? { title: "Checking everyone", detail: "" }
    : { title: home ? "Admin" : "Users", detail: ready ? `${plural(now.length, "person", "people")} across every organisation${needing ? `, ${needing} ${needing === 1 ? "needs" : "need"} something` : ""}` : "" };
  // What was typed is kept in the address, so coming back from someone returns to the same list.
  const open = (id: string) => put({ person: id, search: typed().trim() }, false);
  const from = home ? USERS : "/super-admin/users";

  const columns: Column<PersonLine>[] = [
    { label: "Person", width: "w-[38%]", cell: (l) => (
      <span className="flex items-center gap-3">
        <UserAvatar photoPath={l.photoPath} name={l.name} className="h-9 w-9 shrink-0 ring-1 ring-border" />
        <span className="min-w-0"><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span><span className="block text-xs text-muted-foreground">{l.roleText}</span></span>
      </span>
    ) },
    { label: "What they need", cell: (l) => <Needs line={l} /> },
    ...(several ? [{ label: "Organisation", width: "w-[20%]", className: "cc-plat__setup", cell: (l: PersonLine) => <span className="line-clamp-2 break-words">{orgName(l.orgId) ?? <span className="text-muted-foreground">None</span>}</span> }] : []),
    { label: "Sign-in", width: "w-[128px]", cell: (l) => <span className={TONE[l.accessTone]}>{l.accessText}</span> },
  ];
  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <Filter label="Find someone" value={search} onChange={setSearch} />
      <Pick label="Which people" value={show} onChange={(v) => put({ show: v === "current" ? "" : v })} options={[...SHOW]} />
      <Pick label="Role" value={role} onChange={(v) => put({ role: v })} options={[["", "Any role"], ...["driver", "admin", ...(isSuperAdmin ? ["super_admin", "client"] : [])].map((r) => [r, `${ROLE_TEXT[r]}s`] as const)]} />
      {several && <Pick label="Organisation" value={org} onChange={(v) => put({ org: v })} options={[["", "Every organisation"], ...orgs.map((o) => [o.id, o.name] as const)]} />}
    </div>
  );
  const nobody: Record<Show, string> = { current: "Nobody matches.", needs: "Nobody needs anything right now.", waiting: "Nobody is waiting for you.", suspended: "Nobody is suspended.", archived: "No drivers are archived.", all: "Nobody matches." };

  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected person"
      missing={full ? [...missing, { text: `Only the newest ${PEOPLE_LIMIT} people are listed here.`, retry }] : missing}
      tools={<Act main onClick={() => setAdding(true)}><Plus aria-hidden className="h-3.5 w-3.5" />New user</Act>}
      panel={failed ? null : !ready ? <PanelLoading /> : current ? <PersonPanel key={current.id} line={current} orgName={several ? orgName(current.orgId) : null} onOpen={() => open(current.id)} from={from} /> : undefined}
    >
      {failed ? <Failed noun="users" retry={retry} /> : !ready ? <Loading rows={5} row="h-12" /> : (
        <TableCard
          title="Users" side={filters} rows={shown} rowId={(l) => l.id} name={(l) => `Open ${l.name}`} href={(l) => `?${new URLSearchParams({ ...Object.fromEntries(params), person: l.id })}`}
          selected={current?.id ?? null} onSelect={setPicked} columns={columns}
          empty={search.trim() ? `Nobody matches “${search.trim()}”.` : role || org ? "Nobody matches those choices." : nobody[show]}
          foot={isSuperAdmin && <>Is someone missing who can already sign in? <button type="button" className={textLink} disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? "Adding them" : "Add them to this list"}</button></>}
        />
      )}
      {ready && home && !!toCheck && <ToCheck count={toCheck} />}
      <CreateUserModal open={adding} onOpenChange={setAdding} />
    </Page>
  );
}

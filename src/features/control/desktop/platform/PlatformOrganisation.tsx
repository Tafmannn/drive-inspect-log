/** One organisation: its details, how it invoices, its people, and what has changed. */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { saveVatRegistered, vatSavedText } from "@/features/onboarding/api/vatRegistered";
import { OrgPaymentSettings } from "@/features/onboarding/components/OrgPaymentSettings";
import { Card, Go, textLink } from "../job/parts";
import { plural } from "../planTime";
import type { OrgLine, OrgRow, Person } from "./orgHealth";
import { DocumentList, OrgAdvice, SetUpList } from "./OrgViews";
import { Failed, Loading, OrgTile, Page, Pair, PanelLoading, PanelSection } from "./parts";
import { useChanges, useOrgLines, usePeople, useToday } from "./usePlatform";
import { agoText, dayText } from "./when";

const PLANS: Record<string, string> = { trial: "Trial", starter: "Starter", growth: "Growth", enterprise: "Enterprise" };
const ROLE: Record<string, string> = { driver: "Driver", admin: "Admin", super_admin: "Super admin" };
const ACCOUNT: Record<string, string> = { pending_activation: "invited", suspended: "suspended" };
const PEOPLE = 8;

/** A detail nobody has entered says so, instead of leaving a gap. */
const Detail = ({ label, value }: { label: string; value: string | number | null | undefined }) => (value == null || value === ""
  ? <Pair label={label} tone="muted"><span className="font-normal">Not added</span></Pair>
  : <Pair label={label}>{value}</Pair>);

function Invoicing({ org }: { org: OrgRow }) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const patch = (changed: Partial<OrgRow>) => qc.setQueryData<OrgRow[]>(["platform", "organisations"], (rows) => rows?.map((r) => (r.id === org.id ? { ...r, ...changed } : r)));
  const setVat = async (next: boolean) => {
    setSaving(true);
    try {
      await saveVatRegistered(org.id, next);
      patch({ vat_registered: next });
      void qc.invalidateQueries({ queryKey: ["invoicing", "org-settings"] });
      toast(vatSavedText(next));
    } catch (e) {
      toast({ title: "Couldn't change the VAT setting", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div id="invoicing" className="scroll-mt-4">
      <Card title="Invoices and VAT">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="platform-vat" className="text-[13px] font-semibold">VAT registered</Label>
              <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{org.vat_registered ? "Invoices charge VAT and show the VAT number. Expenses are recharged without their VAT." : "Invoices carry no VAT. Turn this on from the day the VAT registration takes effect."}</p>
            </div>
            <Switch id="platform-vat" checked={org.vat_registered === true} disabled={saving} onCheckedChange={(next) => void setVat(next)} />
          </div>
          <dl><Detail label="VAT number" value={org.vat_number} /></dl>
          <OrgPaymentSettings orgId={org.id} org={org} onSaved={patch} />
        </div>
      </Card>
    </div>
  );
}

function People({ people }: { people: Person[] | null }) {
  const active = people?.filter((p) => p.role !== "client" && !p.archived).sort((a, b) => Number(a.role === "driver") - Number(b.role === "driver") || a.name.localeCompare(b.name));
  return (
    <Card title="People" side={<Link to="/super-admin/users" className={`${textLink} text-[13px]`}>Manage users</Link>}>
      {!active ? <p className="text-[13px] text-muted-foreground">Not loaded</p> : !active.length ? <p className="text-[13px] text-muted-foreground">Nobody has an account yet.</p> : (
        <dl className="space-y-2">
          {active.slice(0, PEOPLE).map((p) => <Pair key={p.userId ?? p.email} label={p.name} short><span className="font-normal text-muted-foreground">{[ROLE[p.role] ?? p.role, ACCOUNT[p.status]].filter(Boolean).join(", ")}</span></Pair>)}
          {active.length > PEOPLE && <p className="text-[13px] text-muted-foreground">and {plural(active.length - PEOPLE, "more person", "more people")}</p>}
        </dl>
      )}
    </Card>
  );
}

function Changes({ line }: { line: OrgLine }) {
  const { nowMs, today } = useToday();
  const { changes, loading, failed } = useChanges();
  const own = changes?.filter((c) => c.orgId === line.id).slice(0, 6) ?? [];
  return (
    <Card title="Recent changes" side={<Link to={`/super-admin/audit?org=${line.id}`} className={`${textLink} text-[13px]`}>See all changes</Link>}>
      {loading ? <p className="text-[13px] text-muted-foreground">Loading</p> : failed ? <p className="text-[13px] text-muted-foreground">Changes couldn't be loaded.</p> : !own.length ? <p className="text-[13px] text-muted-foreground">No recent changes.</p> : (
        <ul className="space-y-2.5 text-[13px] leading-[18px]">
          {own.map((c) => <li key={c.id}><span className="block break-words font-semibold">{c.what}</span><span className="text-xs text-muted-foreground">{c.who}, {agoText(c.at, nowMs, today).replace(/^(Just|Yesterday)/, (w) => w.toLowerCase())}</span></li>)}
        </ul>
      )}
    </Card>
  );
}

export function PlatformOrganisation() {
  const { orgId = "" } = useParams<{ orgId: string }>();
  const { today } = useToday();
  const { lines, loading, failed, retry, missing } = useOrgLines();
  const people = usePeople().data?.filter((p) => p.orgId === orgId) ?? null;
  const ready = !loading && !!lines;
  const line = lines?.find((l) => l.id === orgId);
  const shown = ready && !!line;

  useEffect(() => {
    if (shown && window.location.hash === "#invoicing") document.getElementById("invoicing")?.scrollIntoView?.({ block: "start" });
  }, [shown]);

  if (failed) return <Page title="Organisation"><Failed noun="this organisation" retry={retry} /></Page>;
  if (!ready) return <Page title="Organisation" panelLabel="What it needs" panel={<PanelLoading />}><Loading rows={5} /></Page>;
  if (!line) return <Page title="Organisation not found" detail="It has been removed, or the link is no longer valid."><Go to="/super-admin/orgs">All organisations</Go></Page>;
  const { org } = line;
  return (
    <Page
      title={org.name} missing={missing} panelLabel="What it needs"
      detail={[org.legal_name && org.legal_name !== org.name ? org.legal_name : "", org.status !== "active" ? org.status.replace(/_/g, " ") : "", `added ${dayText(org.created_at, today)}`].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase())}
      tools={<><Go to="/super-admin/orgs"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All organisations</Go><Go to={`/super-admin/orgs/${org.id}/complete`} main>{line.setUp.some((s) => s.missing.length) ? "Carry on set-up" : "Edit details"}</Go></>}
      panel={<>
        <PanelSection><div className="mb-3"><OrgTile line={line} large /></div><OrgAdvice line={line} /></PanelSection>
        <PanelSection title="Set-up"><SetUpList line={line} /></PanelSection>
        <PanelSection title="Documents"><DocumentList line={line} /></PanelSection>
      </>}
    >
      <div className="grid items-start gap-4 min-[1240px]:grid-cols-2">
        <div className="space-y-4">
          <Invoicing org={org} />
          <Card title="Business"><dl className="space-y-2">
            <Detail label="Legal name" value={org.legal_name} /><Detail label="Company number" value={org.company_number} />
            <Detail label="Registered address" value={org.registered_address} /><Detail label="Trading address" value={org.trading_address} />
          </dl></Card>
          <Card title="Main contact"><dl className="space-y-2">
            <Detail label="Name" value={org.main_contact_name} /><Detail label="Email" value={org.main_contact_email} /><Detail label="Phone" value={org.main_contact_phone} />
          </dl></Card>
        </div>
        <div className="space-y-4">
          <People people={people} />
          <Changes line={line} />
          <Card title="Branding and plan"><dl className="space-y-2">
            <Detail label="Brand name" value={org.branding_name} />
            {org.primary_colour
              ? <Pair label="Brand colour"><span className="inline-flex items-center gap-2"><span aria-hidden className="h-3.5 w-3.5 rounded border" style={{ background: org.primary_colour }} />{org.primary_colour}</span></Pair>
              : <Detail label="Brand colour" value={null} />}
            <Detail label="Plan" value={org.billing_plan ? PLANS[org.billing_plan] ?? org.billing_plan : null} /><Detail label="Most users allowed" value={org.max_users} /><Detail label="Notes" value={org.notes} />
          </dl></Card>
        </div>
      </div>
    </Page>
  );
}

/** An organisation's details on one page. The phone asks for the same things in steps. */
import { useId, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { toast } from "@/hooks/use-toast";
import { useOrganisationForm, type OrgDetails } from "@/features/onboarding/hooks/useOrganisationForm";
import { ORG_DOCUMENT_SLOTS } from "@/features/onboarding/lib/orgDocuments";
import { ChoiceField, Field, FieldGroup, LongField, SaveRow } from "../admin/fields";
import { Card, Go } from "../job/parts";
import { DocumentsCard } from "../records/DocumentsCard";
import { SaveBar } from "../records/parts";
import { Failed, Loading, Page } from "./parts";

const PLANS = [["", "Not set"], ["trial", "Trial"], ["starter", "Starter"], ["growth", "Growth"], ["enterprise", "Enterprise"]] as const;
type TextKey = Exclude<keyof OrgDetails, "max_users">;

function orgProblems(d: OrgDetails): string[] {
  return [!d.name.trim() && "Add the organisation's name.", !d.main_contact_email?.trim() && "Add an email for the main contact.", d.max_users != null && !(Number.isInteger(d.max_users) && d.max_users > 0) && "Most users allowed needs to be a whole number, or left blank."].filter((p): p is string => !!p);
}

export function PlatformOrgSetUp() {
  const { orgId = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { loading, saving, state, data, saved, set, setData, persist, load } = useOrganisationForm(orgId);
  const [tried, setTried] = useState(false);
  const colourId = useId();
  const profile = `/super-admin/orgs/${orgId}`;
  if (state === "failed") return <Page title="Organisation details"><Failed noun="this organisation's details" retry={load} /></Page>;
  if (state === "gone") return <Page title="Organisation not found" detail="It has been removed, or the link is no longer valid."><Go to="/super-admin/orgs">All organisations</Go></Page>;
  if (loading || !saved) return <Page title="Organisation details"><Loading rows={6} /></Page>;
  const problems = orgProblems(data);
  const text = (key: TextKey, label: string, type?: string, required?: boolean) => <Field label={label} type={type} required={required} value={data[key] ?? ""} onChange={(v) => set(key, v)} />;
  const submit = async () => {
    setTried(true);
    if (problems.length || !(await persist())) return;
    void qc.invalidateQueries({ queryKey: ["platform"] });
    toast({ title: "Organisation details saved", variant: "success" });
    void navigate(profile, { replace: true });
  };
  return (
    <Page
      title={`${saved.name || "Organisation"} details`} detail={params.get("created") === "1" ? "It has been created. Add what you have now and come back for the rest." : "Change what you need, then save once at the bottom."}
      tools={<Go to={profile}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to organisation</Go>}
    >
      <Card title="The business">
        <div className="space-y-4">
          <FieldGroup>{text("name", "Organisation name", undefined, true)}{text("legal_name", "Legal name, as registered")}{text("company_number", "Company number")}{text("vat_number", "VAT number")}{text("registered_address", "Registered address")}{text("trading_address", "Trading address, if different")}</FieldGroup>
          <FieldGroup title="Main contact">
            {text("main_contact_name", "Name")}{text("main_contact_phone", "Phone", "tel")}
            <div>{text("main_contact_email", "Email", "email", true)}<EmailTypoHint value={data.main_contact_email ?? ""} onAccept={(v) => set("main_contact_email", v)} /></div>
          </FieldGroup>
        </div>
      </Card>
      <Card title="Branding">
        <div><FieldGroup>
          {text("branding_name", "Name clients see")}{text("logo_url", "Web address of the logo", "url")}
          <div className="min-w-0">
            <label htmlFor={colourId} className="text-xs font-medium text-muted-foreground">Brand colour</label>
            <div className="mt-1 flex gap-2">
              <input id={colourId} type="color" value={/^#[0-9a-f]{6}$/i.test(data.primary_colour ?? "") ? data.primary_colour! : "#0052CC"} onChange={(e) => set("primary_colour", e.target.value)} className="h-[34px] w-12 rounded-md border bg-card p-1" />
              <input aria-label="Brand colour code" value={data.primary_colour ?? ""} onChange={(e) => set("primary_colour", e.target.value)} className="h-[34px] min-w-0 flex-1 rounded-md border border-input bg-card px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </div>
          </div>
        </FieldGroup></div>
      </Card>
      <Card title="Plan and notes">
        <div className="space-y-4">
          <FieldGroup><ChoiceField label="Plan" value={data.billing_plan ?? ""} onChange={(v) => set("billing_plan", v)} options={PLANS} /><Field label="Most users allowed" type="number" value={data.max_users == null ? "" : String(data.max_users)} onChange={(v) => set("max_users", v ? Number(v) : null)} /></FieldGroup>
          <LongField label="Notes" value={data.notes ?? ""} onChange={(v) => set("notes", v)} />
        </div>
      </Card>
      <DocumentsCard orgId={orgId} owner="organisation" id={orgId} slots={ORG_DOCUMENT_SLOTS} />
      <SaveBar>
        {tried && problems.length > 0 && <p role="alert" className="mb-2 text-[13px] font-semibold text-destructive">{problems.join(" ")}</p>}
        <SaveRow label="Save details" changed={JSON.stringify(data) !== JSON.stringify(saved)} saving={saving} onSave={() => void submit()} onUndo={() => { setData(saved); setTried(false); }} />
      </SaveBar>
    </Page>
  );
}

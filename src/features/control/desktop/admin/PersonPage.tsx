/**
 * One person: their details and driver details to edit, what they may do, and
 * whether they can sign in. Everything the touch editor can change is here.
 */
import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { ConfirmAction, ConfirmActionWithInput } from "@/features/users/components/ConfirmAction";
import { ProfilePhotoUpload } from "@/features/users/components/ProfilePhotoUpload";
import { detailsOf, driverDetailsOf, useUserEditor } from "@/features/users/hooks/useUserEditor";
import { groupPermissions } from "@/features/users/lib/permissionGroups";
import { usePermissions, useSetPermissionOverride } from "@/hooks/useUserManagement";
import { EMPLOYMENT_TYPES } from "@/lib/driverProfileConstants";
import { permissionNote, roleInWords, takesEffect } from "@/lib/permissionEffect";
import type { UserProfile } from "@/lib/userLifecycleApi";
import { Fact, Facts, quiet } from "../JobAdvice";
import { Act, Card, Go } from "../job/parts";
import { inSentence } from "../jobs/jobLines";
import { Failed, Loading, Page, Pair, PanelLoading, PanelSection } from "../platform/parts";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { ChoiceField, Field, FieldGroup, LongField, SaveRow } from "./fields";
import { assessPerson, GUARDED, lockedFor, personHeading, personName, ROLE_CAN, ROLE_TEXT } from "./people";
import { NewInvite, PersonAdvice } from "./PersonAdvice";
import { driverHref, driverSetUpHref } from "./paths";
import { useOnboardingRecords } from "./useAdmin";

type Editor = ReturnType<typeof useUserEditor>;
interface PartProps { user: UserProfile; edit: Editor; locked: boolean }

const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).every((k) => a[k] === b[k]);
const muted = "text-[13px] leading-[18px] text-muted-foreground";

function Details({ user, edit, locked }: PartProps) {
  const { form, setForm } = edit;
  const field = (key: keyof typeof form, label: string, type?: string) => <Field label={label} type={type} value={form[key]} disabled={locked} onChange={(v) => setForm((f) => ({ ...f, [key]: v }))} />;
  return (
    <Card title="Details">
      <div className="flex gap-6">
        <div className="w-28 shrink-0 pt-1"><ProfilePhotoUpload layout="hero" userId={user.auth_user_id} orgId={user.org_id} currentPath={user.profile_photo_path} displayName={personName(user)} disabled={locked} /></div>
        <div className="min-w-0 flex-1 space-y-4">
        <FieldGroup>{field("first_name", "First name")}{field("last_name", "Last name")}{field("display_name", "Name shown in the app")}{field("phone", "Phone", "tel")}</FieldGroup>
        <LongField label="Internal notes" value={form.internal_notes} disabled={locked} onChange={(v) => setForm((f) => ({ ...f, internal_notes: v }))} />
        <SaveRow label="Save details" changed={!same(form, detailsOf(user))} saving={edit.update.isPending} disabled={locked || edit.busy} onSave={edit.save} onUndo={() => setForm(detailsOf(user))} />
        </div>
      </div>
    </Card>
  );
}

const DRIVER_FIELDS: { title: string; fields: [key: string, label: string, type?: string][] }[] = [
  { title: "Licence and work", fields: [["full_name", "Full name"], ["phone", "Driver phone", "tel"], ["licence_number", "Licence number"], ["licence_expiry", "Licence ends", "date"], ["date_of_birth", "Date of birth", "date"], ["trade_plate_number", "Trade plate"]] },
  { title: "Address", fields: [["address_line1", "Address line 1"], ["address_line2", "Address line 2"], ["city", "Town or city"], ["postcode", "Postcode"]] },
  { title: "Emergency contact", fields: [["emergency_contact_name", "Name"], ["emergency_contact_phone", "Phone", "tel"]] },
];

function DriverDetailsCard({ user, edit, locked }: PartProps) {
  const { driverForm, setDriverField } = edit;
  if (!user.driver_profiles?.[0]) {
    return (
      <Card title="Driver details">
        <p className={`${muted} mb-3`}>None yet. {user.account_status === "active" ? "Until they have some, they can't see jobs or be given one." : "They are started for you when you let this person in."}</p>
        {!locked && user.account_status === "active" && <Go to={driverSetUpHref(user.auth_user_id)} main>Add details</Go>}
      </Card>
    );
  }
  const saved = driverDetailsOf(user);
  return (
    <Card title="Driver details">
      <div className="space-y-4">
        {DRIVER_FIELDS.map(({ title, fields }) => (
          <FieldGroup key={title} title={title}>
            {fields.map(([key, label, type]) => <Field key={key} label={label} type={type} value={driverForm[key] ?? ""} disabled={locked} onChange={(v) => setDriverField(key, v)} />)}
            {title === "Licence and work" && <ChoiceField label="Employment" value={driverForm.employment_type ?? "contractor"} disabled={locked} onChange={(v) => setDriverField("employment_type", v)} options={EMPLOYMENT_TYPES.map((t) => [t.value, t.label] as const)} />}
          </FieldGroup>
        ))}
        <LongField label="Driver notes" value={driverForm.notes ?? ""} disabled={locked} onChange={(v) => setDriverField("notes", v)} />
        <SaveRow label="Save driver details" changed={!same(saved, driverForm)} saving={edit.updateDriver.isPending} disabled={locked || edit.busy} onSave={edit.saveDriver} onUndo={() => Object.entries(saved).forEach(([k, v]) => setDriverField(k, v))} />
      </div>
    </Card>
  );
}

function PermissionsCard({ user, locked }: { user: UserProfile; locked: boolean }) {
  const { isSuperAdmin } = useAuth();
  const { data, isLoading, isError, refetch } = usePermissions(user.auth_user_id);
  const change = useSetPermissionOverride();
  const groups = useMemo(() => groupPermissions(data, isSuperAdmin), [data, isSuperAdmin]);
  const yes = (b: boolean) => (b ? "allowed" : "not allowed");
  if (isLoading) return <Loading rows={3} />;
  if (isError || !data) return <Failed noun="permissions" retry={refetch} />;
  return (
    <Card title="Permissions">
      <p className={muted}>{permissionNote(user.role, Object.values(groups).flat())}</p>
      {Object.keys(groups).sort((a, b) => a.localeCompare(b)).map((name) => (
        <section key={name} className="mt-4">
          <h3 className="border-b pb-1.5 text-[13px] font-semibold leading-[18px]">{name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()).replace(/^Pod\b/, "POD")}</h3>
          <ul className="divide-y">
            {groups[name].map((p) => (
              <li key={p.key} className="flex items-center justify-between gap-4 py-2">
                <div className="min-w-0 text-[13px] leading-[18px]">
                  <p className="break-words">{p.label}</p>
                  {(p.description || (p.override && !takesEffect(p.key, user.role))) && <p className="break-words text-xs text-muted-foreground">{p.description}{p.description && p.override && !takesEffect(p.key, user.role) ? " " : ""}{p.override && !takesEffect(p.key, user.role) && "Recorded only."}</p>}
                </div>
                <select
                  aria-label={p.label} value={p.override ? p.override.grant_type : "default"} disabled={locked || change.isPending}
                  onChange={(e) => change.mutate({ userId: user.auth_user_id, permissionKey: p.key, grantType: e.target.value as "allow" | "deny" | "default" })}
                  className="h-[34px] w-[188px] shrink-0 rounded-md border border-input bg-card px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="default">Usual ({yes(p.roleDefault)})</option><option value="allow">Allow</option><option value="deny">Don't allow</option>
                </select>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-3 text-xs text-muted-foreground">Usual is what {roleInWords(user.role)} normally gets.</p>
    </Card>
  );
}

function SignIn({ user, edit, locked, self }: PartProps & { self: boolean }) {
  const [reason, setReason] = useState("");
  const id = user.auth_user_id;
  const status = user.account_status;
  return (
    <PanelSection title="Sign-in">
      <dl className="space-y-2">
        <Pair label="Now" tone={status === "active" ? "success" : status === "suspended" ? "danger" : "warning"}>{status === "active" ? "Can sign in" : status === "suspended" ? "Suspended" : locked ? "Waiting" : "Waiting for you"}</Pair>
        <Pair label="Email">{user.email}</Pair>
      </dl>
      {self ? <p className={muted}>This is your own account, so you can't suspend it.</p> : locked ? null : (
        <div className="flex flex-wrap gap-2">
          {status === "pending_activation" && <NewInvite userId={id} email={user.email} busy={edit.busy} />}
          {status === "active" && !user.is_protected && (
            <ConfirmActionWithInput
              title="Suspend this account?" description="The app closes to them until you let them back in. Nothing is deleted." confirm="Suspend"
              inputLabel="Reason (optional)" inputValue={reason} onInputChange={setReason}
              onConfirm={() => { edit.suspend.mutate({ userId: id, reason: reason.trim() || undefined }); setReason(""); }}
              trigger={<Button size="sm" variant="outline" className={`${quiet} text-destructive hover:text-destructive`} disabled={edit.busy}>Suspend</Button>}
            />
          )}
          {status === "active" && user.is_protected && <p className={muted}>A protected account can't be suspended.</p>}
          {status === "suspended" && (
            <ConfirmAction
              title="Let them back in?" description="They will be able to use the app again with the password they had." confirm="Let them in" onConfirm={() => edit.reactivate.mutate(id)}
              trigger={<Button size="sm" variant="outline" className={quiet} disabled={edit.busy}>Let them back in</Button>}
            />
          )}
        </div>
      )}
    </PanelSection>
  );
}

function RoleSection({ user, edit, locked, self, superAdmin }: PartProps & { self: boolean; superAdmin: boolean }) {
  const { selectedRole, setSelectedRole } = edit;
  if (user.role === "client") return <PanelSection title="Role"><p className={muted}>A customer, who only sees their own portal. Their access is managed on the customer's page.</p><div><Go to="/control/clients">Open clients</Go></div></PanelSection>;
  const roles = ["driver", "admin", ...(superAdmin || user.role === "super_admin" ? ["super_admin"] : [])];
  const changed = selectedRole !== user.role;
  return (
    <PanelSection title="Role">
      <ChoiceField label="What they are" value={selectedRole || user.role} disabled={locked || self} onChange={setSelectedRole} options={roles.map((r) => [r, ROLE_TEXT[r]] as const)} />
      <p className={muted}>{ROLE_CAN[selectedRole || user.role]}{self ? " You can't change your own role." : ""}</p>
      {changed && !locked && !self && (
        <ConfirmAction
          title={`Make ${personName(user)} ${roleInWords(selectedRole)}?`} description={ROLE_CAN[selectedRole]} confirm="Change role" onConfirm={() => edit.setUserRole.mutate({ userId: user.auth_user_id, role: selectedRole })}
          trigger={<Button size="sm" className={quiet} variant="outline" disabled={edit.busy}>Change role</Button>}
        />
      )}
    </PanelSection>
  );
}

function ArchiveSection({ user, edit, today }: PartProps & { today: string }) {
  const [note, setNote] = useState("");
  const [reactivate, setReactivate] = useState(true);
  const record = user.driver_profiles![0];
  const id = user.auth_user_id;
  if (!record.archived_at) {
    return (
      <PanelSection title="Stopped working with you?">
        <p className={muted}>Archiving takes them off the driver lists and suspends their account. Their past jobs are kept.</p>
        <div><ConfirmActionWithInput
          title="Archive this driver?" description="They come off the driver lists and their account is suspended. Their past jobs are kept, and you can bring them back." confirm="Archive"
          inputLabel="Reason" inputValue={note} onInputChange={setNote} onConfirm={() => { edit.archive.mutate({ userId: id, reason: note.trim() || undefined }); setNote(""); }}
          trigger={<Button size="sm" variant="outline" className={`${quiet} text-destructive hover:text-destructive`} disabled={edit.busy}>Archive driver</Button>}
        /></div>
      </PanelSection>
    );
  }
  return (
    <PanelSection title="Archived">
      <p className={muted}>Archived {inSentence(dayText(record.archived_at, today))}{record.archive_reason ? `: ${record.archive_reason}` : ""}</p>
      <label className="flex items-center gap-2 text-[13px] leading-[18px]"><input type="checkbox" checked={reactivate} onChange={(e) => setReactivate(e.target.checked)} className="h-4 w-4 accent-primary" />Let them sign in again too</label>
      <div><ConfirmActionWithInput
        title="Bring this driver back?" description={`They go back on the driver lists${reactivate ? " and can sign in again" : ", but their account stays suspended"}.`} confirm="Bring back"
        inputLabel="Note (optional)" inputValue={note} onInputChange={setNote} onConfirm={() => { edit.restore.mutate({ userId: id, reactivate, note: note.trim() || undefined }); setNote(""); }}
        trigger={<Button size="sm" variant="outline" className={quiet} disabled={edit.busy}>Bring driver back</Button>}
      /></div>
    </PanelSection>
  );
}

export function PersonPage({ userId, orgs, onBack }: { userId: string; orgs: { id: string; name: string }[]; onBack: () => void }) {
  const { user: me, isSuperAdmin } = useAuth();
  const { today } = useToday();
  const edit = useUserEditor(userId);
  const onboarding = useOnboardingRecords();
  const { user, detail } = edit;
  const back = <Act onClick={onBack}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All users</Act>;
  if (detail.isError && !user) return <Page title="User" tools={back}><Failed noun="this person" retry={detail.refetch} /></Page>;
  if (!user) return <Page title="User" tools={back} panelLabel="Access" panel={<PanelLoading />}><Loading rows={6} /></Page>;

  const record = user.driver_profiles?.[0];
  const line = assessPerson(user, { drivers: record ? new Map([[userId, { ...record, user_id: userId } as never]]) : null, onboarding: onboarding.data ?? null, superAdmin: isSuperAdmin }, today);
  const locked = lockedFor(user, isSuperAdmin);
  const self = me?.id === userId;
  const org = orgs.find((o) => o.id === user.org_id)?.name;
  const part = { user, edit, locked };
  const goToLicence = () => {
    const card = document.getElementById("driver-details");
    card?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    // The visible part of the first date box, which is the licence date.
    card?.querySelector('input[type="date"]')?.parentElement?.querySelector("input")?.focus({ preventScroll: true });
  };
  return (
    <Page
      title={line.name} detail={`${line.roleText}${org ? `, ${org}` : ""}, added ${inSentence(dayText(user.created_at, today))}`} panelLabel="Access"
      missing={onboarding.isError && !onboarding.data && user.role === "driver" ? [{ text: "Onboarding couldn't be loaded, so they may be waiting without showing here.", retry: onboarding.refetch }] : []}
      tools={<>{back}{line.hasRecord && <Go to={driverHref(userId, `${window.location.pathname}?person=${userId}`)}>Driver record</Go>}</>}
      panel={<>
        <PanelSection>
          <h3 className="text-[15px] font-semibold leading-5">{personHeading(line)}</h3>
          <Facts>{line.facts.filter((f) => !(locked && f.text === GUARDED)).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
          <PersonAdvice line={line} onEdit={goToLicence} />
        </PanelSection>
        {/* An archived driver is brought back below, which can also let them sign in. */}
        {line.access !== "archived" && <SignIn {...part} self={self} />}
        <RoleSection {...part} self={self} superAdmin={isSuperAdmin} />
        {user.role === "driver" && record && !locked && <ArchiveSection {...part} today={today} />}
      </>}
    >
      {locked && <p role="note" className="rounded-[10px] bg-muted px-4 py-2.5 text-[13px] leading-[18px]">{GUARDED}.</p>}
      <Details {...part} />
      {user.role === "driver" && <div id="driver-details" className="scroll-mt-4"><DriverDetailsCard {...part} /></div>}
      {user.role !== "client" && <PermissionsCard user={user} locked={locked} />}
      <p className="text-xs text-muted-foreground">Last changed {inSentence(dayText(user.updated_at, today))}.</p>
    </Page>
  );
}

/** Who at the client can sign in to the customer portal, and the emails they get as their vehicles move. */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ListLoadError } from "@/components/ListLoadError";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { usePortalAccess, useStatusEmails, type PortalUser } from "@/features/clients/hooks/usePortalAccess";
import { cn } from "@/lib/utils";
import { ukToday } from "@/lib/collectionDate";
import { Field, FieldGroup } from "../admin/fields";
import { Act, Card, textLink } from "../job/parts";
import { inSentence } from "../jobs/jobLines";
import { plural } from "../planTime";
import { dayText } from "../platform/when";
import { Tick } from "../records/parts";
import { LINK_JOBS } from "./clients";
import { emailText } from "./clientWords";

const word = "text-[13px] font-semibold text-muted-foreground hover:text-foreground hover:underline disabled:opacity-60";

function Person({ user, act }: { user: PortalUser; act: ReturnType<typeof usePortalAccess>["act"] }) {
  const name = user.display_name || [user.first_name, user.last_name].filter(Boolean).join(" ") || user.email;
  const off = user.account_status === "suspended";
  const run = (action: string) => act.mutate({ action, user_id: user.auth_user_id });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5 text-[13px] leading-[18px]">
      <div className="min-w-0"><p className="break-words font-semibold">{name}</p><p className="break-all text-muted-foreground">{user.email}</p></div>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        <span className={cn(off ? "text-destructive" : user.last_sign_in_at ? "text-success" : "text-muted-foreground")}>{off ? "Access is off" : user.last_sign_in_at ? "Can sign in" : "Invited, not signed in yet"}</span>
        {!off && <ConfirmAction title="Email them a sign-in link?" description={`A new link goes to ${user.email} now.`} confirm="Send link" onConfirm={() => run("resend")} trigger={<button type="button" className={word} disabled={act.isPending} aria-label={`Send ${name} a sign-in link`}>Send link</button>} />}
        {off ? <button type="button" className={word} disabled={act.isPending} onClick={() => run("reactivate")}>Turn on</button>
          : <ConfirmAction title={`Turn off access for ${name}?`} description="They can't sign in until you turn it back on." confirm="Turn off" onConfirm={() => run("suspend")} trigger={<button type="button" className={word} disabled={act.isPending} aria-label={`Turn off access for ${name}`}>Turn off</button>} />}
        <ConfirmAction title={`Remove ${name}'s sign-in?`} description="They can't sign in any more. You can invite them again later." confirm="Remove" onConfirm={() => run("remove")} trigger={<button type="button" className={cn(word, "hover:text-destructive")} disabled={act.isPending} aria-label={`Remove ${name}`}>Remove</button>} />
      </div>
    </li>
  );
}

export function PortalCard({ clientId, name, email }: { clientId: string; name: string | null; email: string | null }) {
  const [first, ...rest] = (name ?? "").trim().split(/\s+/);
  const start = { email: email ?? "", first: first ?? "", last: rest.join(" ") };
  const [form, setForm] = useState(start);
  const [inviting, setInviting] = useState(false);
  const { access, act } = usePortalAccess(clientId, () => { setInviting(false); setForm({ email: "", first: "", last: "" }); });
  const { setting, recent, toggle } = useStatusEmails(clientId);
  if (access.isError && !access.data) return <Card title="Customer portal"><ListLoadError noun="portal sign-ins" onRetry={access.refetch} /></Card>;
  const data = access.data;
  const canGet = !!data?.users.some((u) => u.account_status === "active");
  const today = ukToday();
  const invite = (e: FormEvent) => { e.preventDefault(); act.mutate({ action: "invite", email: form.email.trim(), first_name: form.first.trim(), last_name: form.last.trim() }); };
  return (
    <Card title="Customer portal" side={data?.client_active && !inviting ? <Act onClick={() => setInviting(true)}>Invite someone</Act> : undefined}>
      {!data ? <p className="text-[13px] text-muted-foreground">Checking who can sign in</p> : (
        <div className="space-y-4 text-[13px] leading-[18px]">
          <p className="text-muted-foreground">
            They can follow their moves, see delivery photos and signatures, and download invoices. {data.linked_jobs ? `${plural(data.linked_jobs, "job")} will show for them.` : "No jobs are linked to them yet, so it would be empty."} <Link to={LINK_JOBS} className={textLink}>Link jobs</Link>
          </p>
          {data.users.length > 0 ? <ul className="divide-y border-t">{data.users.map((u) => <Person key={u.auth_user_id} user={u} act={act} />)}</ul> : !inviting && <p>Nobody at this client can sign in yet.</p>}
          {!data.client_active && <p className="text-muted-foreground">They are archived. Bring them back to invite anyone.</p>}
          {inviting && (
            <form className="space-y-3 rounded-[10px] bg-muted/50 p-3.5" onSubmit={invite}>
              <FieldGroup><Field label="First name" value={form.first} onChange={(v) => setForm({ ...form, first: v })} /><Field label="Last name" value={form.last} onChange={(v) => setForm({ ...form, last: v })} /></FieldGroup>
              <div><Field label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} required /><EmailTypoHint value={form.email} onAccept={(v) => setForm({ ...form, email: v })} /></div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={act.isPending || !form.email.trim()} className="h-[34px] rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">{act.isPending ? "Sending" : "Send invite"}</button>
                <Act onClick={() => setInviting(false)} disabled={act.isPending}>Cancel</Act>
                <span className="text-xs text-muted-foreground">It is emailed to them straight away.</span>
              </div>
            </form>
          )}
          <div className="space-y-2 border-t pt-4">
            {setting.isError && setting.data === undefined ? <p className="text-muted-foreground">Whether they get collection and delivery emails couldn't be checked. <button type="button" className={textLink} onClick={() => void setting.refetch()}>Try again</button></p>
              : <Tick label="Email them when a vehicle is collected and delivered" hint={canGet ? "Goes to everyone here who can sign in." : "Nobody can sign in yet, so nothing is sent."} checked={setting.data ?? false} disabled={setting.data === undefined || toggle.isPending} onChange={(v) => toggle.mutate(v)} />}
            {!!recent.data?.length && (
              <ul className="space-y-1 pl-6 text-xs text-muted-foreground">
                {recent.data.map((n) => <li key={n.id} className="break-words"><span className="font-medium text-foreground">{n.jobs?.vehicle_reg ?? "A job"} {n.event === "delivered" ? "delivered" : "collected"}</span>, {emailText(n)}, {inSentence(dayText(ukToday(new Date(n.sent_at ?? n.created_at)), today))}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

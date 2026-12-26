/**
 * Admin card on the client profile: invite this client's contacts to the
 * customer portal and manage their logins. All actions go through the
 * portal-access edge function, which re-checks that the caller is an admin of
 * this client's org and that every target is a portal login of THIS client.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Globe, Loader2, Mail, UserPlus } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { notificationLabel, usePortalAccess, useStatusEmails, type PortalUser } from "../hooks/usePortalAccess";

export function PortalAccessCard({
  clientId,
  defaultName,
  defaultEmail,
}: {
  clientId: string;
  defaultName?: string | null;
  defaultEmail?: string | null;
}) {
  const [first, ...rest] = (defaultName ?? "").trim().split(/\s+/);
  const [firstName, setFirstName] = useState(first ?? "");
  const [lastName, setLastName] = useState(rest.join(" "));
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [showInvite, setShowInvite] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<PortalUser | null>(null);

  const { access: { data, isLoading, error }, act } = usePortalAccess(clientId, () => {
    setShowInvite(false);
    setEmail("");
    setFirstName("");
    setLastName("");
  });

  const pendingFor = (userId: string, action: string) =>
    act.isPending && act.variables?.user_id === userId && act.variables?.action === action;

  return (
    <Card>
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm flex items-center gap-2"><Globe className="w-4 h-4" /> Customer portal access</CardTitle>
        <p className="text-xs text-muted-foreground">
          Lets this client track their vehicle moves, see delivery photos and signatures, and download invoices.
        </p>
      </CardHeader>
      <CardContent className="p-4 pt-2 space-y-3">
        {isLoading ? (
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
        ) : error ? (
          <p className="text-xs text-destructive">Couldn't load portal access: {(error as Error).message}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{data?.linked_jobs ?? 0}</span> job
              {data?.linked_jobs === 1 ? " is" : "s are"} linked to this client and will appear in their portal.
              Jobs only appear once they're linked to this client record.{" "}
              <Link to="/control/clients/link-jobs" className="text-primary underline-offset-2 hover:underline">
                Link jobs
              </Link>
            </p>

            {(data?.users.length ?? 0) > 0 && (
              <ul className="divide-y divide-border/60 border border-border/60 rounded-md">
                {data!.users.map((u) => {
                  const name = u.display_name || [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email;
                  const status = u.account_status === "suspended" ? "Suspended" : u.last_sign_in_at ? "Active" : "Invited";
                  return (
                    <li key={u.auth_user_id} className="p-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{name}</p>
                        <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge variant={status === "Suspended" ? "secondary" : "outline"} className="text-[10px]">{status}</Badge>
                        {u.account_status !== "suspended" && (
                          <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={act.isPending}
                            onClick={() => act.mutate({ action: "resend", user_id: u.auth_user_id })}>
                            {pendingFor(u.auth_user_id, "resend") ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mail className="w-3 h-3 mr-1" />}
                            Send link
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={act.isPending}
                          onClick={() => act.mutate({ action: u.account_status === "suspended" ? "reactivate" : "suspend", user_id: u.auth_user_id })}>
                          {u.account_status === "suspended" ? "Reactivate" : "Suspend"}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={act.isPending}
                          onClick={() => setRemoveTarget(u)}>
                          Remove
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <StatusEmailsSection clientId={clientId} hasPortalUsers={(data?.users ?? []).some((u) => u.account_status === "active")} />

            {!data?.client_active ? (
              <p className="text-xs text-muted-foreground">This client is archived — reactivate it to invite portal users.</p>
            ) : showInvite ? (
              <form
                className="space-y-2 border border-border/60 rounded-md p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  act.mutate({ action: "invite", email, first_name: firstName, last_name: lastName });
                }}
              >
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="portal-first" className="text-xs">First name</Label>
                    <Input id="portal-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="portal-last" className="text-xs">Last name</Label>
                    <Input id="portal-last" value={lastName} onChange={(e) => setLastName(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="portal-email" className="text-xs">Email</Label>
                  <Input id="portal-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                  <EmailTypoHint value={email} onAccept={setEmail} />
                </div>
                <div className="flex gap-2 justify-end">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowInvite(false)}>Cancel</Button>
                  <Button type="submit" size="sm" disabled={act.isPending || !email.trim()}>
                    {act.isPending && act.variables?.action === "invite" && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                    Send invite
                  </Button>
                </div>
              </form>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setShowInvite(true)}>
                <UserPlus className="w-4 h-4 mr-1.5" /> Invite to portal
              </Button>
            )}
          </>
        )}
      </CardContent>

      <AlertDialog open={!!removeTarget} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove portal login?</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget?.email} will no longer be able to sign in. You can invite them again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removeTarget) act.mutate({ action: "remove", user_id: removeTarget.auth_user_id });
                setRemoveTarget(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function StatusEmailsSection({ clientId, hasPortalUsers }: { clientId: string; hasPortalUsers: boolean }) {
  const { setting, recent, toggle } = useStatusEmails(clientId);
  const enabled = setting.data ?? true;

  return (
    <div className="border-t border-border/60 pt-3 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Collection &amp; delivery emails</p>
          <p className="text-xs text-muted-foreground">
            Emails this client's portal users when a vehicle is collected and when it's delivered, with a link to the move.
            {enabled && !hasPortalUsers && " Invite someone below to start receiving them."}
          </p>
        </div>
        <Switch
          checked={enabled}
          disabled={setting.isLoading || toggle.isPending}
          onCheckedChange={(v) => toggle.mutate(v)}
          aria-label="Send collection and delivery emails"
        />
      </div>
      {(recent.data?.length ?? 0) > 0 && (
        <ul className="text-xs text-muted-foreground space-y-0.5">
          {recent.data!.map((n) => (
            <li key={n.id} className="truncate">
              <span className="text-foreground font-medium">{n.event === "delivered" ? "Delivered" : "Collected"}</span>
              {n.jobs?.vehicle_reg ? ` · ${n.jobs.vehicle_reg}` : ""} ·{" "}
              {new Date(n.sent_at ?? n.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ·{" "}
              {notificationLabel(n)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A client's customer portal logins and their collection and delivery emails.
 * Shared by the phone and desktop client pages. All login actions go through
 * the portal-access edge function, which re-checks who is asking.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

export interface PortalUser {
  auth_user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  account_status: "active" | "suspended" | "pending_activation";
  last_sign_in_at: string | null;
}

interface ListResponse {
  users: PortalUser[];
  linked_jobs: number;
  client_active: boolean;
}

async function portalAccess<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("portal-access", { body });
  if (error) {
    // Surface the function's own message (e.g. "already has portal access").
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const parsed = ctx ? await ctx.json() : null;
      if (parsed?.error) message = parsed.error;
    } catch {
      /* keep the generic message */
    }
    throw new Error(message);
  }
  return data as T;
}

export function usePortalAccess(clientId: string, onInvited?: () => void) {
  const qc = useQueryClient();
  const queryKey = ["portal-access", clientId];

  const access = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await portalAccess<ListResponse>({ action: "list", client_id: clientId });
      if (!Array.isArray(response?.users)) throw new Error("Could not load portal users.");
      return response;
    },
    staleTime: 30_000,
  });

  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => portalAccess<{ invite_email?: string }>({ client_id: clientId, ...body }),
    onSuccess: (res, body) => {
      void qc.invalidateQueries({ queryKey });
      const messages: Record<string, string> = {
        invite: res?.invite_email === "failed"
          ? "Portal login created, but the invite email didn't send — use “Send link” to retry."
          : "Invite sent.",
        resend: "A new sign-in link has been emailed.",
        suspend: "Portal access suspended.",
        reactivate: "Portal access restored.",
        remove: "Portal login removed.",
      };
      toast({ title: messages[String(body.action)] ?? "Done" });
      if (body.action === "invite") onInvited?.();
    },
    onError: (e) => toast({ title: "Something went wrong", description: (e as Error).message, variant: "destructive" }),
  });

  return { access, act };
}

// ── Status emails ──────────────────────────────────────────────────────────
// customer_notifications and clients.status_emails_enabled aren't in the
// generated types yet, so these queries use the untyped client.
const db = supabase as unknown as SupabaseClient;

export interface NotificationRow {
  id: string;
  event: "collected" | "delivered";
  status: "pending" | "sending" | "sent" | "skipped" | "failed";
  skip_reason: string | null;
  recipients: string[];
  created_at: string;
  sent_at: string | null;
  jobs: { vehicle_reg: string | null } | null;
}

const SKIP_LABEL: Record<string, string> = {
  no_portal_users: "not sent — no active portal users",
  disabled_for_client: "not sent — status emails were off",
  superseded_by_delivery: "replaced by the delivery email",
  client_archived: "not sent — client archived",
  job_hidden: "not sent — job hidden",
  job_cancelled: "not sent — job cancelled",
  client_changed: "not sent — job moved to another client",
  job_missing: "not sent — job removed",
};

export function notificationLabel(n: NotificationRow): string {
  if (n.status === "sent") return `sent to ${n.recipients.length} ${n.recipients.length === 1 ? "person" : "people"}`;
  if (n.status === "skipped") return SKIP_LABEL[n.skip_reason ?? ""] ?? "not sent";
  if (n.status === "failed") return "failed — will retry";
  return "queued";
}

export function useStatusEmails(clientId: string) {
  const qc = useQueryClient();
  const settingKey = ["client-status-emails", clientId];
  const recentKey = ["client-status-emails-recent", clientId];

  const setting = useQuery({
    queryKey: settingKey,
    queryFn: async () => {
      const { data, error } = await db.from("clients").select("status_emails_enabled").eq("id", clientId).maybeSingle();
      if (error) throw error;
      return (data?.status_emails_enabled as boolean | undefined) ?? true;
    },
  });

  const recent = useQuery({
    queryKey: recentKey,
    queryFn: async () => {
      const { data, error } = await db
        .from("customer_notifications")
        .select("id, event, status, skip_reason, recipients, created_at, sent_at, jobs(vehicle_reg)")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      // jobs is many-to-one, so PostgREST returns an object, not an array.
      return (data ?? []) as unknown as NotificationRow[];
    },
    staleTime: 30_000,
  });

  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      const { error } = await db.from("clients").update({ status_emails_enabled: enabled }).eq("id", clientId);
      if (error) throw error;
    },
    onSuccess: (_d, enabled) => {
      qc.setQueryData(settingKey, enabled);
      toast({ title: enabled ? "Status emails on" : "Status emails off" });
    },
    onError: (e) => toast({ title: "Couldn't change status emails", description: (e as Error).message, variant: "destructive" }),
  });

  return { setting, recent, toggle };
}

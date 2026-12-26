/**
 * What the Super Admin pages load. Everything here is read-only, and each list
 * keeps its own error, so a page can say what is missing instead of showing it
 * as none.
 */
import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import type { AttentionFiltersState } from "@/features/attention/types/exceptionTypes";
import { ukToday } from "@/lib/collectionDate";
import { useNow } from "../useDayPlan";
import { mergeChanges, type AuditRow, type Change, type OverrideRow } from "./changes";
import { assessOrg, byNeed, lastSevenDays, type Move, type OrgDocument, type OrgLine, type OrgRow, type Person } from "./orgHealth";
import { groupProblems, onDayOf, type LogRow, type Problem } from "./problems";

const PAGE = 1000; // the most the database returns at once
export const PROBLEM_LIMIT = 1000;
export const CHANGE_LIMIT = 200;
const FRESH = { staleTime: 30_000, refetchOnWindowFocus: true } as const;
/** A change made a moment ago must be in the list when it is opened. */
const NOW = { staleTime: 0, refetchOnWindowFocus: true } as const;
const NO_FILTERS: AttentionFiltersState = { severity: "all", category: "all", orgId: "all", dateFrom: "", dateTo: "" };
const NOT_A_MOVE = ["cancelled", "aborted", "archived", "failed"];

/** Reads every page, so a long list is never cut short without saying so. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export function useOrgRows() {
  return useQuery({
    queryKey: ["platform", "organisations"],
    queryFn: async () => {
      const { data, error } = await supabase.from("organisations").select("*").order("name");
      if (error) throw error;
      return (data ?? []) as OrgRow[];
    },
    ...FRESH,
  });
}

interface ProfileRow { auth_user_id: string | null; display_name: string | null; first_name: string | null; last_name: string | null; email: string | null; org_id: string | null; role: string; account_status: string }

async function loadPeople(): Promise<Person[]> {
  const [profiles, archived] = await Promise.all([
    readAll<ProfileRow>((a, b) => supabase.from("user_profiles").select("auth_user_id, display_name, first_name, last_name, email, org_id, role, account_status").order("id").range(a, b)),
    readAll<{ user_id: string | null }>((a, b) => supabase.from("driver_profiles").select("user_id").not("archived_at", "is", null).order("id").range(a, b)),
  ]);
  const gone = new Set(archived.map((d) => d.user_id));
  return profiles.map((p) => ({
    userId: p.auth_user_id, email: p.email ?? "", orgId: p.org_id, role: p.role, status: p.account_status,
    name: p.display_name?.trim() || [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || (p.email ?? "").split("@")[0] || "Someone",
    archived: p.role === "driver" && gone.has(p.auth_user_id),
  }));
}

/** Kept with the user screens' own lists, so adding or changing someone refreshes the names and counts here too. */
export function usePeople() {
  return useQuery({ queryKey: ["user-management", "platform-people"], queryFn: loadPeople, ...FRESH });
}

function useOrgDocuments() {
  return useQuery({
    queryKey: ["platform", "documents"],
    queryFn: () => readAll<{ related_id: string; document_type: string; file_name: string; expires_at: string | null; created_at: string }>((a, b) => supabase
      .from("onboarding_documents").select("related_id, document_type, file_name, expires_at, created_at").in("related_type", ["organisation", "org"]).order("id").range(a, b))
      .then((rows) => rows.map((d): OrgDocument => ({ orgId: d.related_id, type: d.document_type, fileName: d.file_name, endsOn: d.expires_at?.slice(0, 10) ?? null, addedAt: d.created_at }))),
    ...FRESH,
  });
}

function useMoves(today: string) {
  return useQuery({
    queryKey: ["jobs", "platform-moves", today],
    queryFn: () => readAll<{ org_id: string; job_date: string }>((a, b) => supabase
      .from("jobs").select("org_id, job_date").eq("is_hidden", false).eq("is_test", false).not("status", "in", `(${NOT_A_MOVE.join(",")})`)
      .gte("job_date", lastSevenDays(today)[0]).lte("job_date", today).order("id").range(a, b))
      .then((rows) => rows.map((r): Move => ({ orgId: r.org_id, day: r.job_date.slice(0, 10) }))),
    ...FRESH,
  });
}

export const usePlatformAlerts = () => useAttentionData({ scope: "all", filters: NO_FILTERS });

export function useToday() {
  const now = useNow();
  return { nowMs: now.getTime(), today: ukToday(now) };
}

export interface Missing { text: string; retry: () => unknown }

/** Every organisation with what it needs, most urgent first. */
export function useOrgLines(): { lines: OrgLine[] | null; loading: boolean; failed: boolean; retry: () => unknown; missing: Missing[] } {
  const { today } = useToday();
  const orgs = useOrgRows();
  const people = usePeople();
  const documents = useOrgDocuments();
  const alerts = usePlatformAlerts();
  const moves = useMoves(today);
  const exceptions = alerts.data?.exceptions ?? null;
  const someAlertsMissing = !!alerts.data?.incomplete;
  const lines = useMemo(
    () => orgs.data?.map((org) => assessOrg(org, { people: people.data ?? null, documents: documents.data ?? null, alerts: exceptions, someAlertsMissing, moves: moves.data ?? null }, today)).sort(byNeed) ?? null,
    [orgs.data, people.data, documents.data, exceptions, someAlertsMissing, moves.data, today],
  );
  const missing: Missing[] = [];
  if (people.isError) missing.push({ text: "Users couldn't be loaded, so names and user counts are missing.", retry: people.refetch });
  if (documents.isError) missing.push({ text: "Documents couldn't be loaded, so one may be ending without showing here.", retry: documents.refetch });
  if (alerts.isError) missing.push({ text: "Alerts couldn't be loaded, so an urgent one may be missing here.", retry: alerts.refetch });
  else if (someAlertsMissing) missing.push({ text: "Some of the alert checks couldn't be loaded, so an urgent one may be missing here.", retry: alerts.refetch });
  if (moves.isError) missing.push({ text: "Moves couldn't be loaded, so the last 7 days are blank.", retry: moves.refetch });
  return {
    lines, missing, failed: !orgs.data && orgs.isError, retry: orgs.refetch,
    // The order depends on every check, so the list waits for them instead of jumping about.
    loading: [orgs, people, documents, alerts, moves].some((q) => q.isLoading),
  };
}

/** The last seven days of the app's own error records. */
export function useProblemLog() {
  const { today } = useToday();
  return useQuery({
    queryKey: ["platform", "problems", today],
    queryFn: async () => {
      const { data, error } = await supabase.from("client_logs").select("id, event, severity, message, created_at, job_id, user_id, context")
        .in("severity", ["error", "warn"]).gte("created_at", `${lastSevenDays(today)[0]}T00:00:00Z`)
        .order("created_at", { ascending: false }).limit(PROBLEM_LIMIT);
      if (error) throw error;
      return (data ?? []) as LogRow[];
    },
    staleTime: 30_000, refetchInterval: 60_000, refetchOnWindowFocus: true,
  });
}

export function useProblems(): { today: Problem[]; week: Problem[]; loaded: boolean; loading: boolean; failed: boolean; stale: boolean; full: boolean; retry: () => unknown } {
  const { today } = useToday();
  const log = useProblemLog();
  const rows = log.data;
  const groups = useMemo(() => ({ today: groupProblems(onDayOf(rows ?? [], today)), week: groupProblems(rows ?? []) }), [rows, today]);
  return { ...groups, loaded: !!rows, loading: log.isLoading, failed: !rows && log.isError, stale: !!rows && log.isError, full: (rows?.length ?? 0) >= PROBLEM_LIMIT, retry: log.refetch };
}

const NO_REGS: ReadonlyMap<string, string> = new Map();
/** Registrations for the jobs a problem or an alert is about. */
export function useJobRegs(ids: string[]): ReadonlyMap<string, string> {
  const wanted = [...new Set(ids)].slice(0, 100).sort((a, b) => a.localeCompare(b));
  return useQuery({
    queryKey: ["jobs", "platform-regs", wanted],
    enabled: wanted.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("jobs").select("id, vehicle_reg").in("id", wanted);
      if (error) throw error;
      return new Map((data ?? []).map((j) => [j.id, j.vehicle_reg] as const));
    },
    staleTime: 300_000,
    placeholderData: keepPreviousData,
  }).data ?? NO_REGS;
}

export function useOverrides() {
  return useQuery({
    queryKey: ["jobs", "platform-overrides"],
    queryFn: async () => {
      const { data, error } = await supabase.from("job_status_overrides").select("*, jobs(vehicle_reg)").order("created_at", { ascending: false }).limit(CHANGE_LIMIT);
      if (error) throw error;
      return ((data ?? []) as unknown as (Omit<OverrideRow, "reg"> & { jobs: { vehicle_reg: string } | null })[]).map(({ jobs, ...r }): OverrideRow => ({ ...r, reg: jobs?.vehicle_reg ?? null }));
    },
    ...NOW,
  });
}

export function useChanges(): { changes: Change[] | null; loading: boolean; failed: boolean; full: boolean; retry: () => unknown; missing: Missing[] } {
  const { today } = useToday();
  const people = usePeople();
  const overrides = useOverrides();
  const audit = useQuery({
    queryKey: ["platform", "changes"],
    queryFn: async () => {
      const { data, error } = await supabase.from("admin_audit_log").select("*").order("created_at", { ascending: false }).limit(CHANGE_LIMIT);
      if (error) throw error;
      return (data ?? []) as AuditRow[];
    },
    ...NOW,
  });
  // Names for the permissions people were given. Without them the permission's own key is shown.
  const permissions = useQuery({
    queryKey: ["platform", "permission-names"],
    queryFn: async () => {
      const { data, error } = await supabase.from("permissions_catalog").select("key, label");
      if (error) throw error;
      return new Map((data ?? []).map((p) => [p.key, p.label] as const));
    },
    staleTime: 600_000,
  });
  const full = (audit.data?.length ?? 0) >= CHANGE_LIMIT || (overrides.data?.length ?? 0) >= CHANGE_LIMIT;
  const changes = useMemo(() => {
    if (!audit.data) return null;
    const names = { people: new Map((people.data ?? []).flatMap((p) => (p.userId ? [[p.userId, p] as const] : []))), permissions: permissions.data ?? new Map<string, string>(), today };
    return mergeChanges(audit.data, overrides.data ?? [], names);
  }, [audit.data, overrides.data, people.data, permissions.data, today]);
  const missing: Missing[] = overrides.isError ? [{ text: "Job corrections couldn't be loaded, so they are missing from this list.", retry: overrides.refetch }] : [];
  return { changes, full, missing, loading: audit.isLoading || people.isLoading || overrides.isLoading, failed: !audit.data && audit.isError, retry: audit.refetch };
}

export function useOrgNames(): (id: string | null) => string {
  const { data } = useOrgRows();
  return useMemo(() => {
    const names = new Map((data ?? []).map((o) => [o.id, o.name] as const));
    return (id) => (id ? names.get(id) ?? "Not recorded" : "Not recorded");
  }, [data]);
}

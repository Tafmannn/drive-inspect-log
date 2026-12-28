import { SystemHealth } from "@/features/health/SystemHealth";
import { useEvidenceAckRealtime } from "@/hooks/useEvidenceAckRealtime";
import { ListLoadError } from "@/components/ListLoadError";
/**
 * Super Admin Control Centre — /control/super-admin
 * Platform-wide governance and operational oversight surface.
 * All panels backed by real Supabase data.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ControlShell, ControlHeader, ControlSection } from "../components/shared/ControlShell";
import { KpiStrip } from "../components/shared/KpiStrip";
import { QuickActionsBar } from "../components/shared/QuickActionsBar";
import { CompactTable, type CompactColumn } from "../components/shared/CompactTable";
import {
  useSuperAdminKpis,
  useOrganisations,
  useRecentAuditLogs,
  useRecentErrors,
} from "../hooks/useSuperAdminControlData";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import { AttentionQueue } from "@/features/attention/components/AttentionQueue";
import { exceptionsTile } from "@/features/attention/escalation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Building2, Users, Truck, ScrollText, AlertTriangle,
  Settings, AlertCircle, UserPlus, FileDown, Eye, RefreshCw, ChevronDown, ChevronUp, Plus,
} from "lucide-react";
import type { AttentionFiltersState } from "@/features/attention/types/exceptionTypes";

const DEFAULT_FILTERS: AttentionFiltersState = {
  severity: "all", category: "all", orgId: "all", dateFrom: "", dateTo: "",
};

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function incidentCount(failed: boolean, loading: boolean, count: number) {
  if (failed) return "Unable to verify incident count";
  if (loading) return "Checking incidents…";
  return `${count} active exception${count !== 1 ? "s" : ""} across all organisations`;
}

export function ControlSuperAdmin() {
  const navigate = useNavigate();
  useEvidenceAckRealtime();
  const { data: kpis, isLoading: kpisLoading, isError: totalsFailed, refetch: retryTotals } = useSuperAdminKpis();
  const { data: orgs, isLoading: orgsLoading, isError: orgsFailed, refetch: retryOrgs } = useOrganisations();
  const { data: auditLogs, isLoading: auditLoading, isError: auditFailed, refetch: retryAudit } = useRecentAuditLogs();
  const { data: errorLogs, isLoading: errorsLoading, isError: errorsFailed, refetch: retryErrors } = useRecentErrors();
  const [filters] = useState<AttentionFiltersState>(DEFAULT_FILTERS);
  const { data: attentionData, isLoading: attentionLoading, isError, isFetching, refetch } = useAttentionData({ scope: "all", filters });
  const [showAcknowledged, setShowAcknowledged] = useState(false);

  const incomplete = isError || !!attentionData?.incomplete;
  const exceptions = attentionData?.exceptions ?? [];
  const exceptionsKpi = exceptionsTile(exceptions.map((e) => e.severity));

  const kpiItems = [
    { label: "Organisations", value: kpis?.totalOrgs, icon: Building2, variant: "default" as const, loading: kpisLoading, href: "/super-admin/orgs" },
    { label: "Total Users", value: kpis?.totalUsers, icon: Users, variant: "default" as const, loading: kpisLoading, href: "/super-admin/users" },
    { label: "Active Jobs", value: kpis?.activeJobs, icon: Truck, variant: "info" as const, loading: kpisLoading, href: "/control/jobs?view=active" },
    { label: "Platform Exceptions", value: incomplete ? undefined : exceptionsKpi.value, icon: AlertTriangle, variant: exceptionsKpi.variant, loading: attentionLoading, href: "/super-admin/attention" },
    { label: "Audit Events Today", value: kpis?.auditEventsToday, icon: ScrollText, variant: "default" as const, loading: kpisLoading, href: "/super-admin/audit" },
  ];

  const quickActions = [
    { label: "Create Org", icon: Plus, onClick: () => navigate("/super-admin/orgs", { state: { openCreate: true } }), variant: "outline" as const },
    { label: "Create User", icon: UserPlus, onClick: () => navigate("/super-admin/users", { state: { openCreate: true } }), variant: "outline" as const },
    { label: "Errors", icon: AlertCircle, onClick: () => navigate("/super-admin/errors"), variant: "outline" as const },
    { label: "Settings", icon: Settings, onClick: () => navigate("/super-admin/settings"), variant: "outline" as const },
    { label: "Manage Users", icon: Users, onClick: () => navigate("/super-admin/users"), variant: "outline" as const },
    { label: "Job Corrections", icon: Truck, onClick: () => navigate("/super-admin/jobs"), variant: "outline" as const },
    { label: "Review Audit", icon: ScrollText, onClick: () => navigate("/super-admin/audit"), variant: "outline" as const },
    { label: "Review Exceptions", icon: AlertTriangle, onClick: () => navigate("/super-admin/attention"), variant: "outline" as const },
    { label: "Export Report", icon: FileDown, onClick: () => navigate("/control/exports"), variant: "outline" as const },
  ];

  // Org table columns
  const orgColumns: CompactColumn<{ id: string; name: string; created_at: string }>[] = [
    { key: "name", header: "Name", render: (r) => <span className="text-sm font-medium">{r.name}</span> },
    { key: "id", header: "ID", className: "w-[90px]", render: (r) => <span className="text-[11px] font-mono text-muted-foreground">{r.id.slice(0, 8)}</span> },
    { key: "created", header: "Created", className: "w-[90px] text-right", render: (r) => <span className="text-[11px] text-muted-foreground">{new Date(r.created_at).toLocaleDateString("en-GB")}</span> },
  ];

  // Audit table columns
  const auditColumns: CompactColumn<NonNullable<typeof auditLogs>[number]>[] = [
    {
      key: "time",
      header: "When",
      className: "w-[80px]",
      render: (r) => <span className="text-[11px] text-muted-foreground whitespace-nowrap">{timeAgo(r.created_at)}</span>,
    },
    {
      key: "actor",
      header: "Admin",
      className: "w-[140px]",
      render: (r) => <span className="text-xs truncate">{r.performed_by_email}</span>,
    },
    {
      key: "action",
      header: "Action",
      render: (r) => (
        <Badge variant="outline" className="text-[10px] font-mono uppercase">
          {r.action}
        </Badge>
      ),
    },
    {
      key: "after",
      header: "After",
      className: "text-right",
      render: (r) => (
        <span className="text-[11px] text-muted-foreground max-w-[200px] truncate block text-right">
          {r.after_state ? JSON.stringify(r.after_state).slice(0, 60) : "—"}
        </span>
      ),
    },
  ];

  // Error log columns
  const errorColumns: CompactColumn<NonNullable<typeof errorLogs>[number]>[] = [
    {
      key: "time",
      header: "When",
      className: "w-[80px]",
      render: (r) => <span className="text-[11px] text-muted-foreground whitespace-nowrap">{timeAgo(r.created_at)}</span>,
    },
    {
      key: "sev",
      header: "Level",
      className: "w-[70px]",
      render: (r) => (
        <Badge variant={r.severity === "error" ? "destructive" : "secondary"} className="text-[10px]">
          {r.severity}
        </Badge>
      ),
    },
    {
      key: "event",
      header: "Event",
      className: "w-[160px]",
      render: (r) => <span className="text-xs font-mono">{r.event}</span>,
    },
    {
      key: "msg",
      header: "Message",
      render: (r) => <span className="text-[11px] text-muted-foreground truncate block max-w-[250px]">{r.message ?? "—"}</span>,
    },
  ];

  return (
    <ControlShell>
      <ControlHeader
        title="Super Admin"
        subtitle="Platform access · All organisations"
      />

      {/* A. KPI Strip */}
      {totalsFailed ? <ListLoadError noun="platform totals" onRetry={() => retryTotals()} /> :
        <KpiStrip items={kpiItems} className="grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" />}

      {/* B. Quick Actions */}
      <QuickActionsBar actions={quickActions} />

      <SystemHealth />

      {/* C. Global Attention Queue */}
      <ControlSection
        title="Global Incident Queue"
        description={incidentCount(incomplete, attentionLoading, exceptions.length)}
        actions={
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 text-xs gap-1"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        }
      >
        {incomplete && !isError && <p role="status" className="mb-2 text-sm">Some alerts could not be checked. Refresh to retry.</p>}
        {isError ? <ListLoadError noun="incidents" onRetry={() => refetch()} /> : (!incomplete || exceptions.length > 0) && <AttentionQueue
          exceptions={exceptions.slice(0, 10)}
          showOrg={true}
          loading={attentionLoading}
        />}
        {!isError && exceptions.length > 10 && (
          <Button variant="link" className="min-h-11" onClick={() => navigate("/super-admin/attention")}>View all {exceptions.length} incidents</Button>
        )}
        {(attentionData?.acknowledgedCount ?? 0) > 0 && (
          <div className="mt-3 border-t pt-3">
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground min-h-11"
              onClick={() => setShowAcknowledged(!showAcknowledged)}
            >
              {showAcknowledged ? <ChevronUp className="w-3 h-3 mr-1" /> : <ChevronDown className="w-3 h-3 mr-1" />}
              {attentionData?.acknowledgedCount} acknowledged
            </Button>
            {showAcknowledged && (
              <div className="opacity-60 mt-2">
                <AttentionQueue
                  exceptions={attentionData?.acknowledgedExceptions ?? []}
                  showOrg={true}
                  loading={false}
                  acknowledged
                />
              </div>
            )}
          </div>
        )}
      </ControlSection>

      {/* D. Canonical + Governance Panels */}
      <div className="grid lg:grid-cols-2 gap-4">
        {/* Tenant Overview */}
        <ControlSection title="Organisations" description="All registered tenants" flush>
          {orgsFailed ? <ListLoadError noun="organisations" onRetry={() => retryOrgs()} /> : <CompactTable
            columns={orgColumns}
            data={orgs ?? []}
            loading={orgsLoading}
            emptyMessage="No organisations."
            onRowClick={(r) => navigate(`/super-admin/orgs/${r.id}`)}
          />}
        </ControlSection>

        {/* Recent Audit */}
        <ControlSection title="Recent Audit Activity" description="Last 20 administrative actions" flush>
          {auditFailed ? <ListLoadError noun="audit activity" onRetry={() => retryAudit()} /> : <CompactTable
            columns={auditColumns}
            data={auditLogs ?? []}
            loading={auditLoading}
            emptyMessage="No audit entries yet."
            onRowClick={(r) =>
              navigate(r.target_org_id ? `/super-admin/orgs/${r.target_org_id}` : "/super-admin/audit")
            }
          />}
        </ControlSection>

        {/* Error Feed */}
        <ControlSection title="Error & Warning Feed" description="Recent system errors" flush className="lg:col-span-2">
          {errorsFailed ? <ListLoadError noun="system errors" onRetry={() => retryErrors()} /> : <CompactTable
            columns={errorColumns}
            data={errorLogs ?? []}
            loading={errorsLoading}
            emptyMessage="No errors logged."
            onRowClick={(r) =>
              navigate(r.job_id ? `/jobs/${r.job_id}?from=/control/super-admin` : "/super-admin/errors")
            }
          />}
        </ControlSection>
      </div>
    </ControlShell>
  );
}

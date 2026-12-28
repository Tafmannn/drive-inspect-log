import { ListLoadError } from "@/components/ListLoadError";
/**
 * Control Centre — Clients Management Page
 * Premium admin UI for managing billing client profiles.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { scoreClient } from "@/features/onboarding/lib/completion";
import { CompletionBadge } from "@/features/onboarding/components/CompletionBadge";
import { ControlShell, ControlHeader, ControlSection } from "../components/shared/ControlShell";
import { KpiStrip, type KpiItem } from "../components/shared/KpiStrip";
import { CompactTable, type CompactColumn } from "../components/shared/CompactTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  useClients,
  useClientStats,
  useArchiveClient,
  useRestoreClient,
} from "@/hooks/useClients";
import { ClientFormModal } from "@/features/clients/components/ClientFormModal";
import type { Client } from "@/lib/clientApi";
import {
  Building2,
  Link2,
  Plus,
  Search,
  Users,
  Archive,
  RotateCcw,
  Mail,
  Phone,
  MoreHorizontal,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";

export function ControlClients() {
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  // Set by the "Archived" KPI tile — narrows the list to archived clients only.
  const [archivedOnly, setArchivedOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const navigate = useNavigate();
  const [editingClient, setEditingClient] = useState<Client | null>(null);

  const { data: clients, isLoading, isError, refetch } = useClients({
    search,
    includeArchived: showArchived,
  });
  const { data: stats, isLoading: statsLoading } = useClientStats();
  const visibleClients = archivedOnly ? (clients ?? []).filter((c) => !c.is_active) : (clients ?? []);

  const showClients = (view: "all" | "active" | "archived") => {
    setShowArchived(view !== "active");
    setArchivedOnly(view === "archived");
  };
  const archiveMutation = useArchiveClient();
  const restoreMutation = useRestoreClient();

  const kpis: KpiItem[] = [
    {
      label: "Total Clients",
      value: stats?.total,
      icon: Users,
      variant: "default",
      loading: statsLoading,
      onClick: () => showClients("all"),
    },
    {
      label: "Active",
      value: stats?.active,
      icon: Building2,
      variant: "success",
      loading: statsLoading,
      onClick: () => showClients("active"),
    },
    {
      label: "Archived",
      value: stats?.archived,
      icon: Archive,
      variant: "warning",
      loading: statsLoading,
      onClick: () => showClients("archived"),
    },
  ];

  const handleEdit = (client: Client) => {
    setEditingClient(client);
    setModalOpen(true);
  };

  const handleArchive = async (client: Client) => {
    try {
      await archiveMutation.mutateAsync(client.id);
      toast({ title: `${client.name} archived` });
    } catch (err: unknown) {
      toast({ title: "Archive failed", description: err instanceof Error ? err.message : "Check the connection and try again.", variant: "destructive" });
    }
  };

  const handleRestore = async (client: Client) => {
    try {
      await restoreMutation.mutateAsync(client.id);
      toast({ title: `${client.name} restored` });
    } catch (err: unknown) {
      toast({ title: "Restore failed", description: err instanceof Error ? err.message : "Check the connection and try again.", variant: "destructive" });
    }
  };

  const columns: CompactColumn<Client>[] = [
    {
      key: "name",
      header: "Client",
      render: (row) => (
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground truncate">{row.name}</p>
          {row.company && (
            <p className="text-xs text-muted-foreground truncate">{row.company}</p>
          )}
        </div>
      ),
    },
    {
      key: "completion",
      header: "Profile",
      className: "w-28",
      render: (row) => <CompletionBadge result={scoreClient(row)} />,
    },
    {
      key: "contact",
      header: "Contact",
      render: (row) => (
        <div className="space-y-0.5">
          {row.email && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Mail className="h-3 w-3 shrink-0" />
              <span className="truncate">{row.email}</span>
            </div>
          )}
          {row.phone && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Phone className="h-3 w-3 shrink-0" />
              <span>{row.phone}</span>
            </div>
          )}
          {!row.email && !row.phone && (
            <span className="text-xs text-muted-foreground/50">—</span>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      className: "w-24",
      render: (row) =>
        row.is_active ? (
          <Badge variant="outline" className="text-success border-success/30 bg-success/5 text-[11px]">
            Active
          </Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground border-border text-[11px]">
            Archived
          </Badge>
        ),
    },
    {
      key: "actions",
      header: "",
      className: "w-10",
      render: (row) => (
        // The menu sits inside a row that opens the client, so its taps and keys must not reach the row.
        <div role="presentation" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Client actions">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleEdit(row)}>
                Edit
              </DropdownMenuItem>
              {row.is_active ? (
                <DropdownMenuItem
                  onClick={() => handleArchive(row)}
                  className="text-destructive focus:text-destructive"
                >
                  Archive
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => handleRestore(row)}>
                  Restore
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];

  return (
    <ControlShell>
      <ControlHeader
        title="Clients"
        subtitle="Manage billing client profiles"
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => navigate("/control/clients/link-jobs")}>
              <Link2 className="h-4 w-4 mr-1.5" />
              Link jobs
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditingClient(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              New Client
            </Button>
          </div>
        }
      />

      <KpiStrip items={kpis} />

      <ControlSection flush>
        {/* Search & filters */}
        <div className="px-4 pt-4 pb-3 flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search clients..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="show-archived"
              checked={showArchived}
              onCheckedChange={(v) => {
                setShowArchived(v);
                if (!v) setArchivedOnly(false);
              }}
            />
            <Label htmlFor="show-archived" className="text-xs text-muted-foreground cursor-pointer">
              Show archived
            </Label>
          </div>
          {archivedOnly && (
            <Button
              variant="secondary"
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={() => setArchivedOnly(false)}
              aria-label="Clear archived-only filter"
            >
              Archived only <X className="h-3 w-3" />
            </Button>
          )}
        </div>

        {isError ? <ListLoadError noun="clients" onRetry={() => refetch()} /> : <CompactTable
          columns={columns}
          data={visibleClients}
          loading={isLoading}
          emptyMessage={search || archivedOnly ? "No clients match these filters." : "No clients found. Create your first client profile."}
          onRowClick={(row) => navigate(`/control/clients/${row.id}`)}
        />}
      </ControlSection>

      <ClientFormModal
        open={modalOpen}
        onOpenChange={(v) => {
          setModalOpen(v);
          if (!v) setEditingClient(null);
        }}
        client={editingClient}
      />
    </ControlShell>
  );
}

import { displayJobNumber } from "@/lib/displayJobNumber";
/**
 * Link jobs to clients — admin screen.
 *
 * Lists every job without a client_id, grouped by the client details the
 * job recorded, with a suggested client per group (see
 * ../lib/jobClientMatch.ts). Nothing is linked until an admin confirms.
 * Linking goes through the link_jobs_to_client RPC (SECURITY INVOKER,
 * admin-only, links only jobs in the client's organisation).
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Link2, Loader2, Plus } from "lucide-react";
import { ControlShell, ControlHeader, ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { ClientFormModal } from "../components/ClientFormModal";
import { clientLabel, LINK_JOBS_KEY, useLinkJobs, type UnlinkedJob } from "../hooks/useLinkJobs";
import type { UnlinkedGroup } from "../lib/jobClientMatch";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return iso;
  }
}

function statusText(s: string | null): string {
  if (!s) return "—";
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export default function LinkJobsToClients() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    jobsQ, totalQ, clientsQ, clients, groups, clientFor, jobsFor, setChosenClient, setChosenJobs,
    link, linkAllExact, exactJobCount, exactClientCount,
  } = useLinkJobs();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [newClientFor, setNewClientFor] = useState<UnlinkedGroup<UnlinkedJob> | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const isExpanded = (g: UnlinkedGroup<UnlinkedJob>) => expanded[g.key] ?? !g.key;

  const loading = jobsQ.isLoading || clientsQ.isLoading;
  const error = jobsQ.error || clientsQ.error;
  const unlinkedCount = jobsQ.data?.length ?? 0;
  const total = totalQ.data ?? 0;
  const busy = link.isPending || linkAllExact.isPending;

  return (
    <ControlShell>
      <ControlHeader
        title="Link jobs to clients"
        subtitle="Jobs only appear in a client's portal and invoice list once they're linked to the client."
        actions={
          <Button size="sm" variant="outline" onClick={() => navigate("/control/clients")}>
            Back to clients
          </Button>
        }
      />

      {loading && (
        <div className="flex justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      )}
      {!loading && error && (
        <p className="text-sm text-destructive py-8 text-center">
          Couldn't load jobs: {(error as Error).message}
        </p>
      )}
      {!loading && !error && (
        <>
          <ControlSection>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <p className="text-sm">
                <span className="font-semibold">{Math.max(total - unlinkedCount, 0)}</span> of{" "}
                <span className="font-semibold">{total}</span> jobs are linked to a client.{" "}
                {unlinkedCount > 0 && (
                  <span className="text-muted-foreground">{unlinkedCount} still to link.</span>
                )}
              </p>
              {exactJobCount > 0 && (
                <Button size="sm" disabled={busy} onClick={() => setConfirmAll(true)}>
                  {linkAllExact.isPending ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <Link2 className="w-4 h-4 mr-1.5" />
                  )}
                  Link all exact matches ({exactJobCount})
                </Button>
              )}
            </div>
          </ControlSection>

          {groups.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 mx-auto text-success" />
                <p className="text-sm font-medium">Every job is linked to a client.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {groups.map((g) => {
                const selectedClient = clientFor(g);
                const selectedJobs = jobsFor(g);
                const open = isExpanded(g);
                const pendingHere = link.isPending && link.variables?.groupKey === g.key;
                return (
                  <Card key={g.key || "__none__"}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-start gap-3 lg:justify-between">
                        <div className="min-w-0 space-y-1">
                          <p className="font-semibold truncate">
                            {g.key ? g.company || g.contact || g.jobs[0].client_email : "No client recorded"}
                          </p>
                          {g.key && g.company && g.contact && (
                            <p className="text-xs text-muted-foreground truncate">Contact: {g.contact}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="text-[11px]">
                              {g.jobs.length} job{g.jobs.length === 1 ? "" : "s"}
                            </Badge>
                            {g.suggestion?.confidence === "exact" && (
                              <Badge className="text-[11px] bg-success/15 text-success border-success/30" variant="outline">
                                Exact match
                              </Badge>
                            )}
                            {g.suggestion?.confidence === "likely" && (
                              <Badge className="text-[11px] bg-warning/15 text-warning border-warning/30" variant="outline">
                                Check: {g.suggestion.reason.toLowerCase()}
                              </Badge>
                            )}
                            {g.key && !g.suggestion && (
                              <span className="text-[11px] text-muted-foreground">No matching client — pick one or create it</span>
                            )}
                            {!g.key && (
                              <span className="text-[11px] text-muted-foreground">
                                Tick the jobs that belong to one client, then choose the client
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2 sm:items-center lg:w-[28rem] shrink-0">
                          <Select
                            value={selectedClient}
                            onValueChange={(v) => setChosenClient((prev) => ({ ...prev, [g.key]: v }))}
                          >
                            <SelectTrigger className="h-9 sm:flex-1 min-w-0" aria-label="Client to link to">
                              <SelectValue placeholder="Choose client…" />
                            </SelectTrigger>
                            <SelectContent>
                              {clients.map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {clientLabel(c)}
                                  {c.is_active === false ? " (archived)" : ""}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-9"
                              onClick={() => setNewClientFor(g)}
                            >
                              <Plus className="w-4 h-4 mr-1" /> New
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-9 flex-1 sm:flex-none"
                              disabled={busy || !selectedClient || selectedJobs.length === 0}
                              onClick={() => link.mutate({ jobIds: selectedJobs, clientId: selectedClient, groupKey: g.key })}
                            >
                              {pendingHere && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                              Link {selectedJobs.length}
                            </Button>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setExpanded((prev) => ({ ...prev, [g.key]: !open }))}
                        aria-expanded={open}
                      >
                        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        {open ? "Hide jobs" : `Show jobs (${selectedJobs.length} of ${g.jobs.length} ticked)`}
                      </button>

                      {open && (
                        <div className="border border-border/60 rounded-md divide-y divide-border/60">
                          <label className="flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground cursor-pointer">
                            <Checkbox
                              checked={
                                selectedJobs.length === g.jobs.length
                                  ? true
                                  : selectedJobs.length > 0
                                    ? "indeterminate"
                                    : false
                              }
                              onCheckedChange={(v) =>
                                setChosenJobs((prev) => ({
                                  ...prev,
                                  [g.key]: v === true ? g.jobs.map((j) => j.id) : [],
                                }))
                              }
                              aria-label="Tick all jobs in this group"
                            />
                            Tick all
                          </label>
                          {g.jobs.map((j) => {
                            const checked = selectedJobs.includes(j.id);
                            return (
                              <label key={j.id} className="flex items-start gap-3 px-3 py-2 cursor-pointer hover:bg-muted/40">
                                <Checkbox
                                  className="mt-0.5"
                                  checked={checked}
                                  onCheckedChange={(v) =>
                                    setChosenJobs((prev) => {
                                      const current = prev[g.key] ?? jobsFor(g);
                                      const next = v === true
                                        ? [...new Set([...current, j.id])]
                                        : current.filter((id) => id !== j.id);
                                      return { ...prev, [g.key]: next };
                                    })
                                  }
                                  aria-label={`Include ${j.vehicle_reg ?? "job"}`}
                                />
                                <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-[8rem_1fr_auto] gap-x-3 gap-y-0.5 text-sm">
                                  <span className="font-mono font-semibold">{j.vehicle_reg || "—"}</span>
                                  <span className="text-muted-foreground truncate">
                                    {displayJobNumber(j.external_job_number)}
                                    {(j.vehicle_make || j.vehicle_model) && ` · ${[j.vehicle_make, j.vehicle_model].filter(Boolean).join(" ")}`}
                                    {(j.pickup_city || j.delivery_city) && (
                                      <>
                                        {" · "}
                                        {j.pickup_city || "—"} <ArrowRight className="inline w-3 h-3" /> {j.delivery_city || "—"}
                                      </>
                                    )}
                                  </span>
                                  <span className="text-xs text-muted-foreground sm:text-right">
                                    {statusText(j.status)} · {fmtDate(j.created_at)}
                                  </span>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <ClientFormModal
        open={!!newClientFor}
        onOpenChange={(o) => !o && setNewClientFor(null)}
        initialCompany={newClientFor?.company || newClientFor?.contact || ""}
        onCreated={(c) => {
          if (newClientFor) setChosenClient((prev) => ({ ...prev, [newClientFor.key]: c.id }));
          setNewClientFor(null);
          void qc.invalidateQueries({ queryKey: [...LINK_JOBS_KEY, "clients"] });
        }}
      />

      <AlertDialog open={confirmAll} onOpenChange={setConfirmAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Link {exactJobCount} jobs?</AlertDialogTitle>
            <AlertDialogDescription>
              Each job is linked to the client whose company name or email matches exactly ({exactClientCount}{" "}
              client{exactClientCount === 1 ? "" : "s"}). Those clients will see these jobs in their portal. Groups
              marked “Check” are left for you to confirm one by one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => linkAllExact.mutate()}>Link {exactJobCount} jobs</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ControlShell>
  );
}

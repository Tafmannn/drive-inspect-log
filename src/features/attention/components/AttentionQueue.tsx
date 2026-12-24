/**
 * Attention Queue — exception cards with action hierarchy and age escalation.
 * Primary action is visually dominant. Ack/Snooze are secondary.
 * High/critical items escalate with age (24h, 72h); medium/low only show their age.
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { toast } from "@/hooks/use-toast";
import { Check, Clock, Loader2, AlertTriangle } from "lucide-react";
import type { AttentionException } from "../types/exceptionTypes";
import { escalationLevel, type EscalationLevel } from "../escalation";
import { cn } from "@/lib/utils";

const sevVariant: Record<string, "destructive" | "secondary" | "outline"> = {
  critical: "destructive",
  high: "destructive",
  medium: "secondary",
  low: "outline",
};

const catEmoji: Record<string, string> = {
  timing: "⏱",
  evidence: "📎",
  sync: "🔄",
  state: "🔒",
  compliance: "🛡",
  billing: "£",
};

function humanAge(isoDate: string): string {
  const ms = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

const escalationClasses: Record<EscalationLevel, string> = {
  urgent: "border-destructive/60 bg-destructive/5 ring-1 ring-destructive/20",
  escalated: "border-warning/50 bg-warning/5",
  none: "border-border bg-card",
};

const escalationRank: Record<EscalationLevel, number> = { urgent: 0, escalated: 1, none: 2 };

function EscalationBadge({ level }: { level: EscalationLevel }) {
  if (level === "urgent") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-destructive bg-destructive/10 px-1.5 py-0.5 rounded-full">
        <AlertTriangle className="h-2.5 w-2.5" /> URGENT
      </span>
    );
  }
  if (level === "escalated") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-medium text-warning bg-warning/10 px-1.5 py-0.5 rounded-full">
        <Clock className="h-2.5 w-2.5" /> ESCALATED
      </span>
    );
  }
  return null;
}

interface Props {
  exceptions: AttentionException[];
  showOrg: boolean;
  loading: boolean;
  acknowledged?: boolean;
}

export function AttentionQueue({ exceptions, showOrg, loading, acknowledged = false }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [ackDialog, setAckDialog] = useState<{ exception: AttentionException; mode: "ack" | "snooze" } | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleAcknowledge = async (mode: "ack" | "snooze") => {
    if (!ackDialog || !user) return;
    setSubmitting(true);
    const exId = ackDialog.exception.id;
    try {
      if (!ackDialog.exception.jobId && !ackDialog.exception.orgId) {
        throw new Error("The organisation for this exception could not be verified.");
      }
      const { error } = await supabase.rpc("acknowledge_attention_exception", {
        p_exception_id: exId,
        p_job_id: ackDialog.exception.jobId,
        p_org_id: ackDialog.exception.orgId,
        p_note: note,
        p_snoozed_until: mode === "snooze" ? new Date(Date.now() + 24 * 3_600_000).toISOString() : undefined,
      });
      if (error) throw error;
      toast({ title: mode === "snooze" ? "Snoozed for 24h" : "Acknowledged" });
      setAckDialog(null);
      setNote("");
      // Refetch tenant-scoped queries; do not mutate caches across organisations.
      // Then refetch every admin operational surface to ensure consistency
      // — the resolved exception may also affect Needs Action / POD review /
      // operations bucket counts.
      invalidateForEvent(qc, "evidence_resolved", [
        ackDialog.exception.jobId ? ["job", ackDialog.exception.jobId] : ["attention-center"],
      ]);
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-muted-foreground text-center py-10">Loading exceptions…</p>;
  }

  if (!exceptions.length) {
    if (acknowledged) return null;
    return (
      <div className="text-center py-10">
        <p className="text-lg font-semibold text-foreground">✅ All clear</p>
        <p className="text-sm text-muted-foreground mt-1">No operational exceptions require attention.</p>
      </div>
    );
  }

  // Escalated items float to the top; ties keep the engine's severity order.
  const sorted = exceptions
    .map(e => ({ e, level: escalationLevel(e.severity, e.createdAt) }))
    .sort((a, b) => escalationRank[a.level] - escalationRank[b.level]);

  return (
    <>
      <div className="space-y-2.5">
        {sorted.map(({ e, level }) => (
          <div
            key={e.id}
            className={cn(
              "rounded-xl border p-4 space-y-2.5 transition-colors",
              escalationClasses[level],
              acknowledged && "opacity-60"
            )}
          >
            {/* Header: severity + category + age + escalation */}
            <div className="flex items-center justify-between flex-wrap gap-1">
              <div className="flex items-center gap-2">
                <Badge variant={sevVariant[e.severity] ?? "secondary"} className="text-xs uppercase">
                  {e.severity}
                </Badge>
                <span className="text-xs text-muted-foreground">{catEmoji[e.category]} {e.category}</span>
                {e.jobNumber && <span className="text-xs font-mono text-muted-foreground">{e.jobNumber}</span>}
              </div>
              <div className="flex items-center gap-1.5">
                <EscalationBadge level={level} />
                <span className="text-xs text-muted-foreground">{humanAge(e.createdAt)}</span>
              </div>
            </div>

            {/* Title + detail */}
            <div>
              <p className="text-sm font-semibold text-foreground">{e.title}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{e.detail}</p>
              {showOrg && e.orgName && <p className="text-xs text-muted-foreground">Org: {e.orgName}</p>}
            </div>

            {/* Actions: Primary dominant, secondary smaller */}
            <div className="flex items-center gap-2">
              {/* PRIMARY ACTION — visually dominant */}
              <Button
                size="sm"
                className="min-h-[40px] text-xs font-medium flex-shrink-0"
                onClick={() => navigate(e.actionRoute)}
              >
                {e.actionLabel}
              </Button>

              {/* SECONDARY: Ack + Snooze — ghost/outline, smaller */}
              {!acknowledged && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-[36px] text-xs text-muted-foreground"
                    onClick={() => { setAckDialog({ exception: e, mode: "ack" }); setNote(""); }}
                  >
                    <Check className="w-3 h-3 mr-1" /> Ack
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-[36px] text-xs text-muted-foreground"
                    onClick={() => { setAckDialog({ exception: e, mode: "snooze" }); setNote(""); }}
                  >
                    <Clock className="w-3 h-3 mr-1" /> 24h
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <Dialog open={!!ackDialog} onOpenChange={(open) => { if (!open) setAckDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {ackDialog?.mode === "snooze" ? "Snooze for 24 hours" : "Acknowledge Exception"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{ackDialog?.exception.title}</p>
            <Textarea
              placeholder="Note (required)…"
              value={note}
              onChange={e => setNote(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAckDialog(null)}>Cancel</Button>
            <Button onClick={() => handleAcknowledge(ackDialog?.mode ?? "ack")} disabled={submitting || !note.trim()}>
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : ackDialog?.mode === "snooze" ? "Snooze" : "Acknowledge"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

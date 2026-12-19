/**
 * Expense drafts kept on this phone, shown at the top of the Expenses list so
 * a driver who chose "Keep Draft" can find and resume it. Drafts live only in
 * this device's storage (see expenseDraftStore), so the card says so.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileClock, Paperclip } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useJob } from "@/hooks/useJobs";
import { toast } from "@/hooks/use-toast";
import { formatGbp } from "@/lib/formatDisplay";
import { deleteExpenseDraft, listExpenseDrafts, type ListedExpenseDraft } from "@/lib/expenseDraftStore";

function savedLabel(savedAt?: number): string | null {
  if (!savedAt) return null;
  const d = new Date(savedAt);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function DraftCard({ item, showJob, onDiscarded }: Readonly<{
  item: ListedExpenseDraft; showJob: boolean; onDiscarded: () => void;
}>) {
  const navigate = useNavigate();
  const { draft, routeJobId, key } = item;
  const jobId = draft.jobId || routeJobId;
  const { data: job } = useJob(showJob ? jobId : "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const amount = Number(draft.amount);
  const receipts = draft.receipts?.length ?? 0;
  const saved = savedLabel(draft.savedAt);
  const jobRef = job?.external_job_number || (jobId ? jobId.slice(0, 8) : null);
  const rowSaved = Boolean(draft.createdExpenseId);

  const resume = () => navigate(routeJobId ? `/expenses/new?jobId=${routeJobId}` : "/expenses/new");
  const discard = async () => {
    setBusy(true);
    try {
      await deleteExpenseDraft(key);
      toast({ title: "Draft discarded" });
      onDiscarded();
    } catch {
      toast({ title: "Could not discard draft", description: "Please try again.", variant: "destructive" });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <section
      aria-label="Expense draft"
      className="p-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Badge className="text-[11px] shrink-0">Draft</Badge>
          <span className="text-sm font-medium truncate">{draft.category || "No category yet"}</span>
        </div>
        <span className="text-base font-semibold tabular-nums shrink-0">
          {Number.isFinite(amount) && draft.amount ? formatGbp(amount) : "No amount"}
        </span>
      </div>
      <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {showJob && jobRef && <span>Job {jobRef}</span>}
        <span className="inline-flex items-center gap-0.5">
          <Paperclip className="h-3 w-3" /> {receipts} receipt{receipts === 1 ? "" : "s"}
        </span>
        <span className="inline-flex items-center gap-0.5">
          <FileClock className="h-3 w-3" /> {saved ? `Saved ${saved} on this phone` : "Saved on this phone"}
        </span>
      </p>
      {rowSaved && (
        <p className="text-xs text-warning">The expense is saved, but its receipts have not uploaded yet. Resume to finish.</p>
      )}
      {confirming ? (
        <div className="flex items-center gap-2">
          <p className="text-xs flex-1">Discard this draft{receipts ? " and its receipts" : ""}? This cannot be undone.</p>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => setConfirming(false)}>Keep</Button>
          <Button type="button" variant="destructive" className="min-h-11" disabled={busy} onClick={() => void discard()}>Discard</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button type="button" className="flex-1 min-h-11" onClick={resume}>Resume</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setConfirming(true)}>Discard</Button>
        </div>
      )}
    </section>
  );
}

export function ExpenseDraftCards({ userId, jobId }: Readonly<{ userId?: string | null; jobId?: string }>) {
  const [drafts, setDrafts] = useState<ListedExpenseDraft[]>([]);
  const userKey = userId ?? "local";

  // The draft store is read asynchronously; ignore a result that arrives after
  // the list has unmounted rather than updating a component that is gone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    let next: ListedExpenseDraft[];
    try {
      const all = await listExpenseDrafts(userKey);
      next = jobId ? all.filter((d) => (d.draft.jobId || d.routeJobId) === jobId) : all;
    } catch {
      // Local storage unavailable: nothing can be resumed, and the form itself
      // reports storage problems, so show no cards rather than an error here.
      next = [];
    }
    if (mounted.current) setDrafts(next);
  }, [userKey, jobId]);

  useEffect(() => { void load(); }, [load]);

  if (!drafts.length) return null;
  return (
    <div className="space-y-2">
      {drafts.map((item) => (
        <DraftCard key={item.key} item={item} showJob={!jobId} onDiscarded={() => void load()} />
      ))}
    </div>
  );
}

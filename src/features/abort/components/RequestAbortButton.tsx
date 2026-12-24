/**
 * Driver requests require deliberate confirmation. Only the office can abort.
 *
 * The request is only shown as sent once the server has stored it (request_job_abort);
 * a repeated tap or a retry after a dropped connection returns the same request, never a
 * second one. The job stays active and assigned until an admin confirms the Abort.
 */
import { useState, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Loader2, OctagonX, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { useDriverAbortRequest, useRequestAbort } from "../hooks/useAbort";
import { abortErrorMessage, formatAbortConfirmedAt } from "../lib/abortRules";
import { InlineError } from "@/components/ui-kit/InlineError";

export function RequestAbortButton({ jobId, jobRef, registration, open, onOpenChange }: {
  jobId: string;
  jobRef: string;
  registration?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const sending = useRef(false);
  const close = () => { setConfirm(false); onOpenChange(false); };
  const pending = useDriverAbortRequest(jobId, true);
  const request = useRequestAbort(jobId);

  if (pending.data && !open) {
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3"
      >
        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium text-foreground">Abort requested</p>
          <p className="text-[13px] leading-snug text-muted-foreground">
            Sent {formatAbortConfirmedAt(pending.data.requested_at)}. The office will confirm. Keep the
            job until they do — you can still call or WhatsApp them.
          </p>
        </div>
      </div>
    );
  }

  const send = async () => {
    if (!confirm || sending.current || pending.data || request.isPending) return;
    sending.current = true;
    try {
      await request.mutateAsync();
      close();
      toast({ title: "Abort requested", description: "The office has been told. The job stays with you until they confirm." });
    } catch (e) {
      toast({ title: "Request not sent", description: abortErrorMessage(e), variant: "destructive" });
    } finally {
      sending.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={value => { if (!value && !sending.current) close(); }}>
      <DialogContent className="max-w-sm rounded-2xl">
        <DialogHeader>
          <DialogTitle>{confirm ? "Request an abort?" : "Job options"}</DialogTitle>
          <DialogDescription>Job {jobRef} · {registration}</DialogDescription>
        </DialogHeader>
        {pending.data ? <p role="status">Abort requested. Awaiting office confirmation.</p> : !confirm ? (
          <Button variant="outline" className="min-h-11" disabled={pending.isLoading} onClick={() => setConfirm(true)}>
            <OctagonX className="mr-2 h-4 w-4" /> Request abort
          </Button>
        ) : (
          <>
            <p className="text-sm">Contact the office with the reason. Sending this request leaves the job open until an admin confirms the abort.</p>
            <Button type="button" variant="outline" disabled={request.isPending} onClick={close}>Cancel</Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              onClick={send}
              disabled={request.isPending || pending.isLoading}
              aria-busy={request.isPending}
            >
              {request.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <OctagonX className="mr-1.5 h-4 w-4 text-current" aria-hidden />
              )}
              {request.isPending ? "Sending…" : "Send abort request"}
            </Button>
            {request.isError && (
              <InlineError variant="field">
                Not sent. {abortErrorMessage(request.error)}
              </InlineError>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState } from "react";
import { FileDown, FileText, Share2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadPodFile, sharePodFile } from "@/lib/podFileDelivery";
import { toast } from "@/hooks/use-toast";
import { InlineError } from "@/components/ui-kit/InlineError";

interface PodFileDialogProps {
  file: File;
  action: "share" | "download";
  onClose: () => void;
}

/** A fresh click on a ready file retains Safari's required user activation. */
export function PodFileDialog({ file, action, onClose }: PodFileDialogProps) {
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = () => {
    setError(null);
    try {
      downloadPodFile(file);
      toast({ title: "PDF download requested", description: "Check your device's downloads or Files app." });
      onClose();
    } catch {
      setError("The download could not be started. Please try again.");
    }
  };

  const share = async () => {
    setError(null);
    setSharing(true);
    try {
      const outcome = await sharePodFile(file);
      if (outcome === "cancelled") return;
      if (outcome === "downloaded") {
        toast({ title: "PDF download requested", description: "File sharing is unavailable in this browser. Share the PDF from your Downloads or Files app." });
      }
      onClose();
    } catch {
      setError("Could not open the share sheet. Download the PDF instead or try again.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !sharing) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{action === "share" ? "Share PDF" : "Download PDF"}</DialogTitle>
          <DialogDescription>Your report is ready as a PDF file.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3">
          <FileText className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="break-all text-sm font-medium">{file.name}</p>
            <p className="text-xs text-muted-foreground">PDF · {(file.size / 1024).toFixed(0)} KB</p>
          </div>
        </div>
        {error && <InlineError>{error}</InlineError>}
        <div className="grid gap-2">
          {action === "share" && (
            <Button onClick={() => void share()} disabled={sharing}>
              {sharing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Share2 className="mr-2 h-4 w-4" />}
              Share PDF
            </Button>
          )}
          <Button variant={action === "download" ? "default" : "outline"} onClick={download} disabled={sharing}>
            <FileDown className="mr-2 h-4 w-4" /> Download PDF
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

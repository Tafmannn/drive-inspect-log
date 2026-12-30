import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Copy, Check, ExternalLink } from "lucide-react";

interface QrDisplayModalProps {
  isOpen: boolean;
  onClose: () => void;
  url: string;
  eventType: string;
  jobRef: string;
}

export function QrDisplayModal({ isOpen, onClose, url, eventType, jobRef }: QrDisplayModalProps) {
  const [copied, setCopied] = useState(false);

  const linkRef = useRef<HTMLParagraphElement>(null);
  const [manualCopy, setManualCopy] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setManualCopy(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setManualCopy(true);
      if (linkRef.current) window.getSelection()?.selectAllChildren(linkRef.current);
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Axentra ${eventType} confirmation – ${jobRef}`,
          text: `Please confirm the ${eventType} handover by visiting this link:`,
          url,
        });
      } catch (e: unknown) {
        if (e instanceof Error && e.name !== "AbortError") {
          // Share failed — user can still copy
        }
      }
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="capitalize">{eventType} QR Code</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-center">
          <p className="text-sm text-muted-foreground">
            Show this QR code to the customer, or share the link.
          </p>
          <div className="flex justify-center">
            <QRCodeSVG
              value={url}
              size={224}
              marginSize={4}
              level="M"
              role="img"
              aria-label="QR Code"
              className="w-56 h-56 rounded border bg-white p-2"
            />
          </div>
          <p ref={linkRef} className="text-xs text-muted-foreground break-all select-all">{url}</p>
          {manualCopy && <output className="block">Copy the link above using your device’s controls.</output>}
          <div className="flex gap-2">
            <Button className="flex-1" variant="outline" onClick={handleCopy}>
              {copied ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
              {copied ? "Copied!" : "Copy Link"}
            </Button>
            {typeof navigator.share === "function" && (
              <Button className="flex-1" onClick={handleShare}>
                <ExternalLink className="h-4 w-4 mr-1" /> Share
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            If sharing is unavailable, please show the QR code on screen for the customer to scan.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

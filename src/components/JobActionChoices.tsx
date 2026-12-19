import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export type JobActionChoice = { kind: "contact"; phone: string } | { kind: "navigation"; address: string };

/** Keep international numbers as supplied; normalise common UK domestic numbers for WhatsApp. */
export function contactLinks(phone: string) {
  const clean = phone.trim().replace(/[\s().-]/g, "");
  if (!/^\+?\d{5,15}$/.test(clean)) return [];
  const international = clean.startsWith("+") ? clean.slice(1)
    : clean.startsWith("00") ? clean.slice(2)
    : clean.startsWith("0") ? "44" + clean.slice(1) : null;
  return [
    { label: "Call", href: "tel:" + clean },
    { label: "SMS / text message", href: "sms:" + clean },
    ...(international ? [{ label: "WhatsApp", href: "https://wa.me/" + international }] : []),
  ];
}

export function navigationLinks(address: string) {
  const destination = encodeURIComponent(address.trim());
  return [
    { label: "Google Maps", href: "https://www.google.com/maps/dir/?api=1&destination=" + destination },
    { label: "Apple Maps", href: "https://maps.apple.com/?daddr=" + destination },
    { label: "Waze", href: "https://www.waze.com/ul?q=" + destination + "&navigate=yes" },
  ];
}

export function useJobActionChoices() {
  const [choice, setChoice] = useState<JobActionChoice | null>(null);
  return {
    contact: (phone?: string | null) => { if (phone?.trim()) setChoice({ kind: "contact", phone }); },
    navigate: (address?: string | null) => { if (address?.trim()) setChoice({ kind: "navigation", address }); },
    dialog: <JobActionChoices choice={choice} onClose={() => setChoice(null)} />,
  };
}

export function JobActionChoices({ choice, onClose }: { choice: JobActionChoice | null; onClose: () => void }) {
  const isContact = choice?.kind === "contact";
  const links = choice?.kind === "contact" ? contactLinks(choice.phone) : choice ? navigationLinks(choice.address) : [];
  return <Dialog open={!!choice} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent onClick={e => e.stopPropagation()} className="max-w-sm">
      <DialogHeader>
        <DialogTitle>{isContact ? "Contact options" : "Choose navigation app"}</DialogTitle>
        <DialogDescription>{choice?.kind === "contact" ? choice.phone : choice?.address}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        {links.map(link => <Button key={link.label} asChild type="button" variant="outline" className="min-h-11">
          <a href={link.href} onClick={() => onClose()} {...(link.href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{link.label}</a>
        </Button>)}
        {!links.length && <p role="alert" className="text-sm text-muted-foreground">No valid contact number is available.</p>}
        {!isContact && <p className="text-xs text-muted-foreground">Your device opens the chosen app if supported, otherwise its website.</p>}
      </div>
    </DialogContent>
  </Dialog>;
}

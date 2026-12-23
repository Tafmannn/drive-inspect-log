import { BrandLockup, BRAND_BANNER_SURFACE } from "@/components/BrandHeader";
import { useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { ArrowUpRight, Phone, MessageSquare, MessageCircle, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";

export type JobActionChoice = { kind: "contact"; phone: string; title?: string } | { kind: "navigation"; address: string };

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

/** Apple Maps has no Android app, so it is not offered there. */
export function navigationLinks(address: string, userAgent = navigator.userAgent) {
  const destination = encodeURIComponent(address.trim());
  return [
    { label: "Google Maps", href: "https://www.google.com/maps/dir/?api=1&destination=" + destination },
    ...(/Android/i.test(userAgent) ? [] : [{ label: "Apple Maps", href: "https://maps.apple.com/?daddr=" + destination }]),
    { label: "Waze", href: "https://www.waze.com/ul?q=" + destination + "&navigate=yes" },
  ];
}

export function useJobActionChoices() {
  const [choice, setChoice] = useState<JobActionChoice | null>(null);
  return {
    contact: (phone?: string | null, title?: string) => { if (phone?.trim()) setChoice({ kind: "contact", phone, title }); },
    navigate: (address?: string | null) => { if (address?.trim()) setChoice({ kind: "navigation", address }); },
    dialog: <JobActionChoices choice={choice} onClose={() => setChoice(null)} />,
  };
}

export function JobActionChoices({ choice, onClose }: { choice: JobActionChoice | null; onClose: () => void }) {
  const isContact = choice?.kind === "contact";
  const links = choice?.kind === "contact" ? contactLinks(choice.phone) : choice ? navigationLinks(choice.address) : [];
  return <Sheet open={!!choice} onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent side="bottom" onClick={e => e.stopPropagation()}
      className="mx-auto max-h-[90dvh] max-w-lg rounded-t-3xl px-5 pt-0 [&>button:last-child]:text-white [&>button:last-child]:top-2 pb-[max(1rem,env(safe-area-inset-bottom))] [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:grid [&>button:last-child]:place-items-center">
      <div className={`-mx-5 mb-4 flex h-[60px] items-center gap-2 px-5 text-white ${BRAND_BANNER_SURFACE}`}>
        <BrandLockup />
      </div>
      <SheetTitle className="mt-1 pr-10">{choice?.kind === "contact" ? choice.title || "Contact options" : "Choose navigation app"}</SheetTitle>
      <SheetDescription className="mt-1">{isContact ? "Choose how to get in touch. Your phone may ask to open another app." : "Choose where to open directions."}</SheetDescription>
      <div className="my-3 divide-y">
        {links.map(link => {
          const Icon = !isContact ? Navigation : link.href.startsWith("tel:") ? Phone : link.href.startsWith("sms:") ? MessageSquare : MessageCircle;
          return <a key={link.label} href={link.href} onClick={onClose}
            className="flex min-h-14 items-center gap-3 text-sm font-medium active:bg-muted"
            {...(link.href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            <Icon aria-hidden className="h-5 w-5 text-primary" />
            {link.label === "SMS / text message" ? "Text message" : link.label}
            <ArrowUpRight aria-hidden className="ml-auto h-4 w-4 text-muted-foreground" />
          </a>;
        })}
        {!links.length && <p role="alert">No valid contact number is available.</p>}
      </div>
      <Button type="button" variant="secondary" className="w-full min-h-11" onClick={onClose}>Cancel</Button>
    </SheetContent>
  </Sheet>;
}

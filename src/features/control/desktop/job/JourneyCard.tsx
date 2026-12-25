/** Where the vehicle is picked up and where it goes: who to ask for, how to reach them, and the handover code for each end. */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { contactLinks, navigationLinks } from "@/components/JobActionChoices";
import { QrDisplayModal } from "@/components/QrDisplayModal";
import { toast } from "@/hooks/use-toast";
import { buildQrUrl, createQrConfirmation, getQrConfirmationsForJob, type QrConfirmation } from "@/lib/qrApi";
import { cn } from "@/lib/utils";
import type { JobFacts } from "./jobFacts";
import { Act, Card, textLink } from "./parts";
import { inWords } from "./story";

type End = "collection" | "delivery";
interface Leg { end: End; title: string; name: string; company: string | null; address: string; phone: string; email: string | null; time: string | null; notes: [string, string | null][] }

const clean = (parts: (string | null | undefined)[]) => parts.map((p) => p?.trim()).filter(Boolean).join(", ");
const short = (t: string | null) => t?.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, "$1") || null;
const window_ = (from: string | null, to: string | null) => (short(from) && short(to) && short(from) !== short(to) ? `${short(from)} to ${short(to)}` : short(from) ?? short(to));

function legs({ job }: JobFacts): Leg[] {
  return [
    {
      end: "collection", title: "Pickup", name: job.pickup_contact_name, company: job.pickup_company, phone: job.pickup_contact_phone, email: job.pickup_contact_email,
      address: clean([job.pickup_address_line1, job.pickup_address_line2, job.pickup_city, job.pickup_postcode]), time: window_(job.pickup_time_from, job.pickup_time_to),
      notes: [["Notes", job.pickup_notes], ["Access", job.pickup_access_notes]],
    },
    {
      end: "delivery", title: "Delivery", name: job.delivery_contact_name, company: job.delivery_company, phone: job.delivery_contact_phone, email: job.delivery_contact_email,
      address: clean([job.delivery_address_line1, job.delivery_address_line2, job.delivery_city, job.delivery_postcode]),
      time: job.promise_by_time ? `By ${short(job.promise_by_time)}` : window_(job.delivery_time_from, job.delivery_time_to),
      notes: [["Notes", job.delivery_notes], ["Access", job.delivery_access_notes]],
    },
  ];
}

function Handover({ codes, today, failed }: { codes: QrConfirmation[]; today: string; failed: boolean }) {
  if (failed) return <p className="text-muted-foreground">Handover codes couldn't be loaded</p>;
  const done = codes.filter((c) => c.confirmed_at);
  if (done.length) return <>{done.map((c) => <p key={c.id} className="break-words">Handover confirmed by {c.customer_name?.trim() || "the customer"} {inWords(c.confirmed_at!, today)}{c.notes?.trim() && <span className="block text-muted-foreground">{c.notes.trim()}</span>}</p>)}</>;
  return codes.length ? <p className="text-muted-foreground">Handover code made {inWords(codes[0].created_at, today)}, not confirmed yet</p> : null;
}

export function JourneyCard({ facts }: { facts: JobFacts }) {
  const { job, stage, today } = facts;
  const qc = useQueryClient();
  const key = ["job-handover-codes", job.id];
  const codes = useQuery({ queryKey: key, queryFn: () => getQrConfirmationsForJob(job.id), staleTime: 30_000, refetchInterval: 60_000 });
  const [shown, setShown] = useState<{ url: string; end: End } | null>(null);
  const [making, setMaking] = useState(false);
  const makeCode = async (end: End) => {
    setMaking(true);
    try {
      const code = await createQrConfirmation(job.id, end);
      qc.setQueryData<QrConfirmation[]>(key, (old) => [code, ...(old ?? [])]);
      setShown({ url: buildQrUrl(code.token), end });
    } catch {
      toast({ title: "The code wasn't made", description: "Please try again.", variant: "destructive" });
    } finally { setMaking(false); }
  };
  return (
    <Card title="Journey" side={job.route_distance_miles != null && <span className="text-xs text-muted-foreground">{Math.round(job.route_distance_miles)} miles</span>}>
      <div className="grid grid-cols-2 gap-6">
        {legs(facts).map((leg, i) => {
          const [call, ...others] = contactLinks(leg.phone ?? "");
          return (
            <div key={leg.end} className={cn("flex min-w-0 flex-col gap-2 text-[13px] leading-[19px]", i && "border-l pl-6")}>
              <h3 className="text-xs text-muted-foreground">{leg.title}</h3>
              <div>
                <p className="break-words font-semibold">{leg.name?.trim() || leg.company || "No contact name"}</p>
                {leg.company && leg.name?.trim() && <p className="break-words">{leg.company}</p>}
                <p className="break-words text-foreground/85">{leg.address || "No address"}</p>
              </div>
              <p className="flex flex-wrap gap-x-3.5 gap-y-0.5">
                {call ? <a href={call.href} className={textLink}>{leg.phone.trim()}</a> : <span className="text-muted-foreground">{leg.phone?.trim() ? `${leg.phone.trim()} (check this number)` : "No phone number"}</span>}
                {others.filter((l) => l.label === "WhatsApp").map((l) => <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={textLink}>{l.label}</a>)}
                {leg.email?.trim() && <a href={`mailto:${leg.email.trim()}`} className={textLink}>Email</a>}
                {leg.address && navigationLinks(leg.address).slice(0, 1).map((l) => <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={textLink}>Map</a>)}
              </p>
              <p className={cn(!leg.time && "text-muted-foreground")}>{leg.time ? `Agreed time: ${leg.time.replace(/^By/, "by")}` : "No time agreed"}</p>
              {leg.notes.map(([label, text]) => text?.trim() && <p key={label} className="whitespace-pre-wrap break-words rounded-[10px] bg-muted/60 px-3 py-2"><span className="font-semibold">{label}: </span>{text.trim()}</p>)}
              <Handover codes={(codes.data ?? []).filter((c) => c.event_type === leg.end)} today={today} failed={codes.isError} />
              {stage !== "stopped" && <div className="mt-auto pt-1"><Act disabled={making} onClick={() => void makeCode(leg.end)}>{leg.title} QR code</Act></div>}
            </div>
          );
        })}
      </div>
      {job.job_notes?.trim() && <p className="mt-4 whitespace-pre-wrap break-words rounded-[10px] bg-warning-soft px-3.5 py-2.5 text-[13px] leading-[19px]"><span className="font-semibold">Job notes: </span>{job.job_notes.trim()}</p>}
      <QrDisplayModal isOpen={!!shown} onClose={() => setShown(null)} url={shown?.url ?? ""} eventType={shown?.end ?? ""} jobRef={job.external_job_number?.trim() || job.vehicle_reg} />
    </Card>
  );
}

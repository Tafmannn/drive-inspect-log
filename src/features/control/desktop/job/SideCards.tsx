/** The job's own details, and everything that has happened to it. */
import type { ReactNode } from "react";
import type { JobActivityLog } from "@/lib/types";
import { momentText } from "../jobs/jobLines";
import { duration } from "../planTime";
import type { JobFacts } from "./jobFacts";
import { Card, textLink } from "./parts";
import { eventNote, eventTitle, statusWords } from "./story";

export function DetailsCard({ facts: { job, today } }: { facts: JobFacts }) {
  const client = job.client_company?.trim() || job.client_name?.trim();
  const rows: [string, ReactNode][] = [
    ["Job number", job.external_job_number?.trim() || "Not set yet"],
    ["Client", client ? <>{client}{job.client_company?.trim() && job.client_name?.trim() && job.client_name !== job.client_company && <span className="block text-muted-foreground">{job.client_name}</span>}</> : "Not linked"],
    ["Contact", (job.client_email?.trim() || job.client_phone?.trim()) && (
      <span className="flex flex-col">{job.client_phone?.trim() && <a href={`tel:${job.client_phone.replace(/\s/g, "")}`} className={textLink}>{job.client_phone}</a>}{job.client_email?.trim() && <a href={`mailto:${job.client_email.trim()}`} className={`${textLink} [overflow-wrap:anywhere]`}>{job.client_email}</a>}</span>
    )],
    ["Vehicle", [job.vehicle_colour, job.vehicle_year, job.vehicle_fuel_type].map((v) => v?.trim()).filter(Boolean).join(", ")],
    ["Route", job.route_distance_miles != null ? `${Math.round(job.route_distance_miles)} miles${job.route_eta_minutes != null ? `, about ${duration(job.route_eta_minutes)}` : ""}` : "Length not known"],
    ["Priority", job.priority?.trim() && job.priority.toLowerCase() !== "normal" && job.priority.toLowerCase() !== "standard" ? job.priority : null],
    ["Client notes", job.client_notes?.trim()],
    ["Booked", momentText(job.created_at, today)],
  ];
  return (
    <Card title="Job details">
      <dl className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px] leading-[19px]">
        {rows.map(([label, value]) => value && <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>)}
      </dl>
    </Card>
  );
}

const Event = ({ event, today }: { event: JobActivityLog; today: string }) => {
  const note = eventNote(event);
  const moved = event.from_status && event.to_status && event.from_status !== event.to_status;
  return (
    <li className="grid grid-cols-[132px_minmax(0,1fr)] gap-3 text-[13px] leading-[19px]">
      <time dateTime={event.created_at} className="tabular-nums text-muted-foreground">{momentText(event.created_at, today)}</time>
      <div className="min-w-0">
        <p className="font-semibold">{eventTitle(event.action)}</p>
        {moved && <p className="text-muted-foreground">From {statusWords(event.from_status!)} to {statusWords(event.to_status!)}</p>}
        {note && <p className="whitespace-pre-wrap break-words">{note}</p>}
      </div>
    </li>
  );
};

const FIRST = 5;
export function HistoryCard({ facts: { job, today, notLoaded } }: { facts: JobFacts }) {
  const events = [...job.activity_log].reverse();
  return (
    <Card title="History">
      {events.length ? <ol className="space-y-3">{events.slice(0, FIRST).map((e) => <Event key={e.id} event={e} today={today} />)}</ol> : <p className="text-[13px] text-muted-foreground">{notLoaded.includes("history") ? "The history couldn't be loaded." : "Nothing has been recorded."}</p>}
      {events.length > FIRST && (
        <details className="group mt-3">
          <summary className="cursor-pointer list-none text-[13px] font-semibold text-primary hover:underline group-open:mb-3 [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">Show {events.length - FIRST} earlier</span><span className="hidden group-open:inline">Hide earlier</span></summary>
          <ol className="space-y-3">{events.slice(FIRST).map((e) => <Event key={e.id} event={e} today={today} />)}</ol>
        </details>
      )}
    </Card>
  );
}

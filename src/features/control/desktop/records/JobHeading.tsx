/** Which job a side panel is about: its plate, vehicle, number and customer. */
import { UKPlate } from "@/components/UKPlate";
import { jobHref } from "../decisions";
import { Go } from "../job/parts";

export interface JobIdentity { id: string; reg: string; vehicle?: string; number: string | null; client?: string | null }

export function JobHeading({ job, from }: { job: JobIdentity; from: string }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <UKPlate reg={job.reg} size="standard" className="!w-[176px]" />
        <Go to={jobHref(job.id, from)}>Open</Go>
      </div>
      <div className="text-[13px] leading-[18px]">
        {job.vehicle && <p className="text-sm font-semibold">{job.vehicle}</p>}
        <p className="break-words text-muted-foreground">{job.number ? `Job ${job.number}` : "No job number"}{job.client === undefined ? "" : job.client ? ` for ${job.client}` : ", no client set"}</p>
      </div>
    </div>
  );
}

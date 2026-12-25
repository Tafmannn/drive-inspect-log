/** Every photo saved on the job, pickup beside delivery, and the ways to fill a gap. */
import { PhotoViewer } from "@/components/PhotoViewer";
import { AddMissingPhoto } from "@/features/jobs/components/AddMissingPhoto";
import { submittedStages } from "@/features/jobs/lib/addedDamage";
import { findMissingPhotos } from "@/features/jobs/lib/missingPhotos";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { JobFacts } from "./jobFacts";
import { Card, Go } from "./parts";
import type { PhotoUrls } from "./usePhotoUrls";

const GROUPS = [["Pickup", "pickup_"], ["Delivery", "delivery_"], ["Damage close-ups", "damage_close_up"]] as const;

export function PhotosCard({ facts, photos, here }: { facts: JobFacts; photos: PhotoUrls; here: string }) {
  const { job } = facts;
  const aborted = job.status === JOB_STATUS.ABORTED;
  if (facts.notLoaded.includes("photos")) return <Card title="Photos"><p className="text-[13px]">The photos couldn't be loaded.</p></Card>;
  const stages = aborted ? [] : submittedStages(job);
  if (!job.photos.length && !stages.length) return null;
  const from = `from=${encodeURIComponent(here)}`;
  return (
    <Card title="Photos" side={stages.length > 0 && (
      <div className="flex gap-2">{stages.map((s) => <Go key={s.type} to={`/jobs/${job.id}/damage/${s.type}?${from}`}>{stages.length > 1 ? `Add ${s.type} damage` : "Add damage"}</Go>)}</div>
    )}>
      {photos.loading ? <p role="status" className="text-[13px] text-muted-foreground">Loading photos</p> : job.photos.length ? (
        <div className="grid grid-cols-2 gap-x-6 gap-y-5">
          {GROUPS.map(([title, type]) => {
            const own = job.photos.filter((p) => p.type.startsWith(type));
            const shown = own.map((p) => ({ url: photos.url(p) ?? "", label: p.label || (type === "damage_close_up" ? "Damage" : p.type.slice(type.length).replace(/_/g, " ")) })).filter((p) => p.url);
            return own.length > 0 && <div key={title} className="min-w-0"><PhotoViewer title={title} totalExpected={own.length} onRetry={photos.retry} photos={shown} /></div>;
          })}
        </div>
      ) : <p className="text-[13px] text-muted-foreground">No photos have been saved on this job.</p>}
      {!aborted && findMissingPhotos(job).length > 0 && <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4 [&_button]:h-[34px] [&_button]:min-h-[34px] [&_button]:w-auto [&_button]:rounded-lg [&_button]:px-3 [&_button]:text-[13px]"><AddMissingPhoto key={job.id} job={job} /></div>}
    </Card>
  );
}

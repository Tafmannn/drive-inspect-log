/**
 * Every mark on the vehicle, drawn where the driver put it: red when it was not
 * recorded at pickup, grey when it was. Picking one shows the pickup and
 * delivery close-ups side by side.
 */
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { resolveBodyType, type BodyType } from "@/features/damage/bodyTypes";
import { VehicleDiagramSvg } from "@/features/damage/components/VehicleDiagramSvg";
import { getDiagram, type ViewId } from "@/features/damage/geometry/views";
import { useCatalogueBodyType } from "@/features/damage/useCatalogueBodyType";
import { cn } from "@/lib/utils";
import { countWord } from "../planTime";
import type { JobFacts } from "./jobFacts";
import { bodyTypeFor, closeUps, pinFor, type Mark, type Pin } from "./marks";
import { Card } from "./parts";
import { inWords } from "./story";
import type { PhotoUrls } from "./usePhotoUrls";

const VIEWS: Record<ViewId, string> = { front: "Front", rear: "Rear", left: "Left side", right: "Right side", top: "Top" };
const isRed = (mark: Mark) => mark.kind === "new" || mark.worse;
const Dot = ({ red }: { red: boolean }) => <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", red ? "bg-destructive" : "cc-mark--old")} />;

function heading({ pickup, delivery, notLoaded }: JobFacts, marks: Mark[]): string {
  if (notLoaded.includes("damage")) return "Marks";
  const fresh = marks.filter((m) => m.kind === "new").length;
  const worse = marks.filter((m) => m.worse).length;
  const n = marks.length;
  const some = `${countWord(n, true)} mark${n === 1 ? "" : "s"}`;
  if (!n) return "No marks recorded";
  if (!delivery) return `${some} at pickup`;
  if (!pickup) return `${some} at delivery`;
  if (fresh) return `${countWord(fresh, true)} new mark${fresh === 1 ? "" : "s"} since pickup`;
  if (worse) return `${countWord(worse, true)} mark${worse === 1 ? " is" : "s are"} worse than at pickup`;
  return "No new marks since pickup";
}

/** What the drivers said when there is nothing to draw. */
function NoMarks({ pickup, delivery, notLoaded }: JobFacts) {
  if (notLoaded.includes("damage")) return <p className="text-[13px] leading-[19px]">The damage details couldn't be loaded.</p>;
  const last = delivery ?? pickup!;
  const at = delivery ? "delivery" : "pickup";
  return (
    <p className="text-[13px] leading-[19px] text-muted-foreground">
      {last.has_damage || last.damage_declaration === "recorded" ? `The ${at} inspection says there is damage, but no details were saved.`
        : last.damage_declaration === "none_found" ? `The driver confirmed there was no damage at ${at}.`
        : `The ${at} inspection has no damage on it, but it doesn't say the driver confirmed there was none.`}
    </p>
  );
}

function status(mark: Mark, { delivery }: JobFacts): string {
  if (mark.kind === "new") return "Not recorded at pickup";
  if (mark.kind === "unknown") return "Can't be compared with pickup";
  if (mark.worse) return "There at pickup, but recorded as worse at delivery";
  if (!delivery) return "Recorded at pickup";
  return mark.delivery ? "Already there at pickup" : "Recorded at pickup, not mentioned at delivery";
}

function View({ body, view, pins, picked, onPick }: { body: BodyType; view: ViewId; pins: Pin[]; picked: string | undefined; onPick: (id: string) => void }) {
  const diagram = getDiagram(body, view);
  return (
    <figure className={cn("flex min-w-0 flex-col items-center justify-end gap-2", view === "top" && "row-span-2 justify-center")}>
      <div className="relative w-full" style={{ aspectRatio: `${diagram.viewBox.w} / ${diagram.viewBox.h}` }}>
        <VehicleDiagramSvg diagram={diagram} className="cc-vehicle h-full w-full" ariaLabel={VIEWS[view]} />
        {pins.map(({ mark, left, top }) => (
          <button
            key={mark.id} type="button" onClick={() => onPick(mark.id)} aria-pressed={mark.id === picked}
            aria-label={`Mark ${mark.number}: ${mark.title}, ${mark.place}`} title={`${mark.title}, ${mark.place}`}
            className={cn("cc-mark", isRed(mark) ? "cc-mark--new" : "cc-mark--old")} style={{ left: `${left}%`, top: `${top}%` }}
          >{mark.number}</button>
        ))}
      </div>
      <figcaption className="text-xs text-muted-foreground">{VIEWS[view]}</figcaption>
    </figure>
  );
}

interface Shot { url: string; caption: string }

function Picked({ mark, facts, photos }: { mark: Mark; facts: JobFacts; photos: PhotoUrls }) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const { job, pickup, delivery, collectedAt, deliveredAt, driver, today } = facts;
  const source = mark.delivery ? delivery : pickup;
  const at = mark.delivery ? deliveredAt : collectedAt;
  const sides = [
    { name: "Pickup", iso: collectedAt, item: mark.pickup, there: !!pickup },
    { name: "Delivery", iso: deliveredAt, item: mark.delivery, there: !!delivery },
  ].filter((s) => s.there);
  return (
    <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,11fr)] gap-5 border-t pt-4">
      <div className="min-w-0 space-y-1 text-[13px] leading-[19px]">
        <p className="text-[15px] font-semibold leading-[21px]">{mark.title}</p>
        <p className="break-words">{mark.place}</p>
        <p className="text-muted-foreground">{mark.severity ?? "How bad it is was not recorded"}</p>
        <p className={cn("font-semibold", isRed(mark) && "text-destructive")}>{status(mark, facts)}</p>
        {mark.notes.map((n) => <p key={n} className="break-words text-foreground/85">{n}</p>)}
        {at && <p className="text-muted-foreground">Recorded by {source?.inspected_by_name?.trim() || driver || "the driver"} {inWords(at, today)}</p>}
      </div>
      <div className={cn("grid gap-4", sides.length > 1 ? "grid-cols-2" : "grid-cols-1 max-w-[50%]")}>
        {sides.map(({ name, iso, item }) => {
          const own = closeUps(item, job.photos);
          const caption = iso ? `${name}, ${inWords(iso, today)}` : name;
          return (
            <figure key={name} className="min-w-0 space-y-1.5">
              {own.length ? (
                <div className={cn("grid gap-1.5", own.length > 1 && "grid-cols-2")}>
                  {own.map((p) => {
                    const url = photos.url(p);
                    return url && !broken.includes(url) ? (
                      <button key={p.id} type="button" onClick={() => setShot({ url, caption: `${mark.title}, ${mark.place}. ${caption}` })} aria-label={`Open the ${name.toLowerCase()} close-up`} className="block overflow-hidden rounded-[10px] border bg-muted">
                        <img src={url} alt={`${mark.title} at ${name.toLowerCase()}`} loading="lazy" onError={() => setBroken((b) => [...b, url])} className="aspect-[8/5] w-full object-cover" />
                      </button>
                    ) : <NoShot key={p.id}>{photos.loading ? "Loading" : "This photo couldn't be loaded"}</NoShot>;
                  })}
                </div>
              ) : <NoShot>{item ? "No close-up was taken" : name === "Pickup" ? "Nothing recorded here at pickup" : "Not mentioned at delivery"}</NoShot>}
              <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
            </figure>
          );
        })}
      </div>
      <Dialog open={!!shot} onOpenChange={(open) => { if (!open) setShot(null); }}>
        <DialogContent className="max-w-[min(1100px,92vw)] p-4 sm:rounded-[14px]">
          <DialogTitle className="pr-8 text-sm">{shot?.caption}</DialogTitle>
          <DialogDescription className="sr-only">Close-up photo</DialogDescription>
          {shot && <img src={shot.url} alt={shot.caption} className="max-h-[78dvh] w-full rounded-[10px] object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
const NoShot = ({ children }: { children: string }) => <div className="grid aspect-[8/5] w-full place-items-center rounded-[10px] border border-dashed p-3 text-center text-xs text-muted-foreground">{children}</div>;

export function VehicleCard({ facts, marks, photos }: { facts: JobFacts; marks: Mark[]; photos: PhotoUrls }) {
  const { job, pickup, delivery } = facts;
  const [chosen, setChosen] = useState<string>();
  const catalogue = useCatalogueBodyType(job.catalogue_image_path ?? null);
  const known = resolveBodyType({ jobVehicleType: job.vehicle_type, catalogueBodyType: catalogue, make: job.vehicle_make, model: job.vehicle_model }).bodyType;
  const body = bodyTypeFor(marks, known);
  const picked = marks.find((m) => m.id === chosen) ?? marks[0];
  const pins = body ? marks.map((m) => pinFor(m, body)).filter((p): p is Pin => !!p) : [];
  const unplaced = marks.filter((m) => !pins.some((p) => p.mark.id === m.id));
  const compared = !!pickup && !!delivery;
  if (!pickup && !delivery) return null;
  const views: ViewId[] = ["front", "left", ...(pins.some((p) => p.view === "top") ? ["top" as const] : []), "rear", "right"];

  return (
    <Card
      title={heading(facts, marks)}
      side={compared && marks.length > 0 && (
        <p className="flex gap-4 text-xs text-foreground/85">
          <span className="flex items-center gap-1.5"><Dot red /> {marks.some((m) => m.worse) ? "New or worse at delivery" : "New at delivery"}</span>
          <span className="flex items-center gap-1.5"><Dot red={false} /> Already there</span>
        </p>
      )}
    >
      {!marks.length ? <NoMarks {...facts} /> : (
        <div className="space-y-4">
          {!compared && delivery && <p className="flex gap-2 text-[13px] leading-[19px]"><TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> {facts.notLoaded.includes("pickup") ? "The pickup inspection couldn't be loaded" : "There is no pickup inspection"}, so nobody can say which of these were already there.</p>}
          {body && pins.length > 0 && (
            <div className={cn("grid items-stretch gap-x-6 gap-y-4", views.length > 4 ? "grid-cols-[minmax(0,4fr)_minmax(0,9fr)_minmax(0,3.6fr)]" : "grid-cols-[minmax(0,4fr)_minmax(0,10fr)]")}>
              {views.map((v) => <View key={v} body={body} view={v} pins={pins.filter((p) => p.view === v)} picked={picked?.id} onPick={setChosen} />)}
            </div>
          )}
          {unplaced.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{body ? "Written down without a place on the drawing" : "The shape of this vehicle isn't known, so its marks are listed instead of drawn"}</p>
              <ul className="flex flex-wrap gap-2">
                {unplaced.map((m) => (
                  <li key={m.id} className="max-w-full">
                    <button type="button" onClick={() => setChosen(m.id)} aria-pressed={m.id === picked?.id} className="flex max-w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[13px] leading-[18px] hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary-soft">
                      <Dot red={isRed(m)} /><span className="truncate">{m.title}, {m.place}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {picked && <Picked key={picked.id} mark={picked} facts={facts} photos={photos} />}
        </div>
      )}
    </Card>
  );
}

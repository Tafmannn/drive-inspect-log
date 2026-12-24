/**
 * Review gallery for manufacturer badges. Mounted at /dev/vehicle-badges in
 * development and staging builds only; production builds drop the chunk.
 * Every preview is a real app component fed synthetic jobs.
 */
import { useEffect, useMemo, useState } from "react";
import { AdminJobCard, type AdminJobRow } from "@/components/AdminJobCard";
import { DriverJobCard } from "@/components/DriverJobCard";
import { JobHeaderCard } from "@/components/ui-kit/JobHeaderCard";
import { VehicleBrandBadge } from "@/components/ui-kit/VehicleBrandBadge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { deriveJobSummary } from "@/lib/driverJobSummary";
import { TONE_HEX } from "@/lib/statusTones";
import { badgeInventory, badgePilotEnabled, resolveVehicleBadge, type BadgeCollection } from "@/lib/vehicleBadges";
import type { Job } from "@/lib/types";
import register from "../../../scripts/badge-pipeline/badges.json";
import { categoryOf, categories, filterBadges, type Filters, type Loaded } from "./galleryModel";

const collectionLabels: Record<BadgeCollection, string> = {
  original: "Original 21", extension: "First expansion", held: "New, rights hold", missing: "No artwork",
};
const collectionTones: Record<BadgeCollection, string> = {
  original: "bg-muted text-muted-foreground", extension: "bg-muted text-muted-foreground",
  held: "bg-warning/15 text-warning", missing: "bg-destructive/10 text-destructive",
};
const provenance = new Map(register.badges.map(b => [b.name, b]));
const inventory = badgeInventory().map(b => ({ ...b, isNew: provenance.has(b.name) })).sort((a, b) => a.name.localeCompare(b.name));

function demoJob(make: string, model: string, reg: string, type: string): Job & AdminJobRow {
  return {
    id: `demo-${reg}`, external_job_number: `DEMO-${type}`, vehicle_reg: reg, vehicle_make: make, vehicle_model: model,
    vehicle_colour: "Grey", vehicle_year: "2024", status: "assigned", driver_id: "demo", resolvedDriverName: "Sample Driver",
    client_name: "Demo Motors", client_company: "Demo Motors", job_type: type, job_date: "2026-02-10",
    pickup_city: "Leeds", pickup_postcode: "LS1 1AA", delivery_city: "York", delivery_postcode: "YO1 1AA",
    updated_at: "2026-02-10T12:00:00Z",
  } as unknown as Job & AdminJobRow;
}

const noop = () => undefined;
const selectClass = "h-11 rounded-md border border-input bg-background px-3 text-sm";

async function loadAsset(src: string): Promise<Loaded> {
  const response = await fetch(src);
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.startsWith("image/")) throw new Error("not an image");
  const { size } = await response.blob();
  const image = new Image();
  image.src = src;
  await image.decode();
  return { state: "ok", format: type.includes("svg") ? "SVG" : "WebP", width: image.naturalWidth, height: image.naturalHeight, bytes: size };
}

function useAsset(src: string | undefined): Loaded {
  const [asset, setAsset] = useState<Loaded>({ state: src ? "loading" : "none" });
  useEffect(() => {
    if (!src) { setAsset({ state: "none" }); return; }
    let live = true;
    const settle = (next: Loaded) => { if (live) setAsset(next); };
    loadAsset(src).then(settle).catch(() => settle({ state: "failed" }));
    return () => { live = false; };
  }, [src]);
  return asset;
}

function Sizes({ make }: Readonly<{ make: string }>) {
  return (
    <div className="flex items-center justify-around gap-2 rounded-[10px] border border-border bg-card p-2">
      <VehicleBrandBadge make={make} compact inline />
      <VehicleBrandBadge make={make} compact />
      <VehicleBrandBadge make={make} />
    </div>
  );
}

function assetText(asset: Loaded) {
  if (asset.state !== "ok") return { loading: "Loading", failed: "Failed to load", none: "No asset" }[asset.state];
  return `${asset.format} · ${asset.width}×${asset.height} · ${(asset.bytes / 1024).toFixed(1)} KB`;
}

function BadgeTile({ name, collection, onLoaded }: Readonly<{
  name: string; collection: BadgeCollection; onLoaded: (name: string, asset: Loaded) => void;
}>) {
  const src = resolveVehicleBadge(name)?.src;
  const asset = useAsset(src);
  useEffect(() => onLoaded(name, asset), [name, asset, onLoaded]);
  const entry = provenance.get(name);
  return (
    <Card className="space-y-2 rounded-[14px] p-3" data-testid="badge-tile" data-make={name}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-[15px] font-semibold leading-5">{name}</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${collectionTones[collection]}`}>
          {collectionLabels[collection]}
        </span>
      </div>
      <Sizes make={name} />
      <div className="dark text-foreground"><Sizes make={name} /></div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
        <dt className="text-muted-foreground">Asset</dt><dd>{assetText(asset)}</dd>
        <dt className="text-muted-foreground">Mapping</dt><dd>{src ? "Resolves" : "Neutral icon"}</dd>
        <dt className="text-muted-foreground">Category</dt><dd>{categoryOf(name)}</dd>
        <dt className="text-muted-foreground">Artwork</dt><dd>{entry ? `${entry.artwork}. Rights: ${entry.rights}` : "In use before this expansion"}</dd>
      </dl>
    </Card>
  );
}

function Previews({ make }: Readonly<{ make: string }>) {
  const samples = [
    { title: "Driver job card", job: demoJob(make, "Demo", "AX24 DEM", "STANDARD"), driver: true },
    { title: "Admin job card", job: demoJob(make, "Demo", "AX24 DEM", "STANDARD") },
    { title: "Commercial vehicle", job: demoJob("Scania", "R450", "AX23 HGV", "HGV") },
    { title: "Return job", job: demoJob(make, "Demo", "AX22 RTN", "RETURN"), driver: true },
    { title: "Exchange job", job: demoJob("Mitsubishi Fuso", "Canter", "AX21 EXC", "EXCHANGE") },
  ];
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {samples.map(({ title, job, driver }) => (
        <section key={title} className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          {driver
            ? <DriverJobCard summary={deriveJobSummary(job, false)} onCardClick={noop} onPrimaryAction={noop} />
            : <AdminJobCard job={job} onView={noop} onAssign={noop} />}
        </section>
      ))}
      <section className="space-y-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">Compact job header</h3>
        <JobHeaderCard compact jobRef="DEMO-1" vehicleReg="AX24 DEM" make={make} model="Demo" colour="Grey" year={2024}
          client="Demo Motors" status={{ label: "READY", ...TONE_HEX.neutral }} />
      </section>
    </div>
  );
}

export default function VehicleBadgeGallery() {
  const [filters, setFilters] = useState<Filters>({ query: "", collection: "all", category: "all", problems: false });
  const [assets, setAssets] = useState<Record<string, Loaded>>({});
  const [sample, setSample] = useState("DAF");
  const [recordLoaded] = useState(() => (name: string, asset: Loaded) => setAssets(all => ({ ...all, [name]: asset })));
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters(f => ({ ...f, [key]: value }));

  // Both themes are shown side by side, so the page itself must be light.
  useEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.remove("dark");
    return () => { if (wasDark) root.classList.add("dark"); };
  }, []);

  const shown = useMemo(() => new Set(filterBadges(inventory, filters, assets).map(b => b.name)), [filters, assets]);
  const working = inventory.filter(b => assets[b.name]?.state === "ok").length;

  return (
    <main className="min-h-screen space-y-4 bg-background p-4 text-foreground">
      <header>
        <h1 className="text-xl font-semibold">Manufacturer badges</h1>
        <p className="text-sm text-muted-foreground" data-testid="badge-summary">
          {working} of {inventory.length} badges loaded. Showing {shown.size}. Sizes: 32px inline, 44px compact, 54px standard.
        </p>
        {!badgePilotEnabled() && (
          <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
            Badges are switched off in this build. Set VITE_APP_ENV=staging and VITE_VEHICLE_BADGES_ENABLED=true, then rebuild.
          </p>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search manufacturers" placeholder="Search manufacturers" className="h-11 w-full sm:w-64"
          value={filters.query} onChange={e => set("query", e.target.value)} />
        <select aria-label="Collection" className={selectClass} value={filters.collection}
          onChange={e => set("collection", e.target.value as Filters["collection"])}>
          <option value="all">All collections</option>
          <option value="existing">Existing 71</option>
          <option value="new">New 40</option>
        </select>
        <select aria-label="Category" className={selectClass} value={filters.category} onChange={e => set("category", e.target.value as Filters["category"])}>
          <option value="all">All categories</option>
          {categories.map(c => <option key={c}>{c}</option>)}
        </select>
        <label className="flex h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={filters.problems} onChange={e => set("problems", e.target.checked)} />
          <span>Missing or failed only</span>
        </label>
      </div>

      {/* Hidden rather than unmounted, so filtering never refetches artwork. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {inventory.map(b => (
          <div key={b.name} hidden={!shown.has(b.name)}><BadgeTile name={b.name} collection={b.collection} onLoaded={recordLoaded} /></div>
        ))}
      </div>
      {shown.size === 0 && <p className="text-sm text-muted-foreground">No manufacturers match these filters.</p>}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">In the app</h2>
          <select aria-label="Preview manufacturer" className={selectClass} value={sample} onChange={e => setSample(e.target.value)}>
            {inventory.map(b => <option key={b.name}>{b.name}</option>)}
          </select>
        </div>
        <Previews make={sample} />
        <div className="dark rounded-[14px] bg-background p-3 text-foreground"><Previews make={sample} /></div>
      </section>
    </main>
  );
}

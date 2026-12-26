/**
 * Damage at pickup set against damage at delivery. Pure.
 *
 * Drivers are told to record everything they see at delivery, including damage
 * that was already there. So a mark in the delivery inspection is not new just
 * because it is in that inspection: it is new when nothing like it was recorded
 * on the same part at pickup. With no pickup inspection nothing is called new.
 */
import { isBodyType, type BodyType } from "@/features/damage/bodyTypes";
import { savedDamageLabel, SEVERITY_LABELS } from "@/features/damage/damageModel";
import { getDiagram, VIEW_IDS, type ViewId } from "@/features/damage/geometry/views";
import { fromPanelUV, hasPanel } from "@/features/damage/hitTest";
import { isKnownPanel } from "@/features/damage/panels";
import type { DamageItem, Photo } from "@/lib/types";
import type { JobFacts } from "./jobFacts";

/** "new": not recorded at pickup. "there": recorded at pickup. "unknown": nothing to compare with. */
export type MarkKind = "new" | "there" | "unknown";

export interface Mark {
  id: string;
  number: number;
  kind: MarkKind;
  /** "Scratch" or "Scratch, Dent". */
  title: string;
  place: string;
  severity: string | null;
  /** Already there, and recorded as more serious at delivery. */
  worse: boolean;
  notes: string[];
  pickup: DamageItem | null;
  delivery: DamageItem | null;
}

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
/** Known parts read as a sentence; anything a driver typed is left as they typed it. */
function placeName(d: DamageItem): string {
  if (isKnownPanel(d.panel_id)) return sentenceCase(savedDamageLabel(d).label);
  const [area, item] = [d.area?.trim(), d.item?.trim()];
  return !d.panel_id && area && item ? `${sentenceCase(area)}, ${item}` : savedDamageLabel(d).label;
}

const RANK = { minor: 1, moderate: 2, severe: 3 } as const;
const types = (d: DamageItem) => (d.damage_types ?? []).map((t) => t.trim().toLowerCase());
/** Older records have no damage type, so they can only be matched by place. */
const sameType = (a: DamageItem, b: DamageItem) => !types(a).length || !types(b).length || types(a).some((t) => types(b).includes(t));
const placeText = (d: DamageItem) => [d.area, d.item].map((t) => t?.trim().toLowerCase() ?? "").join("|");

/** Two taps on one mark never land in the same spot, so this is generous. */
const NEAR = 0.35;
function samePlace(a: DamageItem, b: DamageItem): boolean {
  if (!isKnownPanel(a.panel_id) || !isKnownPanel(b.panel_id)) return placeText(a) !== "|" && placeText(a) === placeText(b);
  if (a.panel_id !== b.panel_id) return false;
  const [p, q] = [a.panel_position, b.panel_position];
  // Positions only compare within one picture of the vehicle.
  if (!p || !q || a.view_id !== b.view_id) return true;
  return Math.abs(p.u - q.u) <= NEAR && Math.abs(p.v - q.v) <= NEAR;
}
const gap = (a: DamageItem, b: DamageItem) =>
  a.panel_position && b.panel_position ? Math.hypot(a.panel_position.u - b.panel_position.u, a.panel_position.v - b.panel_position.v) : 1;

export function compareMarks({ job, pickup, delivery }: Pick<JobFacts, "job" | "pickup" | "delivery">): Mark[] {
  const at = (id?: string) => job.damage_items.filter((d) => !!id && d.inspection_id === id);
  const before = at(pickup?.id);
  const after = at(delivery?.id);
  // Closest pairs first, so two scratches on one door each find their own partner.
  const pairs = after.flatMap((d) => before.filter((p) => samePlace(p, d) && sameType(p, d)).map((p) => ({ p, d, gap: gap(p, d) }))).sort((a, b) => a.gap - b.gap);
  const partner = new Map<string, DamageItem>();
  const taken = new Set<string>();
  for (const { p, d } of pairs) {
    if (partner.has(d.id) || taken.has(p.id)) continue;
    partner.set(d.id, p);
    taken.add(p.id);
  }
  const mark = (p: DamageItem | null, d: DamageItem | null): Omit<Mark, "number"> => {
    const shown = (d ?? p)!;
    const [was, is] = [p?.severity, d?.severity];
    return {
      id: shown.id, kind: p ? "there" : pickup ? "new" : "unknown",
      title: sentenceCase(shown.damage_types?.filter(Boolean).join(", ") ?? "") || "Damage",
      place: placeName(shown),
      severity: shown.severity ? SEVERITY_LABELS[shown.severity] : null,
      worse: !!was && !!is && RANK[is] > RANK[was],
      notes: [...new Set([p?.notes, d?.notes].map((n) => n?.trim()).filter((n): n is string => !!n))],
      pickup: p, delivery: d,
    };
  };
  const all = [
    ...after.map((d) => mark(partner.get(d.id) ?? null, d)),
    ...before.filter((p) => !taken.has(p.id)).map((p) => mark(p, null)),
  ];
  const order = (m: Omit<Mark, "number">) => (m.kind === "new" ? 0 : m.worse ? 1 : 2);
  return [...all].sort((a, b) => order(a) - order(b)).map((m, i) => ({ ...m, number: i + 1 }));
}

/** The shape to draw: the one the driver marked up, then what is known of the vehicle. Null is never guessed. */
export function bodyTypeFor(marks: Mark[], known: BodyType | null): BodyType | null {
  const drawn = marks.map((m) => (m.delivery ?? m.pickup)?.body_type).find(isBodyType);
  return drawn ?? known;
}

export interface Pin { mark: Mark; view: ViewId; left: number; top: number }

/** Where a mark sits on the drawings, in percent. Null when its place was only written down. */
export function pinFor(mark: Mark, body: BodyType): Pin | null {
  const item = (mark.delivery ?? mark.pickup)!;
  const id = item.panel_id;
  if (!id || !isKnownPanel(id)) return null;
  const own = VIEW_IDS.find((v) => v === item.view_id);
  const view = own && hasPanel(getDiagram(body, own), id) ? own
    : (["front", "left", "rear", "right", "top"] as const).find((v) => hasPanel(getDiagram(body, v), id));
  if (!view) return null;
  const diagram = getDiagram(body, view);
  // A place marked on another picture is shown at the middle of the same part.
  const point = (view === own && item.panel_position && fromPanelUV(diagram, id, item.panel_position)) || diagram.panels.find((p) => p.id === id)!.anchor;
  const box = diagram.viewBox;
  return { mark, view, left: ((point[0] - box.x) / box.w) * 100, top: ((point[1] - box.y) / box.h) * 100 };
}

/** Close-ups saved for one damage record, newest rule first: linked photos, then the older single link. */
export function closeUps(item: DamageItem | null, photos: Photo[]): Photo[] {
  if (!item) return [];
  const own = photos.filter((p) => p.damage_item_id === item.id && !!p.url?.trim());
  if (own.length || !item.photo_url?.trim()) return own;
  return [photos.find((p) => p.url === item.photo_url) ?? ({ id: `damage:${item.id}`, url: item.photo_url } as Photo)];
}

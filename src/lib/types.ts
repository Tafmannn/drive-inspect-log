// Domain types matching Supabase schema exactly

// Canonical job status union — must stay in sync with JOB_STATUS in statusConfig.ts.
// (Kept as a string-literal union here to avoid a circular import from types → statusConfig.)
export type JobStatus =
  | 'draft'
  | 'pending'
  | 'incomplete'
  | 'new'
  | 'ready_for_pickup'
  | 'assigned'
  | 'pickup_in_progress'
  | 'pickup_complete'
  | 'in_transit'
  | 'delivery_in_progress'
  | 'delivery_complete'
  | 'pod_ready'
  | 'completed'
  | 'cancelled'
  | 'aborted'
  | 'failed'
  | 'archived';

export type InspectionType = 'pickup' | 'delivery';

export type PhotoType =
  | 'pickup_exterior_front'
  | 'pickup_exterior_rear'
  | 'pickup_exterior_driver_side'
  | 'pickup_exterior_passenger_side'
  | 'pickup_interior'
  | 'pickup_dashboard'
  | 'pickup_fuel_gauge'
  | 'pickup_other'
  | 'delivery_exterior_front'
  | 'delivery_exterior_rear'
  | 'delivery_exterior_driver_side'
  | 'delivery_exterior_passenger_side'
  | 'delivery_interior'
  | 'delivery_dashboard'
  | 'delivery_fuel_gauge'
  | 'delivery_other'
  | 'damage_close_up';

export type StorageBackend = 'internal' | 'googleCloud';

export interface Job {
  current_run_id?: string | null;
  sort_order?: number | null;
  id: string;
  external_job_number: string | null;
  sheet_job_id: string | null;
  job_date: string | null;
  priority: string | null;
  job_type: string | null;
  job_source: string | null;
  client_name: string | null;
  client_notes: string | null;
  client_phone: string | null;
  client_email: string | null;
  client_company: string | null;
  vehicle_reg: string;
  vehicle_make: string;
  vehicle_model: string;
  vehicle_colour: string;
  vehicle_year: string | null;
  vehicle_type: string | null;
  vehicle_fuel_type: string | null;
  /** Catalogue artwork file in the public `vehicle-images` bucket, set by a DB trigger from make/model/year/colour. */
  catalogue_image_path?: string | null;
  pickup_contact_name: string;
  pickup_contact_phone: string;
  pickup_contact_email: string | null;
  pickup_company: string | null;
  pickup_address_line1: string;
  pickup_address_line2: string | null;
  pickup_city: string;
  pickup_postcode: string;
  pickup_notes: string | null;
  pickup_time_from: string | null;
  pickup_time_to: string | null;
  pickup_access_notes: string | null;
  delivery_contact_name: string;
  delivery_contact_phone: string;
  delivery_contact_email: string | null;
  delivery_company: string | null;
  delivery_address_line1: string;
  delivery_address_line2: string | null;
  delivery_city: string;
  delivery_postcode: string;
  delivery_notes: string | null;
  delivery_time_from: string | null;
  delivery_time_to: string | null;
  delivery_access_notes: string | null;
  promise_by_time: string | null;
  earliest_delivery_date: string | null;
  distance_miles: number | null;
  rate_per_mile?: number | null;
  total_price?: number | null;
  caz_ulez_flag: string | null;
  caz_ulez_cost?: number | null;
  other_expenses: number | null;
  driver_id: string | null;
  driver_name: string | null;
  driver_external_id: string | null;
  job_notes: string | null;
  cancellation_reason: string | null;
  sync_to_map: boolean | null;
  sheet_row_index: number | null;
  status: JobStatus;
  has_pickup_inspection: boolean;
  has_delivery_inspection: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  is_hidden?: boolean;
  /** One-off flag: data older than a week when it was set is treated as test data and left out of reports. */
  is_test?: boolean;
  admin_rate?: number | null;
  pod_pdf_url?: string | null;
  route_distance_miles?: number | null;
  route_eta_minutes?: number | null;
  maps_validated?: boolean;
  /** Admin-set run order for the assigned driver's list; null = automatic. */
  route_order?: number | null;
}

export interface Inspection {
  run_id?: string | null;
  id: string;
  job_id: string;
  type: InspectionType;
  odometer: number | null;
  fuel_level_percent: number | null;
  vehicle_condition: string | null;
  light_condition: string | null;
  oil_level_status: string | null;
  water_level_status: string | null;
  notes: string | null;
  handbook: string | null;
  service_book: string | null;
  mot: string | null;
  v5: string | null;
  parcel_shelf: string | null;
  spare_wheel_status: string | null;
  tool_kit: string | null;
  tyre_inflation_kit: string | null;
  locking_wheel_nut: string | null;
  sat_nav_working: string | null;
  alloys_or_trims: string | null;
  alloys_damaged: string | null;
  wheel_trims_damaged: string | null;
  number_of_keys: string | null;
  ev_charging_cables: string | null;
  aerial: string | null;
  customer_paperwork: string | null;
  has_damage: boolean;
  /** 'none_found' = driver explicitly confirmed no damage; NULL = not stated. */
  damage_declaration?: "none_found" | "recorded" | null;
  inspected_at: string | null;
  inspected_by_name: string | null;
  customer_name: string | null;
  driver_signature_url: string | null;
  customer_signature_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface DamageItem {
  id: string;
  inspection_id: string;
  x: number | null;
  y: number | null;
  area: string | null;
  location: string | null;
  item: string | null;
  damage_types: string[] | null;
  notes: string | null;
  photo_url: string | null;
  created_at: string;
  /** Damage Inspection V2 (migration 20261122120000). NULL on legacy rows. */
  panel_id?: string | null;
  view_id?: string | null;
  body_type?: string | null;
  diagram_version?: string | null;
  severity?: "minor" | "moderate" | "severe" | null;
  panel_position?: { u: number; v: number } | null;
}

export interface Photo {
  id: string;
  job_id: string;
  inspection_id: string | null;
  type: string;
  url: string;
  thumbnail_url: string | null;
  backend: string;
  backend_ref: string | null;
  label: string | null;
  created_at: string;
  /** Per-run isolation tag — null on legacy rows that pre-date run_id. */
  run_id?: string | null;
  /** Soft-archive marker set when an admin reopens a job. */
  archived_at?: string | null;
  /** Durable link to the damage_items row this close-up photo belongs to. */
  damage_item_id?: string | null;
}

export interface JobActivityLog {
  id: string;
  job_id: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  notes: string | null;
  created_at: string;
}

export interface JobWithRelations extends Job {
  inspections: Inspection[];
  photos: Photo[];
  damage_items: DamageItem[];
  activity_log: JobActivityLog[];
  /** Resolved from driver_profiles FK join, fallback to driver_name */
  resolvedDriverName?: string | null;
  /** Parts that failed to load. An empty list for one of these means "unknown", not "none". Absent when all loaded. */
  notLoaded?: ("inspections" | "photos" | "damage" | "history")[];
}

export interface DamageItemDraft {
  tempId: string;
  /** Legacy: position as % of the diagram view (kept for old readers). */
  x: number;
  y: number;
  /** Legacy free-text columns — still written, derived from panelId in V2. */
  area: string;
  location: string;
  item: string;
  damageTypes: string[];
  notes: string;
  /** @deprecated single photo (pre-V2 drafts); V2 uses `photos`. */
  photo?: File;
  photoUrl?: string;
  // ── V2 (all optional so older drafts still load) ──
  /** Canonical panel id (see features/damage/panels.ts) or "other". */
  panelId?: string | null;
  /** Label for panelId "other" (e.g. "Interior – driver seat"). */
  customLabel?: string | null;
  viewId?: "top" | "front" | "rear" | "left" | "right" | null;
  /** Position inside the panel's box on viewId, 0..1. */
  panelU?: number | null;
  panelV?: number | null;
  bodyType?: string | null;
  diagramVersion?: string | null;
  severity?: "minor" | "moderate" | "severe" | null;
  /** Close-up photos for this damage (Files are never JSON-serialised). */
  photos?: DamagePhotoDraft[];
  /** Draft-JSON only: ids of `photos`, used to re-attach them from IndexedDB. */
  photoIds?: string[];
}

export interface DamagePhotoDraft {
  /** Stable id — also the key in the IndexedDB photo-draft store. */
  id: string;
  file: File;
  previewUrl: string;
}

export interface AdditionalPhotoDraft {
  tempId: string;
  file: File;
  label: string;
  previewUrl: string;
}

export interface StoredFileInfo {
  url: string;
  thumbnailUrl?: string;
  backend: StorageBackend;
  backendRef?: string;
}

export interface StorageService {
  uploadImage(file: File, pathHint: string): Promise<StoredFileInfo>;
}

// Fuel level mapping
export const FUEL_LEVEL_MAP: Record<string, number> = {
  'Empty': 0,
  '1/4': 25,
  '1/2': 50,
  '3/4': 75,
  'Full': 100,
};

export const FUEL_PERCENT_TO_LABEL: Record<number, string> = {
  0: 'Empty',
  25: '1/4',
  50: '1/2',
  75: '3/4',
  100: 'Full',
};

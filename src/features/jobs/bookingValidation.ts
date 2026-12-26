import { isJobSource } from "@/lib/jobSource";
import { isValidUkPostcode } from "@/lib/mapsApi";

export type BookingSection = "vehicle" | "pickup" | "delivery" | "operations";
export type BookingErrors = Record<string, string>;

export const BOOKING_REQUIRED_FIELDS = {
  vehicle_reg: "Registration is required",
  vehicle_make: "Make is required",
  vehicle_model: "Model is required",
  vehicle_colour: "Colour is required",
  pickup_contact_name: "Pickup contact name is required",
  pickup_contact_phone: "Pickup phone is required",
  pickup_address_line1: "Pickup address is required",
  pickup_city: "Pickup city is required",
  pickup_postcode: "Pickup postcode is required",
  delivery_contact_name: "Delivery contact name is required",
  delivery_contact_phone: "Delivery phone is required",
  delivery_address_line1: "Delivery address is required",
  delivery_city: "Delivery city is required",
  delivery_postcode: "Delivery postcode is required",
} as const;

export function bookingSectionForField(field: string): BookingSection {
  if (field.startsWith("pickup_") || field === "job_date") return "pickup";
  if (field.startsWith("delivery_") || field === "earliest_delivery_date") return "delivery";
  if (field.startsWith("job-") || field.startsWith("driver")) return "operations";
  return "vehicle";
}

/** "sw1a1aa" → "SW1A 1AA". Returns the trimmed input unchanged when it is not a UK postcode. */
export function normalizeUkPostcode(value: string): string {
  const compact = value.replace(/\s+/g, "").toUpperCase();
  if (!isValidUkPostcode(compact)) return value.trim();
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
}

/** A contact number a driver can actually ring: digits with common separators, 10–15 digits. */
export function isPlausiblePhone(value: string): boolean {
  if (!/^\+?[\d\s()\-.]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 10 && digits <= 15;
}

/**
 * local@domain.tld: one "@", no whitespace, and a dot inside the domain with text on both sides.
 * Same rule as /^[^\s@]+@[^\s@]+\.[^\s@]+$/, checked without a backtracking regex.
 */
export function isPlausibleEmail(value: string): boolean {
  if (/\s/.test(value)) return false;
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return local.length > 0 && domain.slice(1, -1).includes(".");
}

function validateLocationFields(read: (key: string) => string, isEdit: boolean): BookingErrors {
  const errors: BookingErrors = {};
  for (const side of ["pickup", "delivery"]) {
    const field = side + "_postcode";
    if (read(field) && !isValidUkPostcode(read(field))) errors[field] = "Enter a valid UK postcode.";
    const email = side + "_contact_email";
    if (read(email) && !isPlausibleEmail(read(email))) errors[email] = "Enter a valid email address.";
    // New bookings only: an older job with a legacy number can still be edited.
    const phone = side + "_contact_phone";
    if (!isEdit && read(phone) && !isPlausiblePhone(read(phone))) errors[phone] = "Enter a full phone number (at least 10 digits).";
  }
  return errors;
}

function validateOptionalNumbers(read: (key: string) => string): BookingErrors {
  const errors: BookingErrors = {};
  const year = read("vehicle_year");
  const latestYear = new Date().getFullYear() + 1;
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > latestYear)) errors.vehicle_year = `Enter a four-digit year between 1900 and ${latestYear}.`;
  for (const field of ["job-total-price", "job-rate-per-mile", "job-min-charge"]) {
    const value = read(field);
    const amount = Number(value);
    if (value && (!Number.isFinite(amount) || amount < 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001)) errors[field] = "Enter a non-negative amount with up to two decimal places.";
  }
  return errors;
}

export function validateBooking(values: Record<string, unknown>, options: Readonly<{ isEdit: boolean; clientSelected: boolean; oneOff: boolean }>): BookingErrors {
  const errors: BookingErrors = {};
  const read = (key: string) => typeof values[key] === "string" ? (values[key] as string).trim() : "";
  for (const [field, message] of Object.entries(BOOKING_REQUIRED_FIELDS)) {
    if (!read(field)) errors[field] = message;
  }
  // New bookings only: older jobs without a collection date can still be edited.
  if (!options.isEdit && !/^\d{4}-\d{2}-\d{2}$/.test(read("job_date"))) errors.job_date = "Collection date is required";
  if (read("pickup_time_from")) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(read("pickup_time_from"))) errors.pickup_time_from = "Enter the time as hours and minutes, like 14:30.";
    // Only an older job can get here without a date. A time on no particular day means nothing.
    if (!read("job_date")) errors.job_date ??= "Add the date this collection time is for.";
  }
  if (!options.isEdit && !isJobSource(read("job_source"))) errors.job_source = "Choose where this job came from.";
  if (!options.isEdit && !options.clientSelected && !options.oneOff) errors.client = "Choose the client for this job, or tick “One-off job”.";
  return { ...errors, ...validateLocationFields(read, options.isEdit), ...validateOptionalNumbers(read) };
}

export function errorsForSection(errors: BookingErrors, section: BookingSection): BookingErrors {
  return Object.fromEntries(Object.entries(errors).filter(([field]) => bookingSectionForField(field) === section));
}

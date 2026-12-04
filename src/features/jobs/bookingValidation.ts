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
  if (field.startsWith("pickup_")) return "pickup";
  if (field.startsWith("delivery_") || field === "earliest_delivery_date") return "delivery";
  if (field.startsWith("job-") || field.startsWith("driver")) return "operations";
  return "vehicle";
}

function validateLocationFields(read: (key: string) => string): BookingErrors {
  const errors: BookingErrors = {};
  for (const side of ["pickup", "delivery"]) {
    const field = side + "_postcode";
    if (read(field) && !isValidUkPostcode(read(field))) errors[field] = "Enter a valid UK postcode.";
    const email = side + "_contact_email";
    if (read(email) && !/^[^\s@]+@[^\s@]+$/.test(read(email))) errors[email] = "Enter a valid email address.";
  }
  return errors;
}

function validateOptionalNumbers(read: (key: string) => string): BookingErrors {
  const errors: BookingErrors = {};
  const year = read("vehicle_year");
  if (year && !Number.isInteger(Number(year))) errors.vehicle_year = "Enter a whole-number year.";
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
  if (!options.isEdit && !isJobSource(read("job_source"))) errors.job_source = "Choose where this job came from.";
  if (!options.isEdit && !options.clientSelected && !options.oneOff) errors.client = "Choose the client for this job, or tick “One-off job”.";
  return { ...errors, ...validateLocationFields(read), ...validateOptionalNumbers(read) };
}

export function errorsForSection(errors: BookingErrors, section: BookingSection): BookingErrors {
  return Object.fromEntries(Object.entries(errors).filter(([field]) => bookingSectionForField(field) === section));
}

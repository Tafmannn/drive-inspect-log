// Optional fields consumed from address providers. Missing parts use existing fallbacks.
export type GeocodeHit = {
  place_id?: string;
  formatted_address?: string;
  types?: string[];
  address_components?: { types?: string[]; long_name?: string }[];
};
export type PlaceHit = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  types?: string[];
  addressComponents?: { types?: string[]; longText?: string }[];
};
export type NominatimHit = {
  address?: Record<string, string>;
  display_name?: string;
  name?: string;
  type?: string;
  class?: string;
  lat?: string;
  lon?: string;
  osm_type?: string;
  osm_id?: number;
  place_id?: number;
};

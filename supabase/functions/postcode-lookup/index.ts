import type { GeocodeHit, NominatimHit, PlaceHit } from "../_shared/mapProviderTypes.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { checkStaff } from "../_shared/staffAuth.ts";
import { createIpRateLimiter } from "../_shared/rateLimit.ts";
import {
  geocodeRefused,
  parsePostcodesIo,
  placesRefused,
  timeoutSignal,
} from "../_shared/lookupFallback.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

// Staff-only + billed third-party API — see rateLimit.ts.
const rateLimiter = createIpRateLimiter(corsHeaders);

const UK_POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

function parseNominatimAddress(item: NominatimHit, fallbackPostcode: string, index: number) {
  const address = item?.address || {};
  const house = address.house_number || address.house_name || address.building || "";
  const street = address.road || address.pedestrian || address.footway || address.suburb || "";
  const line1 = [house, street].filter(Boolean).join(" ") || item?.display_name?.split(",")?.[0]?.trim() || fallbackPostcode;
  const town = address.city || address.town || address.village || address.hamlet || address.county || "";
  const postcode = address.postcode || fallbackPostcode;
  return {
    id: item.place_id ? `nominatim:${item.place_id}:${index}` : `nominatim-${index}`,
    label: item.display_name || [line1, town, postcode].filter(Boolean).join(", "),
    line1,
    town,
    postcode,
  };
}

async function lookupPostcodeWithNominatim(postcode: string) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("countrycodes", "gb");
  url.searchParams.set("limit", "10");
  url.searchParams.set("postalcode", postcode);

  try {
    const resp = await fetch(url.toString(), {
      headers: {
        "Accept": "application/json",
        "User-Agent": "AxentraVehicleLogistics/1.0 (postcode-lookup)",
      },
      signal: timeoutSignal(5000),
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    if (!Array.isArray(data)) return [];
    return data.map((item: NominatimHit, i: number) => parseNominatimAddress(item, postcode, i));
  } catch (e) {
    console.warn("postcode-lookup: OpenStreetMap fallback failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

// Last resort: postcodes.io is free and needs no key, but gives the area for a
// postcode rather than street addresses.
async function lookupPostcodeWithPostcodesIo(postcode: string) {
  try {
    const resp = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode)}`, {
      headers: { "Accept": "application/json" },
      signal: timeoutSignal(4000),
    });
    if (!resp.ok) return [];
    return parsePostcodesIo(await resp.json(), postcode);
  } catch (e) {
    console.warn("postcode-lookup: postcodes.io fallback failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const limited = rateLimiter.check(req);
  if (limited) return limited;

  try {
    // ─── Staff only ───
    // Billed third-party API: only active staff (driver/admin/super_admin
    // with a live profile) may call it. Signed-out callers and customer-portal
    // logins are refused — see _shared/staffGate.ts.
    const denied = await checkStaff(req);
    if (denied) {
      return new Response(JSON.stringify({ error: denied.error }), {
        status: denied.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── Original logic ───
    const MAPS_KEY = Deno.env.get("GOOGLE_PLACES_API_KEY");
    if (!MAPS_KEY) {
      return new Response(
        JSON.stringify({ results: [], error: "API key not configured" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { postcode } = await req.json();
    if (!postcode || !UK_POSTCODE_RE.test(postcode.trim())) {
      return new Response(
        JSON.stringify({ results: [], error: "Invalid UK postcode" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const normalised = postcode.trim().toUpperCase();

    // True when Google itself refused a request (billing off, API not enabled,
    // quota used up), as opposed to simply finding no match.
    let degraded = false;

    const resp = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": MAPS_KEY,
        "X-Goog-FieldMask": "places.id,places.formattedAddress,places.addressComponents,places.displayName",
      },
      body: JSON.stringify({
        textQuery: normalised,
        regionCode: "GB",
        languageCode: "en",
        maxResultCount: 10,
        locationBias: {
          rectangle: {
            low: { latitude: 49.9, longitude: -8.2 },
            high: { latitude: 60.9, longitude: 1.8 },
          },
        },
      }),
    });

    const data = await resp.json().catch(() => ({}));
    if (placesRefused(resp.ok, data)) {
      degraded = true;
      console.warn("postcode-lookup: Google Places refused the request:", resp.status, data?.error?.status ?? "");
    }

    if (!data.places?.length) {
      const geoUrl = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      geoUrl.searchParams.set("address", `${normalised}, UK`);
      geoUrl.searchParams.set("components", "country:GB");
      geoUrl.searchParams.set("key", MAPS_KEY);

      const geoResp = await fetch(geoUrl.toString());
      const geoData = await geoResp.json();
      if (geocodeRefused(geoData.status)) {
        degraded = true;
        console.warn("postcode-lookup: Google Geocoding refused the request:", geoData.status, geoData.error_message ?? "");
      }

      if (geoData.status !== "OK" || !geoData.results?.length) {
        const fallbackResults = await lookupPostcodeWithNominatim(normalised);
        if (fallbackResults.length) {
          return new Response(
            JSON.stringify({ results: fallbackResults, source: "openstreetmap", degraded }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const areaOnly = await lookupPostcodeWithPostcodesIo(normalised);
        if (areaOnly.length) {
          return new Response(
            JSON.stringify({ results: areaOnly, source: "postcodes.io", degraded }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ results: [], error: "No addresses found", degraded }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const results = geoData.results.map((r: GeocodeHit, i: number) => {
        const c = r.address_components || [];
        const streetNum = c.find((x) => x.types?.includes("street_number"))?.long_name || "";
        const route = c.find((x) => x.types?.includes("route"))?.long_name || "";
        const line1 = [streetNum, route].filter(Boolean).join(" ") || r.formatted_address?.split(",")[0] || "";
        const town = c.find((x) => x.types?.includes("postal_town"))?.long_name
          || c.find((x) => x.types?.includes("locality"))?.long_name || "";
        const pc = c.find((x) => x.types?.includes("postal_code"))?.long_name || normalised;

        return { id: `geo-${i}`, label: r.formatted_address, line1, town, postcode: pc };
      });

      return new Response(
        JSON.stringify({ results, source: "google", degraded: false }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const results = data.places.map((place: PlaceHit, i: number) => {
      const components = place.addressComponents || [];
      const getComp = (type: string) =>
        components.find((c) => c.types?.includes(type))?.longText || "";

      const streetNum = getComp("street_number");
      const route = getComp("route");
      const subpremise = getComp("subpremise");
      const premise = getComp("premise");
      
      let line1 = [subpremise, premise, streetNum, route].filter(Boolean).join(" ");
      if (!line1) {
        line1 = place.displayName?.text || place.formattedAddress?.split(",")[0] || "";
      }
      
      const town = getComp("postal_town") || getComp("locality") || "";
      const pc = getComp("postal_code") || normalised;

      return {
        id: place.id || `place-${i}`,
        label: place.formattedAddress || `${line1}, ${town}, ${pc}`,
        line1,
        town,
        postcode: pc,
      };
    });

    return new Response(
      JSON.stringify({ results, source: "google", degraded: false }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    console.error("postcode-lookup error:", msg);
    return new Response(
      JSON.stringify({ results: [], error: msg }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
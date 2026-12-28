const { sanitizeNigerianPhone } = require("./phone");

const EARTH_RADIUS_METERS = 6371000;
const CLAIM_RADIUS_METERS = 500;

function toRadians(degrees) {
  return (Number(degrees) * Math.PI) / 180;
}

function haversineMeters(a, b) {
  if (!a || !b) return null;
  const lat1 = Number(a.latitude ?? a.lat);
  const lng1 = Number(a.longitude ?? a.lng);
  const lat2 = Number(b.latitude ?? b.lat);
  const lng2 = Number(b.longitude ?? b.lng);
  if ([lat1, lng1, lat2, lng2].some(value => !Number.isFinite(value))) return null;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const haversine = Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine))));
}

function isWithinRadius(from, to, maxMeters = CLAIM_RADIUS_METERS) {
  const distance = haversineMeters(from, to);
  return distance !== null && distance <= maxMeters;
}

function extractPlacePhone(place = {}) {
  return sanitizeNigerianPhone(
    place.internationalPhoneNumber || place.nationalPhoneNumber || place.phone || ""
  );
}

// A Google listing that publishes a different official number is the strongest
// signal that a claimant is not the shop owner.
function phonesConflict(googlePhone, claimantPhone) {
  const official = sanitizeNigerianPhone(googlePhone);
  const claimed = sanitizeNigerianPhone(claimantPhone);
  if (!official || !claimed) return false;
  return official !== claimed;
}

function extractPlaceLocation(place = {}) {
  const location = place.location || place.geometry?.location || {};
  const latitude = Number(location.latitude ?? location.lat);
  const longitude = Number(location.longitude ?? location.lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

async function findBusinessPlace({ name, address = "", city = "", apiKey, fetchImpl } = {}) {
  if (!apiKey) return { configured: false, place: null };
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") return { configured: true, place: null };
  const textQuery = [name, address, city, "Nigeria"].filter(Boolean).join(", ");
  let response;
  try {
    response = await doFetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": [
          "places.displayName",
          "places.formattedAddress",
          "places.nationalPhoneNumber",
          "places.internationalPhoneNumber",
          "places.location"
        ].join(",")
      },
      body: JSON.stringify({ textQuery, maxResultCount: 1, regionCode: "NG" })
    });
  } catch (error) {
    return { configured: true, place: null, error: error.message };
  }
  if (!response || !response.ok) {
    return { configured: true, place: null, error: `HTTP ${response?.status || "error"}` };
  }
  const payload = await response.json();
  const place = Array.isArray(payload.places) ? payload.places[0] : null;
  if (!place) return { configured: true, place: null };
  return {
    configured: true,
    place: {
      name: place.displayName?.text || "",
      address: place.formattedAddress || "",
      phone: extractPlacePhone(place),
      location: extractPlaceLocation(place)
    }
  };
}

function googleMapsSearchUrl({ address = "", name = "", city = "" } = {}) {
  const query = [name, address, city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

module.exports = {
  CLAIM_RADIUS_METERS,
  haversineMeters,
  isWithinRadius,
  extractPlacePhone,
  extractPlaceLocation,
  phonesConflict,
  findBusinessPlace,
  googleMapsSearchUrl
};

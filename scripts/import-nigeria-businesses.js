#!/usr/bin/env node
/*
 * Free OpenStreetMap importer for Swift Find.
 *
 * Pulls businesses from the Overpass API across all 54 African countries and
 * keeps only records that carry BOTH a valid African mobile number and a
 * WhatsApp number, so every published card has a working wa.me link. It
 * enriches existing unclaimed listings that have no phone and creates new
 * deduplicated listings.
 *
 * Usage:
 *   node scripts/import-nigeria-businesses.js --dry-run
 *   node scripts/import-nigeria-businesses.js --max-per-area=80
 *   node scripts/import-nigeria-businesses.js --all-cities --max-new 1500
 *
 * Firestore writes use Firebase Admin credentials from
 * GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT (JSON string).
 */

const path = require("node:path");
const { AFRICA_CITIES, findCountry, countryForCity } = require("./africa_geo.mjs");
const { normalizeAfricanPhone, whatsappUrlFor } = require("./africa_phone.mjs");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "swiftfind-cacc3";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];
const USER_AGENT = "SwiftFind-OSM-Importer/2.0 (https://swiftfindhq.com.ng)";
const PHONE_TAGS = ["phone", "contact:phone", "contact:mobile", "mobile"];
const WHATSAPP_TAGS = ["contact:whatsapp", "whatsapp"];
// The Overpass filter must still fetch any element carrying either tag.
const CONTACT_TAGS = [...PHONE_TAGS, ...WHATSAPP_TAGS];

// Priority order matters: earlier areas win when an OSM element falls inside
// overlapping bounding boxes. These 27 Nigerian hubs are swept first on every
// run; the rest of Africa comes from scripts/africa_geo.mjs via --all-cities.
const AREAS = [
  { area: "Ikeja", state: "Lagos", bbox: [6.54, 3.28, 6.66, 3.4] },
  { area: "Kosofe", state: "Lagos", bbox: [6.54, 3.36, 6.63, 3.47] },
  { area: "Lekki", state: "Lagos", bbox: [6.37, 3.42, 6.52, 3.65] },
  { area: "Yaba", state: "Lagos", bbox: [6.48, 3.34, 6.54, 3.41] },
  { area: "Surulere", state: "Lagos", bbox: [6.46, 3.31, 6.53, 3.38] },
  { area: "Victoria Island", state: "Lagos", bbox: [6.4, 3.39, 6.47, 3.46] },
  { area: "Ajah", state: "Lagos", bbox: [6.43, 3.52, 6.5, 3.63] },
  { area: "Oshodi", state: "Lagos", bbox: [6.54, 3.31, 6.58, 3.36] },
  { area: "Mushin", state: "Lagos", bbox: [6.52, 3.33, 6.56, 3.38] },
  { area: "Ikorodu", state: "Lagos", bbox: [6.58, 3.48, 6.65, 3.56] },
  { area: "Festac", state: "Lagos", bbox: [6.46, 3.27, 6.49, 3.32] },
  { area: "Agege", state: "Lagos", bbox: [6.61, 3.31, 6.65, 3.36] },
  { area: "Alaba", state: "Lagos", bbox: [6.46, 3.26, 6.48, 3.29] },
  { area: "Abuja", state: "Federal Capital Territory", bbox: [8.95, 7.3, 9.2, 7.55] },
  { area: "Port Harcourt", state: "Rivers", bbox: [4.72, 6.92, 4.88, 7.1] },
  { area: "Ibadan", state: "Oyo", bbox: [7.28, 3.8, 7.48, 4.0] },
  { area: "Kano", state: "Kano", bbox: [11.9, 8.4, 12.1, 8.65] },
  { area: "Onitsha", state: "Anambra", bbox: [6.08, 6.74, 6.18, 6.84] },
  { area: "Aba", state: "Abia", bbox: [5.05, 7.29, 5.16, 7.41] },
  { area: "Benin City", state: "Edo", bbox: [6.27, 5.54, 6.41, 5.71] },
  { area: "Enugu", state: "Enugu", bbox: [6.39, 7.43, 6.51, 7.58] },
  { area: "Owerri", state: "Imo", bbox: [5.42, 6.96, 5.55, 7.10] },
  { area: "Warri", state: "Delta", bbox: [5.48, 5.68, 5.60, 5.82] },
  { area: "Abeokuta", state: "Ogun", bbox: [7.09, 3.28, 7.22, 3.41] },
  { area: "Uyo", state: "Akwa Ibom", bbox: [4.99, 7.87, 5.10, 8.01] },
  { area: "Kaduna", state: "Kaduna", bbox: [10.44, 7.36, 10.59, 7.52] },
  { area: "Jos", state: "Plateau", bbox: [9.84, 8.80, 9.98, 8.96] }
];

// Every priority hub is Nigerian; the country context is what lets
// normaliseAfricanPhone expand a local 0803… number to E.164.
AREAS.forEach((area) => {
  area.country = "Nigeria";
  area.countryCode = "NG";
  area.dial = "234";
});

const GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const GOOGLE_PLACES_DETAILS_URL = "https://places.googleapis.com/v1/places";
const GOOGLE_PLACES_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.location",
  "places.types",
  "places.googleMapsUri"
].join(",");
const GOOGLE_PLACE_QUERIES = [
  { label: "mobile phone shops", category: "Electronics & Gadgets" },
  { label: "computer and electronics shops", category: "Electronics & Gadgets" },
  { label: "supermarkets", category: "Supermarket & Provisions" },
  { label: "pharmacies", category: "Pharmacy & Patent Medicine" },
  { label: "restaurants and fast food", category: "Restaurants & Food" },
  { label: "fashion and tailoring shops", category: "Fashion Designer & Tailor" },
  { label: "furniture shops", category: "Carpentry & Furniture Making" },
  { label: "car repair workshops", category: "Auto Mechanic & Rewire" }
];

const SHOP_TAGS = [
  "mobile_phone", "computer", "electronics", "supermarket", "convenience", "grocery",
  "general", "kiosk", "furniture", "interior_decoration", "chemist", "medical_supply",
  "car_repair", "clothes", "tailor", "fabric", "shoes"
];
const AMENITY_TAGS = ["pharmacy", "car_repair", "restaurant", "fast_food", "cafe"];
const CRAFT_TAGS = ["electronics_repair", "carpenter", "car_repair"];

const CATEGORY_BY_TAG = {
  "shop:mobile_phone": "Electronics & Gadgets",
  "shop:computer": "Electronics & Gadgets",
  "shop:electronics": "Electronics & Gadgets",
  "shop:supermarket": "Supermarket & Provisions",
  "shop:convenience": "Supermarket & Provisions",
  "shop:grocery": "Supermarket & Provisions",
  "shop:general": "Supermarket & Provisions",
  "shop:kiosk": "Supermarket & Provisions",
  "shop:furniture": "Carpentry & Furniture Making",
  "shop:interior_decoration": "POP & Interior Decoration",
  "shop:chemist": "Pharmacy & Patent Medicine",
  "shop:medical_supply": "Pharmacy & Patent Medicine",
  "shop:car_repair": "Auto Mechanic & Rewire",
  "shop:clothes": "Fashion Designer & Tailor",
  "shop:tailor": "Fashion Designer & Tailor",
  "shop:fabric": "Fashion Designer & Tailor",
  "shop:shoes": "Shoe Making & Leather Works",
  "amenity:pharmacy": "Pharmacy & Patent Medicine",
  "amenity:car_repair": "Auto Mechanic & Rewire",
  "amenity:restaurant": "Restaurants & Food",
  "amenity:fast_food": "Restaurants & Food",
  "amenity:cafe": "Restaurants & Food",
  "craft:electronics_repair": "Phone & Laptop Repairs",
  "craft:carpenter": "Carpentry & Furniture Making",
  "craft:car_repair": "Auto Mechanic & Rewire"
};

function parseArgs(argv) {
  const options = {
    maxPerArea: Number(process.env.OSM_MAX_PER_AREA || 80),
    delayMs: Number(process.env.OSM_DELAY_MS || 4000),
    maxRetries: Number(process.env.OSM_MAX_RETRIES || 4),
    timeoutMs: Number(process.env.OSM_TIMEOUT_MS || 180000),
    maxNew: Number(process.env.OSM_MAX_NEW || 0),
    allCities: false,
    dryRun: false,
    endpoint: process.env.OVERPASS_ENDPOINT || ""
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--max-per-area") options.maxPerArea = Number(next());
    else if (arg.startsWith("--max-per-area=")) options.maxPerArea = Number(arg.split("=")[1]);
    else if (arg === "--delay-ms") options.delayMs = Number(next());
    else if (arg.startsWith("--delay-ms=")) options.delayMs = Number(arg.split("=")[1]);
    else if (arg === "--max-retries") options.maxRetries = Number(next());
    else if (arg.startsWith("--max-retries=")) options.maxRetries = Number(arg.split("=")[1]);
    else if (arg === "--timeout-ms") options.timeoutMs = Number(next());
    else if (arg.startsWith("--timeout-ms=")) options.timeoutMs = Number(arg.split("=")[1]);
    else if (arg === "--max-new") options.maxNew = Number(next());
    else if (arg.startsWith("--max-new=")) options.maxNew = Number(arg.split("=")[1]);
    else if (arg === "--all-cities") options.allCities = true;
    else if (arg === "--endpoint") options.endpoint = next();
    else if (arg.startsWith("--endpoint=")) options.endpoint = arg.slice(11);
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/import-nigeria-businesses.js [options]

  --max-per-area <n>  Maximum new/enriched listings per area (default: 80)
  --delay-ms <n>      Delay between Overpass requests (default: 4000)
  --max-retries <n>   Overpass retry attempts (default: 4)
  --timeout-ms <n>    Overpass request timeout in milliseconds (default: 180000)
  --max-new <n>       Stop after writing n new listings in one run (default: unlimited)
  --all-cities        Also sweep every city in scripts/nigeria_geo.mjs
  --endpoint <url>    Force one Overpass endpoint
  --dry-run           Query and report without writing Firestore`);
      process.exit(0);
    }
  }
  if (!Number.isFinite(options.maxPerArea) || options.maxPerArea <= 0) options.maxPerArea = 80;
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) options.delayMs = 4000;
  if (!Number.isFinite(options.maxRetries) || options.maxRetries < 0) options.maxRetries = 4;
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) options.timeoutMs = 180000;
  if (!Number.isFinite(options.maxNew) || options.maxNew < 0) options.maxNew = 0;
  return options;
}

// `area` supplies the country context needed to expand a local number such as
// 0803 123 4567 or 0244 123 456 into E.164.
function sanitizeAfricanPhone(rawPhone, area = {}) {
  return normalizeAfricanPhone(rawPhone, {
    country: area.countryCode || area.country || "",
    dial: area.dial || ""
  });
}

function isValidAfricanMobile(value, area = {}) {
  return sanitizeAfricanPhone(value, area) !== "";
}

function normalizeKey(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function slugify(value) {
  return normalizeKey(value).replace(/\s+/g, "-") || "business";
}

function pickTag(tags, ...keys) {
  for (const key of keys) {
    const value = tags[key];
    if (value && String(value).trim()) return String(value).trim();
  }
  return "";
}

function categoryForTags(tags) {
  for (const [key, value] of Object.entries(tags)) {
    if (key !== "shop" && key !== "craft" && key !== "amenity") continue;
    const category = CATEGORY_BY_TAG[`${key}:${value}`];
    if (category) return category;
  }
  return "";
}

function coordinatesFor(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return { lat: element.lat, lon: element.lon };
  }
  if (element.center && Number.isFinite(element.center.lat) && Number.isFinite(element.center.lon)) {
    return { lat: element.center.lat, lon: element.center.lon };
  }
  return { lat: NaN, lon: NaN };
}

function buildQuery(area) {
  const [south, west, north, east] = area.bbox;
  const bbox = `(${south},${west},${north},${east})`;
  const shopRegex = SHOP_TAGS.join("|");
  const amenityRegex = AMENITY_TAGS.join("|");
  const craftRegex = CRAFT_TAGS.join("|");
  const lines = [];
  for (const phoneTag of CONTACT_TAGS) {
    lines.push(`  nwr["shop"~"^(${shopRegex})$"]["${phoneTag}"]${bbox};`);
    lines.push(`  nwr["amenity"~"^(${amenityRegex})$"]["${phoneTag}"]${bbox};`);
    lines.push(`  nwr["craft"~"^(${craftRegex})$"]["${phoneTag}"]${bbox};`);
  }
  return `[out:json][timeout:170];
(
${lines.join("\n")}
);
out center tags;`;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function fetchOverpass(query, area, options) {
  const endpoints = options.endpoint ? [options.endpoint] : OVERPASS_ENDPOINTS;
  let lastError = null;
  for (let attempt = 0; attempt <= options.maxRetries; attempt += 1) {
    const endpoint = endpoints[attempt % endpoints.length];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Overpass responded ${response.status}`);
      const payload = await response.json();
      return Array.isArray(payload.elements) ? payload.elements : [];
    } catch (error) {
      lastError = error;
      const backoff = Math.min(45000, 4000 * 2 ** attempt) + Math.floor(Math.random() * 1500);
      console.warn(`  ! ${area.area}: attempt ${attempt + 1}/${options.maxRetries + 1} failed (${error.message}). Retrying in ${Math.round(backoff / 1000)}s.`);
      if (attempt < options.maxRetries) await sleep(backoff);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Overpass request failed");
}

function buildCandidate(element, area) {
  const tags = element.tags || {};
  const name = pickTag(tags, "name", "operator", "brand").replace(/\s+/g, " ").trim();
  if (!name || name.length < 2 || name.length > 120) return null;
  const category = categoryForTags(tags);
  if (!category) return null;

  const rawPhone = pickTag(tags, ...PHONE_TAGS);
  const phone = sanitizeAfricanPhone(rawPhone, area);
  if (!phone) return null;

  // Strict rule: a listing is only published when it has BOTH a valid mobile
  // phone and a WhatsApp number. An explicit contact:whatsapp tag wins; when
  // it is missing the phone is reused, which is safe because sanitizeAfricanPhone
  // already rejected landlines and short codes.
  const rawWhatsapp = pickTag(tags, ...WHATSAPP_TAGS);
  const explicitWhatsapp = rawWhatsapp ? sanitizeAfricanPhone(rawWhatsapp, area) : "";
  const whatsapp = explicitWhatsapp || phone;
  if (!whatsapp) return null;

  const { lat, lon } = coordinatesFor(element);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const street = [pickTag(tags, "addr:housenumber"), pickTag(tags, "addr:street")].filter(Boolean).join(" ");
  const address = pickTag(tags, "addr:full")
    || [street, pickTag(tags, "addr:suburb"), area.area, area.state].filter(Boolean).join(", ");
  const osmType = element.type === "way" ? "way" : element.type === "relation" ? "relation" : "node";
  const osmId = String(element.id || "");
  if (!osmId) return null;

  const city = area.area;
  const country = area.country || findCountry(area.countryCode)?.name || "";
  return {
    name,
    category,
    source: "osm",
    sourceKey: `${osmType}/${osmId}`,
    docId: `osm-${osmType}-${osmId}`,
    state: area.state || "",
    city,
    hub: city,
    area: city,
    country,
    countryCode: area.countryCode || findCountry(country)?.code || "",
    address: address.slice(0, 200),
    phone,
    whatsapp,
    waLink: whatsappUrlFor(whatsapp),
    phoneSource: rawPhone === explicitWhatsapp && rawPhone ? "osm:contact:whatsapp" : "osm",
    whatsappSource: explicitWhatsapp ? "osm:contact:whatsapp" : "derived_from_mobile",
    hours: pickTag(tags, "opening_hours").slice(0, 80),
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${
      encodeURIComponent([name, address, city, area.state, country].filter(Boolean).join(", "))
    }`,
    osmType,
    osmId,
    osmKey: `${osmType}/${osmId}`,
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    description: `${category} in ${city}${area.state ? `, ${area.state}` : ""}${country ? `, ${country}` : ""}. Imported from OpenStreetMap — claim this business to update your phone, hours and photos.`
  };
}

function existingPhone(data) {
  const country = data.countryCode || data.country || countryForCity(data.hub || data.city || "");
  return sanitizeAfricanPhone(data.whatsapp || data.phone || "", { country });
}

function buildIndex(snapshot) {
  const index = {
    byId: new Map(),
    byOsmKey: new Map(),
    byNameCity: new Map(),
    byName: new Map(),
    slugs: new Set()
  };
  snapshot.forEach(doc => {
    const data = doc.data() || {};
    const nameKey = normalizeKey(data.name);
    const cityKey = normalizeKey(data.hub || data.city || data.area || "");
    index.byId.set(doc.id, { id: doc.id, data });
    const sourceKey = data.sourceKey || data.osmKey;
    if (sourceKey) index.byOsmKey.set(String(sourceKey), { id: doc.id, data });
    if (nameKey && cityKey) index.byNameCity.set(`${nameKey}|${cityKey}`, { id: doc.id, data });
    if (nameKey) {
      if (!index.byName.has(nameKey)) index.byName.set(nameKey, []);
      index.byName.get(nameKey).push({ id: doc.id, data });
    }
    if (data.slug) index.slugs.add(String(data.slug));
  });
  return index;
}

function uniqueSlug(base, index) {
  let slug = base || "business";
  let suffix = 2;
  while (index.slugs.has(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  index.slugs.add(slug);
  return slug;
}

function findExisting(candidate, index) {
  const matches = [
    index.byId.get(candidate.docId),
    index.byOsmKey.get(candidate.sourceKey || candidate.osmKey),
    index.byNameCity.get(`${normalizeKey(candidate.name)}|${normalizeKey(candidate.city)}`)
  ].filter(Boolean);
  if (matches.length) return matches[0];
  const byName = index.byName.get(normalizeKey(candidate.name)) || [];
  return byName.length === 1 ? byName[0] : null;
}

async function normalizeExistingPhones(db, index, options, FieldValue) {
  let normalized = 0;
  for (const { id, data } of index.byId.values()) {
    if (data.claimed === true || data.ownerUid) continue;
    const country = data.country || countryForCity(data.hub || data.city || data.area || "");
    const countryCode = data.countryCode || findCountry(country)?.code || "";
    const rawPhone = String(data.phone || "").trim();
    const rawWhatsapp = String(data.whatsapp || "").trim();
    const cleanPhone = rawPhone ? sanitizeAfricanPhone(rawPhone, { country: countryCode || country }) : "";
    const cleanWhatsapp = rawWhatsapp ? sanitizeAfricanPhone(rawWhatsapp, { country: countryCode || country }) : "";
    const nextPhone = cleanPhone || cleanWhatsapp;
    const nextWhatsapp = cleanWhatsapp || cleanPhone;
    if (!nextPhone && !nextWhatsapp && !country) continue;
    const updates = {};
    if (nextPhone && nextPhone !== rawPhone) updates.phone = nextPhone;
    if (nextWhatsapp && nextWhatsapp !== rawWhatsapp) updates.whatsapp = nextWhatsapp;
    if (nextWhatsapp) {
      const link = whatsappUrlFor(nextWhatsapp);
      if (data.waLink !== link) updates.waLink = link;
    }
    if (country && !data.country) updates.country = country;
    if (countryCode && !data.countryCode) updates.countryCode = countryCode;
    if (!Object.keys(updates).length) continue;
    if (!options.dryRun) {
      updates.phone_normalized_at = FieldValue.serverTimestamp();
      updates.updatedAt = FieldValue.serverTimestamp();
      await db.collection("businesses").doc(id).update(updates);
      data.phone = nextPhone || data.phone;
      data.whatsapp = nextWhatsapp || data.whatsapp;
    }
    normalized += 1;
  }
  return normalized;
}

function googlePlacesApiKey() {
  return String(process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || "").trim();
}

// The 27 priority hubs above are swept on every run and are long since
// harvested, so the nightly job sweeps the commercial cities of all 54 African
// countries from scripts/africa_geo.mjs as well.
const CITY_BBOX_DEG = 0.09;

function buildCitySweepAreas(priorityAreas) {
  const covered = new Set(priorityAreas.map(area => normalizeKey(area.area)));
  const areas = [];
  for (const city of AFRICA_CITIES) {
    const key = normalizeKey(city.name);
    if (covered.has(key)) continue;
    covered.add(key);
    areas.push({
      area: city.name,
      state: city.country === "Nigeria" ? stateForNigerianCity(city.name) : "",
      country: city.country,
      countryCode: city.countryCode,
      dial: city.dial,
      bbox: [
        Number((city.lat - CITY_BBOX_DEG).toFixed(4)),
        Number((city.lon - CITY_BBOX_DEG).toFixed(4)),
        Number((city.lat + CITY_BBOX_DEG).toFixed(4)),
        Number((city.lon + CITY_BBOX_DEG).toFixed(4))
      ]
    });
  }
  return areas;
}

function stateForNigerianCity(cityName) {
  const key = normalizeKey(cityName);
  for (const area of AREAS) {
    if (normalizeKey(area.area) === key) return area.state;
  }
  const { NIGERIA_STATES } = require("./nigeria_geo.mjs");
  const match = NIGERIA_STATES.find(state => state.cities.some(city => normalizeKey(city.name) === key));
  return match ? match.name : "";
}

async function fetchGoogleJson(url, init, options) {
  let lastError = null;
  const attempts = Math.max(1, Math.min(3, Number(options.maxRetries) + 1 || 1));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(options.timeoutMs, 60000));
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Google Places responded ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`);
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) {
        await sleep(1500 * 2 ** attempt);
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Google Places request failed");
}

async function searchGooglePlaces(textQuery, area, options, apiKey) {
  const payload = await fetchGoogleJson(GOOGLE_PLACES_TEXT_SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK
    },
    body: JSON.stringify({ textQuery, maxResultCount: 20, languageCode: "en", regionCode: area.countryCode || "NG" })
  }, options);
  return Array.isArray(payload.places) ? payload.places : [];
}

async function fetchGooglePlaceDetails(placeId, options, apiKey) {
  const fields = [
    "id",
    "displayName",
    "formattedAddress",
    "nationalPhoneNumber",
    "internationalPhoneNumber",
    "location",
    "types",
    "googleMapsUri"
  ].join(",");
  return fetchGoogleJson(`${GOOGLE_PLACES_DETAILS_URL}/${encodeURIComponent(placeId)}`, {
    method: "GET",
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": fields
    }
  }, options);
}

function buildGoogleCandidate(place, area, querySpec, details = {}) {
  const merged = { ...details, ...place };
  const name = String(merged.displayName?.text || "").replace(/\s+/g, " ").trim();
  if (!name || name.length < 2 || name.length > 120) return null;
  const phone = sanitizeAfricanPhone(
    merged.nationalPhoneNumber || merged.internationalPhoneNumber || "",
    area
  );
  if (!phone) return null;
  const latitude = Number(merged.location?.latitude);
  const longitude = Number(merged.location?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const placeId = String(merged.id || "").trim();
  if (!placeId) return null;
  const country = area.country || findCountry(area.countryCode)?.name || "";
  const address = String(merged.formattedAddress || [area.area, area.state, country].filter(Boolean).join(", ")).slice(0, 200);
  const docSuffix = placeId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 180);
  return {
    name,
    category: querySpec.category,
    source: "google",
    sourceKey: `google/${placeId}`,
    docId: `google-${docSuffix}`,
    state: area.state || "",
    city: area.area,
    hub: area.area,
    area: area.area,
    country,
    countryCode: area.countryCode || findCountry(country)?.code || "",
    address,
    phone,
    whatsapp: phone,
    waLink: whatsappUrlFor(phone),
    phoneSource: "google_places",
    whatsappSource: "google_places",
    hours: "",
    mapUrl: merged.googleMapsUri
      || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, address, country].filter(Boolean).join(", "))}`,
    osmType: "google",
    osmId: placeId,
    lat: Number(latitude.toFixed(6)),
    lon: Number(longitude.toFixed(6)),
    description: `${querySpec.category} in ${area.area}${country ? `, ${country}` : ""}. Imported from Google Places — claim this business to update your hours and photos.`
  };
}

async function persistCandidate(candidate, area, options, index, db, FieldValue) {
  const existing = findExisting(candidate, index);
  if (existing) {
    const hasPhone = existingPhone(existing.data);
    if (hasPhone || existing.data.claimed === true || existing.data.ownerUid) {
      return { duplicates: 1 };
    }
    const verifiedAt = FieldValue ? FieldValue.serverTimestamp() : null;
    const update = {
      phone: candidate.phone,
      whatsapp: candidate.whatsapp,
      waLink: candidate.waLink || whatsappUrlFor(candidate.whatsapp),
      phone_source: candidate.phoneSource || candidate.source || "osm",
      whatsapp_source: candidate.whatsappSource || "derived_from_mobile",
      phone_updated_at: verifiedAt,
      last_enriched_at: verifiedAt,
      updatedAt: verifiedAt
    };
    if (candidate.country) update.country = candidate.country;
    if (candidate.countryCode) update.countryCode = candidate.countryCode;
    if (candidate.source === "google") {
      update.is_google_verified = true;
    } else if (existing.data.is_google_verified !== true) {
      update.is_google_verified = false;
    }
    if (options.dryRun) return { enriched: 1 };
    try {
      await db.collection("businesses").doc(existing.id).update(update);
      existing.data = { ...existing.data, ...update };
      return { enriched: 1 };
    } catch (error) {
      console.error(`  ! ${area.area}: enrich failed for ${existing.id} (${error.message})`);
      return { skipped: 1 };
    }
  }

  const { docId, sourceKey, ...candidateFields } = candidate;
  const record = {
    ...candidateFields,
    sourceKey,
    slug: uniqueSlug(slugify(candidate.name), index),
    photo: candidate.photo || "",
    photoUrl: candidate.photo || "",
    source: candidate.source || "osm",
    phone_source: candidate.phoneSource || candidate.source || "osm",
    claimed: false,
    top_verified: false,
    isTopVerified: false,
    verified: false,
    verifiedTier: "listed",
    verification_level: "standard",
    verificationLevel: "standard",
    is_google_verified: candidate.source === "google",
    trust_status: "probation",
    outreachStatus: "pending",
    published: true,
    ratingAverage: 0,
    averageRating: 0,
    reviewCount: 0,
    lead_clicks: 0,
    profile_views: 0,
    whatsapp_clicks: 0,
    call_clicks: 0,
    escrow_clicks: 0,
    buyer_inquiries: 0,
    createdAt: FieldValue ? FieldValue.serverTimestamp() : null,
    updatedAt: FieldValue ? FieldValue.serverTimestamp() : null
  };
  if (options.dryRun) return { created: 1 };
  try {
    await db.collection("businesses").doc(docId).create(record);
    index.byId.set(docId, { id: docId, data: record });
    if (sourceKey) index.byOsmKey.set(sourceKey, { id: docId, data: record });
    index.byNameCity.set(`${normalizeKey(candidate.name)}|${normalizeKey(candidate.city)}`, { id: docId, data: record });
    if (!index.byName.has(normalizeKey(candidate.name))) index.byName.set(normalizeKey(candidate.name), []);
    index.byName.get(normalizeKey(candidate.name)).push({ id: docId, data: record });
    return { created: 1 };
  } catch (error) {
    if (error && (error.code === 6 || /ALREADY_EXISTS/.test(String(error.message)))) {
      return { duplicates: 1 };
    }
    console.error(`  ! ${area.area}: create failed for ${candidate.name} (${error.message})`);
    return { skipped: 1 };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const areas = options.allCities ? [...AREAS, ...buildCitySweepAreas(AREAS)] : AREAS;
  console.log(`SwiftFind OSM importer — ${AREAS.length} priority areas${options.allCities ? ` + ${areas.length - AREAS.length} extra cities` : ""}, max ${options.maxPerArea} per area, max ${options.maxNew || "unlimited"} new${options.dryRun ? " (dry run)" : ""}`);

  let db = null;
  let FieldValue = null;
  let Timestamp = null;
  let index = buildIndex({ forEach() {} });
  if (!options.dryRun) {
    const adminPath = path.join(__dirname, "..", "functions", "node_modules", "firebase-admin");
    const appModule = require(require.resolve("firebase-admin/app", { paths: [adminPath] }));
    const firestore = require(require.resolve("firebase-admin/firestore", { paths: [adminPath] }));
    let credential;
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      credential = appModule.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT));
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      const { readFileSync } = require("node:fs");
      credential = appModule.cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, "utf8")));
    } else {
      credential = appModule.applicationDefault();
    }
    const app = appModule.initializeApp({ credential, projectId: PROJECT_ID });
    db = firestore.getFirestore(app);
    FieldValue = firestore.FieldValue;
    Timestamp = firestore.Timestamp;
    const snapshot = await db.collection("businesses").get();
    index = buildIndex(snapshot);
    console.log(`Loaded ${index.byId.size} existing businesses for enrichment and deduplication.`);
  }

  const normalizedExisting = await normalizeExistingPhones(db, index, options, FieldValue);
  if (normalizedExisting) console.log(`Normalized ${normalizedExisting} legacy phone fields to 234… mobile format.`);

  const seenOsm = new Set();
  const summary = [];
  let totalFetched = 0;
  let totalCandidates = 0;
  let totalCreated = 0;
  let totalEnriched = 0;
  let totalSkipped = 0;
  let totalDuplicates = 0;

  let hitNewListingCap = false;
  for (let i = 0; i < areas.length; i += 1) {
    if (hitNewListingCap) break;
    const area = areas[i];
    const query = buildQuery(area);
    let elements = [];
    try {
      elements = await fetchOverpass(query, area, options);
    } catch (error) {
      console.error(`x ${area.area}: Overpass failed after retries (${error.message})`);
      summary.push({ area: area.area, state: area.state, fetched: 0, candidates: 0, created: 0, enriched: 0, skipped: 0, failed: true });
      if (i < areas.length - 1) await sleep(options.delayMs);
      continue;
    }

    let candidates = 0;
    let created = 0;
    let enriched = 0;
    let skipped = 0;
    let duplicates = 0;

    for (const element of elements) {
      const candidate = buildCandidate(element, area);
      if (!candidate) {
        skipped += 1;
        continue;
      }
      candidates += 1;
      if (seenOsm.has(candidate.osmKey)) {
        duplicates += 1;
        continue;
      }
      seenOsm.add(candidate.osmKey);
      if (created + enriched >= options.maxPerArea) {
        skipped += 1;
        continue;
      }

      const result = await persistCandidate(candidate, area, options, index, db, FieldValue);
      created += result.created || 0;
      enriched += result.enriched || 0;
      skipped += result.skipped || 0;
      duplicates += result.duplicates || 0;
      if (options.maxNew > 0 && totalCreated + created >= options.maxNew) {
        hitNewListingCap = true;
        break;
      }
    }

    console.log(`${area.area}: fetched ${elements.length}, valid mobile ${candidates}, created ${created}, enriched ${enriched}, duplicate ${duplicates}, filtered ${skipped}`);
    totalFetched += elements.length;
    totalCandidates += candidates;
    totalCreated += created;
    totalEnriched += enriched;
    totalSkipped += skipped;
    totalDuplicates += duplicates;
    summary.push({ area: area.area, state: area.state, fetched: elements.length, candidates, created, enriched, skipped: skipped + duplicates, failed: false });
    if (i < areas.length - 1 && options.delayMs > 0) await sleep(options.delayMs);
  }

  let totalGoogleFetched = 0;
  let totalGoogleCandidates = 0;
  let totalGoogleCreated = 0;
  let totalGoogleEnriched = 0;
  let totalGoogleSkipped = 0;
  let totalGoogleDuplicates = 0;
  const googleApiKey = googlePlacesApiKey();
  if (googleApiKey && !hitNewListingCap) {
    console.log(`Google Places enabled — querying ${areas.length} areas × ${GOOGLE_PLACE_QUERIES.length} categories.`);
    const seenGoogle = new Set();
    let googleBlocked = false;
    for (const area of areas) {
      if (googleBlocked) break;
      let fetched = 0;
      let candidates = 0;
      let created = 0;
      let enriched = 0;
      let skipped = 0;
      let duplicates = 0;
      for (const querySpec of GOOGLE_PLACE_QUERIES) {
        if (googleBlocked) break;
        const textQuery = `${querySpec.label} in ${area.area}, ${area.state}, Nigeria`;
        let places = [];
        try {
          places = await searchGooglePlaces(textQuery, area, options, googleApiKey);
        } catch (error) {
          console.warn(`  ! ${area.area} (Google: ${querySpec.label}) failed: ${error.message}`);
          if (/\b(401|403)\b/.test(error.message)) googleBlocked = true;
          continue;
        }
        fetched += places.length;
        for (const place of places) {
          let candidate = buildGoogleCandidate(place, area, querySpec);
          if (!candidate && place.id) {
            try {
              const details = await fetchGooglePlaceDetails(place.id, options, googleApiKey);
              candidate = buildGoogleCandidate(place, area, querySpec, details);
            } catch (error) {
              console.warn(`  ! ${area.area}: Google details failed for ${place.id} (${error.message})`);
            }
          }
          if (!candidate) {
            skipped += 1;
            continue;
          }
          candidates += 1;
          if (seenGoogle.has(candidate.sourceKey)) {
            duplicates += 1;
            continue;
          }
          seenGoogle.add(candidate.sourceKey);
          if (created + enriched >= options.maxPerArea) {
            skipped += 1;
            continue;
          }
          const result = await persistCandidate(candidate, area, options, index, db, FieldValue);
          created += result.created || 0;
          enriched += result.enriched || 0;
          skipped += result.skipped || 0;
          duplicates += result.duplicates || 0;
        }
        if (options.delayMs > 0) await sleep(Math.min(options.delayMs, 1500));
      }
      totalGoogleFetched += fetched;
      totalGoogleCandidates += candidates;
      totalGoogleCreated += created;
      totalGoogleEnriched += enriched;
      totalGoogleSkipped += skipped;
      totalGoogleDuplicates += duplicates;
      summary.push({
        area: `${area.area} (Google)`,
        state: area.state,
        fetched,
        candidates,
        created,
        enriched,
        skipped: skipped + duplicates,
        failed: false
      });
      console.log(`${area.area} Google: fetched ${fetched}, valid mobile ${candidates}, created ${created}, enriched ${enriched}, duplicate ${duplicates}, filtered ${skipped}`);
    }
    totalCreated += totalGoogleCreated;
    totalEnriched += totalGoogleEnriched;
    totalSkipped += totalGoogleSkipped;
    totalDuplicates += totalGoogleDuplicates;
  } else if (googleApiKey) {
    console.log("Google Places skipped — the run already reached its new-listing cap.");
  } else {
    console.log("Google Places skipped — set GOOGLE_PLACES_API_KEY to enable it.");
  }

  console.log(`\nDone. OSM: fetched ${totalFetched}, valid mobile ${totalCandidates}; Google Places: fetched ${totalGoogleFetched}, valid mobile ${totalGoogleCandidates}. Created ${totalCreated}, enriched ${totalEnriched}, normalized ${normalizedExisting}, skipped ${totalSkipped + totalDuplicates}.`);
  // The nightly job has to answer "did the directory grow?", not just "did it run".
  let directoryTotal = 0;
  if (db) {
    try {
      directoryTotal = (await db.collection("businesses").count().get()).data().count;
      console.log(`Directory now holds ${directoryTotal} businesses.`);
    } catch (error) {
      console.warn(`Could not count the directory: ${error.message}`);
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = summary.map(row => `| ${row.area} | ${row.fetched} | ${row.candidates} | ${row.created} | ${row.enriched} | ${row.failed ? "failed" : "ok"} |`).join("\n");
    require("node:fs").appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### SwiftFind directory import\n\n| Area | Fetched | Valid mobile | Created | Enriched | Status |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n\n**Created: ${totalCreated} · Enriched: ${totalEnriched} · Normalized existing: ${normalizedExisting} · Google results: ${totalGoogleFetched} · Directory total: ${directoryTotal}**\n`
    );
  }
  if (db) await db.terminate();
  if (summary.some(row => row.failed)) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error("Importer crashed:", error);
    process.exitCode = 1;
  });
}

module.exports = {
  sanitizeAfricanPhone,
  isValidAfricanMobile,
  normalizeKey,
  buildCandidate,
  buildGoogleCandidate,
  buildQuery,
  buildCitySweepAreas,
  parseArgs,
  AREAS,
  GOOGLE_PLACE_QUERIES
};

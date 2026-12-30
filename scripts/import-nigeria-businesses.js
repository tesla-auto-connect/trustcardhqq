#!/usr/bin/env node
/*
 * Free OpenStreetMap importer for Swift Find.
 *
 * Pulls Nigerian businesses from the Overpass API, keeps every standard
 * Nigerian number (mobile or landline), flags whether the number can receive
 * WhatsApp, enriches existing unclaimed listings that have no phone, and
 * creates new deduplicated listings. A `broad` market hub (Onitsha, Nnewi) also
 * keeps the named POIs that have no number yet — the card links to the map and
 * the owner can claim the row — while a narrow hub stays phone-only.
 *
 * Usage:
 *   node scripts/import-nigeria-businesses.js --dry-run
 *   node scripts/import-nigeria-businesses.js --max-per-area=80
 *
 * Supabase writes use SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */

const path = require("node:path");
const { buildListingDescription } = require("./listing_copy.cjs");
const { createStore } = require("./lib/supabase-store.cjs");
const {
  isValidNigerianMobile,
  isValidNigerianNumber,
  numberSupportsWhatsApp,
  sanitizeNigerianNumber,
  sanitizeNigerianPhone
} = require("../functions/lib/phone.js");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "swiftfind-cacc3";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];
const USER_AGENT = "SwiftFind-OSM-Importer/2.0 (https://swiftfindhq.com.ng)";
// Every spelling OSM mappers use for a reachable number. `mobile` and the
// `contact:*` aliases are normalised through the shared phone helpers, so
// "+234 803...", "0803 123 4567" and "234-803-..." all land on one format.
const PHONE_TAGS = [
  "phone",
  "contact:phone",
  "mobile",
  "contact:mobile",
  "contact:phone:mobile",
  "whatsapp",
  "contact:whatsapp",
  "contact:whatsapp:phone"
];
// OSM keys whose values are commercial POI types. A broad hub queries the key
// itself (`nwr["shop"]`) so a value nobody listed in CATEGORY_BY_TAG still
// imports; the per-key fallback category covers the rest.
const COMMERCIAL_TAG_KEYS = ["shop", "amenity", "craft", "office", "healthcare", "tourism"];
// A price list is not a shop, and a clinic's ambulance bay is not a listing.
const NON_COMMERCIAL_VALUES = new Set([
  "bench", "waste_basket", "waste_disposal", "toilets", "drinking_water", "fountain",
  "recycling", "post_box", "telephone", "clock", "shelter", "picnic_table", "bbq",
  "bicycle_parking", "bicycle_repair_station", "motorcycle_parking", "parking",
  "parking_space", "parking_entrance", "charging_station", "vending_machine",
  "money_transfer", "grave_yard", "cemetery", "place_of_worship", "police",
  "fire_station", "prison", "public_building", "community_centre",
  "social_facility", "social_centre", "vacant", "no", "yes",
  // Public infrastructure: nobody claims a cash machine, a school or a bus stop,
  // and the phone-less pass would otherwise tag them from the key fallback.
  "atm", "school", "university", "college", "kindergarten", "library",
  "townhall", "courthouse", "bus_station", "bus_stop", "taxi", "ferry_terminal",
  "mortuary", "crematorium", "water_tower", "wastewater_plant", "power_substation",
  // A museum or a viewpoint is a place to visit, not a shop to claim.
  "museum", "attraction", "artwork", "viewpoint", "gallery", "information",
  "zoo", "theme_park", "picnic_site", "camp_site", "caravan_site"
]);
// Wildcard matches fall back to a category by key so `office=lawyer` or
// `healthcare=physiotherapist` still produces a useful card. Every value here
// must exist in the client's CATEGORIES list or the chip filters break.
// `amenity` and `tourism` deliberately have no wildcard: `amenity=veterinary`
// is not a restaurant and `tourism=museum` is not a hotel, so an unmapped value
// is dropped instead of being filed under the wrong chip.
const DEFAULT_CATEGORY_BY_KEY = {
  shop: "Supermarket & Provisions",
  craft: "Markets & Trading",
  office: "Banks & Financial Services",
  healthcare: "Hospitals & Clinics"
};
// A hospital campus maps its wards, theatres and entrances as separate
// `amenity=hospital` polygons. Without a number none of them is a claimable
// shop, so the phone-optional pass skips the category entirely while the
// phone-bearing pass still imports real clinics.
const PHONE_OPTIONAL_BLOCKED_CATEGORIES = new Set(["Hospitals & Clinics"]);

// Priority order matters: earlier areas win when an OSM element falls inside
// overlapping bounding boxes.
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
  // Anambra's two commercial capitals carry most of the handwork economy, so
  // they query every commercial OSM key (`shop`, `amenity`, `craft`, `office`,
  // `healthcare`, `tourism`) instead of the shared short allowlists, and their
  // bounding boxes cover the market districts buyers actually search for.
  {
    area: "Onitsha",
    state: "Anambra",
    broad: true,
    bbox: [6.06, 6.72, 6.20, 6.86],
    districts: [
      // Ordered narrowest first: the first box that contains the coordinate
      // wins, so the two big market districts beat the broad north/south boxes.
      { name: "Main Market", bbox: [6.1330, 6.7780, 6.1430, 6.7920] },
      { name: "Bridge Head", bbox: [6.1280, 6.7700, 6.1360, 6.7850] },
      { name: "Ochanja", bbox: [6.1400, 6.7940, 6.1500, 6.8060] },
      { name: "Woliwo", bbox: [6.1450, 6.8000, 6.1600, 6.8150] },
      { name: "Fegge", bbox: [6.1380, 6.8060, 6.1520, 6.8240] },
      { name: "Onitsha North", bbox: [6.1600, 6.7600, 6.2000, 6.8300] },
      { name: "Onitsha South", bbox: [6.1000, 6.7400, 6.1330, 6.8100] }
    ]
  },
  {
    area: "Nnewi",
    state: "Anambra",
    broad: true,
    bbox: [5.92, 6.82, 6.08, 7.01],
    districts: [
      // Nnewi's four quarters plus its two biggest market streets.
      { name: "Nkwo Nnewi", bbox: [5.9990, 6.9060, 6.0170, 6.9240] },
      { name: "Otolo", bbox: [5.9850, 6.8850, 6.0400, 6.9450] },
      { name: "Uruagu", bbox: [5.9600, 6.8800, 6.0100, 6.9300] },
      { name: "Umudim", bbox: [5.9900, 6.9200, 6.0400, 6.9750] },
      { name: "Nnewi-Ichi", bbox: [6.0000, 6.9300, 6.0600, 7.0000] }
    ]
  },
  { area: "Awka", state: "Anambra", bbox: [6.17, 7.03, 6.26, 7.12] },
  { area: "Aba", state: "Abia", bbox: [5.05, 7.29, 5.16, 7.41] },
  { area: "Umuahia", state: "Abia", bbox: [5.49, 7.44, 5.57, 7.54] },
  { area: "Abakaliki", state: "Ebonyi", bbox: [6.27, 8.06, 6.37, 8.17] },
  { area: "Benin City", state: "Edo", bbox: [6.27, 5.54, 6.41, 5.71] },
  { area: "Enugu", state: "Enugu", bbox: [6.39, 7.43, 6.51, 7.58] },
  { area: "Nsukka", state: "Enugu", bbox: [6.82, 7.36, 6.90, 7.45] },
  { area: "Owerri", state: "Imo", bbox: [5.42, 6.96, 5.55, 7.10] },
  { area: "Warri", state: "Delta", bbox: [5.48, 5.68, 5.60, 5.82] },
  { area: "Asaba", state: "Delta", bbox: [6.15, 6.65, 6.24, 6.75] },
  { area: "Abeokuta", state: "Ogun", bbox: [7.09, 3.28, 7.22, 3.41] },
  { area: "Ijebu-Ode", state: "Ogun", bbox: [6.78, 3.87, 6.86, 3.98] },
  { area: "Akure", state: "Ondo", bbox: [7.20, 5.13, 7.30, 5.25] },
  { area: "Osogbo", state: "Osun", bbox: [7.72, 4.50, 7.82, 4.62] },
  { area: "Ado-Ekiti", state: "Ekiti", bbox: [7.57, 5.16, 7.67, 5.28] },
  { area: "Uyo", state: "Akwa Ibom", bbox: [4.99, 7.87, 5.10, 8.01] },
  { area: "Calabar", state: "Cross River", bbox: [4.91, 8.27, 5.01, 8.39] },
  { area: "Yenagoa", state: "Bayelsa", bbox: [4.88, 6.21, 4.98, 6.33] },
  { area: "Kaduna", state: "Kaduna", bbox: [10.44, 7.36, 10.59, 7.52] },
  { area: "Jos", state: "Plateau", bbox: [9.84, 8.80, 9.98, 8.96] },
  { area: "Ilorin", state: "Kwara", bbox: [8.45, 4.49, 8.55, 4.62] },
  { area: "Makurdi", state: "Benue", bbox: [7.68, 8.48, 7.78, 8.60] },
  { area: "Lokoja", state: "Kogi", bbox: [7.75, 6.68, 7.85, 6.80] },
  { area: "Minna", state: "Niger", bbox: [9.56, 6.49, 9.66, 6.62] }
];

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
  "car_repair", "clothes", "tailor", "fabric", "shoes",
  "car_parts", "car_accessories", "tyres",
  "hardware", "paint", "electrical", "lighting",
  "beauty", "hairdresser", "laundry", "dry_cleaning",
  "bakery", "butcher", "beverages", "produce"
];
const AMENITY_TAGS = [
  "pharmacy", "car_repair", "restaurant", "fast_food", "cafe",
  "bank", "hospital", "clinic", "doctors", "dentist", "marketplace"
];
const TOURISM_TAGS = ["hotel", "guest_house", "hostel"];
const CRAFT_TAGS = ["electronics_repair", "carpenter", "car_repair", "tailor"];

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
  "amenity:bar": "Restaurants & Food",
  "amenity:pub": "Restaurants & Food",
  "amenity:nightclub": "Restaurants & Food",
  "amenity:food_court": "Restaurants & Food",
  "amenity:ice_cream": "Restaurants & Food",
  "amenity:biergarten": "Restaurants & Food",
  "craft:electronics_repair": "Phone & Laptop Repairs",
  "craft:carpenter": "Carpentry & Furniture Making",
  "craft:car_repair": "Auto Mechanic & Rewire",
  "craft:tailor": "Fashion Designer & Tailor",
  "shop:car_parts": "Auto Spare Parts & Accessories",
  "shop:car_accessories": "Auto Spare Parts & Accessories",
  "shop:tyres": "Vulcanizer & Tire Alignment",
  "shop:hardware": "Building Materials & Plumbing",
  "shop:paint": "Building Materials & Plumbing",
  "shop:electrical": "Electricals & Solar Installation",
  "shop:lighting": "Electricals & Solar Installation",
  "shop:beauty": "Hair Salon & Barbing",
  "shop:hairdresser": "Hair Salon & Barbing",
  "shop:laundry": "Laundry & Dry Cleaning",
  "shop:dry_cleaning": "Laundry & Dry Cleaning",
  "shop:bakery": "Restaurants & Food",
  "shop:butcher": "Restaurants & Food",
  "shop:beverages": "Supermarket & Provisions",
  "shop:produce": "Supermarket & Provisions",
  "amenity:bank": "Banks & Financial Services",
  "amenity:atm": "Banks & Financial Services",
  "amenity:bureau_de_change": "Banks & Financial Services",
  "amenity:hospital": "Hospitals & Clinics",
  "amenity:clinic": "Hospitals & Clinics",
  "amenity:doctors": "Hospitals & Clinics",
  "amenity:dentist": "Hospitals & Clinics",
  "amenity:marketplace": "Markets & Trading",
  "amenity:fuel": "Auto Spare Parts & Accessories",
  "amenity:car_wash": "Car Wash & Detailing",
  "amenity:car_rental": "Logistics, Dispatch & Haulage",
  "amenity:driving_school": "Markets & Trading",
  "amenity:money_transfer": "POS & Mobile Money Agent",
  "amenity:pharmacy": "Pharmacy & Patent Medicine",
  "healthcare:pharmacy": "Pharmacy & Patent Medicine",
  "healthcare:doctor": "Hospitals & Clinics",
  "healthcare:clinic": "Hospitals & Clinics",
  "healthcare:hospital": "Hospitals & Clinics",
  "healthcare:dentist": "Hospitals & Clinics",
  "healthcare:optometrist": "Hospitals & Clinics",
  "healthcare:laboratory": "Hospitals & Clinics",
  "healthcare:physiotherapist": "Hospitals & Clinics",
  "office:estate_agent": "Real Estate & Property Agent",
  "office:insurance": "Banks & Financial Services",
  "office:financial": "Banks & Financial Services",
  "office:accountant": "Banks & Financial Services",
  "office:tax_advisor": "Banks & Financial Services",
  "office:it": "Graphic Design & Web Development",
  "office:telecommunication": "Electronics & Gadgets",
  "office:travel_agent": "Logistics, Dispatch & Haulage",
  "office:advertising_agency": "Printing Press & Branding",
  "office:employment_agency": "Markets & Trading",
  "office:lawyer": "Markets & Trading",
  "office:government": "",
  "office:administrative": "",
  "office:diplomatic": "",
  "office:ngo": "",
  "office:association": "",
  "office:political_party": "",
  "office:educational_institution": "",
  "office:research": "",
  "craft:plumber": "Building Materials & Plumbing",
  "craft:electrician": "Electricals & Solar Installation",
  "craft:hvac": "AC & Refrigerator Technician",
  "craft:metal_construction": "Welding & Metal Fabrication",
  "craft:welder": "Welding & Metal Fabrication",
  "craft:painter": "Building Materials & Plumbing",
  "craft:shoemaker": "Shoe Making & Leather Works",
  "craft:tiler": "Tiles & Marble Installation",
  "craft:glaziery": "Aluminum & Glass Works",
  "craft:sign_maker": "Printing Press & Branding",
  "craft:photographer": "Photography & Videography",
  "craft:printer": "Printing Press & Branding",
  "craft:electronics_repair": "Phone & Laptop Repairs",
  "craft:carpenter": "Carpentry & Furniture Making",
  "craft:car_repair": "Auto Mechanic & Rewire",
  "craft:tailor": "Fashion Designer & Tailor",
  "tourism:hotel": "Hotels & Guest Houses",
  "tourism:guest_house": "Hotels & Guest Houses",
  "tourism:hostel": "Hotels & Guest Houses",
  "tourism:motel": "Hotels & Guest Houses",
  "tourism:apartment": "Hotels & Guest Houses",
  "tourism:chalet": "Hotels & Guest Houses"
};

function splitAreaList(value) {
  return String(value || "")
    .split(",")
    .map(name => name.trim().toLowerCase())
    .filter(Boolean);
}

function parseArgs(argv) {
  const options = {
    maxPerArea: Number(process.env.OSM_MAX_PER_AREA || 80),
    delayMs: Number(process.env.OSM_DELAY_MS || 4000),
    maxRetries: Number(process.env.OSM_MAX_RETRIES || 4),
    timeoutMs: Number(process.env.OSM_TIMEOUT_MS || 180000),
    dryRun: false,
    areas: [],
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
    else if (arg === "--endpoint") options.endpoint = next();
    else if (arg.startsWith("--endpoint=")) options.endpoint = arg.slice(11);
    else if (arg === "--areas") options.areas = splitAreaList(next());
    else if (arg.startsWith("--areas=")) options.areas = splitAreaList(arg.slice(8));
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/import-nigeria-businesses.js [options]

  --max-per-area <n>  Maximum new/enriched listings per area (default: 80)
  --delay-ms <n>      Delay between Overpass requests (default: 4000)
  --max-retries <n>   Overpass retry attempts (default: 4)
  --areas <a,b,...>   Only run the named hubs, e.g. --areas=Nnewi,Awka
  --endpoint <url>    Force one Overpass endpoint
  --dry-run           Query and report without writing Supabase`);
      process.exit(0);
    }
  }
  if (!Number.isFinite(options.maxPerArea) || options.maxPerArea <= 0) options.maxPerArea = 80;
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) options.delayMs = 4000;
  if (!Number.isFinite(options.maxRetries) || options.maxRetries < 0) options.maxRetries = 4;
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) options.timeoutMs = 180000;
  options.areas = options.areas.filter(name => AREAS.some(area => area.area.toLowerCase() === name));
  return options;
}

// A listing is importable when it has a name, a category, coordinates and any
// standard Nigerian number. WhatsApp is a bonus, not a gate: `hasWhatsApp`
// tells the cards whether to show "Chat on WhatsApp" or "Call Business".
function whatsappFields(phone) {
  const supportsWhatsApp = numberSupportsWhatsApp(phone);
  return {
    hasWhatsApp: supportsWhatsApp,
    whatsapp: supportsWhatsApp ? phone : "",
    whatsappNumber: supportsWhatsApp ? phone : ""
  };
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
  for (const key of COMMERCIAL_TAG_KEYS) {
    const value = String(tags[key] || "").trim().toLowerCase();
    if (!value || NON_COMMERCIAL_VALUES.has(value)) continue;
    const category = CATEGORY_BY_TAG[`${key}:${value}`];
    // An explicit empty string marks a value we know is not a listing, so the
    // key fallback below cannot turn a government office into a bank.
    if (category === "") continue;
    if (category) return category;
    // A broad hub keeps `shop=second_hand` or `office=lawyer` instead of
    // dropping it, because the buyer still needs the shop's number.
    if (DEFAULT_CATEGORY_BY_KEY[key]) return DEFAULT_CATEGORY_BY_KEY[key];
  }
  return "";
}

// The market district inside a hub (Otolo, Fegge, Main Market…). Mappers rarely
// tag it, so the coordinate wins and the tag is only a fallback.
function neighbourhoodForCoords(area, lat, lon, tags = {}) {
  const tagged = pickTag(tags, "addr:suburb", "addr:neighbourhood", "addr:quarter", "is_in:suburb");
  if (tagged && tagged.length <= 60) return tagged;
  for (const district of area.districts || []) {
    const [south, west, north, east] = district.bbox;
    if (lat >= south && lat <= north && lon >= west && lon <= east) return district.name;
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

// A broad market hub also takes the POIs that have no number on OSM yet, so an
// empty-looking city can still be filled shop by shop and claimed for free. The
// card falls back to "View on Map / Claim Shop" and the row never enters the
// WhatsApp outreach queue. Narrow hubs stay phone-only.
function allowsMissingPhone(area, options = {}) {
  if (typeof options.phoneOptional === "boolean") return options.phoneOptional;
  return Boolean(area && area.broad);
}

function buildQuery(area) {
  const [south, west, north, east] = area.bbox;
  const bbox = `(${south},${west},${north},${east})`;
  const lines = [];
  // A broad hub asks for the key itself: `nwr["shop"]["phone"]`. Overpass then
  // returns `shop=second_hand`, `shop=paint`… which the allowlists miss.
  const keys = area.broad ? COMMERCIAL_TAG_KEYS : ["shop", "amenity", "craft", "tourism"];
  const valueFilter = {
    shop: SHOP_TAGS.length ? `~"^(${SHOP_TAGS.join("|")})$"` : "",
    amenity: AMENITY_TAGS.length ? `~"^(${AMENITY_TAGS.join("|")})$"` : "",
    craft: CRAFT_TAGS.length ? `~"^(${CRAFT_TAGS.join("|")})$"` : "",
    tourism: TOURISM_TAGS.length ? `~"^(${TOURISM_TAGS.join("|")})$"` : ""
  };
  for (const phoneTag of PHONE_TAGS) {
    for (const key of keys) {
      const filter = area.broad ? "" : valueFilter[key] || "";
      lines.push(`  nwr["${key}"${filter}]["${phoneTag}"]${bbox};`);
    }
  }
  // The unphoned pass re-reads the same elements the phone pass already matched;
  // Overpass dedupes the union, so a shop is never counted twice.
  if (allowsMissingPhone(area)) {
    for (const key of keys) lines.push(`  nwr["${key}"]${bbox};`);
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

function buildCandidate(element, area, options = {}) {
  const tags = element.tags || {};
  const name = pickTag(tags, "name", "operator", "brand").replace(/\s+/g, " ").trim();
  if (!name || name.length < 2 || name.length > 120) return null;
  const category = categoryForTags(tags);
  if (!category) return null;

  const rawPhone = pickTag(tags, ...PHONE_TAGS);
  const phone = sanitizeNigerianNumber(rawPhone);
  if (!phone && !allowsMissingPhone(area, options)) return null;
  if (!phone && PHONE_OPTIONAL_BLOCKED_CATEGORIES.has(category)) return null;

  const { lat, lon } = coordinatesFor(element);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const street = [pickTag(tags, "addr:housenumber"), pickTag(tags, "addr:street")].filter(Boolean).join(" ");
  const district = neighbourhoodForCoords(area, lat, lon, tags);
  const address = pickTag(tags, "addr:full")
    || [street, district, pickTag(tags, "addr:suburb"), area.area, `${area.state} State`].filter(Boolean).join(", ");
  const osmType = element.type === "way" ? "way" : element.type === "relation" ? "relation" : "node";
  const osmId = String(element.id || "");
  if (!osmId) return null;

  const city = area.area;
  return {
    name,
    category,
    source: "osm",
    sourceKey: `${osmType}/${osmId}`,
    docId: `osm-${osmType}-${osmId}`,
    state: area.state,
    city,
    hub: city,
    area: city,
    neighbourhood: district,
    address: address.slice(0, 200),
    phone,
    ...whatsappFields(phone),
    phoneStatus: phone ? "verified" : "missing",
    phoneSource: phone ? "osm" : "none",
    hours: pickTag(tags, "opening_hours").slice(0, 80),
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${
      encodeURIComponent([name, address, city, area.state, "Nigeria"].filter(Boolean).join(", "))
    }`,
    osmType,
    osmId,
    osmKey: `${osmType}/${osmId}`,
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    country: "Nigeria",
    description: buildListingDescription({
      name,
      category,
      city,
      state: area.state,
      country: "Nigeria",
      address,
      phone
    })
  };
}

// Two OSM elements can describe the same shop (a node inside a building way,
// or a re-mapped POI with a new id). Rounding to ~100 m pairs the duplicate
// with the original listing without merging neighbours on a busy street.
function coordinateKey(name, lat, lon) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return "";
  return `${normalizeKey(name)}|${Number(lat).toFixed(3)}|${Number(lon).toFixed(3)}`;
}

function existingPhone(data) {
  return sanitizeNigerianNumber(data.whatsapp || data.whatsappNumber || data.phone || "");
}

function buildIndex(snapshot) {
  const index = {
    byId: new Map(),
    byOsmKey: new Map(),
    byNameCity: new Map(),
    byNameCoord: new Map(),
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
    const coordKey = coordinateKey(data.name, data.lat, data.lon);
    if (coordKey) index.byNameCoord.set(coordKey, { id: doc.id, data });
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

// Identity first, then the map point, then the loose name/city pair: two
// "Access Bank" branches in one city are different shops, while the same shop
// re-mapped as a node and a way lands on the same rounded coordinate.
function findExisting(candidate, index) {
  const matches = [
    index.byId.get(candidate.docId),
    index.byOsmKey.get(candidate.sourceKey || candidate.osmKey),
    index.byNameCoord.get(coordinateKey(candidate.name, candidate.lat, candidate.lon)),
    index.byNameCity.get(`${normalizeKey(candidate.name)}|${normalizeKey(candidate.city)}`)
  ].filter(Boolean);
  if (matches.length) return matches[0];
  const byName = index.byName.get(normalizeKey(candidate.name)) || [];
  return byName.length === 1 ? byName[0] : null;
}

// Rewrites legacy rows in place: 0803... becomes 234803..., a landline drops
// out of `whatsapp`, and every row carries the `hasWhatsApp` flag the cards
// read. Batched through upsert so a first run over ~1,500 rows is a handful of
// requests instead of one PATCH per row.
async function normalizeExistingPhones(store, index, options) {
  const rows = [];
  let changes = 0;
  for (const { id, data } of index.byId.values()) {
    if (data.claimed === true || data.ownerUid) continue;
    const rawPhone = String(data.phone || "").trim();
    const rawWhatsapp = String(data.whatsapp || "").trim();
    const cleanPhone = rawPhone ? sanitizeNigerianNumber(rawPhone) : "";
    const cleanWhatsapp = rawWhatsapp ? sanitizeNigerianNumber(rawWhatsapp) : "";
    const nextPhone = cleanPhone || cleanWhatsapp;
    const nextWhatsapp = numberSupportsWhatsApp(cleanWhatsapp)
      ? cleanWhatsapp
      : numberSupportsWhatsApp(nextPhone) ? nextPhone : "";
    if (!nextPhone) continue;
    const updates = {};
    if (nextPhone !== rawPhone) updates.phone = nextPhone;
    if (nextWhatsapp !== rawWhatsapp) updates.whatsapp = nextWhatsapp;
    if (data.hasWhatsApp !== Boolean(nextWhatsapp)) updates.hasWhatsApp = Boolean(nextWhatsapp);
    if (nextWhatsapp && data.whatsappNumber !== nextWhatsapp) updates.whatsappNumber = nextWhatsapp;
    if (!Object.keys(updates).length) continue;
    Object.assign(data, updates);
    changes += 1;
    if (!options.dryRun) {
      rows.push({
        id,
        data: { ...data, phone_normalized_at: new Date().toISOString(), updatedAt: new Date().toISOString() }
      });
    }
  }
  if (rows.length && !options.dryRun) await store.upsert("businesses", rows);
  return changes;
}

function googlePlacesApiKey() {
  return String(process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || "").trim();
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

async function searchGooglePlaces(textQuery, options, apiKey) {
  const payload = await fetchGoogleJson(GOOGLE_PLACES_TEXT_SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK
    },
    body: JSON.stringify({ textQuery, maxResultCount: 20, languageCode: "en", regionCode: "NG" })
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
  const phone = sanitizeNigerianNumber(
    merged.nationalPhoneNumber || merged.internationalPhoneNumber || ""
  );
  if (!phone) return null;
  const latitude = Number(merged.location?.latitude);
  const longitude = Number(merged.location?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const placeId = String(merged.id || "").trim();
  if (!placeId) return null;
  const address = String(merged.formattedAddress || `${area.area}, ${area.state} State, Nigeria`).slice(0, 200);
  const docSuffix = placeId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 180);
  return {
    name,
    category: querySpec.category,
    source: "google",
    sourceKey: `google/${placeId}`,
    docId: `google-${docSuffix}`,
    state: area.state,
    city: area.area,
    hub: area.area,
    area: area.area,
    address,
    phone,
    ...whatsappFields(phone),
    phoneSource: "google_places",
    hours: "",
    mapUrl: merged.googleMapsUri
      || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, address, "Nigeria"].filter(Boolean).join(", "))}`,
    osmType: "google",
    osmId: placeId,
    lat: Number(latitude.toFixed(6)),
    lon: Number(longitude.toFixed(6)),
    country: "Nigeria",
    description: buildListingDescription({
      name,
      category: querySpec.category,
      city: area.area,
      state: area.state,
      country: "Nigeria",
      address,
      phone
    })
  };
}

async function persistCandidate(candidate, area, options, index, store) {
  const existing = findExisting(candidate, index);
  if (existing) {
    const hasPhone = existingPhone(existing.data);
    // Nothing to enrich when the row already has a number, is owned, or the new
    // candidate brings no number either.
    if (hasPhone || existing.data.claimed === true || existing.data.ownerUid || !candidate.phone) {
      return { duplicates: 1 };
    }
    const verifiedAt = new Date().toISOString();
    const update = {
      phone: candidate.phone,
      whatsapp: candidate.whatsapp,
      hasWhatsApp: candidate.hasWhatsApp,
      whatsappNumber: candidate.whatsappNumber,
      phone_source: candidate.phoneSource || candidate.source || "osm",
      phone_updated_at: verifiedAt,
      last_enriched_at: verifiedAt,
      updatedAt: verifiedAt
    };
    if (candidate.source === "google") {
      update.is_google_verified = true;
    } else if (existing.data.is_google_verified !== true) {
      update.is_google_verified = false;
    }
    if (options.dryRun) return { enriched: 1 };
    try {
      await store.patch("businesses", existing.id, { ...existing.data, ...update });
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
    is_claimed: false,
    is_verified: false,
    is_featured: false,
    top_verified: false,
    isTopVerified: false,
    verified: false,
    verifiedTier: "listed",
    verification_level: "standard",
    verificationLevel: "standard",
    is_google_verified: candidate.source === "google",
    trust_status: "probation",
    outreachStatus: "uncontacted",
    published: true,
    ratingAverage: 0,
    reviewCount: 0,
    lead_clicks: 0,
    profile_views: 0,
    whatsapp_clicks: 0,
    call_clicks: 0,
    buyer_inquiries: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (options.dryRun) return { created: 1 };
  try {
    await store.insert("businesses", { id: docId, data: record });
    index.byId.set(docId, { id: docId, data: record });
    if (sourceKey) index.byOsmKey.set(sourceKey, { id: docId, data: record });
    index.byNameCity.set(`${normalizeKey(candidate.name)}|${normalizeKey(candidate.city)}`, { id: docId, data: record });
    const createdCoordKey = coordinateKey(candidate.name, candidate.lat, candidate.lon);
    if (createdCoordKey) index.byNameCoord.set(createdCoordKey, { id: docId, data: record });
    if (!index.byName.has(normalizeKey(candidate.name))) index.byName.set(normalizeKey(candidate.name), []);
    index.byName.get(normalizeKey(candidate.name)).push({ id: docId, data: record });
    return { created: 1 };
  } catch (error) {
    if (error && (/ALREADY_EXISTS|duplicate key|409/.test(String(error.message)))) {
      return { duplicates: 1 };
    }
    console.error(`  ! ${area.area}: create failed for ${candidate.name} (${error.message})`);
    return { skipped: 1 };
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const targets = options.areas.length
    ? AREAS.filter(area => options.areas.includes(area.area.toLowerCase()))
    : AREAS;
  if (!targets.length) {
    throw new Error(`No hub matched --areas. Known hubs: ${AREAS.map(area => area.area).join(", ")}`);
  }
  console.log(`SwiftFind OSM importer — ${targets.length} priority areas, max ${options.maxPerArea} per area${options.dryRun ? " (dry run)" : ""}`);

  let store = null;
  let index = buildIndex({ forEach() {} });
  if (!options.dryRun) {
    store = createStore({
      url: process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co",
      key: process.env.SUPABASE_SERVICE_ROLE_KEY || ""
    });
    const rows = await store.getAll("businesses");
    index = buildIndex({
      forEach(callback) {
        rows.forEach(row => callback({ id: row.id, data: () => row.data || {} }));
      }
    });
    console.log(`Loaded ${index.byId.size} existing businesses for enrichment and deduplication.`);
  }

  const normalizedExisting = await normalizeExistingPhones(store, index, options);
  if (normalizedExisting) console.log(`Normalized ${normalizedExisting} legacy phone fields to 234… mobile format.`);

  const seenOsm = new Set();
  const seenCoords = new Set();
  const summary = [];
  let totalFetched = 0;
  let totalCandidates = 0;
  let totalCreated = 0;
  let totalEnriched = 0;
  let totalSkipped = 0;
  let totalDuplicates = 0;

  for (let i = 0; i < targets.length; i += 1) {
    const area = targets[i];
    const query = buildQuery(area);
    let elements = [];
    try {
      elements = await fetchOverpass(query, area, options);
    } catch (error) {
      console.error(`x ${area.area}: Overpass failed after retries (${error.message})`);
      summary.push({ area: area.area, state: area.state, fetched: 0, candidates: 0, created: 0, enriched: 0, skipped: 0, failed: true });
      if (i < targets.length - 1) await sleep(options.delayMs);
      continue;
    }

    let candidates = 0;
    let created = 0;
    let enriched = 0;
    let skipped = 0;
    let duplicates = 0;

    let withoutPhone = 0;
    for (const element of elements) {
      const candidate = buildCandidate(element, area, options);
      if (!candidate) {
        skipped += 1;
        continue;
      }
      candidates += 1;
      if (!candidate.phone) withoutPhone += 1;
      const coordKey = coordinateKey(candidate.name, candidate.lat, candidate.lon);
      if (seenOsm.has(candidate.osmKey) || (coordKey && seenCoords.has(coordKey))) {
        duplicates += 1;
        continue;
      }
      seenOsm.add(candidate.osmKey);
      if (coordKey) seenCoords.add(coordKey);
      if (created + enriched >= options.maxPerArea) {
        skipped += 1;
        continue;
      }

      const result = await persistCandidate(candidate, area, options, index, store);
      created += result.created || 0;
      enriched += result.enriched || 0;
      skipped += result.skipped || 0;
      duplicates += result.duplicates || 0;
    }

    console.log(`${area.area}: fetched ${elements.length}, candidates ${candidates} (${candidates - withoutPhone} with phone, ${withoutPhone} map-only), created ${created}, enriched ${enriched}, duplicate ${duplicates}, filtered ${skipped}`);
    totalFetched += elements.length;
    totalCandidates += candidates;
    totalCreated += created;
    totalEnriched += enriched;
    totalSkipped += skipped;
    totalDuplicates += duplicates;
    summary.push({ area: area.area, state: area.state, fetched: elements.length, candidates, created, enriched, skipped: skipped + duplicates, failed: false });
    if (i < targets.length - 1 && options.delayMs > 0) await sleep(options.delayMs);
  }

  let totalGoogleFetched = 0;
  let totalGoogleCandidates = 0;
  let totalGoogleCreated = 0;
  let totalGoogleEnriched = 0;
  let totalGoogleSkipped = 0;
  let totalGoogleDuplicates = 0;
  const googleApiKey = googlePlacesApiKey();
  if (googleApiKey) {
    console.log(`Google Places enabled — querying ${AREAS.length} areas × ${GOOGLE_PLACE_QUERIES.length} categories.`);
    const seenGoogle = new Set();
    let googleBlocked = false;
    for (const area of AREAS) {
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
          places = await searchGooglePlaces(textQuery, options, googleApiKey);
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
          const result = await persistCandidate(candidate, area, options, index, store);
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
      console.log(`${area.area} Google: fetched ${fetched}, valid phone ${candidates}, created ${created}, enriched ${enriched}, duplicate ${duplicates}, filtered ${skipped}`);
    }
    totalCreated += totalGoogleCreated;
    totalEnriched += totalGoogleEnriched;
    totalSkipped += totalGoogleSkipped;
    totalDuplicates += totalGoogleDuplicates;
  } else {
    console.log("Google Places skipped — set GOOGLE_PLACES_API_KEY to enable it.");
  }

  console.log(`\nDone. OSM: fetched ${totalFetched}, valid phone ${totalCandidates}; Google Places: fetched ${totalGoogleFetched}, valid phone ${totalGoogleCandidates}. Created ${totalCreated}, enriched ${totalEnriched}, normalized ${normalizedExisting}, skipped ${totalSkipped + totalDuplicates}.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = summary.map(row => `| ${row.area} | ${row.fetched} | ${row.candidates} | ${row.created} | ${row.enriched} | ${row.failed ? "failed" : "ok"} |`).join("\n");
    require("node:fs").appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### SwiftFind directory import\n\n| Area | Fetched | Valid phone | Created | Enriched | Status |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n\n**Created: ${totalCreated} · Enriched: ${totalEnriched} · Normalized existing: ${normalizedExisting} · Google results: ${totalGoogleFetched}**\n`
    );
  }
  // A hub that Overpass cannot answer after every retry is a warning, not a
  // failed run: with 40+ hubs one bad mirror would otherwise turn the nightly
  // import red and hide the areas that did land. Only an all-hub outage fails.
  const failedAreas = summary.filter(row => row.failed);
  if (failedAreas.length) {
    console.warn(`\n! ${failedAreas.length}/${summary.length} hub${failedAreas.length === 1 ? "" : "s"} unreachable: ${failedAreas.map(row => row.area).join(", ")}`);
    if (failedAreas.length >= targets.length) process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error("Importer crashed:", error);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  parseArgs,
  buildQuery,
  CATEGORY_BY_TAG,
  SHOP_TAGS,
  AMENITY_TAGS,
  TOURISM_TAGS,
  CRAFT_TAGS,
  COMMERCIAL_TAG_KEYS,
  DEFAULT_CATEGORY_BY_KEY,
  NON_COMMERCIAL_VALUES,
  PHONE_TAGS,
  PHONE_OPTIONAL_BLOCKED_CATEGORIES,
  sanitizeNigerianPhone,
  sanitizeNigerianNumber,
  isValidNigerianMobile,
  isValidNigerianNumber,
  numberSupportsWhatsApp,
  whatsappFields,
  normalizeKey,
  coordinateKey,
  categoryForTags,
  neighbourhoodForCoords,
  buildCandidate,
  buildGoogleCandidate,
  buildIndex,
  normalizeExistingPhones,
  AREAS,
  GOOGLE_PLACE_QUERIES
};

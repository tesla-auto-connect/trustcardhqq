#!/usr/bin/env node
// Zero-cost nationwide business importer.
// Pulls commercial shops from the free OpenStreetMap Overpass API and writes new
// unclaimed listings into Firestore. One state per request, with backoff and
// endpoint rotation so Overpass never rate-limits the nightly run.

import { createRequire } from "node:module";
import {
  NIGERIA_STATES,
  findState,
  nearestCity,
  normalizeCity,
  googleMapsSearchUrl,
  slugify
} from "./nigeria_geo.mjs";

const require = createRequire(import.meta.url);
const { buildListingDescription } = require("./listing_copy.cjs");

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];

// OSM tag values that map onto the directory's public categories.
const CATEGORY_BY_TAG = {
  "shop:mobile_phone": "Phone & Laptop Repairs",
  "shop:computer": "Phone & Laptop Repairs",
  "shop:electronics": "Phone & Laptop Repairs",
  "shop:appliance": "Electricals & Solar Installation",
  "shop:electrical": "Electricals & Solar Installation",
  "shop:lighting": "Electricals & Solar Installation",
  "shop:hifi": "Electricals & Solar Installation",
  "shop:car_parts": "Auto Spare Parts & Accessories",
  "shop:tyres": "Vulcanizer & Tire Alignment",
  "shop:car_repair": "Auto Mechanic & Rewire",
  "shop:motorcycle_repair": "Auto Mechanic & Rewire",
  "shop:car_wash": "Car Wash & Detailing",
  "shop:hardware": "Building Materials & Plumbing",
  "shop:doityourself": "Building Materials & Plumbing",
  "shop:paint": "Building Materials & Plumbing",
  "shop:trade": "Building Materials & Plumbing",
  "shop:aluminium": "Aluminum & Glass Works",
  "shop:tiles": "Tiles & Marble Installation",
  "shop:furniture": "Carpentry & Furniture Making",
  "shop:interior_decoration": "POP & Interior Decoration",
  "shop:supermarket": "Supermarket & Provisions",
  "shop:convenience": "Supermarket & Provisions",
  "shop:general": "Supermarket & Provisions",
  "shop:kiosk": "Supermarket & Provisions",
  "shop:grocery": "Supermarket & Provisions",
  "shop:pharmacy": "Pharmacy & Patent Medicine",
  "shop:chemist": "Pharmacy & Patent Medicine",
  "shop:medical_supply": "Pharmacy & Patent Medicine",
  "shop:clothes": "Fashion Designer & Tailor",
  "shop:tailor": "Fashion Designer & Tailor",
  "shop:fabric": "Fashion Designer & Tailor",
  "shop:shoes": "Shoe Making & Leather Works",
  "shop:bag": "Shoe Making & Leather Works",
  "shop:leather": "Shoe Making & Leather Works",
  "shop:hairdresser": "Hair Salon & Barbing",
  "shop:beauty": "Hair Salon & Barbing",
  "shop:laundry": "Laundry & Dry Cleaning",
  "shop:dry_cleaning": "Laundry & Dry Cleaning",
  "shop:printing": "Printing Press & Branding",
  "shop:copyshop": "Printing Press & Branding",
  "shop:stationery": "Printing Press & Branding",
  "shop:photo": "Photography & Videography",
  "shop:estate_agent": "Real Estate & Property Agent",
  "shop:agrarian": "Agro-Allied & Poultry",
  "shop:florist": "Agro-Allied & Poultry",
  "shop:security": "Security & CCTV Installation",
  "shop:money_lender": "POS & Mobile Money Agent",
  "shop:money_transfer": "POS & Mobile Money Agent",
  "shop:catering": "Catering & Event Planning",
  "shop:courier": "Logistics, Dispatch & Haulage",
  "shop:logistics": "Logistics, Dispatch & Haulage",
  "shop:solar": "Solar & Inverter Sales",
  "amenity:pharmacy": "Pharmacy & Patent Medicine",
  "amenity:car_repair": "Auto Mechanic & Rewire",
  "amenity:mobile_money_agent": "POS & Mobile Money Agent",
  "amenity:bureau_de_change": "POS & Mobile Money Agent",
  "craft:electronics_repair": "Phone & Laptop Repairs",
  "craft:car_repair": "Auto Mechanic & Rewire",
  "craft:electrician": "Electricals & Solar Installation",
  "craft:plumber": "Building Materials & Plumbing",
  "craft:hvac": "AC & Refrigerator Technician",
  "craft:generator": "Generator Repair & Servicing",
  "craft:metal_construction": "Welding & Metal Fabrication",
  "craft:carpenter": "Carpentry & Furniture Making",
  "craft:printer": "Printing Press & Branding",
  "craft:photographer": "Photography & Videography",
  "craft:tailor": "Fashion Designer & Tailor",
  "craft:shoemaker": "Shoe Making & Leather Works",
  "craft:key_cutter": "Welding & Metal Fabrication",
  "craft:window_construction": "Aluminum & Glass Works"
};

const OVERPASS_SELECTORS = [
  '["shop"]',
  '["craft"]',
  '["amenity"~"^(pharmacy|car_repair|mobile_money_agent|bureau_de_change)$"]'
];

function parseArgs(argv) {
  const options = {
    state: "all",
    maxPerState: Number(process.env.OSM_MAX_PER_STATE || 200),
    delayMs: Number(process.env.OSM_DELAY_MS || 8000),
    maxRetries: Number(process.env.OSM_MAX_RETRIES || 4),
    dryRun: false,
    endpoint: process.env.OVERPASS_ENDPOINT || ""
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--state") options.state = next();
    else if (arg.startsWith("--state=")) options.state = arg.slice(8);
    else if (arg === "--max-per-state") options.maxPerState = Number(next());
    else if (arg.startsWith("--max-per-state=")) options.maxPerState = Number(arg.slice(16));
    else if (arg === "--delay-ms") options.delayMs = Number(next());
    else if (arg.startsWith("--delay-ms=")) options.delayMs = Number(arg.slice(11));
    else if (arg === "--max-retries") options.maxRetries = Number(next());
    else if (arg === "--endpoint") options.endpoint = next();
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/auto_import_osm_shops.mjs [options]

  --state <name|all|csv>   Import one state, a comma separated list, or all (default: all)
  --max-per-state <n>      Max listings written per state (default: 150)
  --delay-ms <n>           Delay between Overpass requests (default: 8000)
  --max-retries <n>        Retry attempts per state (default: 4)
  --endpoint <url>         Force a single Overpass endpoint
  --dry-run                Query Overpass and print results without writing to Firestore`);
      process.exit(0);
    }
  }
  if (!Number.isFinite(options.maxPerState) || options.maxPerState <= 0) options.maxPerState = 200;
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) options.delayMs = 8000;
  if (!Number.isFinite(options.maxRetries) || options.maxRetries < 0) options.maxRetries = 4;
  return options;
}

function resolveStates(selection) {
  const raw = String(selection || "all").trim();
  if (!raw || raw.toLowerCase() === "all") return NIGERIA_STATES;
  const names = raw.split(",").map((item) => item.trim()).filter(Boolean);
  const resolved = [];
  for (const name of names) {
    const state = findState(name);
    if (!state) {
      console.error(`Unknown state "${name}". Use one of: ${NIGERIA_STATES.map((s) => s.name).join(", ")}`);
      process.exitCode = 1;
      continue;
    }
    resolved.push(state);
  }
  return resolved;
}

function buildQuery(state, maxPerState) {
  const areaFilter = `area["ISO3166-2"="${state.iso}"]["admin_level"="4"]->.a;`;
  const statements = OVERPASS_SELECTORS
    .flatMap((selector) => [`  node${selector}(area.a);`, `  way${selector}(area.a);`])
    .join("\n");
  return `[out:json][timeout:180];
${areaFilter}
(
${statements}
);
out center ${Math.max(maxPerState * 4, 200)};`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchOverpass(query, options, stateName) {
  const endpoints = options.endpoint ? [options.endpoint] : OVERPASS_ENDPOINTS;
  let lastError = null;
  for (let attempt = 0; attempt <= options.maxRetries; attempt += 1) {
    const endpoint = endpoints[attempt % endpoints.length];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 240000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SwiftFind-OSM-Importer/1.0 (https://swiftfindhq.com.ng)"
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: controller.signal
      });
      if (response.status === 429 || response.status === 504 || response.status >= 500) {
        throw new Error(`Overpass responded ${response.status}`);
      }
      if (!response.ok) throw new Error(`Overpass responded ${response.status}`);
      const payload = await response.json();
      return Array.isArray(payload.elements) ? payload.elements : [];
    } catch (error) {
      lastError = error;
      const backoff = Math.min(60000, 5000 * 2 ** attempt) + Math.floor(Math.random() * 2500);
      console.warn(`  ! ${stateName}: attempt ${attempt + 1}/${options.maxRetries + 1} failed (${error.message}). Retrying in ${Math.round(backoff / 1000)}s.`);
      if (attempt < options.maxRetries) await sleep(backoff);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Overpass request failed");
}

function pickTag(tags, ...keys) {
  for (const key of keys) {
    const value = tags[key];
    if (value && String(value).trim()) return String(value).trim();
  }
  return "";
}

function normalizePhone(raw) {
  const candidates = String(raw || "").split(/[;/,]/);
  for (const candidate of candidates) {
    let digits = candidate.replace(/[\s+\-()]/g, "");
    if (!/^\d+$/.test(digits)) continue;
    if (digits.startsWith("2340")) digits = `234${digits.slice(4)}`;
    else if (digits.startsWith("0")) digits = `234${digits.slice(1)}`;
    if (/^234(70|80|81|90|91)\d{8}$/.test(digits)) return digits;
  }
  return "";
}

function categoryForTags(tags) {
  for (const [key, value] of Object.entries(tags)) {
    if (key !== "shop" && key !== "craft" && key !== "amenity") continue;
    const mapped = CATEGORY_BY_TAG[`${key}:${value}`];
    if (mapped) return mapped;
  }
  return "";
}

function elementCoordinates(element) {
  if (Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
    return { lat: element.lat, lon: element.lon };
  }
  if (element.center && Number.isFinite(element.center.lat) && Number.isFinite(element.center.lon)) {
    return { lat: element.center.lat, lon: element.center.lon };
  }
  return { lat: NaN, lon: NaN };
}

function buildCandidate(element, state) {
  const tags = element.tags || {};
  const name = pickTag(tags, "name", "operator", "brand");
  if (!name || name.length < 2 || name.length > 120) return null;
  const category = categoryForTags(tags);
  if (!category) return null;

  const { lat, lon } = elementCoordinates(element);
  const phone = normalizePhone(pickTag(tags, "phone", "contact:phone", "contact:mobile", "mobile"));
  const whatsapp = normalizePhone(pickTag(tags, "contact:whatsapp", "whatsapp"));
  const primaryPhone = phone || whatsapp;
  if (!primaryPhone) return null;
  const street = [pickTag(tags, "addr:housenumber"), pickTag(tags, "addr:street")].filter(Boolean).join(" ");
  const city = normalizeCity(
    state.name,
    pickTag(tags, "addr:city", "addr:town", "addr:suburb", "addr:village") || nearestCity(state.name, lat, lon)
  );
  const address = pickTag(tags, "addr:full") ||
    [street, pickTag(tags, "addr:suburb"), city, `${state.name} State`].filter(Boolean).join(", ");

  const hasLocation = Boolean(street || pickTag(tags, "addr:city") || pickTag(tags, "addr:suburb"));
  if (!hasLocation) return null;

  const osmType = element.type === "way" ? "way" : element.type === "relation" ? "relation" : "node";
  const osmId = String(element.id || "");
  if (!osmId) return null;

  const openingHours = pickTag(tags, "opening_hours");
  return {
    name: name.replace(/\s+/g, " ").trim(),
    category,
    state: state.name,
    city,
    hub: city,
    address: address.slice(0, 200),
    phone: primaryPhone,
    whatsapp: primaryPhone,
    hours: openingHours ? openingHours.slice(0, 80) : "",
    mapUrl: googleMapsSearchUrl({ name, address, city, state: state.name }),
    osmType,
    osmId,
    osmKey: `${osmType}/${osmId}`,
    lat: Number.isFinite(lat) ? Number(lat.toFixed(6)) : null,
    lon: Number.isFinite(lon) ? Number(lon.toFixed(6)) : null,
    country: "Nigeria",
    description: buildListingDescription({
      name: name.replace(/\s+/g, " ").trim(),
      category,
      city: city || state.name,
      state: state.name,
      country: "Nigeria",
      address,
      phone: primaryPhone
    })
  };
}

async function loadExistingIndex(db) {
  const index = { keys: new Set(), nameCity: new Set(), slugs: new Set() };
  const snapshot = await db.collection("businesses").get();
  snapshot.forEach((doc) => {
    const data = doc.data() || {};
    index.keys.add(doc.id);
    const name = slugify(data.name);
    const city = slugify(data.hub || data.city || "");
    if (name && city) index.nameCity.add(`${name}|${city}`);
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const states = resolveStates(options.state);
  if (!states.length) return;

  console.log(`SwiftFind OSM importer — ${states.length} state(s), max ${options.maxPerState} per state, delay ${options.delayMs}ms${options.dryRun ? " (dry run)" : ""}`);

  let db = null;
  let Timestamp = null;
  let FieldValue = null;
  let index = { keys: new Set(), nameCity: new Set(), slugs: new Set() };

  if (!options.dryRun) {
    const { initializeApp, applicationDefault, cert } = await import("firebase-admin/app");
    const firestore = await import("firebase-admin/firestore");
    Timestamp = firestore.Timestamp;
    FieldValue = firestore.FieldValue;
    const credentialFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    let credential;
    if (credentialFile) {
      const { readFileSync } = await import("node:fs");
      credential = cert(JSON.parse(readFileSync(credentialFile, "utf8")));
    } else {
      credential = applicationDefault();
    }
    const app = initializeApp({ credential, projectId: process.env.GCLOUD_PROJECT || "swiftfind-cacc3" });
    db = firestore.getFirestore(app);
    index = await loadExistingIndex(db);
    console.log(`Loaded ${index.keys.size} existing businesses for deduplication.`);
  }

  const summary = [];

  for (let i = 0; i < states.length; i += 1) {
    const state = states[i];
    const query = buildQuery(state, options.maxPerState);
    let elements = [];
    try {
      elements = await fetchOverpass(query, options, state.name);
    } catch (error) {
      console.error(`x ${state.name}: Overpass failed after retries (${error.message})`);
      summary.push({ state: state.name, fetched: 0, imported: 0, skipped: 0, failed: true });
      if (i < states.length - 1) await sleep(options.delayMs);
      continue;
    }

    const seen = new Set();
    let imported = 0;
    let skipped = 0;
    let duplicates = 0;

    for (const element of elements) {
      if (imported >= options.maxPerState) break;
      const candidate = buildCandidate(element, state);
      if (!candidate) {
        skipped += 1;
        continue;
      }
      const docId = `osm-${candidate.osmType}-${candidate.osmId}`;
      const nameCityKey = `${slugify(candidate.name)}|${slugify(candidate.city)}`;
      if (seen.has(docId)) continue;
      seen.add(docId);
      if (index.keys.has(docId) || index.nameCity.has(nameCityKey)) {
        duplicates += 1;
        continue;
      }

      const record = {
        ...candidate,
        slug: uniqueSlug(slugify(candidate.name), index),
        photo: "",
        photoUrl: "",
        source: "osm",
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
        outreachStatus: "uncontacted",
        published: true,
        ratingAverage: 0,
        reviewCount: 0
      };

      if (options.dryRun) {
        console.log(`  + [${state.name}] ${record.name} | ${record.category} | ${record.city} | ${record.phone || "no phone"}`);
        imported += 1;
        continue;
      }

      try {
        await db.collection("businesses").doc(docId).create({
          ...record,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
        index.keys.add(docId);
        index.nameCity.add(nameCityKey);
        imported += 1;
      } catch (error) {
        if (error && (error.code === 6 || /ALREADY_EXISTS/.test(String(error.message)))) {
          duplicates += 1;
          continue;
        }
        console.error(`  ! ${state.name}: write failed for ${record.name} (${error.message})`);
        skipped += 1;
      }
    }

    console.log(`${state.name}: fetched ${elements.length}, imported ${imported}, duplicate ${duplicates}, filtered ${skipped}`);
    summary.push({ state: state.name, fetched: elements.length, imported, skipped: skipped + duplicates, failed: false });

    if (i < states.length - 1 && options.delayMs > 0) await sleep(options.delayMs);
  }

  const totalImported = summary.reduce((sum, row) => sum + row.imported, 0);
  const totalFetched = summary.reduce((sum, row) => sum + row.fetched, 0);
  const failedStates = summary.filter((row) => row.failed).map((row) => row.state);
  console.log(`\nDone. Fetched ${totalFetched} OSM elements, wrote ${totalImported} new listings.`);
  if (failedStates.length) console.log(`States with fetch failures: ${failedStates.join(", ")}`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    const rows = summary
      .map((row) => `| ${row.state} | ${row.fetched} | ${row.imported} | ${row.failed ? "failed" : "ok"} |`)
      .join("\n");
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### SwiftFind OSM import\n\n| State | Fetched | New listings | Status |\n| --- | --- | --- | --- |\n${rows}\n\n**Total new listings: ${totalImported}**\n`
    );
  }

  if (!options.dryRun) {
    try {
      await db.terminate();
    } catch (error) {
      console.warn("Could not close Firestore cleanly:", error.message);
    }
  }

  if (failedStates.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Importer crashed:", error);
  process.exitCode = 1;
});

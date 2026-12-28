#!/usr/bin/env node
/*
 * Free OpenStreetMap importer for Swift Find.
 *
 * Pulls phone-bearing Nigerian businesses from the Overpass API, keeps only
 * strict mobile/WhatsApp numbers, enriches existing unclaimed listings that
 * have no phone, and creates new deduplicated listings.
 *
 * Usage:
 *   node scripts/import-nigeria-businesses.js --dry-run
 *   node scripts/import-nigeria-businesses.js --max-per-area=80
 *
 * Firestore writes use Firebase Admin credentials from
 * GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT (JSON string).
 */

const path = require("node:path");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "swiftfind-cacc3";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];
const USER_AGENT = "SwiftFind-OSM-Importer/2.0 (https://swiftfindhq.com.ng)";
const MOBILE_PREFIXES = ["23470", "23480", "23481", "23490", "23491"];
const PHONE_TAGS = ["phone", "contact:phone", "contact:mobile", "mobile", "contact:whatsapp", "whatsapp"];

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
  { area: "Kano", state: "Kano", bbox: [11.9, 8.4, 12.1, 8.65] }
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
    else if (arg === "--endpoint") options.endpoint = next();
    else if (arg.startsWith("--endpoint=")) options.endpoint = arg.slice(11);
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/import-nigeria-businesses.js [options]

  --max-per-area <n>  Maximum new/enriched listings per area (default: 80)
  --delay-ms <n>      Delay between Overpass requests (default: 4000)
  --max-retries <n>   Overpass retry attempts (default: 4)
  --endpoint <url>    Force one Overpass endpoint
  --dry-run           Query and report without writing Firestore`);
      process.exit(0);
    }
  }
  if (!Number.isFinite(options.maxPerArea) || options.maxPerArea <= 0) options.maxPerArea = 80;
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) options.delayMs = 4000;
  if (!Number.isFinite(options.maxRetries) || options.maxRetries < 0) options.maxRetries = 4;
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) options.timeoutMs = 180000;
  return options;
}

function isValidNigerianMobile(value) {
  const candidate = String(value || "");
  return /^\d{13}$/.test(candidate) && MOBILE_PREFIXES.some(prefix => candidate.startsWith(prefix));
}

function sanitizeNigerianPhone(rawPhone) {
  const candidates = String(rawPhone || "").split(/[;/,]/);
  for (const candidate of candidates) {
    let digits = candidate.replace(/[\s+\-()]/g, "");
    if (!/^\d+$/.test(digits)) continue;
    if (digits.startsWith("2340")) {
      digits = `234${digits.slice(4)}`;
    } else if (digits.startsWith("0")) {
      digits = `234${digits.slice(1)}`;
    }
    if (isValidNigerianMobile(digits)) return digits;
  }
  return "";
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
  for (const phoneTag of PHONE_TAGS) {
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
  const phone = sanitizeNigerianPhone(rawPhone);
  if (!phone) return null;

  const { lat, lon } = coordinatesFor(element);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const street = [pickTag(tags, "addr:housenumber"), pickTag(tags, "addr:street")].filter(Boolean).join(" ");
  const address = pickTag(tags, "addr:full")
    || [street, pickTag(tags, "addr:suburb"), area.area, `${area.state} State`].filter(Boolean).join(", ");
  const osmType = element.type === "way" ? "way" : element.type === "relation" ? "relation" : "node";
  const osmId = String(element.id || "");
  if (!osmId) return null;

  const city = area.area;
  return {
    name,
    category,
    state: area.state,
    city,
    hub: city,
    area: city,
    address: address.slice(0, 200),
    phone,
    whatsapp: phone,
    hours: pickTag(tags, "opening_hours").slice(0, 80),
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${
      encodeURIComponent([name, address, city, area.state, "Nigeria"].filter(Boolean).join(", "))
    }`,
    osmType,
    osmId,
    osmKey: `${osmType}/${osmId}`,
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    description: `${category} in ${city}, ${area.state}. Imported from OpenStreetMap — claim this business to update your phone, hours and photos.`
  };
}

function existingPhone(data) {
  return sanitizeNigerianPhone(data.whatsapp || data.phone || "");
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
    if (data.osmKey) index.byOsmKey.set(String(data.osmKey), { id: doc.id, data });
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
  const docId = `osm-${candidate.osmType}-${candidate.osmId}`;
  const matches = [
    index.byId.get(docId),
    index.byOsmKey.get(candidate.osmKey),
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
    const rawPhone = String(data.phone || "").trim();
    const rawWhatsapp = String(data.whatsapp || "").trim();
    const cleanPhone = rawPhone ? sanitizeNigerianPhone(rawPhone) : "";
    const cleanWhatsapp = rawWhatsapp ? sanitizeNigerianPhone(rawWhatsapp) : "";
    const nextPhone = cleanPhone || cleanWhatsapp;
    const nextWhatsapp = cleanWhatsapp || cleanPhone;
    if (!nextPhone && !nextWhatsapp) continue;
    const updates = {};
    if (nextPhone && nextPhone !== rawPhone) updates.phone = nextPhone;
    if (nextWhatsapp && nextWhatsapp !== rawWhatsapp) updates.whatsapp = nextWhatsapp;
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  console.log(`SwiftFind OSM importer — ${AREAS.length} priority areas, max ${options.maxPerArea} per area${options.dryRun ? " (dry run)" : ""}`);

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

  for (let i = 0; i < AREAS.length; i += 1) {
    const area = AREAS[i];
    const query = buildQuery(area);
    let elements = [];
    try {
      elements = await fetchOverpass(query, area, options);
    } catch (error) {
      console.error(`x ${area.area}: Overpass failed after retries (${error.message})`);
      summary.push({ area: area.area, state: area.state, fetched: 0, candidates: 0, created: 0, enriched: 0, skipped: 0, failed: true });
      if (i < AREAS.length - 1) await sleep(options.delayMs);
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

      const existing = findExisting(candidate, index);
      if (existing) {
        const hasPhone = existingPhone(existing.data);
        if (hasPhone || existing.data.claimed === true || existing.data.ownerUid) {
          duplicates += 1;
          continue;
        }
        const verifiedAt = FieldValue ? FieldValue.serverTimestamp() : null;
        const update = {
          phone: candidate.phone,
          whatsapp: candidate.whatsapp,
          phone_source: "osm",
          phone_updated_at: verifiedAt,
          last_enriched_at: verifiedAt,
          updatedAt: verifiedAt
        };
        if (existing.data.is_google_verified !== true) update.is_google_verified = false;
        if (options.dryRun) {
          enriched += 1;
          continue;
        }
        try {
          await db.collection("businesses").doc(existing.id).update(update);
          existing.data = { ...existing.data, ...update };
          enriched += 1;
        } catch (error) {
          console.error(`  ! ${area.area}: enrich failed for ${existing.id} (${error.message})`);
          skipped += 1;
        }
        continue;
      }

      const docId = `osm-${candidate.osmType}-${candidate.osmId}`;
      const record = {
        ...candidate,
        slug: uniqueSlug(slugify(candidate.name), index),
        photo: "",
        photoUrl: "",
        source: "osm",
        phone_source: "osm",
        claimed: false,
        top_verified: false,
        isTopVerified: false,
        verified: false,
        verifiedTier: "listed",
        verification_level: "standard",
        verificationLevel: "standard",
        is_google_verified: false,
        trust_status: "probation",
        outreachStatus: "pending",
        published: true,
        ratingAverage: 0,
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
      if (options.dryRun) {
        created += 1;
        continue;
      }
      try {
        await db.collection("businesses").doc(docId).create(record);
        index.byId.set(docId, { id: docId, data: record });
        index.byOsmKey.set(candidate.osmKey, { id: docId, data: record });
        index.byNameCity.set(`${normalizeKey(candidate.name)}|${normalizeKey(candidate.city)}`, { id: docId, data: record });
        if (!index.byName.has(normalizeKey(candidate.name))) index.byName.set(normalizeKey(candidate.name), []);
        index.byName.get(normalizeKey(candidate.name)).push({ id: docId, data: record });
        created += 1;
      } catch (error) {
        if (error && (error.code === 6 || /ALREADY_EXISTS/.test(String(error.message)))) {
          duplicates += 1;
          continue;
        }
        console.error(`  ! ${area.area}: create failed for ${candidate.name} (${error.message})`);
        skipped += 1;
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
    if (i < AREAS.length - 1 && options.delayMs > 0) await sleep(options.delayMs);
  }

  console.log(`\nDone. Fetched ${totalFetched} OSM elements; ${totalCandidates} had valid mobile numbers; created ${totalCreated}, enriched ${totalEnriched}, normalized ${normalizedExisting}, skipped ${totalSkipped + totalDuplicates}.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = summary.map(row => `| ${row.area} | ${row.fetched} | ${row.candidates} | ${row.created} | ${row.enriched} | ${row.failed ? "failed" : "ok"} |`).join("\n");
    require("node:fs").appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### SwiftFind OSM import\n\n| Area | Fetched | Valid mobile | Created | Enriched | Status |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n\n**Created: ${totalCreated} · Enriched: ${totalEnriched} · Normalized existing: ${normalizedExisting}**\n`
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
  sanitizeNigerianPhone,
  isValidNigerianMobile,
  normalizeKey,
  buildCandidate,
  buildQuery,
  AREAS
};

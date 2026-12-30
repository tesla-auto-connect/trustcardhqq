const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  AREAS,
  GOOGLE_PLACE_QUERIES,
  buildCandidate,
  buildGoogleCandidate,
  buildQuery,
  categoryForTags
} = require("../../scripts/import-nigeria-businesses");

const NEW_HUBS = [
  "Onitsha", "Aba", "Benin City", "Enugu", "Owerri",
  "Warri", "Abeokuta", "Uyo", "Kaduna", "Jos"
];

test("OSM importer covers the expanded commercial hubs", () => {
  const names = new Set(AREAS.map(area => area.area));
  for (const hub of NEW_HUBS) assert.ok(names.has(hub), `${hub} area is missing`);
  for (const area of AREAS) {
    assert.equal(area.bbox.length, 4);
    assert.ok(area.bbox.every(Number.isFinite));
  }
});

test("OSM candidates need a name, category, location and a standard number unless the hub is a broad market city", () => {
  const area = AREAS.find(item => item.area === "Onitsha");
  const base = {
    type: "node",
    id: 1001,
    lat: 6.14,
    lon: 6.8,
    tags: { name: "Phone Hub Onitsha", shop: "mobile_phone" }
  };
  const mapOnly = buildCandidate(base, area);
  assert.ok(mapOnly, "a broad hub keeps the named POI even without a number");
  assert.equal(mapOnly.phone, "");
  assert.equal(mapOnly.phoneStatus, "missing");
  assert.equal(mapOnly.phoneSource, "none");
  assert.equal(mapOnly.hasWhatsApp, false);
  assert.match(mapOnly.mapUrl, /google\.com\/maps/);
  assert.equal(buildCandidate(base, area, { phoneOptional: false }), null, "the flag can force phone-only");
  const narrow = AREAS.find(item => item.area === "Lekki");
  assert.equal(buildCandidate(base, narrow), null, "a narrow hub still requires a number");
  const candidate = buildCandidate({ ...base, tags: { ...base.tags, phone: "0803 123 4567" } }, area);
  assert.equal(candidate.phone, "2348031234567");
  assert.equal(candidate.whatsapp, "2348031234567");
  assert.equal(candidate.whatsappNumber, "2348031234567");
  assert.equal(candidate.hasWhatsApp, true);
  assert.equal(candidate.source, "osm");
});

test("a broad market hub queries its POIs with and without a phone, a narrow hub only with one", () => {
  const onitsha = buildQuery(AREAS.find(item => item.area === "Onitsha"));
  const nnewi = buildQuery(AREAS.find(item => item.area === "Nnewi"));
  const lekki = buildQuery(AREAS.find(item => item.area === "Lekki"));
  for (const query of [onitsha, nnewi]) {
    assert.match(query, /nwr\["shop"\]\(/, "the phone-less shop pass is missing");
    assert.match(query, /nwr\["office"\]\(/, "the phone-less office pass is missing");
    assert.match(query, /nwr\["healthcare"\]\(/, "the phone-less clinic pass is missing");
    assert.match(query, /nwr\["shop"\]\["phone"\]\(/, "the phone pass is missing");
  }
  assert.doesNotMatch(lekki, /nwr\["shop"\]\(/, "a narrow hub must stay phone-only");
});

test("a phone-less import skips hospital parts and unmapped amenities", () => {
  const area = AREAS.find(item => item.area === "Nnewi");
  const ward = {
    type: "way", id: 9001, lat: 6.01, lon: 6.92,
    tags: { amenity: "hospital", healthcare: "hospital", name: "Operating Theatre" }
  };
  const clinic = { type: "node", id: 9002, lat: 6.01, lon: 6.92, tags: { amenity: "clinic", name: "Divine Health Clinic" } };
  const museum = { type: "way", id: 9003, lat: 6.01, lon: 6.92, tags: { tourism: "museum", name: "Igbo-Ukwu Museum" } };
  const vet = { type: "node", id: 9004, lat: 6.01, lon: 6.92, tags: { amenity: "veterinary", name: "Nnewi Vet Clinic" } };
  assert.equal(buildCandidate(ward, area), null, "a hospital ward is not a claimable shop");
  assert.equal(buildCandidate(clinic, area), null, "a phone-less clinic is not listed");
  assert.equal(buildCandidate(museum, area), null, "a museum is not a hotel");
  assert.equal(buildCandidate(vet, area), null, "an unmapped amenity must not fall back to restaurants");
  const apartment = buildCandidate({ type: "node", id: 9005, lat: 6.01, lon: 6.92, tags: { tourism: "apartment", name: "Onyinye's Village Home" } }, area);
  assert.equal(apartment?.category, "Hotels & Guest Houses");
  const fuel = buildCandidate({ type: "node", id: 9006, lat: 6.01, lon: 6.92, tags: { amenity: "fuel", name: "Nepal" } }, area);
  assert.equal(fuel?.category, "Auto Spare Parts & Accessories");
});

test("a landline-only shop is imported with the flag set, not filtered out", () => {
  const area = AREAS.find(item => item.area === "Onitsha");
  const candidate = buildCandidate({
    type: "node",
    id: 1002,
    lat: 6.14,
    lon: 6.8,
    tags: { name: "Onitsha Traders Bank", amenity: "bank", phone: "01 456 7890" }
  }, area);
  assert.ok(candidate, "landline shops belong in the directory");
  assert.equal(candidate.phone, "23414567890");
  assert.equal(candidate.hasWhatsApp, false);
  assert.equal(candidate.whatsapp, "");
  assert.equal(candidate.whatsappNumber, "");
});

test("phone normalisation keeps mobiles, landlines and the 2340 typo", () => {
  const { sanitizeNigerianNumber, sanitizeNigerianPhone } = require("../../scripts/import-nigeria-businesses");
  assert.equal(sanitizeNigerianNumber("+234 803 123 4567"), "2348031234567");
  assert.equal(sanitizeNigerianNumber("(0803) 123-4567"), "2348031234567");
  assert.equal(sanitizeNigerianNumber("23408012345678"), "2348012345678");
  assert.equal(sanitizeNigerianNumber("014567890"), "23414567890");
  assert.equal(sanitizeNigerianNumber("+1 415 555 2671"), "");
  assert.equal(sanitizeNigerianPhone("014567890"), "", "WhatsApp lookup stays mobile-only");
  assert.equal(sanitizeNigerianPhone("014567890; 0812 345 6789"), "2348123456789");
});

test("Google Places candidates are imported only when a mobile number is returned", () => {
  const area = AREAS.find(item => item.area === "Aba");
  const query = GOOGLE_PLACE_QUERIES[0];
  const place = {
    id: "ChIJ-aba-phone",
    displayName: { text: "Aba Phone Centre" },
    formattedAddress: "Ariaria Market, Aba, Abia, Nigeria",
    location: { latitude: 5.11, longitude: 7.36 }
  };
  assert.equal(buildGoogleCandidate(place, area, query), null);
  const candidate = buildGoogleCandidate({
    ...place,
    nationalPhoneNumber: "0812 345 6789"
  }, area, query);
  assert.equal(candidate.phone, "2348123456789");
  assert.equal(candidate.source, "google");
  assert.equal(candidate.phoneSource, "google_places");
  assert.equal(candidate.city, "Aba");
});

test("Google Places category coverage includes the directory's core niches", () => {
  const categories = new Set(GOOGLE_PLACE_QUERIES.map(item => item.category));
  for (const category of [
    "Electronics & Gadgets",
    "Supermarket & Provisions",
    "Pharmacy & Patent Medicine",
    "Restaurants & Food",
    "Fashion Designer & Tailor",
    "Carpentry & Furniture Making",
    "Auto Mechanic & Rewire"
  ]) {
    assert.ok(categories.has(category), `${category} is missing from Google Places queries`);
  }
});

test("both importers accept any standard number and flag WhatsApp explicitly", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "auto_import_osm_shops.mjs"), "utf8");
  assert.match(source, /const primaryPhone = phone \|\| whatsapp;/);
  assert.match(source, /if \(!primaryPhone\) return null;/);
  assert.match(source, /hasWhatsApp:/);
  assert.match(source, /\^234\[1-9\]\\d\{7,9\}\$/);
  const daily = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "import-nigeria-businesses.js"), "utf8");
  assert.match(daily, /function whatsappFields\(phone\)/);
  assert.match(daily, /hasWhatsApp: supportsWhatsApp/);
});

test("the directory lists every business and never gates on WhatsApp", () => {
  const ownerSource = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
  const indexSource = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
  assert.match(ownerSource, /const directoryBusinesses = allBusinesses\.filter\(b => Boolean\(b\.id\) && Boolean\(b\.name\)\);/);
  assert.doesNotMatch(ownerSource, /directoryBusinesses = allBusinesses\.filter\([^;]*listingPhone/);
  assert.match(ownerSource, /function listingWhatsAppNumber\(business\)/);
  assert.match(ownerSource, /function listingHasWhatsApp\(business\)/);
  assert.match(ownerSource, /const contactAction = whatsappHref/);
  assert.match(ownerSource, /Chat on WhatsApp/);
  assert.match(ownerSource, /Call Business/);
  assert.doesNotMatch(ownerSource, /openPhoneCaptureModal|savePhoneAndConnect|phoneCaptureTarget/);
  assert.doesNotMatch(indexSource, /phone-capture-modal|phone-modal-input|Add Phone \/ WhatsApp/);
  assert.doesNotMatch(indexSource, /Only shops with a verified Nigerian mobile number appear in the directory/);
  assert.doesNotMatch(ownerSource, /Only shops with a working WhatsApp number appear in the directory/);
});

test("city filters are case-insensitive and accept 'Nnewi, Anambra'", () => {
  const ownerSource = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
  const dbSource = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "db.js"), "utf8");
  assert.match(ownerSource, /function cityNameMatches\(candidate, wanted\)/);
  assert.match(ownerSource, /\(!hub \|\| cityNameMatches\(businessCityLabel\(b\), hub\)/);
  assert.match(dbSource, /builder = builder\.or\(`city\.ilike\.%\$\{cityPattern\}%,hub\.ilike\.%\$\{cityPattern\}%`\);/);
  assert.doesNotMatch(dbSource, /if \(city\) builder = builder\.eq\("city", city\);/);
});

test("the importer requires its Supabase store, so main() cannot crash on createStore", () => {
  const { createStore } = require("../../scripts/lib/supabase-store.cjs");
  assert.equal(typeof createStore, "function");
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "import-nigeria-businesses.js"), "utf8");
  assert.match(source, /const \{ createStore \} = require\("\.\/lib\/supabase-store\.cjs"\);/);
});

test("main() loads existing businesses and inserts a new phone-verified listing", async () => {
  const { main } = require("../../scripts/import-nigeria-businesses");
  const requests = [];
  const json = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });
  const originalFetch = global.fetch;
  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    GOOGLE_PLACES_API_KEY: process.env.GOOGLE_PLACES_API_KEY,
    GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY,
    OSM_MAX_PER_AREA: process.env.OSM_MAX_PER_AREA,
    OSM_DELAY_MS: process.env.OSM_DELAY_MS,
    OSM_MAX_RETRIES: process.env.OSM_MAX_RETRIES
  };
  global.fetch = async (url, init = {}) => {
    const target = String(url);
    const method = String(init.method || "GET").toUpperCase();
    requests.push({ target, method, body: init.body });
    if (target.startsWith("https://stub.supabase.co")) {
      return method === "GET" ? json([]) : json(null);
    }
    return json({
      elements: [{
        type: "node",
        id: 9001,
        lat: 6.02,
        lon: 6.92,
        tags: { name: "Nnewi Auto Parts Hub", shop: "car_repair", phone: "0803 123 4567" }
      }]
    });
  };
  console.log = () => {};
  console.warn = () => {};
  try {
    Object.assign(process.env, {
      SUPABASE_URL: "https://stub.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "stub-service-key",
      GOOGLE_PLACES_API_KEY: "",
      GOOGLE_MAPS_API_KEY: "",
      OSM_MAX_PER_AREA: "1",
      OSM_DELAY_MS: "0",
      OSM_MAX_RETRIES: "0"
    });
    await main();
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
    console.warn = originalWarn;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  const loaded = requests.find(request => request.target.includes("/rest/v1/businesses") && request.method === "GET");
  assert.ok(loaded, "main() must read existing businesses to deduplicate");
  const insert = requests.find(request => request.target.includes("/rest/v1/businesses") && request.method === "POST");
  assert.ok(insert, "a phone-verified candidate must reach the businesses table");
  const row = JSON.parse(insert.body);
  assert.equal(row.id, "osm-node-9001");
  assert.equal(row.data.phone, "2348031234567");
  assert.equal(row.data.city, AREAS[0].area);
  assert.equal(row.data.source, "osm");
  assert.equal(row.data.trust_status, "probation");
  assert.equal(row.data.outreachStatus, "uncontacted");
  assert.equal(process.exitCode, undefined, "a healthy area must not mark the run failed");
});

test("the daily workflow can be dispatched as a dry run", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "auto-import.yml"), "utf8");
  assert.match(workflow, /dry_run:/);
  assert.match(workflow, /github\.event\.inputs\.dry_run == 'true' && '--dry-run'/);
  assert.match(workflow, /node scripts\/import-nigeria-businesses\.js/);
});

test("every hub box holds its city and stays inside Nigeria", () => {
  const centres = {
    Nnewi: [6.01, 6.91],
    Awka: [6.21, 7.07],
    Onitsha: [6.14, 6.8],
    Nsukka: [6.86, 7.4],
    Umuahia: [5.53, 7.49],
    Asaba: [6.2, 6.7],
    Ilorin: [8.5, 4.55],
    Akure: [7.25, 5.19],
    Osogbo: [7.77, 4.56],
    "Ado-Ekiti": [7.62, 5.22],
    "Ijebu-Ode": [6.82, 3.92],
    Makurdi: [7.73, 8.54],
    Calabar: [4.96, 8.33],
    Abakaliki: [6.32, 8.11],
    Minna: [9.61, 6.55],
    Lokoja: [7.8, 6.74],
    Yenagoa: [4.93, 6.27]
  };
  const names = new Set(AREAS.map(area => area.area));
  for (const [hub, [lat, lon]] of Object.entries(centres)) {
    const area = AREAS.find(item => item.area === hub);
    assert.ok(area, `${hub} hub is missing from AREAS`);
    const [south, west, north, east] = area.bbox;
    assert.ok(lat > south && lat < north && lon > west && lon < east, `${hub} bbox ${area.bbox} misses its city centre`);
    assert.ok(north - south < 0.35 && east - west < 0.35, `${hub} bbox is too wide for a hub`);
  }
  assert.equal(names.size, AREAS.length, "hub names must be unique");
  assert.ok(AREAS.length >= 40, `expected at least 40 hubs, saw ${AREAS.length}`);
});

test("every OSM tag the importer maps lands in a category the directory can filter", () => {
  const { CATEGORY_BY_TAG, SHOP_TAGS, AMENITY_TAGS, TOURISM_TAGS } = require("../../scripts/import-nigeria-businesses");
  const owner = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
  const listStart = owner.indexOf("const CATEGORIES = [");
  const listEnd = owner.indexOf("];", listStart) + 2;
  const categories = new Function(`${owner.slice(listStart, listEnd)}; return CATEGORIES;`)();
  const known = new Set(categories);
  for (const [tag, category] of Object.entries(CATEGORY_BY_TAG)) {
    // "" is the explicit exclusion for values that are not listings at all.
    if (category === "") continue;
    assert.ok(known.has(category), `${tag} maps to "${category}", which the directory cannot filter`);
  }
  for (const tags of [{ amenity: "atm" }, { amenity: "school" }, { office: "government" }, { amenity: "place_of_worship" }]) {
    assert.equal(categoryForTags({ name: "X", ...tags }), "", `${JSON.stringify(tags)} must not become a listing`);
  }
  for (const tag of [...SHOP_TAGS.map(tag => `shop:${tag}`), ...AMENITY_TAGS.map(tag => `amenity:${tag}`), ...TOURISM_TAGS.map(tag => `tourism:${tag}`)]) {
    assert.ok(CATEGORY_BY_TAG[tag], `${tag} is queried but never mapped to a category`);
  }
  for (const category of ["Banks & Financial Services", "Hotels & Guest Houses", "Hospitals & Clinics", "Markets & Trading"]) {
    assert.ok(known.has(category), `${category} is missing from the directory taxonomy`);
  }
});

test("the SEO taxonomy keeps up with the directory taxonomy", () => {
  const { DIRECTORY_CATEGORIES } = require("../../functions/sitemap.js");
  const owner = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
  const listStart = owner.indexOf("const CATEGORIES = [");
  const categories = new Function(`${owner.slice(listStart, owner.indexOf("];", listStart) + 2)}; return CATEGORIES;`)();
  for (const category of categories) {
    assert.ok(DIRECTORY_CATEGORIES.includes(category), `${category} would get no sitemap landing page`);
  }
});

test("the Nnewi box grew to reach the markets, hospital and industrial belt", () => {
  const nnewi = AREAS.find(area => area.area === "Nnewi");
  assert.ok(nnewi, "Nnewi hub is missing");
  const [south, west, north, east] = nnewi.bbox;
  // Nkwo Nnewi market, Uruagu, Umudim, Nnewichi, Ichi and the Innoson belt.
  for (const [label, lat, lon] of [
    ["Nkwo Nnewi market", 6.017, 6.917],
    ["Uruagu", 5.995, 6.895],
    ["Umudim", 6.03, 6.88],
    ["Nnewichi", 6.055, 6.93],
    ["Ichi", 6.05, 6.855],
    ["Oraifite", 5.975, 6.85]
  ]) {
    assert.ok(lat > south && lat < north && lon > west && lon < east, `${label} is outside the Nnewi box`);
  }
  assert.ok(north - south <= 0.2 && east - west <= 0.2, "the Nnewi box must stay a city box, not a state box");
  // Every commercial OSM key is queried without a value allowlist, so shops
  // tagged with a value nobody listed still import with their phone number.
  const { buildQuery, COMMERCIAL_TAG_KEYS } = require("../../scripts/import-nigeria-businesses");
  const query = buildQuery(nnewi);
  for (const key of ["shop", "amenity", "craft", "office", "healthcare", "tourism"]) {
    assert.ok(COMMERCIAL_TAG_KEYS.includes(key), `${key} belongs to the commercial keys`);
    assert.match(query, new RegExp(`nwr\\["${key}"\\]\\["`), `${key}=* is missing from the Overpass query`);
  }
  for (const phoneTag of ["phone", "contact:phone", "mobile", "contact:mobile", "whatsapp", "contact:whatsapp"]) {
    assert.match(query, new RegExp(`\\["${phoneTag}"\\]`), `${phoneTag} phone tag is missing`);
  }
  // A narrow hub keeps the shared allowlists so one bbox cannot flood the list.
  const ikeja = require("../../scripts/import-nigeria-businesses").AREAS.find(area => area.area === "Ikeja");
  assert.match(buildQuery(ikeja), /nwr\["shop"~"\^\(/);
});

test("Anambra's market districts are recognised from coordinates", () => {
  const { AREAS, neighbourhoodForCoords } = require("../../scripts/import-nigeria-businesses");
  const onitsha = AREAS.find(area => area.area === "Onitsha");
  const nnewi = AREAS.find(area => area.area === "Nnewi");
  assert.equal(onitsha.state, "Anambra");
  assert.equal(nnewi.state, "Anambra");
  for (const district of ["Main Market", "Ochanja", "Woliwo", "Fegge", "Bridge Head", "Onitsha North", "Onitsha South"]) {
    assert.ok(onitsha.districts.some(item => item.name === district), `${district} is missing from Onitsha`);
  }
  for (const quarter of ["Otolo", "Uruagu", "Umudim", "Nnewi-Ichi", "Nkwo Nnewi"]) {
    assert.ok(nnewi.districts.some(item => item.name === quarter), `${quarter} is missing from Nnewi`);
  }
  assert.equal(neighbourhoodForCoords(onitsha, 6.1370, 6.7860, {}), "Main Market");
  assert.equal(neighbourhoodForCoords(nnewi, 6.0075, 6.9155, {}), "Nkwo Nnewi");
  assert.equal(neighbourhoodForCoords(nnewi, 6.0075, 6.9155, { "addr:suburb": "Otolo" }), "Otolo", "a mapped suburb wins");
});


test("--areas narrows the run to the named hubs", () => {
  const { parseArgs } = require("../../scripts/import-nigeria-businesses");
  assert.deepEqual(parseArgs(["--areas=Nnewi,Awka"]).areas, ["nnewi", "awka"]);
  assert.deepEqual(parseArgs(["--areas", "nnewi"]).areas, ["nnewi"]);
  assert.deepEqual(parseArgs(["--areas=Atlantis"]).areas, [], "unknown hubs are dropped");
  assert.deepEqual(parseArgs([]).areas, [], "no flag means every hub");
});

test("legacy rows get normalised numbers and the hasWhatsApp flag in one batch", async () => {
  const { buildIndex, normalizeExistingPhones } = require("../../scripts/import-nigeria-businesses");
  const index = buildIndex([
    { id: "a", data: () => ({ name: "Local Mobile", phone: "0803 123 4567", whatsapp: "0803 123 4567" }) },
    { id: "b", data: () => ({ name: "Landline Shop", phone: "01 456 7890", whatsapp: "01 456 7890" }) },
    { id: "c", data: () => ({ name: "Already Clean", phone: "2349012345678", whatsapp: "2349012345678", hasWhatsApp: true, whatsappNumber: "2349012345678" }) },
    { id: "d", data: () => ({ name: "Claimed Shop", phone: "0803 000 0000", claimed: true }) },
    { id: "e", data: () => ({ name: "No Phone Shop" }) }
  ]);
  const batches = [];
  const store = { upsert: async (table, rows) => { batches.push({ table, rows }); return rows.length; } };

  const changed = await normalizeExistingPhones(store, index, { dryRun: false });
  assert.equal(changed, 2, "only the two legacy rows change");
  assert.equal(batches.length, 1, "one batched write, not one PATCH per row");
  assert.equal(batches[0].table, "businesses");
  const byId = new Map(batches[0].rows.map(row => [row.id, row.data]));
  assert.equal(byId.get("a").phone, "2348031234567");
  assert.equal(byId.get("a").hasWhatsApp, true);
  assert.equal(byId.get("a").whatsappNumber, "2348031234567");
  assert.equal(byId.get("b").phone, "23414567890");
  assert.equal(byId.get("b").whatsapp, "");
  assert.equal(byId.get("b").hasWhatsApp, false);
  assert.equal(byId.has("c"), false, "clean rows are left untouched");
  assert.equal(byId.has("d"), false, "claimed shops are never rewritten");
  assert.equal(byId.has("e"), false, "a row without any number is left alone");

  const dryRunStore = { upsert: async () => { throw new Error("dry run must not write"); } };
  const freshIndex = buildIndex([
    { id: "a", data: () => ({ name: "Local Mobile", phone: "0803 123 4567", whatsapp: "0803 123 4567" }) },
    { id: "b", data: () => ({ name: "Landline Shop", phone: "01 456 7890", whatsapp: "01 456 7890" }) }
  ]);
  assert.equal(await normalizeExistingPhones(dryRunStore, freshIndex, { dryRun: true }), 2);
});

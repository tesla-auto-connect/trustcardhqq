const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  AREAS,
  GOOGLE_PLACE_QUERIES,
  buildCandidate,
  buildGoogleCandidate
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

test("OSM candidates without a valid Nigerian mobile are discarded", () => {
  const area = AREAS.find(item => item.area === "Onitsha");
  const base = {
    type: "node",
    id: 1001,
    lat: 6.14,
    lon: 6.8,
    tags: { name: "Phone Hub Onitsha", shop: "mobile_phone" }
  };
  assert.equal(buildCandidate(base, area), null);
  assert.equal(buildCandidate({ ...base, tags: { ...base.tags, phone: "014567890" } }, area), null);
  const candidate = buildCandidate({ ...base, tags: { ...base.tags, phone: "0803 123 4567" } }, area);
  assert.equal(candidate.phone, "2348031234567");
  assert.equal(candidate.whatsapp, "2348031234567");
  assert.equal(candidate.source, "osm");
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

test("the nightly auto-importer also rejects listings without a mobile", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "scripts", "auto_import_osm_shops.mjs"), "utf8");
  assert.match(source, /const primaryPhone = phone \|\| whatsapp;/);
  assert.match(source, /if \(!primaryPhone\) return null;/);
  assert.match(source, /\^234\(70\|80\|81\|90\|91\)/);
});

test("directory UI filters phone-less shops and no longer offers phone capture", () => {
  const ownerSource = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
  const indexSource = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
  assert.match(ownerSource, /const directoryBusinesses = allBusinesses\.filter\(b => Boolean\(b\.id\) && Boolean\(listingPhone\(b\)\)\);/);
  assert.match(ownerSource, /listingWhatsAppUrl\(business\)/);
  assert.doesNotMatch(ownerSource, /openPhoneCaptureModal|savePhoneAndConnect|phoneCaptureTarget/);
  assert.doesNotMatch(indexSource, /phone-capture-modal|phone-modal-input|Add Phone \/ WhatsApp/);
  assert.match(indexSource, /Only shops with a verified Nigerian mobile number appear in the directory/);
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
    assert.ok(known.has(category), `${tag} maps to "${category}", which the directory cannot filter`);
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
  const query = require("../../scripts/import-nigeria-businesses").buildQuery(nnewi);
  for (const tag of ["bank", "hospital", "clinic", "marketplace", "car_parts", "tourism"]) {
    assert.match(query, new RegExp(tag), `${tag} is missing from the Overpass query`);
  }
});

test("--areas narrows the run to the named hubs", () => {
  const { parseArgs } = require("../../scripts/import-nigeria-businesses");
  assert.deepEqual(parseArgs(["--areas=Nnewi,Awka"]).areas, ["nnewi", "awka"]);
  assert.deepEqual(parseArgs(["--areas", "nnewi"]).areas, ["nnewi"]);
  assert.deepEqual(parseArgs(["--areas=Atlantis"]).areas, [], "unknown hubs are dropped");
  assert.deepEqual(parseArgs([]).areas, [], "no flag means every hub");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  AREAS,
  GOOGLE_PLACE_QUERIES,
  buildCandidate,
  buildGoogleCandidate,
  buildCitySweepAreas,
  parseArgs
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
  assert.match(ownerSource, /const directoryBusinesses = allBusinesses\.filter\(b => Boolean\(b\.id\) && listingHasContactChannels\(b\)\);/);
  assert.match(ownerSource, /listingWhatsAppUrl\(business\)/);
  assert.doesNotMatch(ownerSource, /openPhoneCaptureModal|savePhoneAndConnect|phoneCaptureTarget/);
  assert.doesNotMatch(indexSource, /phone-capture-modal|phone-modal-input|Add Phone \/ WhatsApp/);
  assert.match(indexSource, /Only shops with a verified African mobile number appear in the directory/);
});

test("every flag the nightly workflow passes is honoured", () => {
  const options = parseArgs([
    "--max-per-area", "80",
    "--all-cities",
    "--max-new", "600",
    "--timeout-ms=300000",
    "--max-retries=4",
    "--delay-ms=4000"
  ]);
  assert.equal(options.maxPerArea, 80);
  assert.equal(options.allCities, true);
  assert.equal(options.maxNew, 600);
  assert.equal(options.timeoutMs, 300000, "--timeout-ms was silently ignored");
  assert.equal(options.maxRetries, 4);
  assert.equal(options.delayMs, 4000);
});

test("the city sweep covers all 54 African countries, not just Nigeria", () => {
  const areas = buildCitySweepAreas(AREAS);
  assert.ok(areas.length > 300, `expected a continent-wide sweep, got ${areas.length} areas`);
  const priorityNames = new Set(AREAS.map(area => area.area));
  for (const area of areas) {
    assert.ok(!priorityNames.has(area.area), `${area.area} is already a priority hub`);
    assert.equal(area.bbox.length, 4);
    const [south, west, north, east] = area.bbox;
    assert.ok(south < north && west < east, `${area.area} bbox is inverted`);
    assert.ok(south > -36 && north < 38, `${area.area} bbox is outside Africa (latitude)`);
    assert.ok(west > -26 && east < 58, `${area.area} bbox is outside Africa (longitude)`);
    assert.ok(area.countryCode, `${area.area} has no country code`);
    assert.ok(area.dial, `${area.area} has no dialling code`);
  }
  const countries = new Set(areas.map(area => area.country));
  assert.equal(countries.size, 54, `expected 54 countries, got ${countries.size}`);
  for (const expected of ["Ghana", "Kenya", "South Africa", "Egypt", "Ethiopia", "Tanzania", "Uganda", "Rwanda", "Morocco", "Senegal"]) {
    assert.ok(countries.has(expected), `${expected} is missing from the sweep`);
  }
});

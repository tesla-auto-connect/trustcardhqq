const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  AFRICA_COUNTRIES,
  AFRICA_CITIES,
  findCountry,
  countryForCity,
  citiesForCountry,
  googleMapsSearchUrl
} = require("../../scripts/africa_geo.mjs");
const {
  AFRICA_DIAL_CODES,
  normalizeAfricanPhone,
  isAfricanMobile,
  phoneCountry,
  whatsappUrlFor
} = require("../../scripts/africa_phone.mjs");

const readRepoFile = (name) => fs.readFileSync(path.join(__dirname, "..", "..", name), "utf8");

test("the geo dataset covers all 54 African countries with commercial cities", () => {
  assert.equal(AFRICA_COUNTRIES.length, 54);
  const codes = new Set(AFRICA_COUNTRIES.map(item => item.code));
  assert.equal(codes.size, 54, "country codes must be unique");
  const dials = AFRICA_COUNTRIES.map(item => item.dial);
  assert.equal(new Set(dials).size, 54, "dialling codes must be unique");
  for (const item of AFRICA_COUNTRIES) {
    assert.ok(item.cities.length > 0, `${item.name} has no cities`);
    assert.match(item.dial, /^2[0-9]{1,2}$/, `${item.name} has a non-African dialling code`);
    for (const city of item.cities) {
      assert.ok(Number.isFinite(city.lat) && Number.isFinite(city.lon), `${city.name} has no coordinates`);
      assert.ok(city.lat > -36 && city.lat < 38, `${city.name} latitude is outside Africa`);
      assert.ok(city.lon > -26 && city.lon < 58, `${city.name} longitude is outside Africa`);
    }
  }
  assert.ok(AFRICA_CITIES.length > 300, `expected 300+ cities, got ${AFRICA_CITIES.length}`);
  for (const expected of ["Nigeria", "Ghana", "Kenya", "South Africa", "Egypt", "Ethiopia", "Tanzania", "Uganda", "Rwanda", "Morocco", "Senegal"]) {
    assert.ok(AFRICA_COUNTRIES.some(item => item.name === expected), `${expected} is missing`);
  }
  // Nigeria keeps its 37-state structure, so its cities come from nigeria_geo.
  assert.ok(citiesForCountry("Nigeria").length > 100);
});

test("country lookups work by name, code and city", () => {
  assert.equal(findCountry("ghana").code, "GH");
  assert.equal(findCountry("KE").name, "Kenya");
  assert.equal(findCountry("South Africa").dial, "27");
  assert.equal(findCountry("Atlantis"), null);
  assert.equal(countryForCity("Kumasi"), "Ghana");
  assert.equal(countryForCity("Nairobi"), "Kenya");
  assert.equal(countryForCity("Ikeja"), "Nigeria");
  assert.match(googleMapsSearchUrl({ name: "Shop", city: "Accra", country: "Ghana" }), /Ghana/);
});

test("every African dialling code has a mobile rule", () => {
  assert.equal(AFRICA_DIAL_CODES.length, 54);
  for (const entry of AFRICA_DIAL_CODES) {
    assert.ok(Array.isArray(entry.nsn) && entry.nsn[0] <= entry.nsn[1], `${entry.country} has a bad length range`);
  }
});

test("international mobile numbers are accepted and normalised to E.164", () => {
  const cases = [
    ["+234 803 123 4567", {}, "2348031234567"],
    ["08031234567", { country: "NG" }, "2348031234567"],
    ["+233 24 412 3456", {}, "233244123456"],
    ["0244123456", { country: "GH" }, "233244123456"],
    ["+254 712 345 678", {}, "254712345678"],
    ["0712345678", { country: "KE" }, "254712345678"],
    ["+27 82 123 4567", {}, "27821234567"],
    ["+20 100 123 4567", {}, "201001234567"],
    ["+251 91 123 4567", {}, "251911234567"],
    ["+255 712 345 678", {}, "255712345678"],
    ["+256 772 123 456", {}, "256772123456"],
    ["+250 788 123 456", {}, "250788123456"],
    ["+212 661 234 567", {}, "212661234567"],
    ["+221 77 123 4567", {}, "221771234567"]
  ];
  for (const [value, options, expected] of cases) {
    assert.equal(normalizeAfricanPhone(value, options), expected, `${value} should normalise to ${expected}`);
  }
  assert.equal(phoneCountry("2348031234567").country, "Nigeria");
  assert.equal(phoneCountry("254712345678").country, "Kenya");
});

test("landlines, short codes and non-African numbers are rejected", () => {
  const rejected = [
    ["+254 20 222 3333", {}],
    ["+20 2 1234 5678", {}],
    ["+1 415 555 0100", {}],
    ["+44 20 7946 0958", {}],
    ["0123456", { country: "NG" }],
    ["", {}],
    ["not a phone", {}]
  ];
  for (const [value, options] of rejected) {
    assert.equal(normalizeAfricanPhone(value, options), "", `${value} must be rejected`);
    assert.equal(isAfricanMobile(value, options), false);
  }
});

test("WhatsApp links are built from the normalised number", () => {
  assert.equal(whatsappUrlFor("2348031234567"), "https://wa.me/2348031234567");
  assert.match(whatsappUrlFor("2348031234567", "Hi there"), /^https:\/\/wa\.me\/2348031234567\?text=Hi%20there$/);
  assert.equal(whatsappUrlFor(""), "");
});

test("the directory only shows listings that carry both a phone and a WhatsApp number", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /function listingHasContactChannels\(business\) \{\s*return Boolean\(listingPhone\(business\)\) && Boolean\(listingWhatsApp\(business\)\);/);
  assert.match(owner, /const directoryBusinesses = allBusinesses\.filter\(b => Boolean\(b\.id\) && listingHasContactChannels\(b\)\);/);
  assert.doesNotMatch(owner, /NIGERIAN_MOBILE_PREFIXES|sanitizeNigerianPhone/);
});

test("the directory can be filtered by country and by 4+ stars", () => {
  const owner = readRepoFile("owner.js");
  const index = readRepoFile("index.html");
  assert.match(owner, /const country = document\.getElementById\("filter-country"\)\?\.value \|\| currentDirectoryRoute\.country \|\| "";/);
  assert.match(owner, /\(!country \|\| listingCountry\(b\) === country \|\| listingCountryCode\(b\) === country\)/);
  assert.match(owner, /const minRating = document\.getElementById\("filter-rating"\)\?\.checked \? 4 : 0;/);
  assert.match(owner, /\(!minRating \|\| businessRating\(b\) >= minRating\)/);
  assert.match(index, /id="filter-rating"/);
  assert.match(index, /4\+ Stars Only/);
  assert.match(index, /All African Countries/);
});

test("reviews are written to the business subcollection and move the aggregate", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /const reviewRef = doc\(db, "businesses", reviewBusinessId, "reviews", reviewId\);/);
  assert.doesNotMatch(owner, /doc\(db, "business_reviews", reviewId\)/);
  assert.match(owner, /transaction\.update\(businessRef, \{\s*averageRating: nextRatingAverage,\s*ratingAverage: nextRatingAverage,\s*reviewCount: nextReviewCount/);
  assert.match(owner, /window\.adminDeleteReview = async \(businessId, reviewId\)/);
  assert.match(owner, /function recalculateReviewAggregate\(ratings\)/);
  assert.match(owner, /function starRatingMarkup\(business/);
});

test("firestore.rules guard the review subcollection, the aggregate and African numbers", () => {
  const rules = readRepoFile("firestore.rules");
  assert.match(rules, /match \/reviews\/\{reviewId\} \{/);
  assert.match(rules, /allow create: if validBusinessReview\(businessId, reviewId\);/);
  assert.match(rules, /function validBusinessReview\(businessId, reviewId\)/);
  assert.match(rules, /request\.resource\.data\.businessId == businessId/);
  assert.match(rules, /function adminReviewAggregateUpdate\(\)/);
  assert.match(rules, /function reviewAggregateFields\(\)/);
  assert.match(rules, /"ratingAverage", "averageRating", "reviewCount", "reviewAggregatesUpdatedAt"/);
  assert.match(rules, /function validAfricanMobile\(value\)/);
  assert.match(rules, /\^\(\(20\|27\)\[0-9\]\{8,9\}\|2\[0-9\]\{2\}\[0-9\]\{7,9\}\)\$/);
  assert.doesNotMatch(rules, /\^234\(70\|80\|81\|90\|91\)\[0-9\]\{8\}\$/);
});

test("the nightly workflow sweeps all Africa in resumable batches", () => {
  const workflow = readRepoFile(".github/workflows/auto-import.yml");
  assert.match(workflow, /--all-cities/);
  assert.match(workflow, /max_new/);
  assert.match(workflow, /cron: "0 1 \* \* \*"/);
});

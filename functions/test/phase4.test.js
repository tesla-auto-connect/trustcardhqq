const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildStaticSeoPages } = require("../sitemap.js");

const repoRoot = path.join(__dirname, "..", "..");
const readRepoFile = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

const listings = [
  {
    id: "gh-1", name: "Kholibea Designs", slug: "kholibea-designs", country: "Ghana",
    hub: "Tema", category: "Fashion Designer & Tailor", address: "Community 1, Tema",
    whatsapp: "233241234567", ratingAverage: 5, reviewCount: 4, description: "Custom bridal and corporate wear."
  },
  {
    id: "ng-1", name: "Twins Comm Tech", country: "Nigeria", hub: "Nnewi",
    category: "Solar & Inverter Sales", address: "14 Nkwo Nnewi", phone: "2348031234567"
  }
];

test("static SEO pages give every business and landing route a crawlable path", () => {
  const { businessPages, landingPages } = buildStaticSeoPages(listings);
  assert.deepEqual(businessPages.map(page => page.path), [
    "/business/kholibea-designs",
    "/business/twins-comm-tech"
  ]);
  assert.ok(businessPages.every(page => !page.path.includes("?id=")), "clean URLs never expose document ids");
  assert.ok(landingPages.some(page => page.path === "/fashion-designers/tema"));
  assert.ok(landingPages.some(page => page.path === "/solar/nnewi"));
  const ghana = businessPages.find(page => page.business.id === "gh-1");
  assert.match(ghana.title, /Kholibea Designs in Tema, Ghana/);
  assert.equal(ghana.business.seoSlug, "kholibea-designs");
});

test("static SEO builder emits title, meta, canonical, LocalBusiness and reviews", () => {
  const builder = readRepoFile("scripts/build-sitemap.mjs");
  assert.match(builder, /<title>\$\{escapeHtml\(page\.title\)\}<\/title>/);
  assert.match(builder, /<meta name="description"/);
  assert.match(builder, /<link rel="canonical"/);
  assert.match(builder, /<meta property="og:title"/);
  assert.match(builder, /"@type": "LocalBusiness"/);
  assert.match(builder, /"@type": "AggregateRating"/);
  assert.match(builder, /bestRating: 5/);
  assert.match(builder, /addressCountry/);
  assert.match(builder, /"@type": "ItemList"/);
  assert.match(builder, /"@graph"/);
  assert.match(builder, /\.\.\.page\.businesses\.map\(\(business\) => localBusinessNode\(business, page\.path\)\)/);
  assert.match(builder, /writeSeoPage/);
  assert.match(builder, /\$\{route\}\.html/);
  assert.match(builder, /swiftfindShellBooted/);
  assert.match(builder, /document\.write\(html\)/);
});

test("product catalogs cap at ten items and expose the requested fields", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /MAX_OWNER_PRODUCTS = 10/);
  assert.match(owner, /currency: "NGN"/);
  assert.match(owner, /image_url: /);
  assert.match(owner, /productKycStatus/);
  const backend = readRepoFile("functions/products.js");
  assert.match(backend, /const MAX_PRODUCTS_PER_SELLER = 10;/);
  const rules = readRepoFile("firestore.rules");
  assert.match(rules, /request\.resource\.data\.currency == "NGN"/);
  assert.match(rules, /request\.resource\.data\.image_url is string/);
  assert.match(rules, /function claimedBusinessOwner\(businessId\)/);
  assert.match(rules, /kyc_status in \["verified", "claimed_owner"\]/);
});

test("homepage stays a directory while vendor services live on /services", () => {
  const index = readRepoFile("index.html");
  const homeStart = index.indexOf('id="view-home"');
  const homeEnd = index.indexOf('id="view-feed"');
  const home = index.slice(homeStart, homeEnd);
  assert.doesNotMatch(home, /Custom Business Website/);
  assert.doesNotMatch(home, /Google Maps & WhatsApp Catalog/);
  const servicesStart = index.indexOf('id="view-services"');
  const servicesEnd = index.indexOf('id="view-auth"');
  const services = index.slice(servicesStart, servicesEnd);
  assert.match(services, /Custom Business Website/);
  assert.match(services, /Google Maps & WhatsApp Catalog/);
  assert.match(index, /support@swiftfindhq\.com\.ng/);
  assert.doesNotMatch(index, /victoraustin09967@gmail\.com/);
  assert.match(index, /Nigeria &amp; Africa · verified local businesses/);
  assert.match(index, /✅ Link copied!/);
});

test("verification is admin-only while payment toggles featured placement", () => {
  const owner = readRepoFile("owner.js");
  const rules = readRepoFile("firestore.rules");
  assert.match(owner, /async function adminSetFeaturedPlacement/);
  assert.match(owner, /is_featured: true/);
  assert.match(owner, /is_verified: true/);
  assert.match(rules, /function ownerSelfServeFeaturedPlacement\(\)/);
  const businessRule = rules.slice(rules.indexOf("match /businesses/{businessId}"), rules.indexOf("match /products/"));
  assert.match(businessRule, /ownerSelfServeFeaturedPlacement\(\)/);
  assert.doesNotMatch(businessRule, /ownerSelfServeBadgeRenewal\(\)/);
});

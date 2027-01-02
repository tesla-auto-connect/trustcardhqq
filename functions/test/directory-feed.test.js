const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const readRepoFile = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("public directory ships a static fallback feed", () => {
  const feed = JSON.parse(readRepoFile("data/listings.json"));
  assert.ok(Array.isArray(feed.listings));
  assert.ok(feed.listings.length > 100);
  assert.equal(feed.count, feed.listings.length);
  for (const listing of feed.listings.slice(0, 25)) {
    assert.ok(listing.name);
    assert.ok(listing.slug);
    assert.match(listing.phone, /^[1-9]\d{7,14}$/);
    assert.ok(!String(listing.ownerEmail || "").includes("@"));
  }
});

test("sitemap build refreshes the static feed", () => {
  const source = readRepoFile("scripts/build-sitemap.mjs");
  assert.match(source, /async function writeListingFeed/);
  assert.match(source, /writeFile\(path\.join\(feedDir, "listings\.json"\)/);
  assert.match(source, /await writeListingFeed\(businesses\)/);
});

test("directory reads are cached, bounded and quota-aware", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /const DIRECTORY_CACHE_TTL_MS = 15 \* 60 \* 1000/);
  assert.match(owner, /const STATIC_FEED_URL = "\/data\/listings\.json"/);
  assert.match(owner, /function isQuotaExhaustedError/);
  assert.match(owner, /loadStaticDirectoryFeed/);
  assert.match(owner, /fetchBusinessPage/);
  assert.match(owner, /pageSize: DIRECTORY_PAGE_SIZE/);
  assert.match(readRepoFile("supabase/db.js"), /\.range\(from, to\)/);
  assert.doesNotMatch(owner, /getDocs\(collection\(db, "businesses"\)\)/);
  assert.match(owner, /visibleBusinesses = filtered\.slice\(0, visibleDirectoryLimit\)/);
});

test("directory render and cached claims resolve without undefined identifiers", () => {
  const owner = readRepoFile("owner.js");
  // The price list lives inside the profile card, so the loader must run after
  // the card markup is in the document or the placeholder never resolves.
  const renderStart = owner.indexOf("window.renderLiveDirectory = () => {");
  const cardPaint = owner.indexOf("paintCardProductStrips();", renderStart);
  const priceList = owner.indexOf("void loadProfileProducts(", renderStart);
  assert.ok(cardPaint > renderStart && priceList > cardPaint, "the price list must paint after the card markup");
  assert.match(owner, /async function resolveStaticBusinessId/);
  assert.match(owner, /String\(businessId \|\| ""\)\.startsWith\("static:"\)/);
  assert.match(owner, /!staticDirectoryFeed\.length/);
});

test("legacy app.js has no Firestore directory query to optimise", () => {
  const app = readRepoFile("app.js");
  assert.doesNotMatch(app, /firebase-firestore|getDocs\(|onSnapshot\(/);
});

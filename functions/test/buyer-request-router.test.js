const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const owner = fs.readFileSync(path.join(__dirname, "..", "..", "owner.js"), "utf8");
const index = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
const dbLayer = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "db.js"), "utf8");

// The router lives in owner.js, which touches the DOM at import time, so the
// pure ranking helpers are lifted out and run against stubbed lookups that
// mirror the real ones.
function loadRouter() {
  const start = owner.indexOf("function buyerRequestKeywordTerms");
  const end = owner.indexOf("async function matchBuyerRequestVendors");
  assert.ok(start > 0 && end > start, "the buyer request router moved");
  const stopwordsStart = owner.indexOf("const BUYER_REQUEST_STOPWORDS");
  const stopwords = owner.slice(stopwordsStart, owner.indexOf("]);", stopwordsStart) + 3);
  const source = owner.slice(start, end);
  const stubs = `
    ${stopwords}
    const BUYER_REQUEST_MAX_VENDORS = 5;
    const normalizeLeadKey = value => String(value || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
    const businessCityLabel = business => business?.hub || business?.city || "";
    const cityNameMatches = (candidate, wanted) => {
      const wantedKey = normalizeLeadKey(wanted);
      if (!wantedKey) return true;
      const candidateKey = normalizeLeadKey(candidate);
      if (!candidateKey) return false;
      return candidateKey === wantedKey || candidateKey.includes(wantedKey) || wantedKey.includes(candidateKey);
    };
    const matchesCategorySelection = (business, value) => !value || business?.category === value;
    const listingHasWhatsApp = business => Boolean(business?.whatsapp);
    const isLeadEligibleVendor = business => Boolean(business?.is_top_verified) && listingHasWhatsApp(business);
  `;
  return new Function(`${stubs}\n${source}\nreturn { buyerRequestKeywordTerms, buyerRequestKeywordScore, rankBuyerRequestVendors };`)();
}

const router = loadRouter();

const shop = (overrides) => ({
  id: overrides.id,
  name: overrides.name || overrides.id,
  city: overrides.city || "Onitsha",
  category: overrides.category || "Auto Spare Parts & Accessories",
  description: overrides.description || "",
  whatsapp: "whatsapp" in overrides ? overrides.whatsapp : "2348030000000",
  is_top_verified: Boolean(overrides.is_top_verified),
  ratingAverage: overrides.ratingAverage || 0
});

test("the keyword pass drops filler words and keeps the nouns", () => {
  assert.deepEqual(router.buyerRequestKeywordTerms("I urgently need an iPhone 13 screen today"), ["iphone", "screen"]);
  assert.deepEqual(router.buyerRequestKeywordTerms("please"), []);
  const business = { name: "Screen Fixers", category: "Phone & Laptop Repairs", description: "iPhone screens" };
  assert.equal(router.buyerRequestKeywordScore(business, ["iphone", "screen"]), 2);
});

test("Top Verified shops come first, then the keyword-matching WhatsApp shops fill the list", () => {
  const verified = shop({ id: "v1", name: "Verified Motors", is_top_verified: true });
  const keywordMatch = shop({ id: "k1", name: "Ikeja Brake World", description: "brake pads and linings" });
  const noMatch = shop({ id: "n1", name: "Corner Shop", description: "provisions" });
  const noPhone = shop({ id: "p1", name: "Phone-less Brakes", description: "brake pads", whatsapp: "" });

  const picked = router.rankBuyerRequestVendors({
    cityRows: [noMatch, keywordMatch, verified, noPhone],
    city: "Onitsha",
    requestDetails: "brake pads"
  });

  assert.equal(picked[0].id, "v1", "the verified shop leads");
  assert.equal(picked[1].id, "k1", "the keyword match is next");
  assert.equal(picked[2].id, "n1", "the list still fills with contactable shops");
  assert.ok(!picked.some(business => business.id === "p1"), "a shop without WhatsApp is never routed");
});

test("the fallback fills up to five shops even when nothing matches the keyword", () => {
  const rows = Array.from({ length: 8 }, (_, index) => shop({ id: `s${index}`, name: `Shop ${index}`, description: "cement" }));
  const picked = router.rankBuyerRequestVendors({ cityRows: rows, city: "Onitsha", requestDetails: "tractor tyres" });
  assert.equal(picked.length, 5);
});

test("verified shops that match the keyword outrank verified shops that do not", () => {
  const matching = shop({ id: "vm", name: "Brake Hub", is_top_verified: true, description: "brake pads" });
  const other = shop({ id: "vo", name: "Aaa Motors", is_top_verified: true, description: "engine oil" });
  const picked = router.rankBuyerRequestVendors({ cityRows: [other, matching], city: "Onitsha", requestDetails: "brake pads" });
  assert.deepEqual(picked.map(business => business.id), ["vm", "vo"]);
});

test("shops outside the chosen city are never routed", () => {
  const picked = router.rankBuyerRequestVendors({
    cityRows: [shop({ id: "lagos", name: "Lagos Shop", city: "Lagos" })],
    city: "Onitsha",
    requestDetails: "brake pads"
  });
  assert.deepEqual(picked, []);
});

test("the modal renders matched shops with a pre-filled WhatsApp link", () => {
  assert.match(index, /<div id="buyer-request-matches"[^>]*aria-live="polite"><\/div>/);
  assert.match(owner, /Hi \$\{name\}, I found you on Swift Find HQ\. I'm looking for: \$\{need\}/);
  assert.match(owner, /function renderBuyerRequestMatches\(\{ vendors = \[\], city = "", requestDetails = "" \} = \{\}\)/);
  assert.match(owner, /\$\{listingContactActionHtml\(business, "compact", \{ whatsappHref: href \}\)\}/);
  assert.match(owner, /bg-\[#109B5A\] text-\[12px\] font-extrabold text-white/, "the compact chat button keeps the emerald fill");
});

test("matching runs before the throttle so a stale block cannot hide the shops", () => {
  const submit = owner.slice(owner.indexOf("window.submitBuyerRequest = async (event) => {"), owner.indexOf("function updateDirectoryMetadata"));
  const matchAt = submit.indexOf("matchBuyerRequestVendors({ city, category, requestDetails })");
  const throttleAt = submit.indexOf("localStorage.getItem(BUYER_REQUEST_THROTTLE_KEY)");
  assert.ok(matchAt > 0 && throttleAt > matchAt, "the shops are resolved first");
  assert.match(submit, /renderBuyerRequestMatches\(\{ vendors, city, requestDetails \}\);/);
  assert.doesNotMatch(submit, /Please wait a few minutes before broadcasting/, "a throttle no longer blanks the router");
});

test("a signed-out browser can still queue the request through the gateway", () => {
  // owner.js feeds "" into the token provider when nobody is signed in, so a
  // bare tokenProvider().catch() threw and every anonymous write failed.
  assert.doesNotMatch(dbLayer, /tokenProvider\(\)\.catch/);
  assert.match(dbLayer, /const token = await Promise\.resolve\(\)\.then\(\(\) => tokenProvider\(\)\)\.catch\(\(\) => ""\);/);
});

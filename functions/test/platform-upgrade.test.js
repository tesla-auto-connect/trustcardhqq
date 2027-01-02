// The platform upgrade in one suite: products belong to a listing, a card shows
// that shop's shelf, a buyer inquiry is attributed, a photo is generated for
// every listing, and the claim outreach closes the loop.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const load = (file) => import(pathToFileURL(path.join(repoRoot, file)).href);

const catalogue = () => load("services/aiCatalog.mjs");
const market = () => load("services/marketplace.mjs");
const image = () => load("supabase/functions/generate-listing-image/listing-image.mjs");
const outreach = () => load("supabase/functions/notify-listed-businesses/outreach.mjs");

test("every product carries the listing it belongs to", async () => {
  const { validateDraft, productBusinessId, isShopProduct } = await market();
  const draft = {
    title: "18-inch rechargeable standing fan",
    description: "Rechargeable fan with a solar input and eight hours of run time.",
    price: 68000,
    image_url: "/images/products/photo-appliances.jpg",
    sellerUid: "seller-1"
  };
  const missing = validateDraft({ ...draft, business_id: "" });
  assert.equal(missing.ok, false);
  assert.ok(missing.issues.includes("product_missing_business"));
  assert.equal(productBusinessId({ businessId: "biz-9" }), "biz-9");
  assert.equal(isShopProduct({ title: "no shop" }), false);

  // The database refuses an orphan too, and the marketplace join skips one.
  const schema = read("supabase/schema.sql");
  assert.match(schema, /create or replace function public\.products_require_business\(\)/);
  assert.match(schema, /create trigger products_require_business before insert on public\.products/);
  const escrow = read("supabase/escrow.sql");
  assert.doesNotMatch(escrow, /left join public\.businesses b on b\.id = p\.business_id\s*\n\s*where p\.status = 'active'/,
    "the catalogue query keeps an inner join, so an orphan never lists");
});

test("a shop shelf names its lowest price and its item count", async () => {
  const { shopProductSummary } = await market();
  const summary = shopProductSummary([
    { id: "p1", business_id: "b1", price: 68000, status: "active" },
    { id: "p2", business_id: "b1", price: 54500, status: "active" },
    { id: "p3", business_id: "b1", price: 145000, status: "active" },
    { id: "p4", business_id: "b1", price: 58000, status: "active" },
    { id: "p5", business_id: "b1", price: 99000, status: "active", in_stock: false },
    { id: "orphan", price: 1000, status: "active" }
  ]);
  assert.equal(summary.count, 4, "a sold-out row and an orphan are not counted");
  assert.equal(summary.fromLabel, "Items from ₦54,500");
  assert.equal(summary.viewLabel, "View Shop (4 Items)");
  assert.equal(summary.strip.length, 3);
  assert.equal(shopProductSummary([]).fromLabel, "");
});

test("the generated catalogue keeps three to four priced items per shop", async () => {
  const { buildAiProducts, CATALOG_TEMPLATES, AI_CATALOG_MIN, AI_CATALOG_MAX } = await catalogue();
  assert.equal(AI_CATALOG_MIN, 3);
  assert.equal(AI_CATALOG_MAX, 4);
  const shop = { id: "biz-elec-1", name: "Mega Electronics", category: "Electronics & Gadgets", city: "Nnewi" };
  const products = buildAiProducts({ business: shop });
  assert.ok(products.length >= 3 && products.length <= 4);
  for (const product of products) {
    assert.ok(Number(product.price) > 0);
    assert.equal(Number(product.price) % 500, 0, "prices stay on a 500 naira step");
  }
  // The flagship prices the shop actually quotes are pinned, not guessed.
  const shelf = JSON.stringify(CATALOG_TEMPLATES);
  for (const [title, price] of [
    ["solar rechargeable standing fan", 58000],
    ["Floor-standing water dispenser with cabinet", 145000],
    ["6-piece stainless steel cooking pot set", 54500],
    ["Plastic storage chair (set of 4)", 29500]
  ]) {
    assert.ok(shelf.includes(title), "the appliance shelf is missing " + title);
    assert.ok(shelf.includes(String(price)), "the appliance shelf has no price for " + title);
  }
});

test("a salon quotes braiding and wig work, not a product band", async () => {
  const { buildAiProducts, resolveNiche, CATALOG_TEMPLATES } = await catalogue();
  const salon = { id: "biz-salon-1", name: "Glam Hub", category: "Hair Salon & Barbing", city: "Port Harcourt" };
  assert.equal(resolveNiche(salon), "beauty");
  const prices = CATALOG_TEMPLATES.beauty.map(item => item.price).filter(Boolean);
  const hairWork = prices.filter(price => price >= 18000 && price <= 32000);
  assert.ok(hairWork.length >= 3, "braiding, locs and wig installs sit between 18,000 and 32,000");
  const products = buildAiProducts({ business: salon });
  for (const product of products) {
    assert.ok(product.price >= 12000, "a salon service never prices below the floor");
    assert.ok(product.price <= 90000);
  }
  // A tailor is still a tailor.
  assert.equal(resolveNiche({ category: "Fashion Designer & Tailor", name: "Zara Stitches", city: "Aba" }), "fashion");
});

test("every directory category lands on a shelf of its own trade", async () => {
  const { resolveNiche, CATALOG_TEMPLATES } = await catalogue();
  const { PRODUCT_PHOTOS } = await load("product-photos.js");
  const owner = read("owner.js");
  const categoriesBlock = /const CATEGORIES = \[([\s\S]*?)\];/.exec(owner)[1];
  const categories = [...categoriesBlock.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.ok(categories.length >= 30, "the directory catalogue went missing");

  const expected = {
    "Auto Spare Parts & Accessories": "auto_parts",
    "Auto Mechanic & Rewire": "auto_parts",
    "Vulcanizer & Tire Alignment": "auto_parts",
    "Phone & Laptop Repairs": "phones",
    Solar: "solar",
    "Solar & Inverter Sales": "solar",
    "Electronics & Gadgets": "electronics",
    "AC & Refrigerator Technician": "electronics",
    "Generator Repair & Servicing": "electronics",
    "Fashion Designer & Tailor": "fashion",
    "Hair Salon & Barbing": "beauty",
    "Makeup Artist & Gele": "beauty",
    "Carpentry & Furniture Making": "furniture",
    "Building Materials & Plumbing": "building",
    "Borehole Drilling & Water Treatment": "building",
    "Pharmacy & Patent Medicine": "health",
    "Hospitals & Clinics": "health",
    "Restaurants & Food": "food",
    "Catering & Event Planning": "food",
    "Supermarket & Provisions": "provisions",
    "Markets & Trading": "provisions",
    "Agro-Allied & Poultry": "agro",
    "Real Estate & Property Agent": "property",
    "Hotels & Guest Houses": "hospitality",
    "Logistics, Dispatch & Haulage": "services",
    "POS & Mobile Money Agent": "services",
    "Printing Press & Branding": "services",
    "Graphic Design & Web Development": "services",
    "Laundry & Dry Cleaning": "services"
  };
  for (const [category, niche] of Object.entries(expected)) {
    assert.equal(resolveNiche({ category, name: "Test shop", city: "Nnewi" }), niche, category + " is on the wrong shelf");
  }

  // Every category resolves to a niche with a stocked, photographed shelf.
  for (const category of categories) {
    const niche = resolveNiche({ category, name: "Test shop", city: "Nnewi" });
    const templates = CATALOG_TEMPLATES[niche];
    assert.ok(Array.isArray(templates) && templates.length >= 3, category + " resolves to an empty shelf");
    for (const item of templates) {
      assert.ok(PRODUCT_PHOTOS[item.photo], niche + ': "' + item.title + '" names a photo that does not ship');
      // A pinned price is the shop's own quote; an unpinned item draws from its band.
      if (item.price) {
        assert.equal(Number(item.price) % 500, 0, item.title + " is not on a 500 naira step");
        assert.ok(Number(item.price) >= item.band[0] && Number(item.price) <= item.band[1], item.title + " is outside its own band");
      }
      assert.ok(item.band[0] >= 1000, item.title + " is too cheap to be a real quote");
    }
  }
});

test("the directory card carries the shop shelf and the tier label", () => {
  const owner = read("owner.js");
  const cardStart = owner.indexOf("grid.innerHTML = visibleBusinesses.map(b => {");
  const card = owner.slice(cardStart, owner.indexOf('}).join("");', cardStart));
  assert.match(card, /data-card-products="\$\{escapeHtml\(b\.id \|\| ""\)\}"/, "the card reserves a shelf slot");
  assert.match(card, /const verifiedLabel = tierOneBadge \? "Tier 1 Verified" : "Verified";/);
  assert.match(owner, /function cardProductStripHtml\(business, products\) \{/);
  assert.match(owner, /Featured products \/ services/);
  assert.match(owner, /data-card-shop-link=/, "the shelf links to the shop page");
  assert.match(owner, /paintCardProductStrips\(\);/);
  assert.match(owner, /void loadShopProducts\(visibleBusinesses\.map/);
  assert.match(owner, /async function loadShopProducts\(businessIds = \[\]\) \{/);
});

test("the storefront prints the full price list and one quote button", () => {
  const owner = read("owner.js");
  assert.match(owner, /Shop Products &amp; Price List/);
  assert.match(owner, /window\.requestShopQuote = async \(businessRef, productId = ""\) => \{/);
  assert.match(owner, /data-request-quote="\$\{escapeHtml\(business\.id\)\}"/);
  assert.match(owner, /Request Quote \/ Message Shop/);
  // A buyer action is attributed before the conversation opens.
  assert.match(owner, /async function recordVendorInquiry\(\{ business, product = null, kind = "quote"/);
  assert.match(owner, /await insertInquiryEvent\(payload\)/);
  assert.match(owner, /void recordVendorInquiry\(\{ business, product, kind: product \? "product" : "quote" \}\)/);
});

test("the vendor dashboard reads its impact from the database", () => {
  const index = read("index.html");
  for (const id of ["business-impact-views", "business-impact-inquiries", "business-impact-closed", "business-impact-note"]) {
    assert.ok(index.includes('id="' + id + '"'), id + " is missing from the dashboard");
  }
  assert.match(index, /SwiftFind HQ Business Impact/);
  const owner = read("owner.js");
  assert.match(owner, /async function loadBusinessImpact\(businessId\) \{/);
  assert.match(owner, /const totals = await fetchVendorInquiryTotals\(businessId\);/);
  assert.match(owner, /businessImpactScorecard\(totals\)/);
  const db = read("supabase/db.js");
  assert.match(db, /export async function fetchVendorInquiryTotals\(businessId\) \{/);
  const schema = read("supabase/schema.sql");
  assert.match(schema, /create or replace function public\.vendor_inquiry_totals\(p_business_id text\)/);
  assert.match(schema, /grant execute on function public\.vendor_inquiry_totals\(text\) to anon, authenticated;/);
});

test("the listing photo prompt describes a real shop in the shop's own city", async () => {
  const { buildImagePrompt, shouldGenerate, listingImagePatch, imageObjectPath, isVendorUpload } = await image();
  const prompt = buildImagePrompt(
    { title: "18-inch rechargeable standing fan", category: "Electronics & Gadgets", condition: "Brand New" },
    { name: "Mega Electronics", city: "Nnewi", state: "Anambra" }
  );
  assert.match(prompt, /candid smartphone photograph/);
  assert.match(prompt, /Nnewi, Anambra/);
  assert.match(prompt, /Mega Electronics/);
  assert.match(prompt, /real small retail shop/);
  for (const forbidden of ["3D", "studio shot", "watermark", "sample photo"]) {
    assert.ok(prompt.includes(forbidden), "the prompt must rule out " + forbidden);
  }
  assert.equal(isVendorUpload("data:image/webp;base64,AAA"), true);
  assert.equal(isVendorUpload("/images/products/photo-appliances.jpg"), false);
  assert.equal(shouldGenerate({ image_url: "/images/products/photo-appliances.jpg" }), true);
  assert.equal(shouldGenerate({ image_url: "data:image/webp;base64,AAA" }), false, "a seller's own upload is kept");
  assert.equal(shouldGenerate({ aiImage: { url: "https://x.test/a.png" } }), false, "a saved generated photo is reused");
  assert.equal(shouldGenerate({ aiImage: { url: "https://x.test/a.png" } }, { force: true }), true);
  assert.equal(imageObjectPath("ai:static-zenzibar:6"), "ai/ai-static-zenzibar-6.png");
  const patch = listingImagePatch({ url: "https://cdn.test/a.png", generatedAt: "2027-01-02T00:00:00.000Z" }, { image_urls: ["/images/products/x.jpg"] });
  assert.equal(patch.image_url, "https://cdn.test/a.png");
  assert.deepEqual(patch.image_urls, ["https://cdn.test/a.png", "/images/products/x.jpg"]);
  assert.equal(patch.aiImage.url, "https://cdn.test/a.png");
});

test("the photo generator and the outreach run are deployed and gated", () => {
  const config = read("supabase/config.toml");
  for (const fn of ["generate-listing-image", "notify-listed-businesses"]) {
    assert.match(config, new RegExp("\\[functions\\." + fn + "\\]\\nverify_jwt = false"));
    assert.ok(fs.existsSync(path.join(repoRoot, "supabase", "functions", fn, "index.ts")), fn + " has no entry point");
  }
  const generator = read("supabase/functions/generate-listing-image/index.ts");
  assert.match(generator, /OPENAI_API_KEY/);
  assert.match(generator, /action === "backfill"/);
  assert.match(generator, /Only the seller can generate a photo for this listing/);
  assert.match(generator, /createBucket\(IMAGE_BUCKET, \{ public: true \}\)/);
  assert.match(generator, /service\.from\("products"\)\.update\(\{ data: nextData \}\)/);
  // The key stays server-side: the browser only ever calls the function.
  assert.doesNotMatch(read("owner.js"), /OPENAI_API_KEY/);
  assert.match(read("owner.js"), /await fetch\(`\$\{SUPABASE_FUNCTIONS_URL\}\/generate-listing-image`/);
  assert.ok(fs.existsSync(path.join(repoRoot, "scripts", "backfill-listing-images.mjs")), "the one-time backfill script is missing");
});

test("automated outreach skips the shops it must never message", async () => {
  const { outreachDecision, whatsappMessage, normalizeE164, newClaimToken, claimLink, outreachPatch } = await outreach();
  const now = Date.parse("2027-01-02T12:00:00.000Z");
  assert.equal(normalizeE164("0803 123 4567"), "2348031234567");
  assert.equal(normalizeE164("+234 803 123 4567"), "2348031234567");

  const due = outreachDecision({ id: "b1", name: "A", phone: "08031234567" }, { now });
  assert.equal(due.due, true);
  assert.equal(outreachDecision({ phone: "08031234567", ownerUid: "u1" }, { now }).reason, "claimed");
  assert.equal(outreachDecision({ phone: "08031234567", claimStatus: "claimed" }, { now }).reason, "claimed");
  assert.equal(outreachDecision({ phone: "08031234567", optedOut: true }, { now }).reason, "opted_out");
  assert.equal(outreachDecision({ phone: "" }, { now }).reason, "no_number");
  assert.equal(outreachDecision({ phone: "08031234567", lastNotifiedAt: new Date(now - 24 * 60 * 60 * 1000).toISOString() }, { now }).reason,
    "notified_recently", "a shop is not messaged twice inside 7 days");
  assert.equal(outreachDecision({ phone: "08031234567", lastNotifiedAt: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString() }, { now }).due, true);

  const token = newClaimToken(() => 0.5);
  assert.match(token, /^sf[a-z0-9]+$/);
  const link = claimLink(token);
  assert.ok(link.startsWith("https://swiftfindhq.com.ng/?claim="));
  const message = whatsappMessage({ name: "Mega Electronics", category: "Electronics", city: "Nnewi", state: "Anambra" }, link);
  assert.match(message, /Mega Electronics/);
  assert.match(message, /Nnewi, Anambra/);
  assert.ok(message.includes(link), "the invite carries the one-click claim link");

  const patch = outreachPatch({ notifyCount: 2 }, { now: new Date(now), channel: "whatsapp", token });
  assert.equal(patch.claimStatus, "invited");
  assert.equal(patch.notifyCount, 3);
  assert.equal(patch.claimToken, token);
  assert.equal(patch.lastNotifyChannel, "whatsapp");
});

test("a claim link claims the shop in one tap and nothing else", () => {
  const schema = read("supabase/schema.sql");
  assert.match(schema, /create or replace function public\.claim_business_with_token\(/);
  assert.match(schema, /'claimed', true,/);
  assert.match(schema, /grant execute on function public\.claim_business_with_token\(text, text, text, text\) to anon, authenticated;/);
  assert.doesNotMatch(schema.slice(schema.indexOf("claim_business_with_token")), /'verified', true|'isTopVerified', true/,
    "claiming a shop never grants the badge");

  const index = read("index.html");
  assert.match(index, /<section id="view-claim"/);
  for (const id of ["claim-shop-name", "claim-shop-meta", "claim-token-button", "claim-token-signin"]) {
    assert.ok(index.includes('id="' + id + '"'), id + " is missing from the claim screen");
  }
  const owner = read("owner.js");
  assert.match(owner, /async function maybeOpenClaimToken\(\) \{/);
  assert.match(owner, /window\.claimBusinessFromToken = async \(\) => \{/);
  assert.match(owner, /await claimBusinessWithToken\(pendingClaimToken, \{/);
  assert.match(owner, /if \(claimTokenFromUrl\(\)\) void maybeOpenClaimToken\(\);/);
  // A late repaint cannot hide the invite the shop was sent.
  assert.match(owner, /if \(pendingClaimToken && v !== "claim" && v !== "auth" && v !== "dashboard"\) v = "claim";/);
  // The manual invite carries the token when the shop has one.
  assert.match(owner, /const token = String\(business\?\.claimToken \|\| business\?\.claim_token \|\| ""\)\.trim\(\);/);
});

test("every marketplace card names the shop that sells the item", async () => {
  const marketplace = read("marketplace.js");
  const card = /function productCard\(product\) \{([\s\S]*?)\n\}/.exec(marketplace);
  assert.ok(card, "productCard moved; update this test");
  assert.match(card[1], /Sold by \$\{escapeHtml\(sellerName\)\}/);
  assert.match(card[1], /`\/vendor\/\$\{encodeURIComponent\(sellerRef\)\}`/);
  assert.doesNotMatch(card[1], /wa\.me|tel:|whatsapp|phone/i);
  assert.match(marketplace, /Sold by \$\{escapeHtml\(vendor\.name \|\| "SwiftFind seller"\)\}/);
  const { productCardModel } = await market();
  const model = productCardModel({
    title: "Knotless braids (hair included)",
    description: "Knotless braids with the hair included, booked in the salon.",
    price: 22000,
    image_url: "/images/products/photo-beauty.jpg",
    business_id: "biz-salon-1",
    sellerUid: "seller-1"
  });
  assert.equal(model.businessId, "biz-salon-1");
});

test("an inquiry row records the listing, the product and the buyer", async () => {
  const { buildInquiryPayload, businessImpactScorecard } = await market();
  const payload = buildInquiryPayload({ businessId: "biz-1", productId: "prod-1", buyerId: "buyer-1", kind: "product" });
  assert.deepEqual(
    { businessId: payload.businessId, listingId: payload.listingId, productId: payload.productId, buyerId: payload.buyerId, type: payload.type, status: payload.status },
    { businessId: "biz-1", listingId: "biz-1", productId: "prod-1", buyerId: "buyer-1", type: "product", status: "new" }
  );
  assert.throws(() => buildInquiryPayload({}), /needs the shop/);
  const score = businessImpactScorecard({ views: 120, inquiries: 8, closed: 3 });
  assert.deepEqual(score, { views: 120, inquiries: 8, closed: 3, answerRate: 38 });
  // A browser may open a thread; only the shop may close it.
  const fn = read("supabase/functions/db/index.ts");
  assert.match(fn, /op\.data = \{ \.\.\.payload, status: "new" \};/);
  assert.match(fn, /Only the shop can update this inquiry\./);
});

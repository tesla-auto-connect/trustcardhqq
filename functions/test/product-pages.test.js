const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const {
  buildProductSeoPages,
  productPagePath,
  productPageSlug,
  buildSitemapXml
} = require("../sitemap.js");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

const sellers = [
  {
    id: "biz-1", name: "Twins Comm Tech", slug: "twins-comm-tech", hub: "Nnewi", city: "Nnewi",
    state: "Anambra", country: "Nigeria", category: "Solar & Inverter Sales",
    phone: "2348031234567", whatsapp: "2348031234567", trust_status: "verified"
  },
  {
    id: "biz-2", name: "Suspended Shop", slug: "suspended-shop", hub: "Awka", city: "Awka",
    country: "Nigeria", category: "Solar & Inverter Sales", phone: "2348031234568",
    trust_status: "suspended"
  }
];

const products = [
  {
    id: "p-1700000000001", title: "1.5KVA Solar Inverter", category: "Solar & Inverter Sales",
    price: "185000", currency: "NGN", condition: "Brand New", business_id: "biz-1",
    business_name: "Twins Comm Tech", business_city: "Nnewi", status: "active", in_stock: true,
    image_url: "https://cdn.example.com/inverter.jpg",
    description: "Pure sine wave inverter with a one-year warranty and same-day installation."
  },
  {
    id: "p-1700000000002", title: "1.5KVA Solar Inverter", category: "Solar & Inverter Sales",
    price: "", condition: "UK Used", business_id: "biz-1", business_city: "Nnewi",
    status: "active", in_stock: false
  },
  {
    id: "p-1700000000003", title: "400W Panel", category: "Solar & Inverter Sales",
    price: "90000", business_id: "biz-2", business_city: "Awka", status: "active"
  },
  {
    id: "p-1700000000004", title: "Expired Item", category: "Solar & Inverter Sales",
    price: "1000", business_id: "biz-1", business_city: "Nnewi", status: "active",
    expires_at: "2020-01-01T00:00:00.000Z"
  },
  {
    id: "p-1700000000005", title: "Flagged Item", category: "Solar & Inverter Sales",
    price: "1000", business_id: "biz-1", business_city: "Nnewi", status: "flagged"
  }
];

test("product pages get a clean /product/<city>/<slug> path", () => {
  const pages = buildProductSeoPages(products, sellers);
  assert.deepEqual(pages.map(page => page.path), ["/product/nnewi/1-5kva-solar-inverter-hu0iat"]);
  const page = pages[0];
  assert.equal(page.type, "product");
  assert.equal(page.city, "Nnewi");
  assert.equal(page.product.price, 185000);
  assert.match(page.title, /1\.5KVA Solar Inverter in Nnewi — ₦185,000 \| SwiftFind HQ/);
  assert.equal(page.seller.id, "biz-1");
});

test("sold out, expired, flagged products and suspended sellers are never published", () => {
  const pages = buildProductSeoPages(products, sellers);
  const paths = pages.map(page => page.path);
  assert.ok(!paths.some(path => /400w-panel/.test(path)), "a suspended seller's stock is hidden");
  assert.ok(!paths.some(path => /expired-item|flagged-item/.test(path)));
  assert.equal(pages.length, 1);
});

test("a price-less listing does not invent a price", () => {
  const [page] = buildProductSeoPages([{ ...products[0], id: "p-9", price: "Negotiable" }], sellers);
  assert.equal(page.product.price, 0);
  assert.doesNotMatch(page.title, /₦/);
});

test("the static pages and the SPA agree on the product slug", () => {
  const owner = read("owner.js");
  assert.match(owner, /function productRouteId\(product\) \{\s*const raw = String\(product\?\.id \|\| ""\);/, "the route id hashes the whole id");
  assert.match(owner, /hash = Math\.imul\(hash, 16777619\);/, "the SPA uses the same FNV step as the sitemap");
  assert.match(owner, /return \(hash >>> 0\)\.toString\(36\)\.padStart\(6, "0"\)\.slice\(-6\);/, "the SPA returns the same tail");
  assert.match(owner, /function productPageSlug\(product\) \{\s*const title = directorySlug\(product\?\.title \|\| product\?\.name \|\| "item"\) \|\| "item";\s*return `\$\{title\}-\$\{productRouteId\(product\)\}`;/);
  assert.match(owner, /return `\/product\/\$\{city\}\/\$\{productPageSlug\(product\)\}`;/);
  assert.equal(productPageSlug(products[0]), "1-5kva-solar-inverter-hu0iat");
  assert.equal(productPagePath(products[0]), "/product/nnewi/1-5kva-solar-inverter-hu0iat");
});

test("two shops whose ids share a suffix never share a product URL", () => {
  // Ids that end in the same word used to truncate to the same six characters,
  // so the second shop's item overwrote the first in the sitemap.
  const make = (id) => ({ id, title: "Rice 50kg long grain", business_city: "Abuja", price: 48000, status: "active" });
  const ids = ["ai:abuja-market:1", "ai:abuja-market:2", "ai:kaduna-market:1", "ai:abuja-market:3"];
  const paths = ids.map((id) => productPagePath(make(id)));
  assert.equal(new Set(paths).size, paths.length, "every product keeps its own URL");
  assert.match(paths[0], /^\/product\/abuja\/rice-50kg-long-grain-[a-z0-9]{6}$/);
});

test("sitemap builder writes crawlable product pages with OpenGraph and Product JSON-LD", () => {
  const builder = read("scripts/build-sitemap.mjs");
  assert.match(builder, /buildProductSeoPages/);
  assert.match(builder, /const productPages = buildProductSeoPages\(await loadProducts\(\), businesses\);/);
  assert.match(builder, /buildSitemapXml\(businesses, productPages\.map\(\(page\) => page\.path\)\)/);
  assert.match(builder, /const seoPages = \[\.\.\.businessPages, \.\.\.landingPages, \.\.\.productPages\];/, "the manifest tracks product routes too");
  assert.match(builder, /async function loadProducts\(\)/, "products come from the live table");
  assert.match(builder, /url\.searchParams\.set\("status", "eq\.active"\)/);
  assert.match(builder, /<meta property="og:type" content="\$\{isProduct \? "product"/);
  assert.match(builder, /<meta property="product:price:amount" content="\$\{page\.product\.price\}">/);
  assert.match(builder, /<meta property="product:price:currency"/);
  assert.match(builder, /function productJsonLd\(page\)/);
  assert.match(builder, /"@type": "Product"/);
  assert.match(builder, /"@type": "Offer"/);
  assert.match(builder, /https:\/\/schema\.org\/InStock/);
  assert.match(builder, /isProduct \? productJsonLd\(page\) : isBusiness \? businessJsonLd\(page\) : landingJsonLd\(page\)/);
  assert.match(builder, /whatsappPhone\.replace\(\/\[\^0-9\]\/g, ""\)/, "the product CTA reuses the seller's WhatsApp number");
});

test("product routes reach the sitemap XML", () => {
  const xml = buildSitemapXml(sellers, ["/product/nnewi/1-5kva-solar-inverter-hu0iat", "not-a-path"]);
  assert.match(xml, /<loc>https:\/\/swiftfindhq\.com\.ng\/product\/nnewi\/1-5kva-solar-inverter-hu0iat<\/loc>/);
  assert.doesNotMatch(xml, /not-a-path/);
});

test("the SPA boots a product route into the live feed", () => {
  const owner = read("owner.js");
  const routes = read("services/routes.mjs");
  assert.match(routes, /if \(segments\[0\] === "product" && segments\[2\]\) \{/, "the router understands the product path");
  assert.match(routes, /route\.productSlug = segments\[2\] \|\| "";/);
  assert.match(owner, /if \(currentDirectoryRoute\.productSlug\) \{\s*window\.setTimeout\(\(\) => \{\s*if \(sfRouter\.isCurrent\(gen\)\) openProductRoute\(\);\s*\}, 0\);/);
  assert.match(owner, /async function openProductRoute\(slug = currentDirectoryRoute\.productSlug\)/);
  assert.match(owner, /window\.switchMarketplaceView\("feed"\);/);
  assert.match(owner, /focusedProductId = product\.id;/);
  assert.match(owner, /window\.openProductRoute = openProductRoute;/);
});

test("the feed links every card to its product page", () => {
  const owner = read("owner.js");
  assert.match(owner, /const page = productPagePath\(product\);/);
  assert.match(owner, /<a href="\$\{escapeHtml\(page\)\}" class="hover:text-emerald-700">\$\{escapeHtml\(product\.title\)\}<\/a>/);
});

test("the nearby fallback searches the state, then the country, then anywhere", async () => {
  const owner = read("owner.js");
  const { stateForCity } = await import(pathToFileURL(path.join(repoRoot, "scripts", "nigeria_geo.mjs")).href);
  const normalizeLeadKey = (value) => String(value || "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const start = owner.indexOf("function nearbyProductFallback(");
  const end = owner.indexOf("function nearbyProductNote(", start);
  assert.ok(start > 0 && end > start, "nearbyProductFallback moved; update this test");
  const factory = new Function("stateForCity", "normalizeLeadKey", `${owner.slice(start, end)}\nreturn nearbyProductFallback;`);
  const nearbyProductFallback = factory(stateForCity, normalizeLeadKey);

  const rows = [
    { product: { title: "Inverter", condition: "Brand New" }, city: "Onitsha", country: "Nigeria", state: "Anambra" },
    { product: { title: "Solar panel", condition: "Brand New" }, city: "Nnewi", country: "Nigeria", state: "Anambra" },
    { product: { title: "Inverter", condition: "Brand New" }, city: "Accra", country: "Ghana", state: "" }
  ];

  const exact = nearbyProductFallback(rows, { city: "Onitsha", condition: "Brand New" });
  assert.equal(exact.scope, "exact");
  assert.equal(exact.count, 1);

  const sameState = nearbyProductFallback(rows, { city: "Awka", condition: "Brand New" });
  assert.equal(sameState.scope, "state");
  assert.equal(sameState.state, "Anambra");
  assert.deepEqual(sameState.items.map(row => row.city), ["Onitsha", "Nnewi"]);
  assert.equal(sameState.count, 2);

  const otherCountry = nearbyProductFallback(rows, { city: "Tema", condition: "Brand New", country: "Ghana" });
  assert.equal(otherCountry.scope, "country");
  assert.deepEqual(otherCountry.items.map(row => row.city), ["Accra"]);

  const conditionMiss = nearbyProductFallback(rows, { city: "Accra", condition: "Refurbished" });
  assert.equal(conditionMiss.count, 0, "a condition nobody stocks stays empty");
  assert.deepEqual(conditionMiss.items, []);
});

test("the feed prints a plain sentence instead of an empty grid", () => {
  const owner = read("owner.js");
  assert.match(owner, /function nearbyProductNote\(fallback, \{ city = "", condition = "" \} = \{\}\)/);
  assert.match(owner, /No \$\{subject\}\$\{city \? ` in \$\{city\}` : ""\} yet — showing \$\{fallback\.count\} nearby/);
  assert.match(owner, /const note = document\.getElementById\("products-nearby-note"\);/);
  assert.match(owner, /empty\?\.classList\.toggle\("hidden", visible\.length > 0\);/);
  assert.match(read("index.html"), /id="products-nearby-note"/);
});

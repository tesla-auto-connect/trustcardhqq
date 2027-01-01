import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AI_CATALOG_MAX,
  AI_CATALOG_MIN,
  AI_CATALOG_SOURCE,
  CATALOG_TEMPLATES,
  PRICE_STEP_NGN,
  buildAiProducts,
  countFor,
  isGeneratedProduct,
  isPlaceholderProduct,
  planCatalogBackfill,
  priceFor,
  resolveNiche,
  seedFrom
} from "../../services/aiCatalog.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const SHOPS = {
  auto: { id: "biz-auto-1", name: "Chukwuma Motors", category: "Auto Spare Parts & Accessories", city: "Nnewi" },
  phones: { id: "biz-phone-1", name: "Ada Gadgets", category: "Phones & Gadgets", city: "Lagos" },
  solar: { id: "biz-solar-1", name: "Bright Solar", category: "Solar & Inverters", city: "Abuja" },
  electronics: { id: "biz-elec-1", name: "Mega Electronics", category: "Electronics", city: "Ikeja" },
  fashion: { id: "biz-fashion-1", name: "Zara Stitches", category: "Fashion & Tailoring", city: "Aba" },
  building: { id: "biz-build-1", name: "Chidi Building Materials", category: "Building Materials", city: "Onitsha" },
  provisions: { id: "biz-food-1", name: "Mama Ngozi Stores", category: "Provisions & Groceries", city: "Kano" }
};

test("each niche gets four to six products from its own catalogue", () => {
  for (const [label, business] of Object.entries(SHOPS)) {
    const products = buildAiProducts({ business });
    assert.ok(products.length >= AI_CATALOG_MIN && products.length <= AI_CATALOG_MAX, `${label}: ${products.length} products`);
    const titles = new Set(products.map(product => product.title));
    assert.equal(titles.size, products.length, `${label}: duplicate titles`);
    const niche = resolveNiche(business);
    const allowed = new Set(CATALOG_TEMPLATES[niche].map(item => item.title));
    products.forEach(product => {
      assert.ok(allowed.has(product.title), `${label}: "${product.title}" is not in the ${niche} catalogue`);
      assert.equal(product.niche, niche);
      assert.equal(product.source, AI_CATALOG_SOURCE);
    });
  }
});

test("the same shop always gets the same catalogue", () => {
  const first = buildAiProducts({ business: SHOPS.auto });
  const second = buildAiProducts({ business: SHOPS.auto });
  assert.deepEqual(first.map(product => product.title), second.map(product => product.title));
  assert.deepEqual(first.map(product => product.price), second.map(product => product.price));
  // A different shop draws a different hand.
  const other = buildAiProducts({ business: { ...SHOPS.auto, id: "biz-auto-2" } });
  assert.notDeepEqual(first.map(product => product.title), other.map(product => product.title));
});

test("prices stay inside the band, on a 500 step, and follow the city", () => {
  for (const business of Object.values(SHOPS)) {
    const niche = resolveNiche(business);
    for (const product of buildAiProducts({ business })) {
      const template = CATALOG_TEMPLATES[niche].find(item => item.title === product.title);
      const [low, high] = template.band;
      assert.ok(product.price >= low && product.price <= high, `${product.title} priced ${product.price} outside ${low}-${high}`);
      assert.equal(product.price % PRICE_STEP_NGN, 0, `${product.title} is not on a ${PRICE_STEP_NGN} step`);
      assert.ok(product.price >= 2500, `${product.title} is too cheap to be real`);
      assert.ok(product.description.length > 40, `${product.title} needs a real description`);
    }
  }
  // The factor slides the price inside the band, so it only shows up over a
  // spread of seeds — one seed can legitimately land on the same step.
  const band = [100000, 200000];
  const total = (city) => Array.from({ length: 24 }, (_, seed) => priceFor(band, { city, seed: seed + 1, index: 0 }))
    .reduce((sum, price) => sum + price, 0);
  const lagos = total("Lagos");
  const onitsha = total("Onitsha");
  const unknown = total("Umuahia");
  assert.ok(lagos > unknown, "Lagos carries a premium");
  assert.ok(onitsha < unknown, "Onitsha trades at a discount");
  Array.from({ length: 24 }, (_, seed) => seed + 1).forEach((seed) => {
    const price = priceFor(band, { city: "Lagos", seed, index: 0 });
    assert.ok(price >= 100000 && price <= 200000, `${price} left the band`);
  });
});

test("placeholders are recognised and replaced, and the backfill is idempotent", () => {
  assert.equal(isPlaceholderProduct({ title: "Item 1", price: 5000, description: "a real description here" }), true);
  assert.equal(isPlaceholderProduct({ title: "Test", price: 5000, description: "a real description here" }), true);
  assert.equal(isPlaceholderProduct({ title: "Sample", price: 0, description: "a real description here" }), true);
  assert.equal(isPlaceholderProduct({ title: "Test TV", price: 1, description: "a real description here" }), true);
  assert.equal(isPlaceholderProduct({ title: "Lorem ipsum dolor", price: 5000, description: "a real description here" }), true);
  assert.equal(isPlaceholderProduct({ title: "LG 43 inch TV", price: 250000, description: "Brand new sealed television with a one-year warranty." }), false);

  const business = SHOPS.phones;
  const junk = [
    { id: "p1", title: "Item 1", price: 0, description: "x" },
    { id: "p2", title: "Sample", price: 1, description: "sample" }
  ];
  const real = { id: "p3", title: "iPhone 13 Pro Max 256GB", price: 620000, description: "Clean UK used iPhone with a new battery fitted." };
  const first = planCatalogBackfill({ business, products: [...junk, real] });
  assert.equal(first.changed, true);
  assert.deepEqual(first.remove.sort(), ["p1", "p2"]);
  assert.ok(first.create.length >= 3, "the shop is topped up to a full catalogue");
  assert.ok(!first.create.some(row => row.title === real.title), "a real listing is never overwritten");

  // Feed the generated rows back in: nothing left to do.
  const settled = [real, ...first.create.map((row, index) => ({ ...row, id: `gen-${index}` }))];
  const second = planCatalogBackfill({ business, products: settled });
  assert.equal(second.changed, false);
  assert.equal(second.create.length, 0);
  assert.equal(second.remove.length, 0);

  // A shop that only has real listings gets topped up, not wiped.
  const topped = planCatalogBackfill({ business, products: [real] });
  assert.equal(topped.remove.length, 0);
  assert.ok(topped.create.length >= 1);
});

test("generated rows are identifiable per shop", () => {
  const business = SHOPS.solar;
  const rows = buildAiProducts({ business });
  rows.forEach(row => assert.equal(isGeneratedProduct({ ...row, id: "x" }, business), true));
  assert.equal(isGeneratedProduct({ source: AI_CATALOG_SOURCE }, null), true);
  assert.equal(isGeneratedProduct({ source: "vendor", title: "Inverter" }, business), false);
  assert.equal(seedFrom("biz-solar-1"), seedFrom("biz-solar-1"));
  assert.ok(countFor(seedFrom("biz-solar-1")) >= AI_CATALOG_MIN);
});

test("the sign-in pipeline asks for the catalogue once per session", () => {
  const pipelines = read("services/pipelines.mjs");
  assert.match(pipelines, /name: "catalog\.generate"/);
  assert.match(pipelines, /on: \[EVENTS\.SIGNED_IN\]/);
  assert.match(pipelines, /generateCatalogue/);
  const owner = read("owner.js");
  assert.match(owner, /generateCatalogue: async \(\{ uid \}\) => \{/);
  assert.match(owner, /if \(!plan\.changed\) return \{ created: 0, removed: 0 \};/);
});

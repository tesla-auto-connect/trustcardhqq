// Every shop shows a real picture of what it sells: a category-matched cover and
// four to six products that each carry their own photo. These tests fail if a
// template names a photo that does not ship, if a generated row loses its image,
// or if the plan stops being deterministic.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_TEMPLATES, buildAiProducts, productPhotoFor } from "../../services/aiCatalog.mjs";
import { productPhotoSource } from "../../product-photos.js";
import { PRODUCT_PHOTOS } from "../../product-photos.js";
import { businessCoverPhoto, businessHasOwnPhoto } from "../../services/business-photos.js";
import { buildCatalogPlan, buildCatalogProductRow, planBusiness, productIdFor } from "../../scripts/ai-catalog-plan.mjs";
import { productIsPublic } from "../../functions/sitemap.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const ships = (asset) => fs.existsSync(path.join(root, String(asset || "").replace(/^\//, "")));

const SHOPS = [
  { id: "biz-auto-1", name: "Chukwuma Motors", category: "Auto Spare Parts & Accessories", city: "Nnewi", state: "Anambra" },
  { id: "biz-auto-2", name: "Nnewi Motor Spares", category: "Auto Spare Parts & Accessories", city: "Nnewi", state: "Anambra" },
  { id: "biz-phone-1", name: "Ada Gadgets", category: "Phones & Gadgets", city: "Lagos", state: "Lagos" },
  { id: "biz-solar-1", name: "Bright Solar", category: "Solar & Inverters", city: "Abuja", state: "FCT" }
];

test("every catalogue template names a product photo that ships", () => {
  const missing = [];
  for (const [niche, templates] of Object.entries(CATALOG_TEMPLATES)) {
    for (const item of templates) {
      assert.ok(item.photo, `${niche}: "${item.title}" has no photo key`);
      assert.ok(PRODUCT_PHOTOS[item.photo], `${niche}: "${item.title}" names unknown photo ${item.photo}`);
      assert.ok(ships(PRODUCT_PHOTOS[item.photo]), `${item.photo} points at a missing file`);
    }
  }
  assert.deepEqual(missing, []);
});

test("a generated row carries its own picture, not a keyword guess", () => {
  const [row] = buildAiProducts({ business: SHOPS[0], count: 6 });
  assert.match(row.image, /^\/images\/products\/.+\.(?:jpe?g|png|webp)$/);
  assert.ok(ships(row.image), "the row points at a file that exists");
  assert.ok(row.photoKey, "the row remembers which photo it chose");
  // An unknown key still resolves to a shipped picture instead of an empty src.
  assert.equal(productPhotoFor("nope"), PRODUCT_PHOTOS.marketplace);
});

test("a photo that ships with the app is still stamped as a sample", () => {
  const row = { id: "ai:1:1", title: "65W fast charger", image_url: PRODUCT_PHOTOS.charger };
  const photo = productPhotoSource(row);
  assert.equal(photo.src, PRODUCT_PHOTOS.charger);
  assert.equal(photo.sample, true, "the card must not pass a stock photo off as the vendor's item");
  const upload = productPhotoSource({ ...row, image_url: "data:image/webp;base64,AAAA" });
  assert.equal(upload.sample, false, "a real vendor upload is not a sample");
});

test("the products table row is shaped like a vendor listing", () => {
  const business = { ...SHOPS[0], phone: "2348031234567", trust_status: "verified", ownerUid: "uid-1" };
  const [item] = buildAiProducts({ business, count: 1 });
  const row = buildCatalogProductRow(business, item, 0, { now: 1767225600000 });
  assert.equal(row.id, `ai:${productIdFor(business, 0).split(":")[1]}:1`);
  assert.equal(row.data.business_id, business.id);
  assert.equal(row.data.sellerUid, "uid-1");
  assert.equal(row.data.status, "active");
  assert.equal(row.data.in_stock, true);
  assert.equal(row.data.currency, "NGN");
  assert.equal(row.data.image_url, item.image);
  assert.deepEqual(row.data.image_urls, [item.image]);
  assert.equal(row.data.source, "ai_catalog");
  assert.equal(row.data.generated, true);
  assert.ok(row.data.price >= 1000, "a generated price is a real naira amount");
  assert.ok(row.data.expires_at > 1767225600000, "a generated listing starts live");
  assert.equal(row.data.name, item.title, "the searchable name mirrors the title");
});

test("the plan is deterministic and every cover ships", () => {
  const now = 1767225600000;
  const first = buildCatalogPlan({ businesses: SHOPS, now });
  const second = buildCatalogPlan({ businesses: SHOPS, now });
  assert.deepEqual(first, second, "two runs write the same rows");
  assert.equal(first.businesses, SHOPS.length);
  for (const entry of first.entries) {
    assert.ok(entry.coverPhoto, `${entry.id} has no cover`);
    assert.ok(ships(entry.coverPhoto), `${entry.id} cover ${entry.coverPhoto} is missing`);
    assert.ok(entry.products.length >= 3 && entry.products.length <= 4);
  }
  // Two shops in the same category must not look like the same storefront.
  const covers = new Set(first.entries.map((entry) => `${entry.coverPhoto}@${entry.coverPosition}`));
  assert.ok(covers.size > 1, "neighbouring shops get different crops");
});

test("a stored cover wins over the computed one", () => {
  const stored = "/images/products/photo-repair.jpg";
  const cover = businessCoverPhoto({ ...SHOPS[0], coverPhoto: stored });
  assert.equal(cover.src, stored);
  assert.equal(businessCoverPhoto({ ...SHOPS[0], coverPhoto: "javascript:alert(1)" }).src.startsWith("/images/"), true);
  // A shipped catalogue cover is not a vendor upload, so the "own photo" flag
  // stays false and the vendor is still invited to add a real one.
  assert.equal(businessHasOwnPhoto({ ...SHOPS[0], coverPhoto: stored }), false);
  assert.equal(businessHasOwnPhoto({ ...SHOPS[0], banner_url: "https://cdn.example.com/shop.jpg" }), true);
});

test("a generated catalogue row never becomes a crawlable page", () => {
  const [item] = buildAiProducts({ business: SHOPS[0], count: 1 });
  const row = buildCatalogProductRow(SHOPS[0], item, 0, { now: 1767225600000 });
  assert.equal(productIsPublic({ ...row.data, id: row.id }), false);
  assert.equal(productIsPublic({ id: "p-1", title: "Vendor item", status: "active" }), true);
});

test("the feed alternates shops instead of stacking one shelf on top", () => {
  const shops = Array.from({ length: 4 }, (_, index) => ({
    id: `shop-${index}`, name: `Shop ${index}`, category: "Phones & Gadgets", city: "Lagos"
  }));
  const plan = buildCatalogPlan({ businesses: shops, now: 1767225600000 });
  const newest = plan.rows
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, shops.length);
  assert.equal(new Set(newest.map((row) => row.data.business_id)).size, shops.length,
    "the first page holds one item per shop");
  const times = plan.rows.map((row) => Date.parse(row.createdAt));
  assert.equal(new Set(times).size, times.length, "no two rows share a slot");
  assert.ok(times.every((time) => time <= 1767225600000), "a generated row is never posted in the future");
});

test("planning one shop keeps the cover and the shelf together", () => {
  const entry = planBusiness(SHOPS[2], { now: 1767225600000 });
  assert.equal(entry.id, SHOPS[2].id);
  assert.match(entry.niche, /phone/i);
  assert.ok(entry.products.every((row) => row.data.business_id === SHOPS[2].id));
  assert.ok(entry.products.every((row) => ships(row.data.image_url)));
});

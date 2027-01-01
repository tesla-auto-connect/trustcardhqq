// The catalogue plan: what every business in the directory should show.
//
// One pure function turns a business row into the two things a visitor must
// always see — a category-matched cover photo and four to six products with
// their own pictures and naira prices. The plan is deterministic, so applying it
// twice writes the same rows and the backfill is a no-op the second time.
//
// The script form prints the plan as JSON for the applier:
//
//   node scripts/ai-catalog-plan.mjs businesses.json > plan.json
//   node scripts/ai-catalog-plan.mjs --self-test

import { readFileSync } from "node:fs";
import { buildAiProducts, resolveNiche, aiCatalogKey } from "../services/aiCatalog.mjs";
import { businessCoverPhoto } from "../services/business-photos.js";
import { buildProductDraft } from "../services/marketplace.mjs";

// A generated listing stays live for the same 90 days as a vendor listing, then
// the next backfill run refreshes it.
export const AI_PRODUCT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function productIdFor(business, index) {
  const key = aiCatalogKey(business).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "shop";
  return `ai:${key}:${index + 1}`;
}

// The row the products table stores. It goes through the same draft builder the
// vendor form uses, so a generated row is shaped exactly like a posted one.
export function buildCatalogProductRow(business, item, index, { now = Date.now() } = {}) {
  const city = String(business?.city || business?.hub || "").trim();
  const draft = buildProductDraft({
    title: item.title,
    description: item.description,
    price: item.price,
    category: item.category,
    condition: item.condition,
    image: item.image,
    location: city,
    whatsapp: String(business?.whatsapp || business?.phone || ""),
    businessId: String(business?.id || ""),
    businessName: String(business?.name || "").slice(0, 160),
    businessAddress: String(business?.address || "").slice(0, 240),
    businessTrustStatus: ["probation", "verified", "suspended"].includes(business?.trust_status)
      ? business.trust_status
      : "probation",
    sellerUid: String(business?.ownerUid || ""),
    kycStatus: "claimed_owner",
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    now
  });
  return {
    id: productIdFor(business, index),
    // The products table orders the feed by its own created_at column, so the
    // staggered slot has to reach the column, not only the jsonb document.
    createdAt: new Date(now).toISOString(),
    data: {
      ...draft,
      name: item.title,
      state: String(business?.state || ""),
      country: String(business?.country || "Nigeria"),
      source: item.source,
      ai_seed: item.seed,
      ai_generated_at: item.generatedAt,
      niche: item.niche,
      photo_key: item.photoKey || "",
      generated: true
    }
  };
}

// The feed reads newest first, so a shop's whole shelf would sit on top of it if
// every generated row shared one timestamp. Each row is pushed back by its own
// slot across all shops, which makes the feed alternate between shops.
export const FEED_STAGGER_MS = 90 * 1000;

export function planBusiness(business, { now = Date.now(), count = null, slot = 0, shopCount = 1 } = {}) {
  const cover = businessCoverPhoto(business);
  const items = buildAiProducts({ business, count, now });
  return {
    id: String(business?.id || ""),
    slug: String(business?.slug || ""),
    niche: resolveNiche(business),
    coverPhoto: cover.src,
    coverPosition: cover.position,
    coverFamily: cover.family,
    products: items.map((item, index) => buildCatalogProductRow(business, item, index, {
      now: now - (index * Math.max(1, shopCount) + slot) * FEED_STAGGER_MS
    }))
  };
}

export function buildCatalogPlan({ businesses = [], now = Date.now(), count = null } = {}) {
  const shops = businesses.filter((business) => business && (business.id || business.slug));
  const entries = shops
    .map((business, slot) => planBusiness(business, { now, count, slot, shopCount: shops.length }));
  const products = entries.flatMap((entry) => entry.products);
  return {
    generatedAt: new Date(now).toISOString(),
    businesses: entries.length,
    products: products.length,
    entries,
    rows: products
  };
}

function selfTest() {
  const sample = [
    { id: "b1", name: "Obi Auto Parts", category: "Auto Spare Parts", city: "Nnewi", trust_status: "unverified" },
    { id: "b2", name: "Nnewi Motor Spares", category: "Auto Spare Parts", city: "Nnewi", trust_status: "unverified" },
    { id: "b3", name: "Chidi Phones", category: "Phones & Gadgets", city: "Onitsha", trust_status: "unverified" }
  ];
  const plan = buildCatalogPlan({ businesses: sample, now: 1767225600000 });
  const first = plan.entries[0];
  const second = plan.entries[1];
  return {
    businesses: plan.businesses,
    products: plan.products,
    coversDiffer: first.coverPhoto !== second.coverPhoto || first.coverPosition !== second.coverPosition,
    sampleProduct: first.products[0].data
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  if (process.argv.includes("--self-test")) {
    process.stdout.write(`${JSON.stringify(selfTest(), null, 2)}\n`);
  } else {
    const file = process.argv[2];
    if (!file) {
      process.stderr.write("usage: node scripts/ai-catalog-plan.mjs <businesses.json> | --self-test\n");
      process.exit(1);
    }
    const businesses = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(businesses) ? businesses : businesses.businesses || businesses.listings || [];
    process.stdout.write(`${JSON.stringify(buildCatalogPlan({ businesses: list }))}\n`);
  }
}

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  scanListingText,
  validatePrice,
  detectImageReuse,
  evaluateProductModeration,
  shouldAutoSuspend,
  hammingDistance,
  productExpiryMillis
} = require("../lib/moderation");

test("scam and off-platform phrases are blocked", () => {
  assert.equal(scanListingText({ title: "iPhone 13", description: "Pay outside the app for a discount" }).ok, false);
  assert.deepEqual(scanListingText({ title: "No buyer protection needed", description: "fast deal" }).reasons, ["no_buyer_protection"]);
  assert.deepEqual(scanListingText({ title: "Join my telegram", description: "" }).reasons, ["telegram"]);
  assert.deepEqual(scanListingText({ title: "Deposit before delivery", description: "" }).reasons, ["deposit_before_delivery"]);
});

test("external URLs and embedded phone numbers are blocked", () => {
  assert.deepEqual(scanListingText({ title: "Deal", description: "see https://scam.example" }).reasons, ["external_url"]);
  assert.deepEqual(scanListingText({ title: "Deal", description: "chat me on 0803 123 4567" }).reasons, ["phone_number"]);
  assert.deepEqual(scanListingText({ title: "Deal", description: "call +234 812 345 6789" }).reasons, ["phone_number"]);
});

test("clean listings pass the text scan", () => {
  assert.equal(scanListingText({
    title: "Dell Latitude 7490",
    description: "UK used laptop, 8GB RAM, 256GB SSD. Inspection welcome at Computer Village."
  }).ok, true);
});

test("price sanity blocks bait pricing and extreme outliers", () => {
  assert.equal(validatePrice(999).ok, false);
  assert.equal(validatePrice(1000).ok, true);
  assert.equal(validatePrice(250000).ok, true);
  assert.equal(validatePrice(50000001).ok, false);
  assert.equal(validatePrice("not-a-price").ok, false);
});

test("perceptual hashes detect exact duplicates across other businesses", () => {
  const existing = [{ id: "p1", businessId: "shop-a", image_hashes: ["0f1e2d3c4b5a6978"] }];
  const result = detectImageReuse({
    candidateHashes: ["0f1e2d3c4b5a6978"],
    existingProducts: existing,
    businessId: "shop-b"
  });
  assert.equal(result.decision, "reject");
  assert.equal(result.reason, "image_already_used");
});

test("the same business may reuse its own image", () => {
  const existing = [{ id: "p1", businessId: "shop-a", image_hashes: ["0f1e2d3c4b5a6978"] }];
  const result = detectImageReuse({
    candidateHashes: ["0f1e2d3c4b5a6978"],
    existingProducts: existing,
    businessId: "shop-a"
  });
  assert.equal(result.decision, "allow");
});

test("snake_case product records still exclude the seller's own images", () => {
  const existing = [{ id: "p1", business_id: "shop-a", image_hashes: ["0f1e2d3c4b5a6978"] }];
  const result = detectImageReuse({
    candidateHashes: ["0f1e2d3c4b5a6978"],
    existingProducts: existing,
    businessId: "shop-a"
  });
  assert.equal(result.decision, "allow");
});

test("near-duplicate images are flagged, not rejected", () => {
  const existing = [{ id: "p1", businessId: "shop-a", image_hashes: ["0000000000000000"] }];
  const result = detectImageReuse({
    candidateHashes: ["0000000000000003"],
    existingProducts: existing,
    businessId: "shop-b"
  });
  assert.equal(result.decision, "flag");
});

test("hammingDistance counts differing bits", () => {
  assert.equal(hammingDistance("ff", "ff"), 0);
  assert.equal(hammingDistance("0", "f"), 4);
  assert.equal(hammingDistance("00", "ff"), 8);
});

test("moderation combines text, price, and image gates", () => {
  const clean = evaluateProductModeration({
    title: "Generator 3.5KVA",
    description: "Brand new petrol generator with warranty.",
    priceNgn: 185000,
    imageHashes: ["1122334455667788"],
    existingProducts: [],
    businessId: "shop-a"
  });
  assert.equal(clean.status, "active");
  const bad = evaluateProductModeration({
    title: "Generator",
    description: "Pay outside the app, no buyer protection",
    priceNgn: 500,
    imageHashes: [],
    existingProducts: [],
    businessId: "shop-a"
  });
  assert.equal(bad.status, "rejected");
  assert.ok(bad.reasons.includes("pay_outside"));
  assert.ok(bad.reasons.includes("no_buyer_protection"));
  assert.ok(bad.reasons.includes("price_below_minimum"));
});

test("three reports within the window trigger auto suspension", () => {
  assert.equal(shouldAutoSuspend(2), false);
  assert.equal(shouldAutoSuspend(3), true);
});

test("product expiry defaults to thirty days", () => {
  const now = 1_700_000_000_000;
  assert.equal(productExpiryMillis(now), now + 30 * 24 * 60 * 60 * 1000);
});

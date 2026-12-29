const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isValidCacNumber,
  hasLiveShopProof,
  isTierOneVerificationEligible,
  verificationLevelFor,
  isBadgeExpiryDue,
  isLeadEligibleVendor,
  selectTopVerifiedLeadVendors,
  buildBuyerLeadMessage
} = require("../domain");

test("Top Verified listings are active only until their expiry", () => {
  const now = 1_000_000;
  assert.equal(isTopVerifiedActive({ isTopVerified: true, verifiedUntil: now + 1 }, now), true);
  assert.equal(isTopVerifiedActive({ isTopVerified: true, verifiedUntil: now }, now), false);
  assert.equal(isTopVerifiedActive({ isTopVerified: true }, now), false);
  assert.equal(isTopVerifiedActive({ isTopVerified: false, verifiedUntil: now + 1 }, now), false);
});

test("expiry reads legacy timestamps while preferring verifiedUntil", () => {
  const legacyExpiry = new Date(1234);
  assert.equal(getVerifiedExpiryMillis({ verifiedExpiresAt: legacyExpiry }), 1234);
  assert.equal(getVerifiedExpiryMillis({ verifiedUntil: 5678, verifiedExpiresAt: legacyExpiry }), 5678);
});

test("Tier 1 verification needs a valid CAC number and live shop proof", () => {
  const base = { cac: "BN 3490123", photo: "data:image/jpeg;base64,abc" };
  assert.equal(isValidCacNumber("RC-1234567"), true);
  assert.equal(isValidCacNumber("BN 3490123"), true);
  assert.equal(isValidCacNumber("12345"), false);
  assert.equal(hasLiveShopProof({ shopVideoUrl: "https://example.com/shop.mp4" }), true);
  assert.equal(hasLiveShopProof({ shopVideoUrl: "http://example.com/shop.mp4" }), false);
  assert.equal(isTierOneVerificationEligible(base), true);
  assert.equal(isTierOneVerificationEligible({ ...base, cac: "invalid" }), false);
  assert.equal(isTierOneVerificationEligible({ cac: "RC 1234567", photo: "" }), false);
});

test("verification level reports standard, tier 1 and tier 2 correctly", () => {
  const now = 2_000_000;
  const eligible = { cac: "RC 1234567", photo: "https://example.com/shop.jpg" };
  assert.equal(verificationLevelFor(eligible, now), "standard");
  assert.equal(verificationLevelFor({
    ...eligible,
    isTopVerified: true,
    verifiedUntil: now + 1000
  }, now), "tier_1");
  assert.equal(verificationLevelFor({ ...eligible, tier2Verified: true }, now), "tier_2");
  assert.equal(verificationLevelFor({
    cac: "bad",
    photo: "https://example.com/shop.jpg",
    isTopVerified: true,
    verifiedUntil: now + 1000
  }, now), "standard");
});

test("badge expiry is due only after the free badge lapses", () => {
  const now = 10_000_000;
  const business = { isTopVerified: true, verifiedUntil: now - 1 };
  assert.equal(isBadgeExpiryDue(business, now), true);
  assert.equal(isBadgeExpiryDue({ isTopVerified: false, verifiedUntil: now - 1 }, now), false);
});

test("buyer lead routing selects only active Top Verified shops in the matching city and category", () => {
  const now = 10_000_000;
  const base = {
    category: "Phone & Laptop Repairs",
    hub: "Lagos",
    whatsapp: "2348031234567",
    isTopVerified: true,
    verifiedUntil: now + 86_400_000
  };
  const businesses = [
    { ...base, name: "Alpha Phones", ratingAverage: 4.9, reviewCount: 20 },
    { ...base, name: "Beta Repairs", ratingAverage: 4.5, reviewCount: 10 },
    { ...base, name: "Expired Shop", verifiedUntil: now - 1 },
    { ...base, name: "Other City", hub: "Abuja" },
    { ...base, name: "Other Category", category: "Hair Salon & Barbing" },
    { ...base, name: "No Contact", whatsapp: "", phone: "" },
    { ...base, name: "Legacy Flag", isTopVerified: false, top_verified: true }
  ];
  const selected = selectTopVerifiedLeadVendors(businesses, {
    city: "lagos",
    category: "phone and laptop repairs"
  }, now);
  assert.deepEqual(selected.map((business) => business.name), ["Alpha Phones", "Beta Repairs", "Legacy Flag"]);
  assert.equal(selected.length <= 5, true);
  assert.equal(isLeadEligibleVendor(businesses[2], now), false);
  assert.equal(isLeadEligibleVendor(businesses[5], now), false);
  assert.equal(isLeadEligibleVendor({ top_verified: true, hub: "Lagos", whatsapp: "2348031234567" }, now), true);
});

test("buyer lead selection caps at five vendors and builds the WhatsApp alert", () => {
  const now = 10_000_000;
  const businesses = Array.from({ length: 8 }, (_, index) => ({
    name: `Shop ${index + 1}`,
    category: "Auto Mechanic & Rewire",
    hub: "Enugu",
    whatsapp: "2348031234567",
    isTopVerified: true,
    verifiedUntil: now + 86_400_000,
    ratingAverage: 5 - index / 10
  }));
  const selected = selectTopVerifiedLeadVendors(businesses, { city: "Enugu", category: "Auto Mechanic & Rewire" }, now);
  assert.equal(selected.length, 5);
  assert.equal(selected[0].name, "Shop 1");
  assert.equal(selected[4].name, "Shop 5");
  assert.equal(
    buildBuyerLeadMessage({ city: "Enugu", requestDetails: "Fix alternator today", buyerPhone: "2348031234567" }),
    "New Verified Buyer Lead in Enugu: 'Fix alternator today' — Message buyer directly on WhatsApp: https://wa.me/2348031234567"
  );
});

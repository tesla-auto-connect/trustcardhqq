const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  isSuccessfulServicePayment,
  SERVICE_PRICES_KOBO,
  parseMetadata,
  isValidCacNumber,
  hasLiveShopProof,
  isTierOneVerificationEligible,
  verificationLevelFor,
  isBadgeReminderDue,
  isBadgeExpiryDue,
  isProofOfDemandUpsellDue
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

test("Paystack recurring payment data must match the badge plan, amount, currency, and owner", () => {
  const transaction = {
    status: "success",
    amount: 500000,
    currency: "NGN",
    reference: "ref_123",
    plan: "PLN_monthly",
    metadata: { purpose: "top_verified_monthly", planCode: "PLN_monthly", ownerUid: "owner-1", businessId: "owner-1" }
  };
  assert.equal(isSuccessfulTopVerifiedPayment(transaction, { planCode: "PLN_monthly" }), true);
  assert.equal(isSuccessfulTopVerifiedPayment({
    ...transaction,
    plan_code: transaction.plan,
    metadata: { ...transaction.metadata, purpose: "top_verified_30_day" }
  }, { planCode: "PLN_monthly" }), false);
  assert.equal(isSuccessfulTopVerifiedPayment(transaction, { planCode: "PLN_other" }), false);
  assert.equal(isSuccessfulTopVerifiedPayment({ ...transaction, amount: 100 }, { planCode: "PLN_monthly" }), false);
  assert.equal(isSuccessfulTopVerifiedPayment({
    ...transaction,
    metadata: { ...transaction.metadata, businessId: "owner-2" }
  }, { planCode: "PLN_monthly" }), false);
});

test("one-time badge renewals are accepted only at the configured amount", () => {
  const transaction = {
    status: "success",
    amount: 700000,
    currency: "NGN",
    reference: "ref_one_time",
    metadata: { purpose: "top_verified_30_day", ownerUid: "owner-1", businessId: "owner-1" }
  };
  assert.equal(isSuccessfulTopVerifiedPayment(transaction, { oneTimeAmountKobo: 700000 }), true);
  assert.equal(isSuccessfulTopVerifiedPayment(transaction, { oneTimeAmountKobo: 500000 }), false);
});

test("paid service verification uses fixed service prices and purpose metadata", () => {
  const transaction = {
    status: "success",
    amount: SERVICE_PRICES_KOBO["Custom .com.ng Website"],
    currency: "NGN",
    reference: "ref_service",
    metadata: { purpose: "paid_service", service: "Custom .com.ng Website" }
  };
  assert.equal(isSuccessfulServicePayment(transaction), true);
  assert.equal(isSuccessfulServicePayment({ ...transaction, amount: 1 }), false);
  assert.equal(isSuccessfulServicePayment({
    ...transaction,
    metadata: { ...transaction.metadata, service: "Unknown" }
  }), false);
});

test("Paystack metadata strings are parsed without throwing on malformed input", () => {
  assert.deepEqual(parseMetadata('{"ownerUid":"owner-1"}'), { ownerUid: "owner-1" });
  assert.deepEqual(parseMetadata("{bad"), {});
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

test("badge reminder is due only inside the 3-day window and once per expiry", () => {
  const now = 10_000_000;
  const expiry = now + 2 * 24 * 60 * 60 * 1000;
  const business = { isTopVerified: true, verifiedUntil: expiry };
  assert.equal(isBadgeReminderDue(business, now), true);
  assert.equal(isBadgeReminderDue({ ...business, renewalReminderExpiryAt: expiry }, now), false);
  assert.equal(isBadgeReminderDue({ ...business, verifiedUntil: now + 5 * 24 * 60 * 60 * 1000 }, now), false);
});

test("badge expiry is due only without an active recurring renewal", () => {
  const now = 10_000_000;
  const business = { isTopVerified: true, verifiedUntil: now - 1 };
  assert.equal(isBadgeExpiryDue(business, now), true);
  assert.equal(isBadgeExpiryDue({ ...business, paystackSubscriptionStatus: "active" }, now), false);
  assert.equal(isBadgeExpiryDue({ isTopVerified: false, verifiedUntil: now - 1 }, now), false);
});

test("proof-of-demand upsell fires once at five views or inquiries", () => {
  assert.equal(isProofOfDemandUpsellDue({ profile_views: 4 }), false);
  assert.equal(isProofOfDemandUpsellDue({ profile_views: 5 }), true);
  assert.equal(isProofOfDemandUpsellDue({ buyerInquiries: 5 }), true);
  assert.equal(isProofOfDemandUpsellDue({ profile_views: 9, isTopVerified: true }), false);
  assert.equal(isProofOfDemandUpsellDue({ profile_views: 9, proofOfDemandUpsellQueuedAt: "yes" }), false);
});

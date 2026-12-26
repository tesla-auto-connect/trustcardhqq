const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  parseMetadata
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

test("Paystack payment data must match the badge, amount, currency, and owner", () => {
  const transaction = {
    status: "success",
    amount: 500000,
    currency: "NGN",
    reference: "ref_123",
    metadata: { purpose: "top_verified_30_day", ownerUid: "owner-1", businessId: "owner-1" }
  };
  assert.equal(isSuccessfulTopVerifiedPayment(transaction), true);
  assert.equal(isSuccessfulTopVerifiedPayment({ ...transaction, amount: 100 }), false);
  assert.equal(isSuccessfulTopVerifiedPayment({
    ...transaction,
    metadata: { ...transaction.metadata, businessId: "owner-2" }
  }), false);
});

test("Paystack metadata strings are parsed without throwing on malformed input", () => {
  assert.deepEqual(parseMetadata('{"ownerUid":"owner-1"}'), { ownerUid: "owner-1" });
  assert.deepEqual(parseMetadata("{bad"), {});
});

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  isSuccessfulServicePayment,
  SERVICE_PRICES_KOBO,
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

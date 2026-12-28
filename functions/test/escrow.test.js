const test = require("node:test");
const assert = require("node:assert/strict");
const {
  computeEscrowSplit,
  resolvePlatformFeePercent,
  shouldProcessPayout,
  buildPayoutPlan,
  normalizePayoutAccount
} = require("../lib/escrow");

test("platform fee defaults to two and a half percent", () => {
  assert.equal(resolvePlatformFeePercent(undefined), 2.5);
  assert.equal(resolvePlatformFeePercent("2.5"), 2.5);
  assert.equal(resolvePlatformFeePercent("3"), 3);
  assert.equal(resolvePlatformFeePercent("abc"), 2.5);
  assert.equal(resolvePlatformFeePercent(-2), 2.5);
});

test("escrow split keeps the buyer fee in the admin account", () => {
  const split = computeEscrowSplit(100000, 2.5);
  assert.equal(split.platformFeeNgn, 2500);
  assert.equal(split.sellerNetNgn, 100000);
  assert.equal(split.buyerTotalNgn, 102500);
  assert.equal(split.platformFeePercent, 2.5);
});

test("escrow split rounds fractional naira fees", () => {
  const split = computeEscrowSplit(12345, 2.5);
  assert.equal(split.platformFeeNgn, 309);
  assert.equal(split.buyerTotalNgn, 12654);
});

test("escrow fee is capped at five thousand naira", () => {
  const split = computeEscrowSplit(900000, 2.5);
  assert.equal(split.platformFeeNgn, 5000);
  assert.equal(split.sellerNetNgn, 900000);
  assert.equal(split.buyerTotalNgn, 905000);
});

test("escrow split rejects invalid item prices", () => {
  assert.throws(() => computeEscrowSplit(0));
  assert.throws(() => computeEscrowSplit("abc"));
});

test("payout triggers only on the buyer release transition", () => {
  assert.equal(shouldProcessPayout({ status: "paid_in_escrow" }, { status: "ready_for_payout" }), true);
  assert.equal(shouldProcessPayout({ status: "ready_for_payout" }, { status: "ready_for_payout" }), false);
  assert.equal(shouldProcessPayout({ status: "paid_in_escrow" }, { status: "paid_in_escrow" }), false);
  assert.equal(shouldProcessPayout(
    { status: "paid_in_escrow" },
    { status: "ready_for_payout", payoutStatus: "paid" }
  ), false);
});

test("payout plans block unverified sellers and missing bank details", () => {
  const order = { orderId: "ORDER12345", status: "ready_for_payout", itemPriceNgn: 50000 };
  assert.equal(buildPayoutPlan({ order, sellerKyc: { kyc_status: "unverified" } }).ok, false);
  assert.equal(buildPayoutPlan({
    order,
    sellerKyc: { kyc_status: "verified", verified_full_name: "Ada Obi" }
  }).ok, false);
  const plan = buildPayoutPlan({
    order,
    sellerKyc: {
      kyc_status: "verified",
      verified_full_name: "Ada Obi",
      payout_bank_code: "058",
      payout_account_number: "0123456789",
      payout_account_name: "ADA OBI"
    },
    feePercent: 2.5
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.split.platformFeeNgn, 1250);
  assert.equal(plan.account.bankCode, "058");
});

test("payout accounts must be a 10-digit NUBAN with a verified name", () => {
  assert.equal(normalizePayoutAccount({ payout_bank_code: "058", payout_account_number: "0123456789", payout_account_name: "ADA OBI" }).accountNumber, "0123456789");
  assert.equal(normalizePayoutAccount({ payout_bank_code: "058", payout_account_number: "12345", payout_account_name: "ADA OBI" }), null);
});

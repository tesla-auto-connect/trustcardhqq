const test = require("node:test");
const assert = require("node:assert/strict");
const {
  computeEscrowSplit,
  resolvePlatformFeePercent,
  shouldProcessPayout,
  buildPayoutPlan,
  normalizePayoutAccount
} = require("../lib/escrow");

test("platform fee defaults to four percent", () => {
  assert.equal(resolvePlatformFeePercent(undefined), 4);
  assert.equal(resolvePlatformFeePercent("4"), 4);
  assert.equal(resolvePlatformFeePercent("3"), 3);
  assert.equal(resolvePlatformFeePercent("abc"), 4);
  assert.equal(resolvePlatformFeePercent(-2), 4);
});

test("escrow split keeps the buyer fee in the admin account", () => {
  const split = computeEscrowSplit(100000, 4);
  assert.equal(split.platformFeeNgn, 4000);
  assert.equal(split.sellerNetNgn, 100000);
  assert.equal(split.buyerTotalNgn, 104000);
  assert.equal(split.platformFeePercent, 4);
});

test("escrow split floors fractional naira fees", () => {
  const split = computeEscrowSplit(12345, 4);
  assert.equal(split.platformFeeNgn, 493);
  assert.equal(split.buyerTotalNgn, 12838);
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
    feePercent: 4
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.split.platformFeeNgn, 2000);
  assert.equal(plan.account.bankCode, "058");
});

test("payout accounts must be a 10-digit NUBAN with a verified name", () => {
  assert.equal(normalizePayoutAccount({ payout_bank_code: "058", payout_account_number: "0123456789", payout_account_name: "ADA OBI" }).accountNumber, "0123456789");
  assert.equal(normalizePayoutAccount({ payout_bank_code: "058", payout_account_number: "12345", payout_account_name: "ADA OBI" }), null);
});

const DEFAULT_PLATFORM_FEE_PERCENT = 3;
const MIN_PLATFORM_FEE_NGN = 400;
const MAX_PLATFORM_FEE_NGN = 5000;

const PAYOUT_STATUS = Object.freeze({
  PENDING: "pending",
  PROCESSING: "processing",
  PAID: "paid",
  BLOCKED: "blocked",
  FAILED: "failed"
});

function resolvePlatformFeePercent(rawValue) {
  const percent = Number(rawValue);
  if (!Number.isFinite(percent) || percent < 0 || percent > 25) {
    return DEFAULT_PLATFORM_FEE_PERCENT;
  }
  return percent;
}

// Buyers pay item price + platform fee. On release the seller receives the full
// item price and the platform fee is retained in the Swift Find admin account.
function computeEscrowSplit(itemPriceNgn, feePercent = DEFAULT_PLATFORM_FEE_PERCENT) {
  const itemPrice = Math.round(Number(itemPriceNgn));
  if (!Number.isInteger(itemPrice) || itemPrice <= 0) {
    throw new Error("Escrow item price must be a positive whole naira amount.");
  }
  const percent = resolvePlatformFeePercent(feePercent);
  const platformFeeNgn = Math.min(
    MAX_PLATFORM_FEE_NGN,
    Math.max(MIN_PLATFORM_FEE_NGN, Math.round((itemPrice * percent) / 100))
  );
  return {
    itemPriceNgn: itemPrice,
    platformFeePercent: percent,
    platformFeeNgn,
    sellerNetNgn: itemPrice,
    buyerTotalNgn: itemPrice + platformFeeNgn
  };
}

function shouldProcessPayout(before = {}, after = {}) {
  return after.status === "ready_for_payout"
    && before.status !== "ready_for_payout"
    && after.payoutStatus !== PAYOUT_STATUS.PAID
    && after.payoutStatus !== PAYOUT_STATUS.PROCESSING;
}

function normalizePayoutAccount(kyc = {}) {
  const bankCode = String(kyc.payout_bank_code || "").trim();
  const accountNumber = String(kyc.payout_account_number || "").replace(/\D/g, "");
  const accountName = String(kyc.payout_account_name || "").trim();
  if (!/^\d{3,6}$/.test(bankCode) || !/^\d{10}$/.test(accountNumber) || !accountName) {
    return null;
  }
  return { bankCode, accountNumber, accountName };
}

function buildPayoutPlan({ order, sellerKyc, feePercent = DEFAULT_PLATFORM_FEE_PERCENT } = {}) {
  if (!order || !order.orderId) return { ok: false, reason: "order_missing" };
  if (order.status !== "ready_for_payout") return { ok: false, reason: "order_not_released" };
  if (!sellerKyc || sellerKyc.kyc_status !== "verified") {
    return { ok: false, reason: "seller_kyc_not_verified" };
  }
  const account = normalizePayoutAccount(sellerKyc);
  if (!account) return { ok: false, reason: "seller_payout_account_missing" };
  const split = computeEscrowSplit(order.itemPriceNgn, feePercent);
  return { ok: true, account, split };
}

module.exports = {
  DEFAULT_PLATFORM_FEE_PERCENT,
  MIN_PLATFORM_FEE_NGN,
  MAX_PLATFORM_FEE_NGN,
  PAYOUT_STATUS,
  resolvePlatformFeePercent,
  computeEscrowSplit,
  shouldProcessPayout,
  normalizePayoutAccount,
  buildPayoutPlan
};

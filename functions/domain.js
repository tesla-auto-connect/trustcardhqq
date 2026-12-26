const TOP_VERIFIED_AMOUNT_KOBO = 500000;
const SERVICE_PRICES_KOBO = Object.freeze({
  "Custom .com.ng Website": 3500000,
  "Physical Shop Verification": 2000000,
  "Google Maps & WhatsApp Catalog Setup": 1500000
});

function parseMetadata(value) {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? value : {};
}

function getVerifiedExpiryMillis(business) {
  const expiry = business.verifiedUntil ?? business.verifiedExpiresAt ?? business.badgeExpiresAt;
  if (expiry && typeof expiry.toMillis === "function") return expiry.toMillis();
  if (expiry && typeof expiry.toDate === "function") return expiry.toDate().getTime();
  if (expiry instanceof Date) return expiry.getTime();
  return Number(expiry);
}

function isTopVerifiedActive(business, now = Date.now()) {
  const expiryTime = getVerifiedExpiryMillis(business);
  return business.isTopVerified === true && Number.isFinite(expiryTime) && expiryTime > now;
}

function isSuccessfulTopVerifiedPayment(transactionData, options = {}) {
  const metadata = parseMetadata(transactionData.metadata);
  const planCode = options.planCode || "";
  const transactionPlanCode = transactionData.plan_code || (typeof transactionData.plan === "string"
    ? transactionData.plan
    : transactionData.plan?.plan_code || transactionData.plan?.code || "");
  const recurring = metadata.purpose === "top_verified_monthly" && planCode &&
    transactionPlanCode === planCode &&
    Number(transactionData.amount) === TOP_VERIFIED_AMOUNT_KOBO;
  const oneTimeAmount = Number(options.oneTimeAmountKobo);
  const oneTime = Number.isSafeInteger(oneTimeAmount) && oneTimeAmount > 0 &&
    Number(transactionData.amount) === oneTimeAmount &&
    metadata.purpose === "top_verified_30_day";
  return transactionData.status === "success" &&
    transactionData.currency === "NGN" &&
    (recurring || oneTime) &&
    (metadata.purpose === "top_verified_monthly" || metadata.purpose === "top_verified_30_day") &&
    typeof metadata.ownerUid === "string" &&
    metadata.businessId === metadata.ownerUid &&
    typeof transactionData.reference === "string";
}

function isSuccessfulServicePayment(transactionData) {
  const metadata = parseMetadata(transactionData.metadata);
  const expectedAmount = SERVICE_PRICES_KOBO[metadata.service];
  return transactionData.status === "success" &&
    transactionData.currency === "NGN" &&
    Number.isSafeInteger(expectedAmount) &&
    Number(transactionData.amount) === expectedAmount &&
    metadata.purpose === "paid_service" &&
    typeof transactionData.reference === "string";
}

module.exports = {
  TOP_VERIFIED_AMOUNT_KOBO,
  SERVICE_PRICES_KOBO,
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  isSuccessfulServicePayment,
  parseMetadata
};

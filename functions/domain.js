const TOP_VERIFIED_AMOUNT_KOBO = 500000;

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
  const expiry = business.verifiedUntil ?? business.verifiedExpiresAt;
  if (expiry && typeof expiry.toMillis === "function") return expiry.toMillis();
  if (expiry && typeof expiry.toDate === "function") return expiry.toDate().getTime();
  if (expiry instanceof Date) return expiry.getTime();
  return Number(expiry);
}

function isTopVerifiedActive(business, now = Date.now()) {
  const expiryTime = getVerifiedExpiryMillis(business);
  return business.isTopVerified === true && Number.isFinite(expiryTime) && expiryTime > now;
}

function isSuccessfulTopVerifiedPayment(transactionData) {
  const metadata = parseMetadata(transactionData.metadata);
  return transactionData.status === "success" &&
    Number(transactionData.amount) === TOP_VERIFIED_AMOUNT_KOBO &&
    transactionData.currency === "NGN" &&
    metadata.purpose === "top_verified_30_day" &&
    typeof metadata.ownerUid === "string" &&
    metadata.businessId === metadata.ownerUid &&
    typeof transactionData.reference === "string";
}

module.exports = {
  TOP_VERIFIED_AMOUNT_KOBO,
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  parseMetadata
};

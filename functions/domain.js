const TOP_VERIFIED_AMOUNT_KOBO = 500000;
const SERVICE_PRICES_KOBO = Object.freeze({
  "Custom .com.ng Website": 3500000,
  "Physical Shop Verification": 2000000,
  "Google Maps & WhatsApp Catalog Setup": 1500000
});
const CAC_FORMAT_REGEX = /^(RC|BN)\s*-?\s*\d{4,12}$/i;
const BADGE_EXPIRY_REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const PROOF_OF_DEMAND_THRESHOLD = 5;
const DASHBOARD_URL = "https://swiftfindhq.com.ng/dashboard";
const BADGE_RENEWAL_URL = `${DASHBOARD_URL}?renew=top_verified`;
const BADGE_UPGRADE_URL = `${DASHBOARD_URL}?upgrade=top_verified`;
const VERIFICATION_LEVELS = Object.freeze({
  STANDARD: "standard",
  TIER_1: "tier_1",
  TIER_2: "tier_2"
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
  const expiry = business.verifiedUntil ?? business.verifiedExpiresAt ?? business.badgeExpiresAt ?? business.badge_expires_at;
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

function isValidCacNumber(value) {
  return typeof value === "string" && CAC_FORMAT_REGEX.test(value.trim());
}

function isHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    return new URL(value.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

function hasLiveShopProof(business) {
  const photo = [business.photoUrl, business.photo]
    .find((value) => typeof value === "string" &&
      (/^https:\/\//i.test(value.trim()) || /^data:image\//i.test(value.trim())));
  return Boolean(photo) || isHttpsUrl(business.shopVideoUrl);
}

function isTierOneVerificationEligible(business) {
  return Boolean(business) &&
    isValidCacNumber(business.cac) &&
    hasLiveShopProof(business);
}

function verificationLevelFor(business, now = Date.now()) {
  if (!business) return VERIFICATION_LEVELS.STANDARD;
  const storedLevel = business.verification_level || business.verificationLevel || "";
  if (storedLevel === VERIFICATION_LEVELS.TIER_2 ||
    business.tier2Verified === true ||
    business.physicalVerified === true) {
    return VERIFICATION_LEVELS.TIER_2;
  }
  const tierOneActive = business.tier1Verified === true ||
    storedLevel === VERIFICATION_LEVELS.TIER_1 ||
    isTopVerifiedActive(business, now);
  if (tierOneActive && isTierOneVerificationEligible(business)) {
    return VERIFICATION_LEVELS.TIER_1;
  }
  return VERIFICATION_LEVELS.STANDARD;
}

function readEngagementCount(business, snakeKey, camelKey) {
  const value = business?.[snakeKey] ?? business?.[camelKey] ?? 0;
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function isBadgeReminderDue(business, now = Date.now(), windowMs = BADGE_EXPIRY_REMINDER_WINDOW_MS) {
  if (business?.isTopVerified !== true) return false;
  const expiry = getVerifiedExpiryMillis(business);
  if (!Number.isFinite(expiry) || expiry <= now) return false;
  if (expiry - now > windowMs) return false;
  const remindedFor = business.renewalReminderExpiryAt ?? business.renewalReminderForExpiry ?? null;
  const remindedMillis = remindedFor && typeof remindedFor.toMillis === "function"
    ? remindedFor.toMillis()
    : remindedFor && typeof remindedFor.toDate === "function"
      ? remindedFor.toDate().getTime()
      : Number(remindedFor);
  return remindedMillis !== expiry;
}

function isBadgeExpiryDue(business, now = Date.now()) {
  if (business?.isTopVerified !== true) return false;
  const expiry = getVerifiedExpiryMillis(business);
  if (!Number.isFinite(expiry) || expiry > now) return false;
  return business.paystackSubscriptionStatus !== "active";
}

function isProofOfDemandUpsellDue(business) {
  if (!business || business.isTopVerified === true) return false;
  if (business.proofOfDemandUpsellQueuedAt || business.proofOfDemandUpsellSentAt) return false;
  const views = readEngagementCount(business, "profile_views", "profileViews");
  const inquiries = readEngagementCount(business, "buyer_inquiries", "buyerInquiries");
  return views >= PROOF_OF_DEMAND_THRESHOLD || inquiries >= PROOF_OF_DEMAND_THRESHOLD;
}

function normalizeLeadKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isLeadEligibleVendor(business, now = Date.now()) {
  if (!business || business.published === false) return false;
  const flagged = business.top_verified === true || business.isTopVerified === true;
  if (!flagged) return false;
  const expiry = getVerifiedExpiryMillis(business);
  if (Number.isFinite(expiry)) {
    if (expiry <= now) return false;
  } else if (business.top_verified !== true && business.paystackSubscriptionStatus !== "active") {
    return false;
  }
  return String(business.whatsapp || business.phone || "").replace(/\D/g, "").length >= 10;
}

function selectTopVerifiedLeadVendors(businesses, { city, category = "", limit = 5 } = {}, now = Date.now()) {
  const cityKey = normalizeLeadKey(city);
  const categoryKey = normalizeLeadKey(category);
  if (!cityKey) return [];
  const max = Math.max(0, Math.min(5, Number(limit) || 5));
  return (Array.isArray(businesses) ? businesses : [])
    .filter((business) => isLeadEligibleVendor(business, now))
    .filter((business) => normalizeLeadKey(business.hub || business.city) === cityKey)
    .filter((business) => !categoryKey || normalizeLeadKey(business.category) === categoryKey)
    .map((business) => ({
      business,
      score: Number(business.ratingAverage ?? business.rating ?? 0) * 100 +
        Number(business.reviewCount ?? business.reviews ?? 0) +
        Math.min(100, readEngagementCount(business, "buyer_inquiries", "buyerInquiries"))
    }))
    .sort((a, b) => b.score - a.score || String(a.business.name || "").localeCompare(String(b.business.name || "")))
    .slice(0, max)
    .map((entry) => entry.business);
}

function buildBuyerLeadMessage({ city, requestDetails, buyerPhone }) {
  const cleanCity = String(city || "").trim();
  const details = String(requestDetails || "").trim();
  const phone = String(buyerPhone || "").replace(/\D/g, "");
  return `New Verified Buyer Lead in ${cleanCity}: '${details}' — Message buyer directly on WhatsApp: https://wa.me/${phone}`;
}

module.exports = {
  TOP_VERIFIED_AMOUNT_KOBO,
  SERVICE_PRICES_KOBO,
  CAC_FORMAT_REGEX,
  BADGE_EXPIRY_REMINDER_WINDOW_MS,
  PROOF_OF_DEMAND_THRESHOLD,
  DASHBOARD_URL,
  BADGE_RENEWAL_URL,
  BADGE_UPGRADE_URL,
  VERIFICATION_LEVELS,
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isSuccessfulTopVerifiedPayment,
  isSuccessfulServicePayment,
  parseMetadata,
  isValidCacNumber,
  isHttpsUrl,
  hasLiveShopProof,
  isTierOneVerificationEligible,
  verificationLevelFor,
  readEngagementCount,
  isBadgeReminderDue,
  isBadgeExpiryDue,
  isProofOfDemandUpsellDue,
  normalizeLeadKey,
  isLeadEligibleVendor,
  selectTopVerifiedLeadVendors,
  buildBuyerLeadMessage
};

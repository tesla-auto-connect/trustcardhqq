const CAC_FORMAT_REGEX = /^(RC|BN)\s*-?\s*\d{4,12}$/i;
const VERIFICATION_LEVELS = Object.freeze({
  STANDARD: "standard",
  TIER_1: "tier_1",
  TIER_2: "tier_2"
});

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

function isBadgeExpiryDue(business, now = Date.now()) {
  if (business?.isTopVerified !== true) return false;
  const expiry = getVerifiedExpiryMillis(business);
  if (!Number.isFinite(expiry) || expiry > now) return false;
  return true;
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
  } else if (business.top_verified !== true) {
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
  CAC_FORMAT_REGEX,
  VERIFICATION_LEVELS,
  getVerifiedExpiryMillis,
  isTopVerifiedActive,
  isValidCacNumber,
  isHttpsUrl,
  hasLiveShopProof,
  isTierOneVerificationEligible,
  verificationLevelFor,
  readEngagementCount,
  isBadgeExpiryDue,
  normalizeLeadKey,
  isLeadEligibleVendor,
  selectTopVerifiedLeadVendors,
  buildBuyerLeadMessage
};

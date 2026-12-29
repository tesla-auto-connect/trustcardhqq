const PRODUCT_CONDITIONS = Object.freeze(["Brand New", "UK Used", "Refurbished", "Repair Service"]);
const PRODUCT_MIN_PRICE_NGN = 1000;
const PRODUCT_MAX_PRICE_NGN = 50000000;
const PRODUCT_LIFETIME_DAYS = 30;
const AUTO_SUSPEND_REPORT_THRESHOLD = 3;
const AUTO_SUSPEND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_NEAR_DUPLICATE_DISTANCE = 6;

const BANNED_PATTERNS = [
  { code: "pay_outside", pattern: /\bpay\s*(?:me\s*)?outside(?:\s+(?:the\s+)?(?:app|platform))?\b/i },
  { code: "no_buyer_protection", pattern: /\bno\s+(?:buyer\s+)?protection\b/i },
  { code: "telegram", pattern: /\btelegram\b/i },
  { code: "deposit_before_delivery", pattern: /\bdeposit\s+(?:before|prior\s+to)\s+delivery\b/i },
  { code: "external_url", pattern: /(?:https?:\/\/|www\.)[^\s]+/i },
  { code: "phone_number", pattern: /(?:\+?234[\s-]?|0)[789][01][\s-]?\d[\s-]?\d{3}[\s-]?\d{4}\b/ }
];

function scanListingText({ title = "", description = "" } = {}) {
  const haystack = `${title}\n${description}`;
  const reasons = BANNED_PATTERNS
    .filter(rule => rule.pattern.test(haystack))
    .map(rule => rule.code);
  return { ok: reasons.length === 0, reasons };
}

function validatePrice(priceNgn) {
  const price = Number(priceNgn);
  if (!Number.isFinite(price) || !Number.isInteger(price)) {
    return { ok: false, reason: "price_invalid" };
  }
  if (price < PRODUCT_MIN_PRICE_NGN) {
    return { ok: false, reason: "price_below_minimum" };
  }
  if (price > PRODUCT_MAX_PRICE_NGN) {
    return { ok: false, reason: "price_above_maximum" };
  }
  return { ok: true, reason: "" };
}

function isValidImageHash(value) {
  return typeof value === "string" && /^[0-9a-f]{8,64}$/i.test(value);
}

function normalizeImageHash(value) {
  return isValidImageHash(value) ? String(value).toLowerCase() : "";
}

const NIBBLE_BITS = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

function hammingDistance(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (!left || !right) return Number.POSITIVE_INFINITY;
  const length = Math.max(left.length, right.length);
  let distance = 0;
  for (let index = 0; index < length; index += 1) {
    const leftNibble = parseInt(left[index] || "0", 16);
    const rightNibble = parseInt(right[index] || "0", 16);
    distance += NIBBLE_BITS[(leftNibble ^ rightNibble) & 0xf];
  }
  return distance;
}

function imageHashesOverlap(candidateHashes = [], existingHashes = []) {
  let best = Number.POSITIVE_INFINITY;
  let match = null;
  for (const candidate of candidateHashes) {
    if (!isValidImageHash(candidate)) continue;
    for (const existing of existingHashes) {
      if (!isValidImageHash(existing)) continue;
      const distance = hammingDistance(candidate, existing);
      if (distance < best) {
        best = distance;
        match = { candidateHash: String(candidate).toLowerCase(), existingHash: String(existing).toLowerCase(), distance };
      }
    }
  }
  return { bestDistance: best, match };
}

// Exact perceptual-hash matches are stolen images; near matches are flagged for
// a human to review instead of blocking a legitimate reseller's similar photo.
function productBusinessId(product) {
  return product?.businessId || product?.business_id || "";
}

function detectImageReuse({ candidateHashes = [], existingProducts = [], businessId = "" } = {}) {
  for (const product of existingProducts) {
    if (!product || productBusinessId(product) === businessId) continue;
    const hashes = Array.isArray(product.image_hashes) ? product.image_hashes : [];
    const overlap = imageHashesOverlap(candidateHashes, hashes);
    if (overlap.match && overlap.bestDistance === 0) {
      return {
        decision: "reject",
        reason: "image_already_used",
        match: { ...overlap.match, businessId: productBusinessId(product), productId: product.id || "" }
      };
    }
  }
  for (const product of existingProducts) {
    if (!product || productBusinessId(product) === businessId) continue;
    const hashes = Array.isArray(product.image_hashes) ? product.image_hashes : [];
    const overlap = imageHashesOverlap(candidateHashes, hashes);
    if (overlap.match && overlap.bestDistance <= IMAGE_NEAR_DUPLICATE_DISTANCE) {
      return {
        decision: "flag",
        reason: "image_near_duplicate",
        match: { ...overlap.match, businessId: productBusinessId(product), productId: product.id || "" }
      };
    }
  }
  return { decision: "allow", reason: "", match: null };
}

function evaluateProductModeration({ title, description, priceNgn, imageHashes = [], existingProducts = [], businessId = "" } = {}) {
  const reasons = [];
  const text = scanListingText({ title, description });
  if (!text.ok) reasons.push(...text.reasons);
  const price = validatePrice(priceNgn);
  if (!price.ok) reasons.push(price.reason);
  const image = detectImageReuse({ candidateHashes: imageHashes, existingProducts, businessId });
  if (image.decision === "reject") reasons.push(image.reason);
  if (reasons.length) {
    return { status: "rejected", reasons, image };
  }
  if (image.decision === "flag") {
    return { status: "flagged", reasons: [image.reason], image };
  }
  return { status: "active", reasons: [], image };
}

function shouldAutoSuspend(recentReportCount) {
  return Number(recentReportCount) >= AUTO_SUSPEND_REPORT_THRESHOLD;
}

function productExpiryMillis(nowMillis = Date.now(), days = PRODUCT_LIFETIME_DAYS) {
  return nowMillis + days * 24 * 60 * 60 * 1000;
}

function isValidCondition(condition) {
  return PRODUCT_CONDITIONS.includes(condition);
}

module.exports = {
  PRODUCT_CONDITIONS,
  PRODUCT_MIN_PRICE_NGN,
  PRODUCT_MAX_PRICE_NGN,
  PRODUCT_LIFETIME_DAYS,
  AUTO_SUSPEND_REPORT_THRESHOLD,
  AUTO_SUSPEND_WINDOW_MS,
  IMAGE_NEAR_DUPLICATE_DISTANCE,
  scanListingText,
  validatePrice,
  isValidImageHash,
  normalizeImageHash,
  hammingDistance,
  detectImageReuse,
  evaluateProductModeration,
  shouldAutoSuspend,
  productExpiryMillis,
  isValidCondition
};

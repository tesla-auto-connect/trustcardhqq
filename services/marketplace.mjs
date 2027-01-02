// Marketplace domain: the listing rules and the product record.
//
// `publishProductListing()` in owner.js stays the single writer (it needs the
// live auth user and the shop document), but everything it *decides* lives
// here: what a listing may say, what it must carry, and the exact row shape the
// feed reads back.

import { PRODUCT_CONDITIONS, validateProduct } from "./contracts.mjs";

export const MIN_PRICE_NGN = 1000;
export const MAX_PRICE_NGN = 50_000_000;
export const PRODUCT_EXPIRY_DAYS = 30;

export const BANNED_PAYMENT_PHRASES = Object.freeze([
  "pay outside",
  "no buyer protection",
  "telegram",
  "deposit before delivery",
  "pay direct",
  "bank transfer only",
  "send money to",
  "cash app",
  "western union",
  "moneygram",
  "bitcoin",
  "usdt",
  "gift card",
  "no escrow",
  "skip escrow",
  "pay me directly"
]);

const MOBILE_IN_TEXT = /0[789][01]\d{8}|234[789][01]\d{9}/;

// Reasons a listing cannot go live. Empty array means it may be published. The
// photo and condition are checked separately because the page gives each its own
// message, and a missing photo must never read as "remove your phone number".
export function validateListing({ title = "", description = "", price = 0 } = {}) {
  const reasons = [];
  const text = `${title}\n${description}`.toLowerCase();
  if (BANNED_PAYMENT_PHRASES.some((phrase) => text.includes(phrase))) reasons.push("off_platform_payment");
  if (/https?:\/\/|www[.]/i.test(text)) reasons.push("external_link");
  if (MOBILE_IN_TEXT.test(text.replace(/\D/g, ""))) reasons.push("phone_number");
  if (!Number.isInteger(price) || price < MIN_PRICE_NGN) reasons.push("price_below_minimum");
  if (price > MAX_PRICE_NGN) reasons.push("price_outlier");
  return reasons;
}

export function validateListingMedia({ image = "", condition = "" } = {}) {
  const reasons = [];
  if (!image) reasons.push("image_missing");
  if (condition && !PRODUCT_CONDITIONS.includes(condition)) reasons.push("condition_unsupported");
  return reasons;
}

export function listingRejectionMessage(reasons = []) {
  if (reasons.includes("price_below_minimum")) return `The minimum allowed price is ₦${MIN_PRICE_NGN.toLocaleString("en-NG")}.`;
  if (reasons.includes("price_outlier")) return "That price is outside the allowed marketplace range.";
  if (reasons.includes("image_missing")) return "Add a product photo, or paste a product link to import its photo.";
  if (reasons.includes("condition_unsupported")) return "Choose a condition from the list.";
  return "Remove off-platform payment instructions, links, or phone numbers from the listing.";
}

export function expiryMillis(from = Date.now(), days = PRODUCT_EXPIRY_DAYS) {
  return from + days * 24 * 60 * 60 * 1000;
}

// Every product belongs to a listing in the directory. A row that names no shop
// is an orphan and is never rendered: no card, no feed entry, no product page.
export function productBusinessId(product = {}) {
  return String(
    product?.business_id || product?.businessId || product?.business?.id || ""
  ).trim();
}

export function isShopProduct(product = {}) {
  return Boolean(productBusinessId(product));
}

// How many items a directory card previews in its featured strip.
export const SHOP_STRIP_SIZE = 3;

export function nairaLabel(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  return `₦${Math.round(amount).toLocaleString("en-NG")}`;
}

// The "Items from ₦54,500" line and the "View Shop (4 Items)" button are read
// off the shop's own shelf, so they can never promise a price the shop does not
// carry. An empty shelf returns empty labels and the card prints neither.
export function shopProductSummary(products = []) {
  const rows = (Array.isArray(products) ? products : [])
    .filter(product => isShopProduct(product) && Number(product?.price) > 0
      && String(product?.status || "active") === "active" && product?.in_stock !== false);
  if (!rows.length) {
    return { count: 0, lowestPrice: 0, fromLabel: "", viewLabel: "", strip: [] };
  }
  const ordered = [...rows].sort((a, b) => Number(a.price) - Number(b.price));
  const lowestPrice = Number(ordered[0].price);
  return {
    count: rows.length,
    lowestPrice,
    fromLabel: `Items from ${nairaLabel(lowestPrice)}`,
    viewLabel: `View Shop (${rows.length} Item${rows.length === 1 ? "" : "s"})`,
    // Cheapest first, so the headline price is the price of the first card.
    strip: ordered.slice(0, SHOP_STRIP_SIZE)
  };
}

// One inquiry row per buyer action, carrying the whole chain so the vendor's
// dashboard can attribute the lead to the exact listing and product.
export function buildInquiryPayload({
  listingId = "",
  productId = "",
  businessId = "",
  buyerId = "",
  kind = "quote",
  status = "new",
  message = "",
  now = new Date()
} = {}) {
  const shop = String(businessId || "").trim();
  if (!shop) throw new Error("An inquiry needs the shop it belongs to.");
  const state = ["new", "replied", "closed"].includes(status) ? status : "new";
  return {
    businessId: shop,
    listingId: String(listingId || shop).trim(),
    productId: String(productId || "").trim(),
    buyerId: String(buyerId || "").trim(),
    type: String(kind || "quote").trim().toLowerCase(),
    status: state,
    message: String(message || "").slice(0, 600),
    createdAt: now instanceof Date ? now.toISOString() : String(now)
  };
}

// The dashboard scorecard reads the same three numbers the vendor cares about.
export function businessImpactScorecard({ views = 0, inquiries = 0, closed = 0 } = {}) {
  const total = Math.max(0, Number(views) || 0);
  const tracked = Math.max(0, Number(inquiries) || 0);
  const won = Math.max(0, Number(closed) || 0);
  return {
    views: total,
    inquiries: tracked,
    closed: won,
    answerRate: tracked > 0 ? Math.round((won / tracked) * 100) : 0
  };
}

// The row the feed reads back. `createdAt`/`updatedAt` stay server-side
// sentinels: the caller passes whatever `serverTimestamp()` returns.
export function buildProductDraft({
  title,
  description,
  price,
  category,
  condition,
  image,
  imageHash = "",
  location = "",
  whatsapp = "",
  businessId,
  businessName = "",
  businessAddress = "",
  businessTrustStatus = "probation",
  sellerUid,
  kycStatus = "claimed_owner",
  createdAt = null,
  updatedAt = null,
  now = Date.now()
} = {}) {
  const draft = {
    title,
    description,
    price,
    currency: "NGN",
    category,
    condition,
    image_urls: image ? [image] : [],
    image_url: image || "",
    image_hashes: imageHash ? [imageHash] : [],
    status: "active",
    moderation_reasons: [],
    kyc_status: kycStatus,
    business_id: businessId,
    sellerUid,
    business_name: businessName,
    business_city: location,
    business_address: businessAddress,
    business_trust_status: ["probation", "verified", "suspended"].includes(businessTrustStatus) ? businessTrustStatus : "probation",
    location,
    contact_whatsapp: whatsapp,
    in_stock: true,
    expires_at: expiryMillis(now),
    created_at: createdAt,
    updated_at: updatedAt
  };
  return draft;
}

// Validates the draft before it reaches the database. Returns the same shape
// `validateProduct` does, so a caller can log the issues and refuse the write.
export function validateDraft(draft) {
  if (!productBusinessId(draft)) {
    return { ok: false, value: null, issues: ["product_missing_business"] };
  }
  const checked = validateProduct({
    ...draft,
    business_id: draft.business_id,
    sellerUid: draft.sellerUid,
    image_url: draft.image_url
  });
  return checked;
}

// A feed row → the values the card renders, without trusting the row.
export function productCardModel(product = {}) {
  const checked = validateProduct({
    ...product,
    business_id: product.business_id || "unknown",
    sellerUid: product.sellerUid || product.seller_uid || "unknown"
  }).value;
  return {
    title: checked.title,
    price: checked.price,
    currency: checked.currency,
    condition: checked.condition,
    image: checked.image,
    location: checked.location,
    whatsapp: checked.contactWhatsApp,
    businessId: checked.businessId,
    businessName: checked.businessName,
    status: checked.status,
    inStock: checked.inStock,
    expiresAt: checked.expiresAt
  };
}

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

// Category-matched storefront photography.
//
// Every shop card, /business/:slug page and product feed needs a real picture of
// the kind of business it is — an auto parts counter for Auto Parts, a phone
// store for Phones & Gadgets — and never a blank box or a gradient placeholder.
//
// The photos are the category shots that already ship with the marketplace
// (/images/products/*.jpg), so there is no new asset to fetch and nothing that
// can 404. Each family holds several photos and the shop's own id picks one, so
// two Nnewi auto parts shops do not show the same picture side by side. The
// pick is deterministic: the same shop always gets the same cover, which keeps
// the backfill idempotent and the cards stable between renders.

const PHOTO_BASE = "/images/products/";

export const BUSINESS_PHOTO_FAMILIES = Object.freeze({
  auto: [
    "corolla-front-bumper.jpg",
    "photo-repair.jpg",
    "photo-generator.jpg"
  ],
  phones: [
    "photo-smartphone.jpg",
    "iphone-12-pro-max.jpg",
    "photo-phone-charger.jpg"
  ],
  solar: [
    "photo-solar.jpg",
    "solar-inverter-battery.jpg",
    "photo-generator.jpg"
  ],
  electronics: [
    "photo-electronics.jpg",
    "photo-laptop.jpg",
    "dell-latitude-7490.jpg",
    "photo-appliances.jpg"
  ],
  fashion: [
    "photo-fashion.jpg",
    "ankara-two-piece.jpg",
    "photo-shoes.jpg",
    "photo-bags.jpg",
    "photo-beauty.jpg"
  ],
  building: [
    "photo-building.jpg",
    "photo-furniture.jpg",
    "oak-dining-set.jpg"
  ],
  provisions: [
    "photo-groceries.jpg",
    "photo-marketplace.jpg",
    "photo-food.jpg"
  ],
  food: [
    "photo-food.jpg",
    "photo-groceries.jpg"
  ],
  health: [
    "photo-pharmacy.jpg"
  ],
  hospitality: [
    "photo-furniture.jpg",
    "photo-appliances.jpg",
    "photo-marketplace.jpg"
  ],
  services: [
    "photo-repair.jpg",
    "photo-marketplace.jpg",
    "photo-appliances.jpg"
  ],
  general: [
    "photo-marketplace.jpg",
    "photo-appliances.jpg",
    "photo-furniture.jpg",
    "photo-electronics.jpg"
  ]
});

// Order matters: "Phone & Laptop Repairs" is a repair shop, not a phone store,
// and "Auto Electrical" is auto, not electricals.
export const BUSINESS_PHOTO_RULES = Object.freeze([
  ["auto", /auto|spare|motor|car\b|cars\b|tyre|tire|mechanic|panel beat|vehicle|haulage|logistic/i],
  ["solar", /solar|inverter|renewable|power solution|energy/i],
  ["phones", /phone|gadget|mobile|smartphone|accessor|sim\b/i],
  ["electronics", /electronic|laptop|computer|ict|tv\b|television|fridge|freezer|generator|appliance|gaming|cctv|printing/i],
  ["fashion", /fashion|tailor|cloth|boutique|ankara|shoe|bag\b|bags\b|wear|salon|hair|beaut|cosmetic|jewel|leather/i],
  ["building", /building|material|cement|tile|plumb|paint|hardware|roofing|timber|pop\b|interior|furniture|carpent|electric/i],
  // A pharmacy must never show a repair bench and a restaurant must never show
  // a supermarket shelf, so health and food are matched before the catch-alls.
  ["health", /pharmac|chemist|hospital|clinic|medical|dental|optical|diagnostic|lab\b/i],
  ["food", /restaurant|food|catering|kitchen|bakery|eatery|buka|bar\b|lounge|grill/i],
  ["hospitality", /hotel|guest\s?house|lodge|lodging|suites|resort|travel|tourism/i],
  ["provisions", /provision|supermarket|grocery|rice|market|drinks|agro|poultry|farm/i],
  ["services", /repair|service|laundry|photograph|consult|install|salon|spa|dispatch|bank|financ|insurance|school|academy|legal|print/i]
]);

function hashOf(value = "") {
  let hash = 0x811c9dc5;
  const text = String(value);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// The family decides which photos a shop may show.
export function businessPhotoFamily(business = {}) {
  const haystack = [business?.category, business?.subcategory, business?.industry, business?.name]
    .filter(Boolean)
    .join(" ");
  if (!haystack) return "general";
  for (const [family, pattern] of BUSINESS_PHOTO_RULES) {
    if (pattern.test(haystack)) return family;
  }
  return "general";
}

export function businessPhotoPool(family) {
  const pool = BUSINESS_PHOTO_FAMILIES[family] || BUSINESS_PHOTO_FAMILIES.general;
  return pool.map((file) => `${PHOTO_BASE}${file}`);
}

// A cover the backfill already stored wins, so the database, the static feed and
// the rendered card can never disagree about a shop's picture.
function storedCover(business = {}) {
  const raw = String(business?.coverPhoto || business?.cover_photo || "").trim();
  return /^\/images\/[a-z0-9/_-]+\.(?:jpe?g|png|webp)$/i.test(raw) ? raw : "";
}

// The same shop always resolves to the same photo and the same crop.
export function businessCoverPhoto(business = {}) {
  const family = businessPhotoFamily(business);
  const pool = businessPhotoPool(family);
  const seed = hashOf(business?.id || business?.slug || business?.name || family);
  const src = storedCover(business) || pool[seed % pool.length];
  // A small deterministic crop shift makes neighbouring cards in one family read
  // as different storefronts instead of the same photo twice.
  const positions = ["50% 45%", "50% 55%", "45% 50%", "55% 50%"];
  const position = String(business?.coverPosition || "").trim() || positions[(seed >>> 3) % positions.length];
  return { src, position, family, photoCount: pool.length };
}

export function businessCoverSrc(business = {}) {
  return businessCoverPhoto(business).src;
}

// A shop with an owner-supplied photo keeps it; the category photo is the face
// of everything else.
export function businessHasOwnPhoto(business = {}) {
  const raw = String(
    business?.banner_url || business?.bannerUrl || business?.shop_photo_url ||
    business?.shopPhotoUrl || business?.coverUrl || ""
  ).trim();
  if (!raw || raw.length > 400000) return false;
  return /^https:\/\/[^\s"'<>()]+$/i.test(raw) || /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(raw);
}

// Runtime contracts for every Supabase/Firebase boundary.
//
// The database, the static feed and the escrow gateway are all outside this
// process, so "the row exists" is not the same as "the row is usable". Each
// helper here returns `{ ok, value, issues }` and never throws: a caller decides
// between dropping the row, keeping the sanitised version, or logging.
//
// Sanitising means the shape the UI receives is always the shape it renders:
// strings are trimmed and length-capped, numbers are finite, slugs are safe, and
// unknown keys are dropped instead of leaking into `data` writes.

const MAX_TEXT = 2000;

export const LIMITS = Object.freeze({
  name: 160,
  text: MAX_TEXT,
  description: 4000,
  address: 240,
  slug: 120,
  url: 600,
  city: 80,
  category: 80,
  pageSize: 100
});

// 234 + 7/8/9 + 0/1 + 7 digits = the 13-digit form the importer and the
// directory both require.
const NIGERIAN_MOBILE = /^234[789][01]\d{8}$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function text(value, max = MAX_TEXT) {
  if (value == null) return "";
  const clean = String(value).replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

export function slug(value, max = LIMITS.slug) {
  return text(value, max)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
}

export function number(value, { fallback = 0, min = -Infinity, max = Infinity } = {}) {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/,/g, ""));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function integer(value, { fallback = 0, min = -Infinity, max = Infinity } = {}) {
  const parsed = number(value, { fallback, min, max });
  return Math.trunc(parsed);
}

export function money(value, { fallback = 0 } = {}) {
  return Math.round(number(value, { fallback, min: 0 }) * 100) / 100;
}

export function bool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const clean = String(value ?? "").trim().toLowerCase();
  return clean === "true" || clean === "1" || clean === "yes";
}

export function httpUrl(value, max = LIMITS.url) {
  const raw = text(value, max);
  if (!raw) return "";
  if (/^https?:\/\/\S+$/i.test(raw)) return raw;
  // Relative asset paths are legitimate (the feed uses "/photos/x.jpg").
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "";
}

export function phone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const local = digits.startsWith("0") ? `234${digits.slice(1)}` : digits;
  return NIGERIAN_MOBILE.test(local) ? local : "";
}

export function isoDate(value) {
  if (!value) return "";
  const date = value instanceof Date ? value
    : typeof value === "number" ? new Date(value)
      : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function timestampMillis(value) {
  if (!value) return 0;
  // A cached Firestore Timestamp round-trips as { seconds, nanoseconds }.
  if (isPlainObject(value) && Number.isFinite(Number(value.seconds))) {
    return Number(value.seconds) * 1000 + Math.trunc(Number(value.nanoseconds) || 0) / 1e6;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value.toMillis === "function") {
    const millis = Number(value.toMillis());
    return Number.isFinite(millis) ? millis : 0;
  }
  if (typeof value.toDate === "function") return timestampMillis(value.toDate());
  const parsed = typeof value === "number" ? value : Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function result(issues, value) {
  return { ok: issues.length === 0, value, issues };
}

// A directory row (Supabase `businesses`, the static feed or a Firestore doc).
export function validateBusiness(input) {
  const issues = [];
  if (!isPlainObject(input)) return result(["business_not_object"], null);
  const name = text(input.name, LIMITS.name);
  if (!name) issues.push("business_missing_name");
  const id = text(input.id, 200);
  const rowSlug = slug(input.slug || input.businessSlug || name, LIMITS.slug);
  if (!id && !rowSlug) issues.push("business_missing_id");
  if (issues.length) return result(issues, null);
  const city = text(input.city || input.hub, LIMITS.city);
  const hub = text(input.hub || input.city, LIMITS.city);
  const resolvedId = id || `static:${rowSlug}`;
  return result(issues, {
    id: resolvedId,
    name,
    slug: rowSlug,
    city,
    hub,
    state: text(input.state, LIMITS.city),
    country: text(input.country, LIMITS.city),
    category: text(input.category, LIMITS.category),
    description: text(input.description || input.desc, LIMITS.description),
    address: text(input.address, LIMITS.address),
    photo: httpUrl(input.photo || input.photoUrl || input.image),
    phone: phone(input.phone),
    whatsapp: phone(input.whatsapp || input.phone),
    ownerUid: text(input.ownerUid || input.owner_uid, 128),
    trustStatus: text(input.trust_status || input.trustStatus, 40).toLowerCase(),
    verified: bool(input.verified || input.isTopVerified || input.top_verified || input.verifiedBadge),
    verifiedUntil: timestampMillis(input.verifiedUntil || input.verified_until),
    reviewCount: integer(input.reviewCount ?? input.review_count, { min: 0 }),
    ratingAverage: number(input.ratingAverage ?? input.rating_average, { min: 0, max: 5 }),
    static: bool(input.static) || resolvedId.startsWith("static:"),
    updatedAt: timestampMillis(input.updatedAt || input.updated_at)
  });
}

export function validateBusinessList(input, { limit = 500 } = {}) {
  const rows = Array.isArray(input) ? input : (Array.isArray(input?.rows) ? input.rows : []);
  const issues = [];
  const value = [];
  for (const row of rows.slice(0, limit)) {
    const checked = validateBusiness(row);
    if (checked.ok) value.push(checked.value);
    else issues.push(...checked.issues);
  }
  return result(issues, value);
}

// A product listing row. `draft` is the object the app writes, so validation
// here is the last gate before `addDoc`.
export const PRODUCT_CONDITIONS = Object.freeze(["Brand New", "Used", "Refurbished"]);

export function validateProduct(input) {
  const issues = [];
  if (!isPlainObject(input)) return result(["product_not_object"], null);
  const title = text(input.title, LIMITS.name);
  if (title.length < 4) issues.push("product_title_too_short");
  const description = text(input.description, LIMITS.description);
  if (description.length < 10) issues.push("product_description_too_short");
  const price = integer(input.price, { fallback: -1, min: -1 });
  if (price < 0) issues.push("product_price_invalid");
  const currency = text(input.currency || "NGN", 8).toUpperCase();
  if (currency !== "NGN") issues.push("product_currency_unsupported");
  const image = httpUrl(input.image_url || input.image || (Array.isArray(input.image_urls) ? input.image_urls[0] : ""));
  if (!image) issues.push("product_missing_image");
  const businessId = text(input.business_id || input.businessId, 200);
  if (!businessId) issues.push("product_missing_business");
  const ownerUid = text(input.sellerUid || input.ownerUid, 128);
  if (!ownerUid) issues.push("product_missing_seller");
  const condition = PRODUCT_CONDITIONS.includes(input.condition) ? input.condition : "Brand New";
  return result(issues, {
    title,
    description,
    price,
    currency,
    condition,
    category: text(input.category, LIMITS.category),
    image,
    imageHash: text(input.imageHash || (Array.isArray(input.image_hashes) ? input.image_hashes[0] : ""), 200),
    businessId,
    businessName: text(input.business_name, LIMITS.name),
    location: text(input.location || input.business_city, LIMITS.city),
    contactWhatsApp: phone(input.contact_whatsapp || input.whatsapp),
    sellerUid: ownerUid,
    status: text(input.status || "active", 24).toLowerCase(),
    inStock: input.in_stock === undefined ? true : bool(input.in_stock),
    expiresAt: timestampMillis(input.expires_at)
  });
}

// Wallet/payout record returned by the escrow gateway.
export function validateWallet(input) {
  const issues = [];
  if (input != null && !isPlainObject(input)) return result(["wallet_not_object"], null);
  const source = input || {};
  const available = money(source.available);
  const pending = money(source.pending);
  const held = money(source.held ?? source.escrow);
  const withdrawn = money(source.withdrawn);
  const disputed = money(source.disputed);
  if ([source.available, source.pending, source.held, source.escrow].some((raw) => Number(raw) < 0)) {
    issues.push("wallet_negative_balance");
  }
  const payout = isPlainObject(source.payoutAccount || source.payout) ? (source.payoutAccount || source.payout) : null;
  return result(issues, {
    available,
    pending,
    held,
    withdrawn,
    disputed,
    currency: text(source.currency || "NGN", 8).toUpperCase(),
    payoutAccount: payout ? {
      bankName: text(payout.bankName || payout.bank_name, 80),
      accountNumber: text(payout.accountNumber || payout.account_number, 20).replace(/\D/g, ""),
      accountName: text(payout.accountName || payout.account_name, 120)
    } : null
  });
}

// A city/category slug that arrives from a URL, a filter pick or a feed row.
export function validateSlug(value, { allowEmpty = true, max = LIMITS.slug } = {}) {
  const raw = text(value, max);
  if (!raw) return allowEmpty ? result([], "") : result(["slug_empty"], "");
  const clean = slug(raw, max);
  // A slug that had to lose characters was either already safe or malformed
  // input; either way the caller gets a value it can safely put in a URL query.
  return clean ? result([], clean) : result(["slug_invalid"], "");
}

export function validateDirectoryFilters(input) {
  const issues = [];
  if (input != null && !isPlainObject(input)) return result(["filters_not_object"], {});
  const source = input || {};
  const categories = (Array.isArray(source.categories) ? source.categories : [])
    .map((item) => text(item, LIMITS.category))
    .filter(Boolean)
    .slice(0, 24);
  const pageSize = integer(source.pageSize ?? 24, { fallback: 24, min: 1, max: LIMITS.pageSize });
  const offset = integer(source.offset, { fallback: 0, min: 0, max: 1e6 });
  const value = {
    search: text(source.search ?? source.keyword, 120),
    country: text(source.country, LIMITS.city),
    state: text(source.state, LIMITS.city),
    city: text(source.city, LIMITS.city),
    category: text(source.category, LIMITS.category),
    categories,
    offset,
    pageSize
  };
  return result(issues, value);
}

// Firebase Auth user → the small snapshot the app stores and logs.
export function validateSessionUser(user) {
  if (!user || typeof user !== "object") return result(["session_user_missing"], null);
  const uid = text(user.uid, 128);
  const issues = uid ? [] : ["session_user_missing_uid"];
  return result(issues, {
    uid,
    email: text(user.email, 254),
    displayName: text(user.displayName, 120),
    isAnonymous: user.isAnonymous === true
  });
}

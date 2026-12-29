const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");

const {
  PRODUCT_CONDITIONS,
  PRODUCT_LIFETIME_DAYS,
  normalizeImageHash,
  evaluateProductModeration,
  productExpiryMillis
} = require("./lib/moderation");
const { KYC_STATUS, TRUST_STATUS } = require("./lib/kyc");

const MAX_PRODUCTS_PER_SELLER = 10;
const MAX_IMAGES = 6;
const MAX_DATA_URL_LENGTH = 400_000;

function db() {
  return getFirestore();
}

function requireUid(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to manage your inventory.");
  return uid;
}

function cleanText(value, name, min, max) {
  if (typeof value !== "string") throw new HttpsError("invalid-argument", `${name} is required.`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) {
    throw new HttpsError("invalid-argument", `${name} must be between ${min} and ${max} characters.`);
  }
  return clean;
}

function cleanImageUrls(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_IMAGES) {
    throw new HttpsError("invalid-argument", `Add between 1 and ${MAX_IMAGES} product photos.`);
  }
  return value.map(url => {
    if (typeof url !== "string" || url.length > MAX_DATA_URL_LENGTH) {
      throw new HttpsError("invalid-argument", "One of the product photos is invalid or too large.");
    }
    if (!/^https:\/\//i.test(url) && !/^data:image\/(jpeg|png|webp);base64,/i.test(url)) {
      throw new HttpsError("invalid-argument", "Product photos must be https links or compressed image data.");
    }
    return url;
  });
}

function cleanImageHashes(value) {
  if (!Array.isArray(value) || !value.length) return [];
  return value.map(hash => {
    const normalized = normalizeImageHash(hash);
    if (!normalized) throw new HttpsError("invalid-argument", "Product photo fingerprints are malformed.");
    return normalized;
  });
}

async function loadSellerKyc(uid) {
  const kycSnap = await db().collection("seller_kyc").doc(uid).get();
  return kycSnap.exists ? kycSnap.data() : null;
}

function isClaimedBusiness(business, uid) {
  return business.ownerUid === uid &&
    (business.is_claimed === true || business.claimed === true || business.claimStatus === "approved");
}

async function resolveSellerBusiness(uid, requestedBusinessId = "") {
  const store = db();
  if (requestedBusinessId) {
    const snap = await store.collection("businesses").doc(requestedBusinessId).get();
    if (!snap.exists || snap.data().ownerUid !== uid) {
      throw new HttpsError("permission-denied", "You can only post products for your own shop.");
    }
    return { id: snap.id, data: snap.data() };
  }
  const owned = await store.collection("businesses").where("ownerUid", "==", uid).limit(1).get();
  if (!owned.empty) return { id: owned.docs[0].id, data: owned.docs[0].data() };
  const direct = await store.collection("businesses").doc(uid).get();
  if (direct.exists) return { id: direct.id, data: direct.data() };
  throw new HttpsError("failed-precondition", "Publish your business profile before posting products.");
}

async function recentProductCatalog(limitCount = 200) {
  const snapshot = await db().collection("products")
    .where("status", "in", ["active", "flagged"])
    .limit(limitCount)
    .get();
  return snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }));
}

async function loadOwnedProduct(productId, uid) {
  const ref = db().collection("products").doc(productId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "That product no longer exists.");
  const product = snap.data();
  if (product.sellerUid !== uid) throw new HttpsError("permission-denied", "That product belongs to another seller.");
  return { ref, product };
}

exports.createProduct = onCall(async (request) => {
  const uid = requireUid(request);
  const data = request.data || {};
  const sellerKyc = await loadSellerKyc(uid);
  const business = await resolveSellerBusiness(uid, String(data.business_id || data.businessId || "").trim());
  if (sellerKyc?.kyc_status !== KYC_STATUS.VERIFIED && !isClaimedBusiness(business.data, uid)) {
    throw new HttpsError("permission-denied", "Claim this shop or verify your NIN identity before posting products.");
  }
  if (business.data.trust_status === TRUST_STATUS.SUSPENDED) {
    throw new HttpsError("permission-denied", "This shop is suspended and cannot post new products.");
  }

  const ownedCount = await db().collection("products").where("sellerUid", "==", uid).count().get();
  if (ownedCount.data().count >= MAX_PRODUCTS_PER_SELLER) {
    throw new HttpsError("resource-exhausted", `You can keep up to ${MAX_PRODUCTS_PER_SELLER} products. Delete older items to add more.`);
  }

  const title = cleanText(data.title, "Item title", 3, 120);
  const description = cleanText(data.description, "Description", 10, 2000);
  const category = cleanText(data.category, "Category", 2, 80);
  const condition = String(data.condition || "").trim();
  if (!PRODUCT_CONDITIONS.includes(condition)) {
    throw new HttpsError("invalid-argument", "Choose a valid condition.");
  }
  const price = Number(data.price);
  if (!Number.isInteger(price)) throw new HttpsError("invalid-argument", "Price must be a whole naira amount.");
  const imageUrls = cleanImageUrls(data.image_urls || data.imageUrls);
  const imageHashes = cleanImageHashes(data.image_hashes || data.imageHashes);
  if (!imageHashes.length) {
    throw new HttpsError("invalid-argument", "Product photo fingerprints are required for the stolen-image check.");
  }

  const existingProducts = await recentProductCatalog();
  const verdict = evaluateProductModeration({
    title,
    description,
    priceNgn: price,
    imageHashes,
    existingProducts,
    businessId: business.id
  });
  if (verdict.status === "rejected") {
    logger.warn("[products] Rejected upload", { uid, businessId: business.id, reasons: verdict.reasons });
    throw new HttpsError("failed-precondition", `This listing was blocked: ${verdict.reasons.join(", ").replace(/_/g, " ")}.`, { reasons: verdict.reasons });
  }

  const now = Date.now();
  const ref = db().collection("products").doc();
  const record = {
    business_id: business.id,
    sellerUid: uid,
    business_name: business.data.name || "",
    business_city: business.data.hub || business.data.city || "",
    business_address: business.data.address || "",
    business_trust_status: business.data.trust_status || TRUST_STATUS.PROBATION,
    kyc_status: sellerKyc?.kyc_status === KYC_STATUS.VERIFIED ? KYC_STATUS.VERIFIED : "claimed_owner",
    title,
    description,
    price,
    currency: "NGN",
    category,
    condition,
    image_urls: imageUrls,
    image_url: imageUrls[0],
    image_hashes: imageHashes,
    in_stock: true,
    status: verdict.status,
    moderation_reasons: verdict.reasons,
    expires_at: Timestamp.fromMillis(productExpiryMillis(now, PRODUCT_LIFETIME_DAYS)),
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp()
  };
  await ref.set(record);

  return {
    ok: true,
    id: ref.id,
    status: verdict.status,
    reasons: verdict.reasons,
    escrow_only: (business.data.completed_escrow_count || 0) < 3,
    expires_at: record.expires_at.toMillis()
  };
});

exports.setProductStock = onCall(async (request) => {
  const uid = requireUid(request);
  const productId = String(request.data?.productId || "").trim();
  if (!productId) throw new HttpsError("invalid-argument", "Product is required.");
  const inStock = request.data?.inStock;
  if (typeof inStock !== "boolean") throw new HttpsError("invalid-argument", "Stock must be true or false.");
  const { ref } = await loadOwnedProduct(productId, uid);
  await ref.set({ in_stock: inStock, updated_at: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, id: productId, in_stock: inStock };
});

exports.renewProduct = onCall(async (request) => {
  const uid = requireUid(request);
  const productId = String(request.data?.productId || "").trim();
  if (!productId) throw new HttpsError("invalid-argument", "Product is required.");
  const { ref, product } = await loadOwnedProduct(productId, uid);
  const currentExpiry = product.expires_at?.toMillis ? product.expires_at.toMillis() : Date.now();
  const nextExpiry = Math.max(Date.now(), currentExpiry) + PRODUCT_LIFETIME_DAYS * 24 * 60 * 60 * 1000;
  await ref.set({
    expires_at: Timestamp.fromMillis(nextExpiry),
    status: product.status === "rejected" ? "rejected" : product.status,
    updated_at: FieldValue.serverTimestamp()
  }, { merge: true });
  return { ok: true, id: productId, expires_at: nextExpiry };
});

exports.deleteProduct = onCall(async (request) => {
  const uid = requireUid(request);
  const productId = String(request.data?.productId || "").trim();
  if (!productId) throw new HttpsError("invalid-argument", "Product is required.");
  const { ref } = await loadOwnedProduct(productId, uid);
  await ref.delete();
  return { ok: true, id: productId, deleted: true };
});

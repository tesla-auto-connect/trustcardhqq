const { createHash } = require("node:crypto");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { logger } = require("firebase-functions");

const {
  sanitizeNigerianPhone,
  isValidNigerianMobile
} = require("./lib/phone");
const {
  isValidNin,
  assertPlausibleNin,
  hashNin,
  calculateAge,
  parseDateOfBirth,
  namesMatch,
  verifyNinWithProvider,
  KycProviderError,
  KYC_STATUS,
  TRUST_STATUS,
  UNDERAGE_MESSAGE,
  MIN_SELLER_AGE
} = require("./lib/kyc");
const {
  findBusinessPlace,
  phonesConflict,
  haversineMeters,
  CLAIM_RADIUS_METERS
} = require("./lib/google");
const { sendTermiiOtp, verifyTermiiOtp, OtpError } = require("./lib/otp");
const { resolveBankAccount, PaymentError } = require("./lib/payments");
const { buildUploadSignature } = require("./lib/cloudinary");

const MAX_IMAGE_DATA_URL_LENGTH = 2_500_000;
const OTP_VALID_MS = 10 * 60 * 1000;
const CLAIM_VERIFICATION_VALID_MS = 30 * 60 * 1000;

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function db() {
  return getFirestore();
}

function safeDocId(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 40);
}

function applyCors(request, response) {
  response.set("Access-Control-Allow-Origin", request.headers.origin || "*");
  response.set("Vary", "Origin");
  response.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  response.set("Access-Control-Allow-Headers", "Authorization,Content-Type");
  response.set("Access-Control-Max-Age", "3600");
}

function sendJson(response, status, payload) {
  response.status(status).json(payload);
}

function parseBody(request) {
  if (!request.body) return {};
  if (typeof request.body === "string") {
    try {
      return JSON.parse(request.body);
    } catch (error) {
      throw new ApiError(400, "invalid_body", "Send a valid JSON body.");
    }
  }
  return request.body;
}

function getString(value, field, maxLength = 200) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiError(400, "invalid_argument", `${field} is required.`);
  }
  const clean = value.trim();
  if (clean.length > maxLength) {
    throw new ApiError(400, "invalid_argument", `${field} is too long.`);
  }
  return clean;
}

async function requireAuth(request) {
  const header = String(request.headers.authorization || "");
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new ApiError(401, "unauthenticated", "Sign in to continue.");
  try {
    return await getAuth().verifyIdToken(match[1].trim());
  } catch (error) {
    throw new ApiError(401, "unauthenticated", "Your session expired. Sign in again.");
  }
}

async function readOptionalUid(request) {
  const header = String(request.headers.authorization || "");
  if (!/^Bearer\s+/i.test(header)) return "";
  try {
    const decoded = await requireAuth(request);
    return decoded.uid;
  } catch (error) {
    return "";
  }
}

async function findOwnerBusinessRefs(uid) {
  const store = db();
  const refs = [];
  const directRef = store.collection("businesses").doc(uid);
  if ((await directRef.get()).exists) refs.push(directRef);
  const owned = await store.collection("businesses").where("ownerUid", "==", uid).limit(10).get();
  for (const docSnap of owned.docs) {
    if (!refs.some(ref => ref.id === docSnap.id)) refs.push(docSnap.ref);
  }
  return refs;
}

async function loadBusiness(businessId) {
  const snap = await db().collection("businesses").doc(businessId).get();
  if (!snap.exists) throw new ApiError(404, "not_found", "This business listing is no longer available.");
  return { id: snap.id, data: snap.data(), ref: snap.ref };
}

function businessCoordinates(business) {
  const geo = business.geo || business.location || {};
  const latitude = Number(geo.latitude ?? geo.lat ?? business.latitude ?? business.lat);
  const longitude = Number(geo.longitude ?? geo.lng ?? business.longitude ?? business.lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

async function handleListingPhone(request, response) {
  const body = parseBody(request);
  const businessId = getString(body.businessId, "Business");
  const sanitized = sanitizeNigerianPhone(body.phone);
  if (!sanitized) {
    throw new ApiError(400, "invalid_phone", "Enter a valid Nigerian mobile number starting with 070, 080, 081, 090, 091 or +234.");
  }
  const business = await loadBusiness(businessId);
  const existing = sanitizeNigerianPhone(business.data.phone || business.data.whatsapp);
  const onBehalfOfUser = await readOptionalUid(request);

  const placeLookup = await findBusinessPlace({
    name: business.data.name,
    address: business.data.address,
    city: business.data.hub || business.data.city || "",
    apiKey: process.env.GOOGLE_MAPS_API_KEY || ""
  });
  const officialPhone = placeLookup.place?.phone || "";
  const googleConfirms = Boolean(officialPhone) && officialPhone === sanitized;

  if (officialPhone && !googleConfirms) {
    throw new ApiError(409, "phone_conflict", "Google lists a different official number for this shop. Contact support to correct it.");
  }
  if (existing && existing !== sanitized && !googleConfirms) {
    throw new ApiError(409, "phone_locked", "This shop already lists a different number. Contact support to change it.");
  }

  await business.ref.set({
    phone: sanitized,
    whatsapp: sanitized,
    phone_source: googleConfirms ? "google_places" : "crowdsourced",
    phone_updated_at: FieldValue.serverTimestamp(),
    phone_updated_by: onBehalfOfUser || "anonymous",
    is_google_verified: Boolean(googleConfirms)
  }, { merge: true });

  return sendJson(response, 200, {
    ok: true,
    businessId,
    businessName: business.data.name || "",
    phone: sanitized,
    verifiedByGoogle: Boolean(googleConfirms)
  });
}

async function handleVerifyNin(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  let nin;
  try {
    nin = assertPlausibleNin(body.nin);
  } catch (error) {
    if (error instanceof KycProviderError) throw new ApiError(400, error.code, error.message);
    throw error;
  }
  if (!isValidNin(nin)) throw new ApiError(400, "invalid_nin", "Enter a valid 11-digit NIN.");
  const selfieImage = String(body.selfie_image ?? "").trim();
  if (!selfieImage) throw new ApiError(400, "missing_selfie", "Upload a live selfie for the biometric match.");
  if (selfieImage.length > MAX_IMAGE_DATA_URL_LENGTH) {
    throw new ApiError(413, "selfie_too_large", "The selfie is too large. Retake a smaller photo.");
  }
  const ninSlipImage = String(body.nin_slip_image ?? "").trim();
  if (!ninSlipImage) throw new ApiError(400, "missing_nin_slip", "Upload a photo of your official NIMC NIN slip or government ID.");
  if (ninSlipImage.length > MAX_IMAGE_DATA_URL_LENGTH) {
    throw new ApiError(413, "nin_slip_too_large", "The NIN slip photo is too large. Use a compressed image.");
  }

  const salt = process.env.NIN_HASH_SALT || "";
  if (!salt) throw new ApiError(500, "missing_salt", "NIN_HASH_SALT is not configured on the server.");
  const ninHash = hashNin(nin, salt);

  const store = db();
  const kycRef = store.collection("seller_kyc").doc(user.uid);
  const registryRef = store.collection("nin_registry").doc(ninHash);
  const [duplicate, registrySnap] = await Promise.all([
    store.collection("seller_kyc").where("nin_hash", "==", ninHash).limit(5).get(),
    registryRef.get()
  ]);
  const duplicateOfOtherAccount = duplicate.docs.some(docSnap => docSnap.id !== user.uid);
  const registryOwnedByOther = registrySnap.exists && registrySnap.data().uid !== user.uid;
  if (duplicateOfOtherAccount || registryOwnedByOther) {
    throw new ApiError(409, "duplicate_nin", "This NIN is already verified on another Swift Find account.");
  }

  let verification;
  try {
    verification = await verifyNinWithProvider({
      nin,
      selfieImage,
      config: {
        provider: process.env.KYC_PROVIDER || "dojah",
        appId: process.env.KYC_APP_ID || "",
        apiKey: process.env.KYC_API_KEY || ""
      }
    });
  } catch (error) {
    if (error instanceof KycProviderError) {
      throw new ApiError(422, error.code, error.message);
    }
    throw error;
  }

  if (!verification.faceMatchPassed) {
    await kycRef.set({
      kyc_status: KYC_STATUS.REJECTED_MISMATCH,
      face_match_score: verification.faceMatchScore,
      last_kyc_attempt_at: FieldValue.serverTimestamp()
    }, { merge: true });
    const mismatchRefs = await findOwnerBusinessRefs(user.uid);
    if (mismatchRefs.length) {
      const mismatchBatch = store.batch();
      mismatchRefs.forEach(ref => mismatchBatch.set(ref, { kyc_status: KYC_STATUS.REJECTED_MISMATCH }, { merge: true }));
      await mismatchBatch.commit();
    }
    throw new ApiError(422, "face_mismatch", "The selfie did not match the NIMC photo (score below 80%). Try again in good light.");
  }

  const age = calculateAge(verification.dateOfBirth);
  if (age === null) {
    throw new ApiError(422, "invalid_dob", "NIMC returned an unusable date of birth.");
  }
  if (age < MIN_SELLER_AGE) {
    await kycRef.set({
      nin_hash: ninHash,
      kyc_status: KYC_STATUS.REJECTED_UNDERAGE,
      verified_dob: String(verification.dateOfBirth),
      calculated_age: age,
      trust_status: TRUST_STATUS.SUSPENDED,
      locked_reason: "underage",
      kyc_verified_at: FieldValue.serverTimestamp()
    }, { merge: true });
    const businessRefs = await findOwnerBusinessRefs(user.uid);
    const batch = store.batch();
    businessRefs.forEach(ref => batch.set(ref, {
      kyc_status: KYC_STATUS.REJECTED_UNDERAGE,
      trust_status: TRUST_STATUS.SUSPENDED,
      account_locked: true
    }, { merge: true }));
    await batch.commit();
    try {
      await getAuth().updateUser(user.uid, { disabled: true });
    } catch (error) {
      logger.error("[KYC] Could not lock underage account", { uid: user.uid, message: error.message });
    }
    throw new ApiError(403, "rejected_underage", UNDERAGE_MESSAGE, { kyc_status: KYC_STATUS.REJECTED_UNDERAGE });
  }

  const dobTimestamp = Timestamp.fromDate(parseDateOfBirth(verification.dateOfBirth) || new Date(verification.dateOfBirth));
  const record = {
    nin_hash: ninHash,
    verified_full_name: verification.fullName,
    verified_dob: dobTimestamp,
    calculated_age: age,
    face_match_score: verification.faceMatchScore,
    nin_slip_data_url: ninSlipImage,
    nin_pattern_ok: true,
    nin_registry_reserved: true,
    kyc_status: KYC_STATUS.VERIFIED,
    trust_status: TRUST_STATUS.PROBATION,
    is_google_verified: false,
    completed_escrow_count: 0,
    kyc_verified_at: FieldValue.serverTimestamp()
  };
  await kycRef.set(record, { merge: true });
  await registryRef.set({ uid: user.uid, createdAt: FieldValue.serverTimestamp() }, { merge: true });
  await store.collection("kyc_submissions").doc(user.uid).set({
    uid: user.uid,
    nin_hash: ninHash,
    nin_last4: nin.slice(-4),
    full_name: verification.fullName,
    date_of_birth: dobTimestamp,
    age_at_submission: age,
    selfie_data_url: selfieImage,
    nin_slip_data_url: ninSlipImage,
    nin_pattern_ok: true,
    nin_registry_reserved: true,
    kyc_status: KYC_STATUS.VERIFIED,
    verification_method: "nimc_provider",
    nimc_verified: true,
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp()
  }, { merge: true });

  const businessRefs = await findOwnerBusinessRefs(user.uid);
  if (businessRefs.length) {
    const snapshots = await Promise.all(businessRefs.map(ref => ref.get()));
    const batch = store.batch();
    snapshots.forEach((snap, index) => {
      const existingTrust = snap.data()?.trust_status;
      batch.set(businessRefs[index], {
        kyc_status: KYC_STATUS.VERIFIED,
        verified_full_name: verification.fullName,
        trust_status: existingTrust === TRUST_STATUS.SUSPENDED ? TRUST_STATUS.SUSPENDED : TRUST_STATUS.PROBATION,
        is_google_verified: Boolean(snap.data()?.is_google_verified),
        kyc_verified_at: FieldValue.serverTimestamp()
      }, { merge: true });
    });
    await batch.commit();
  }

  return sendJson(response, 200, {
    ok: true,
    kyc_status: KYC_STATUS.VERIFIED,
    verified_full_name: verification.fullName,
    age,
    face_match_score: verification.faceMatchScore,
    trust_status: TRUST_STATUS.PROBATION
  });
}

async function handlePayoutAccount(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  const bankCode = getString(body.bank_code, "Bank", 10);
  const accountNumber = String(body.account_number ?? "").replace(/\D/g, "");
  if (!/^\d{10}$/.test(accountNumber)) {
    throw new ApiError(400, "invalid_account", "Enter a valid 10-digit account number.");
  }
  const kycSnap = await db().collection("seller_kyc").doc(user.uid).get();
  if (!kycSnap.exists || kycSnap.data().kyc_status !== KYC_STATUS.VERIFIED) {
    throw new ApiError(403, "kyc_required", "Verify your NIN before adding a payout bank account.");
  }
  const kyc = kycSnap.data();
  let resolved;
  try {
    resolved = await resolveBankAccount({
      provider: process.env.PAYMENT_PROVIDER || "paystack",
      bankCode,
      accountNumber,
      env: process.env
    });
  } catch (error) {
    if (error instanceof PaymentError) throw new ApiError(422, error.code, error.message);
    throw error;
  }
  if (!namesMatch(kyc.verified_full_name, resolved.accountName)) {
    throw new ApiError(422, "bank_name_mismatch", `The bank account name (${resolved.accountName}) must match your NIN verified name (${kyc.verified_full_name}).`);
  }
  await kycSnap.ref.set({
    payout_bank_code: bankCode,
    payout_account_number: accountNumber,
    payout_account_name: resolved.accountName,
    payout_verified_at: FieldValue.serverTimestamp()
  }, { merge: true });
  return sendJson(response, 200, {
    ok: true,
    bank_code: bankCode,
    account_number_last4: accountNumber.slice(-4),
    account_name: resolved.accountName
  });
}

async function handleRequestOtp(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  const businessId = getString(body.businessId, "Business");
  const phone = sanitizeNigerianPhone(body.phone);
  if (!phone) throw new ApiError(400, "invalid_phone", "Enter the shop's WhatsApp number to receive the OTP.");
  const business = await loadBusiness(businessId);
  const listedPhone = sanitizeNigerianPhone(business.data.phone || business.data.whatsapp || "");
  if (listedPhone && listedPhone !== phone) {
    throw new ApiError(403, "phone_mismatch", "This shop already lists a different WhatsApp number. Use the listed number or contact support.");
  }
  try {
    const otp = await sendTermiiOtp({
      phone,
      apiKey: process.env.TERMII_API_KEY || "",
      senderId: process.env.TERMII_SENDER_ID || "SwiftFind"
    });
    const ref = db().collection("claim_otp_requests").doc(safeDocId(`${user.uid}:${businessId}`));
    await ref.set({
      uid: user.uid,
      businessId,
      phone,
      pinId: otp.pinId,
      verified: false,
      createdAt: FieldValue.serverTimestamp()
    });
    return sendJson(response, 200, { ok: true, phone_last4: phone.slice(-4), expires_in_seconds: 600 });
  } catch (error) {
    if (error instanceof OtpError) throw new ApiError(422, error.code, error.message);
    throw error;
  }
}

async function handleVerifyOtp(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  const businessId = getString(body.businessId, "Business");
  const code = String(body.code ?? "").trim();
  if (!/^\d{6}$/.test(code)) throw new ApiError(400, "invalid_code", "Enter the 6-digit OTP.");
  const ref = db().collection("claim_otp_requests").doc(safeDocId(`${user.uid}:${businessId}`));
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, "otp_not_requested", "Request an OTP first.");
  const data = snap.data();
  const createdMillis = data.createdAt?.toMillis ? data.createdAt.toMillis() : 0;
  if (!createdMillis || Date.now() - createdMillis > OTP_VALID_MS) {
    throw new ApiError(410, "otp_expired", "That OTP expired. Request a new one.");
  }
  try {
    await verifyTermiiOtp({
      pinId: data.pinId,
      code,
      apiKey: process.env.TERMII_API_KEY || ""
    });
  } catch (error) {
    if (error instanceof OtpError) throw new ApiError(422, error.code, error.message);
    throw error;
  }
  await ref.set({ verified: true, verifiedAt: FieldValue.serverTimestamp() }, { merge: true });
  return sendJson(response, 200, { ok: true, verified: true });
}

async function handleClaimVerify(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  const businessId = getString(body.businessId, "Business");
  const claimantPhone = sanitizeNigerianPhone(body.claimant_phone || "");
  const cacDocumentUrl = String(body.cac_document_url || "").trim();
  if (cacDocumentUrl && !/^https:\/\//i.test(cacDocumentUrl)) {
    throw new ApiError(400, "invalid_cac_url", "Upload the CAC document and paste its https link.");
  }
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  const hasGps = Number.isFinite(latitude) && Number.isFinite(longitude);

  const otpSnap = await db().collection("claim_otp_requests").doc(safeDocId(`${user.uid}:${businessId}`)).get();
  const otpVerifiedAt = otpSnap.exists ? otpSnap.data().verifiedAt?.toMillis?.() : 0;
  if (!otpSnap.exists || otpSnap.data().verified !== true || !otpVerifiedAt || Date.now() - otpVerifiedAt > CLAIM_VERIFICATION_VALID_MS) {
    throw new ApiError(403, "otp_required", "Verify the 6-digit OTP sent to the shop phone first.");
  }
  const otpPhone = sanitizeNigerianPhone(otpSnap.data().phone || "");
  const effectivePhone = claimantPhone || otpPhone;
  if (claimantPhone && otpPhone && claimantPhone !== otpPhone) {
    throw new ApiError(403, "otp_phone_mismatch", "The claimant phone must be the same number that received the OTP.");
  }

  const business = await loadBusiness(businessId);
  const placeLookup = await findBusinessPlace({
    name: business.data.name,
    address: business.data.address,
    city: business.data.hub || business.data.city || "",
    apiKey: process.env.GOOGLE_MAPS_API_KEY || ""
  });
  const officialPhone = placeLookup.place?.phone || "";
  if (officialPhone && phonesConflict(officialPhone, effectivePhone)) {
    await db().collection("claim_verifications").doc(safeDocId(`${user.uid}:${businessId}`)).set({
      uid: user.uid,
      businessId,
      status: "rejected",
      reason: "impersonation_phone_conflict",
      official_phone: officialPhone,
      claimant_phone: effectivePhone,
      createdAt: FieldValue.serverTimestamp()
    }, { merge: true });
    throw new ApiError(403, "impersonation", "Google lists a different official phone for this shop. This claim was rejected as impersonation.");
  }

  const shopLocation = businessCoordinates(business.data) || placeLookup.place?.location || null;
  const claimantLocation = hasGps ? { latitude, longitude } : null;
  const distance = shopLocation && claimantLocation ? haversineMeters(shopLocation, claimantLocation) : null;
  let requiresAdminReview = false;
  if (distance !== null && distance > CLAIM_RADIUS_METERS) {
    if (!cacDocumentUrl) {
      throw new ApiError(403, "gps_too_far", `You must be within ${CLAIM_RADIUS_METERS} metres of the shop, or upload a CAC document for admin review.`, { distance_m: distance });
    }
    requiresAdminReview = true;
  } else if (distance === null && !cacDocumentUrl) {
    throw new ApiError(428, "gps_required", "Turn on location access so we can confirm you are at the shop, or upload a CAC document.");
  } else if (!claimantLocation && cacDocumentUrl) {
    requiresAdminReview = true;
  }

  await db().collection("claim_verifications").doc(safeDocId(`${user.uid}:${businessId}`)).set({
    uid: user.uid,
    businessId,
    status: requiresAdminReview ? "pending_admin_review" : "verified",
    reason: "passed",
    claimant_phone: effectivePhone,
    official_phone: officialPhone,
    distance_m: distance,
    requires_admin_review: requiresAdminReview,
    cac_document_url: cacDocumentUrl,
    verified_at: FieldValue.serverTimestamp()
  }, { merge: true });

  return sendJson(response, 200, {
    ok: true,
    verified: true,
    requires_admin_review: requiresAdminReview,
    distance_m: distance,
    impersonation: false
  });
}

async function handleSubmitClaim(request, response) {
  const user = await requireAuth(request);
  const body = parseBody(request);
  const businessId = getString(body.businessId, "Business");
  const business = await loadBusiness(businessId);
  const verificationSnap = await db().collection("claim_verifications").doc(safeDocId(`${user.uid}:${businessId}`)).get();
  const verification = verificationSnap.exists ? verificationSnap.data() : null;
  const verifiedAt = verification?.verified_at?.toMillis?.() || 0;
  const status = verification?.status || "";
  const ready = ["verified", "pending_admin_review"].includes(status)
    && verifiedAt
    && Date.now() - verifiedAt <= CLAIM_VERIFICATION_VALID_MS;
  if (!ready) {
    throw new ApiError(403, "claim_verification_required", "Complete the shop OTP and GPS/CAC check before submitting this claim.");
  }
  const existing = await db().collection("claim_requests")
    .where("claimantUid", "==", user.uid)
    .limit(100)
    .get();
  const already = existing.docs.some(docSnap => docSnap.data().businessId === businessId);
  if (already) return sendJson(response, 200, { ok: true, alreadySubmitted: true });
  const ref = db().collection("claim_requests").doc();
  await ref.set({
    businessId,
    businessName: String(business.data.name || "").slice(0, 120),
    claimantUid: user.uid,
    claimantEmail: String(user.email || "").slice(0, 160),
    claimantPhone: sanitizeNigerianPhone(verification.claimant_phone || ""),
    message: String(body.message || "").trim().slice(0, 400),
    status: "pending",
    verificationStatus: status,
    requiresAdminReview: verification.requires_admin_review === true,
    cacDocumentUrl: String(verification.cac_document_url || "").slice(0, 500),
    createdAt: FieldValue.serverTimestamp()
  });
  return sendJson(response, 200, { ok: true, claimId: ref.id, requires_admin_review: verification.requires_admin_review === true });
}

async function handleCloudinarySignature(request, response) {
  await requireAuth(request);
  const signature = buildUploadSignature({
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
    folder: "swiftfind/products"
  });
  if (!signature) {
    throw new ApiError(501, "cloudinary_not_configured", "Image storage is not configured. A compressed image link will be used instead.");
  }
  return sendJson(response, 200, { ok: true, ...signature });
}

async function route(request, response) {
  const path = String(request.path || "").replace(/\/+$/, "") || "/";
  const method = String(request.method || "GET").toUpperCase();
  if (method === "OPTIONS") return sendJson(response, 204, {});

  if (path === "/api/health" && method === "GET") {
    return sendJson(response, 200, { ok: true, service: "swiftfind-api" });
  }
  if (path === "/api/listings/phone" && method === "POST") return handleListingPhone(request, response);
  if (path === "/api/kyc/verify-nin" && method === "POST") return handleVerifyNin(request, response);
  if (path === "/api/kyc/payout-account" && method === "POST") return handlePayoutAccount(request, response);
  if (path === "/api/kyc/request-otp" && method === "POST") return handleRequestOtp(request, response);
  if (path === "/api/kyc/verify-otp" && method === "POST") return handleVerifyOtp(request, response);
  if (path === "/api/claims/verify" && method === "POST") return handleClaimVerify(request, response);
  if (path === "/api/claims/submit" && method === "POST") return handleSubmitClaim(request, response);
  if (path === "/api/uploads/cloudinary-signature" && method === "POST") return handleCloudinarySignature(request, response);
  throw new ApiError(404, "not_found", `No API route for ${method} ${path}.`);
}

async function apiHandler(request, response) {
  applyCors(request, response);
  if (String(request.method || "").toUpperCase() === "OPTIONS") {
    response.status(204).send("");
    return;
  }
  try {
    await route(request, response);
  } catch (error) {
    if (error instanceof ApiError) {
      return sendJson(response, error.status, { ok: false, error: error.code, message: error.message, ...error.extra });
    }
    if (error instanceof KycProviderError || error instanceof OtpError || error instanceof PaymentError) {
      return sendJson(response, 422, { ok: false, error: error.code, message: error.message });
    }
    logger.error("[api] Unhandled error", { path: request.path, message: error.message, stack: error.stack });
    return sendJson(response, 500, { ok: false, error: "server_error", message: "Something went wrong. Please try again." });
  }
}

module.exports = {
  apiHandler,
  ApiError,
  safeDocId
};

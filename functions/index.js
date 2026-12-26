const { createHash, createHmac, timingSafeEqual } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const {
  TOP_VERIFIED_AMOUNT_KOBO,
  getVerifiedExpiryMillis,
  isSuccessfulTopVerifiedPayment,
  parseMetadata
} = require("./domain");

initializeApp();

const db = getFirestore();
const paystackSecret = defineSecret("PAYSTACK_SECRET_KEY");
const TOP_VERIFIED_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SERVICES = new Set([
  "Custom .com.ng Website",
  "Physical Shop Verification",
  "Google Maps & WhatsApp Catalog Setup"
]);

function requireUser(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to continue.");
  return uid;
}

function getString(value, name, maxLength) {
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${name} is required.`);
  }
  const clean = value.trim();
  if (!clean || clean.length > maxLength) {
    throw new HttpsError("invalid-argument", `${name} must be between 1 and ${maxLength} characters.`);
  }
  return clean;
}

function normalizePhone(value) {
  const digits = value.replace(/\D/g, "");
  return digits.startsWith("0") ? `234${digits.slice(1)}` : digits;
}

async function paystackRequest(path, options = {}) {
  const response = await fetch(`https://api.paystack.co${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${paystackSecret.value()}`,
      "Content-Type": "application/json",
      ...options.headers
    }
  });
  const result = await response.json();
  if (!response.ok || result.status !== true) {
    logger.error("Paystack API request failed", { path, status: response.status, message: result.message });
    throw new HttpsError("unavailable", "Could not verify Paystack payment. Please try again.");
  }
  return result.data;
}

function safeDocumentId(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function applyVerifiedPayment(transactionData) {
  const metadata = parseMetadata(transactionData.metadata);
  const uid = metadata.ownerUid;
  if (!isSuccessfulTopVerifiedPayment(transactionData)) {
    throw new HttpsError("failed-precondition", "This transaction is not a valid Top Verified payment.");
  }

  const businessRef = db.collection("businesses").doc(uid);
  const paymentRef = db.collection("top_verified_payments").doc(safeDocumentId(transactionData.reference));
  return db.runTransaction(async (transaction) => {
    const [paymentSnap, businessSnap] = await Promise.all([
      transaction.get(paymentRef),
      transaction.get(businessRef)
    ]);
    if (!businessSnap.exists || businessSnap.data().ownerUid !== uid) {
      throw new HttpsError("permission-denied", "The payment does not match an existing business profile.");
    }
    if (paymentSnap.exists) {
      if (paymentSnap.data().ownerUid !== uid) {
        throw new HttpsError("already-exists", "This payment reference has already been applied.");
      }
      return { alreadyApplied: true };
    }

    const verifiedAt = Timestamp.now();
    const verifiedUntil = Timestamp.fromMillis(verifiedAt.toMillis() + TOP_VERIFIED_DAYS_MS);
    transaction.set(paymentRef, {
      ownerUid: uid,
      reference: transactionData.reference,
      amount: TOP_VERIFIED_AMOUNT_KOBO,
      currency: "NGN",
      status: "success",
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.set(businessRef, {
      isTopVerified: true,
      verified: true,
      verifiedAt,
      verifiedUntil,
      verifiedExpiresAt: verifiedUntil,
      topVerifiedPaymentReference: transactionData.reference
    }, { merge: true });
    return { alreadyApplied: false };
  });
}

exports.beginTopVerifiedCheckout = onCall({ secrets: [paystackSecret] }, async (request) => {
  const uid = requireUser(request);
  const businessSnap = await db.collection("businesses").doc(uid).get();
  if (!businessSnap.exists || businessSnap.data().ownerUid !== uid) {
    throw new HttpsError("failed-precondition", "Publish your business profile before starting checkout.");
  }
  const email = request.auth.token.email || businessSnap.data().ownerEmail;
  if (typeof email !== "string" || !email.includes("@")) {
    throw new HttpsError("failed-precondition", "Add a valid email address to your account before checkout.");
  }
  const result = await paystackRequest("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email,
      amount: TOP_VERIFIED_AMOUNT_KOBO,
      currency: "NGN",
      callback_url: "https://swiftfindhq.com.ng/?payment=top-verified",
      metadata: {
        ownerUid: uid,
        businessId: uid,
        purpose: "top_verified_30_day"
      }
    })
  });
  return { authorizationUrl: result.authorization_url };
});

exports.verifyTopVerifiedPayment = onCall({ secrets: [paystackSecret] }, async (request) => {
  const uid = requireUser(request);
  const reference = getString(request.data?.reference, "Payment reference", 128);
  const transactionData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
  const metadata = parseMetadata(transactionData.metadata);
  if (metadata.ownerUid !== uid) {
    throw new HttpsError("permission-denied", "This payment belongs to a different account.");
  }
  return applyVerifiedPayment(transactionData);
});

exports.paystackWebhook = onRequest({ secrets: [paystackSecret] }, async (request, response) => {
  const signature = request.get("x-paystack-signature");
  if (!signature || !request.rawBody) {
    response.status(400).send("Missing Paystack signature or body.");
    return;
  }
  const expected = createHmac("sha512", paystackSecret.value()).update(request.rawBody).digest();
  let actual;
  try {
    actual = Buffer.from(signature, "hex");
  } catch {
    response.status(401).send("Invalid signature.");
    return;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    response.status(401).send("Invalid signature.");
    return;
  }

  const event = request.body;
  if (event?.event !== "charge.success" || typeof event.data?.reference !== "string") {
    response.status(200).send("Ignored.");
    return;
  }
  try {
    const transactionData = await paystackRequest(`/transaction/verify/${encodeURIComponent(event.data.reference)}`);
    await applyVerifiedPayment(transactionData);
    response.status(200).send("Verified.");
  } catch (error) {
    logger.error("Could not apply Paystack webhook payment", error);
    response.status(error instanceof HttpsError ? 400 : 500).send("Could not verify payment.");
  }
});

exports.submitServiceRequest = onCall(async (request) => {
  const businessName = getString(request.data?.businessName, "Business name", 120);
  const city = getString(request.data?.city, "City", 100);
  const phone = getString(request.data?.phone, "Phone number", 40);
  const service = getString(request.data?.service, "Service", 100);
  if (!/^[+()\d.\-\s]+$/.test(phone) || phone.replace(/\D/g, "").length < 7 || phone.replace(/\D/g, "").length > 15) {
    throw new HttpsError("invalid-argument", "Enter a valid phone or WhatsApp number.");
  }
  if (!SERVICES.has(service)) {
    throw new HttpsError("invalid-argument", "Choose one of the listed services.");
  }
  await db.collection("service_requests").add({
    businessName,
    city,
    phone,
    service,
    requesterUid: request.auth?.uid || null,
    status: "pending",
    createdAt: FieldValue.serverTimestamp()
  });
  return { accepted: true };
});

exports.recordBusinessReferral = onCall(async (request) => {
  const uid = requireUser(request);
  const referrerCode = getString(request.data?.referrerCode, "Referrer", 128);
  const businessId = getString(request.data?.businessId, "Business profile", 128);
  const referrerSeenAt = Number(request.data?.referrerSeenAt);
  if (businessId !== uid || !/^[A-Za-z0-9_-]{1,128}$/.test(businessId)) {
    throw new HttpsError("invalid-argument", "This referral is not valid for the signed-in account.");
  }
  if (!Number.isFinite(referrerSeenAt)) {
    throw new HttpsError("failed-precondition", "This account was not registered from a referral link.");
  }
  const account = await getAuth().getUser(uid);
  const accountCreatedAt = new Date(account.metadata.creationTime).getTime();
  const referralIsRecentEnough = accountCreatedAt >= referrerSeenAt - 5 * 60 * 1000 &&
    accountCreatedAt - referrerSeenAt <= 30 * 24 * 60 * 60 * 1000;
  if (!referralIsRecentEnough) {
    throw new HttpsError("failed-precondition", "Referral credit is available only for new accounts that signed up from the referral link.");
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(referrerCode) && !/^[+()\d .-]{7,40}$/.test(referrerCode)) {
    throw new HttpsError("invalid-argument", "Enter a valid referral account ID or phone number.");
  }
  let referrerRef = db.collection("businesses").doc(referrerCode);
  let referrerSnap = await referrerRef.get();
  if (!referrerSnap.exists) {
    const phone = referrerCode.replace(/\D/g, "");
    if (phone.length < 7) throw new HttpsError("not-found", "The referral account could not be found.");
    const normalizedPhone = normalizePhone(referrerCode);
    const phoneQueries = [
      db.collection("businesses").where("whatsapp", "==", normalizedPhone).limit(2).get(),
      db.collection("businesses").where("phone", "==", referrerCode).limit(2).get(),
      db.collection("businesses").where("phone", "==", normalizedPhone).limit(2).get()
    ];
    const phoneMatches = await Promise.all(phoneQueries);
    const matches = new Map(phoneMatches.flatMap((snapshot) =>
      snapshot.docs.map((businessDoc) => [businessDoc.id, businessDoc])
    ));
    if (matches.size !== 1) {
      throw new HttpsError(matches.size ? "failed-precondition" : "not-found", "The referral phone number must match exactly one published business.");
    }
    referrerSnap = [...matches.values()][0];
    referrerRef = referrerSnap.ref;
  }
  const referrerUid = referrerSnap.data().ownerUid;
  if (typeof referrerUid !== "string" || referrerUid === uid) {
    throw new HttpsError("invalid-argument", "This referral is not valid for the signed-in account.");
  }
  const newBusinessRef = db.collection("businesses").doc(uid);
  return db.runTransaction(async (transaction) => {
    const [newBusinessSnap, referrerSnap] = await Promise.all([
      transaction.get(newBusinessRef),
      transaction.get(referrerRef)
    ]);
    if (!newBusinessSnap.exists || newBusinessSnap.data().ownerUid !== uid) {
      throw new HttpsError("failed-precondition", "Publish your business profile before referral credit is applied.");
    }
    if (!referrerSnap.exists || referrerSnap.data().ownerUid !== referrerUid) {
      throw new HttpsError("not-found", "The referral account could not be found.");
    }
    if (newBusinessSnap.data().referralCreditGiven === true) return { credited: false };
    transaction.update(referrerRef, {
      referralCount: FieldValue.increment(1)
    });
    transaction.set(newBusinessRef, {
      referredBy: referrerUid,
      referralCreditGiven: true,
      referralCreditedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return { credited: true };
  });
});

exports.claimReferralReward = onCall(async (request) => {
  const uid = requireUser(request);
  const businessRef = db.collection("businesses").doc(uid);
  return db.runTransaction(async (transaction) => {
    const businessSnap = await transaction.get(businessRef);
    if (!businessSnap.exists || businessSnap.data().ownerUid !== uid) {
      throw new HttpsError("failed-precondition", "Publish your business profile before claiming a referral reward.");
    }
    const business = businessSnap.data();
    const referrals = Number(business.referralCount || 0);
    const rewardsClaimed = Number(business.referralRewardsClaimed || 0);
    if (referrals < (rewardsClaimed + 1) * 15) {
      throw new HttpsError("failed-precondition", "You need 15 more verified referrals to claim this badge.");
    }
    const verifiedAt = Timestamp.now();
    const verifiedUntil = Timestamp.fromMillis(verifiedAt.toMillis() + TOP_VERIFIED_DAYS_MS);
    transaction.update(businessRef, {
      referralRewardsClaimed: rewardsClaimed + 1,
      isTopVerified: true,
      verified: true,
      verifiedAt,
      verifiedUntil,
      verifiedExpiresAt: verifiedUntil
    });
    return { verifiedUntil: verifiedUntil.toMillis() };
  });
});

exports.recordBuyerInquiry = onCall(async (request) => {
  const businessId = getString(request.data?.businessId, "Business", 128);
  const sessionKey = getString(request.data?.sessionKey, "Inquiry session", 160);
  const businessRef = db.collection("businesses").doc(businessId);
  const eventRef = db.collection("buyer_inquiry_events").doc(safeDocumentId(`${businessId}:${sessionKey}`));
  return db.runTransaction(async (transaction) => {
    const [eventSnap, businessSnap] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(businessRef)
    ]);
    if (!businessSnap.exists) throw new HttpsError("not-found", "This business listing is no longer available.");
    if (eventSnap.exists) return { counted: false };
    const business = businessSnap.data();
    const inquiryCount = Number(business.buyerInquiries ?? business.inquiriesCount ?? 0) + 1;
    transaction.set(eventRef, {
      businessId,
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.set(businessRef, {
      buyerInquiries: inquiryCount,
      lastBuyerInquiryAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return { counted: true, buyerInquiries: inquiryCount };
  });
});

exports.expireTopVerifiedBadges = onSchedule("every 60 minutes", async () => {
  const now = Date.now();
  let lastDocument = null;
  let expiredCount = 0;
  while (true) {
    let activeBadgesQuery = db.collection("businesses")
      .where("isTopVerified", "==", true)
      .limit(500);
    if (lastDocument) activeBadgesQuery = activeBadgesQuery.startAfter(lastDocument);
    const snapshot = await activeBadgesQuery.get();
    if (snapshot.empty) break;

    const batch = db.batch();
    let batchCount = 0;
    for (const businessDoc of snapshot.docs) {
      const business = businessDoc.data();
      const expiryTime = getVerifiedExpiryMillis(business);
      if (Number.isFinite(expiryTime) && expiryTime > now) continue;
      batch.update(businessDoc.ref, {
        isTopVerified: false,
        verified: false,
        topVerifiedExpiredAt: FieldValue.serverTimestamp()
      });
      batchCount += 1;
    }
    if (batchCount) {
      await batch.commit();
      expiredCount += batchCount;
    }
    lastDocument = snapshot.docs[snapshot.docs.length - 1];
    if (snapshot.size < 500) break;
  }
  if (expiredCount) logger.info("Expired Top Verified badges", { count: expiredCount });
});

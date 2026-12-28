const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineString } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const {
  TOP_VERIFIED_AMOUNT_KOBO,
  SERVICE_PRICES_KOBO,
  BADGE_EXPIRY_REMINDER_WINDOW_MS,
  PROOF_OF_DEMAND_THRESHOLD,
  BADGE_RENEWAL_URL,
  BADGE_UPGRADE_URL,
  VERIFICATION_LEVELS,
  getVerifiedExpiryMillis,
  isSuccessfulTopVerifiedPayment,
  isSuccessfulServicePayment,
  parseMetadata,
  isTierOneVerificationEligible,
  verificationLevelFor,
  readEngagementCount,
  isBadgeReminderDue,
  isBadgeExpiryDue,
  isProofOfDemandUpsellDue,
  selectTopVerifiedLeadVendors,
  buildBuyerLeadMessage
} = require("./domain");
const { buildSitemapXml } = require("./sitemap");
const { apiHandler } = require("./api");
const productCallables = require("./products");
const { payoutEscrowOnRelease } = require("./escrow-payout");
const { verifyNinAndReleasePayout } = require("./payout-release");
const { shouldAutoSuspend, AUTO_SUSPEND_WINDOW_MS } = require("./lib/moderation");

initializeApp();

const db = getFirestore();
const paystackPublicKey = defineString("PAYSTACK_PUBLIC_KEY", { default: "" });
const paystackTopVerifiedPlanCode = defineString("PAYSTACK_TOP_VERIFIED_PLAN_CODE", { default: "" });
const paystackTopVerifiedOneTimeAmount = defineString("PAYSTACK_TOP_VERIFIED_ONE_TIME_AMOUNT_KOBO", { default: "" });
const TOP_VERIFIED_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Escrow defaults: 3% of item price, min ₦400, capped at ₦5,000. See lib/escrow.js,
// .env.example and firestore.rules; change them together.

function isValidEmail(value) {
  return typeof value === "string" && EMAIL_REGEX.test(value.trim());
}

function paystackSecretValue() {
  const secret = typeof process.env.PAYSTACK_SECRET_KEY === "string"
    ? process.env.PAYSTACK_SECRET_KEY.trim()
    : "";
  if (!secret) {
    console.error("[Paystack] PAYSTACK_SECRET_KEY is missing. Add it to functions/.env and redeploy functions.");
    throw new HttpsError("failed-precondition", "PAYSTACK_SECRET_KEY is not configured. Add it to functions/.env and redeploy functions.");
  }
  return secret;
}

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
  const secret = paystackSecretValue();
  let response;
  try {
    response = await fetch(`https://api.paystack.co${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        ...options.headers
      }
    });
  } catch (error) {
    console.error("[Paystack] Network request failed", {
      path,
      message: error?.message || String(error),
      stack: error?.stack || ""
    });
    throw new HttpsError("unavailable", `Paystack network request failed: ${error?.message || "unknown network error"}`);
  }
  let rawBody = "";
  try {
    rawBody = await response.text();
  } catch (error) {
    console.error("[Paystack] Could not read response body", {
      path,
      status: response.status,
      message: error?.message || String(error)
    });
    throw new HttpsError("unavailable", `Paystack response could not be read (HTTP ${response.status}).`);
  }
  let result = null;
  try {
    result = rawBody ? JSON.parse(rawBody) : null;
  } catch (error) {
    console.error("[Paystack] Non-JSON response", {
      path,
      status: response.status,
      statusText: response.statusText,
      body: rawBody.slice(0, 2000),
      message: error?.message || String(error)
    });
    throw new HttpsError("unavailable", `Paystack returned an invalid response (HTTP ${response.status}): ${rawBody.slice(0, 300) || "empty body"}`);
  }
  if (!response.ok || !result || result.status !== true) {
    const paystackMessage = result?.message || "Unknown Paystack error";
    console.error("[Paystack] API request failed", {
      path,
      status: response.status,
      statusText: response.statusText,
      message: paystackMessage,
      response: result
    });
    if (response.status === 401 || response.status === 403) {
      throw new HttpsError("failed-precondition", `Paystack authentication failed (HTTP ${response.status}): ${paystackMessage}. Check PAYSTACK_SECRET_KEY in functions/.env.`);
    }
    if ([400, 404, 422].includes(response.status)) {
      throw new HttpsError("failed-precondition", `Paystack rejected the request (HTTP ${response.status}): ${paystackMessage}`);
    }
    throw new HttpsError("unavailable", `Paystack request failed (HTTP ${response.status}): ${paystackMessage}`);
  }
  return result.data;
}

function rethrowUnhandledServiceError(operation, error, message, details = {}) {
  console.error(`[${operation}]`, {
    ...details,
    code: error instanceof HttpsError ? error.code : error?.code || "",
    message: error?.message || String(error),
    stack: error?.stack || ""
  });
  if (error instanceof HttpsError) {
    if (error.code === "internal") {
      throw new HttpsError("unavailable", `${message} (${error.message})`);
    }
    throw error;
  }
  throw new HttpsError("unavailable", `${message} ${error?.message || "Unknown error."}`);
}

function safeDocumentId(value) {
  return createHash("sha256").update(value).digest("hex");
}

function configuredOneTimeAmountKobo() {
  const amount = Number(paystackTopVerifiedOneTimeAmount.value());
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

const ENGAGEMENT_TYPES = ["profile_view", "whatsapp_click", "call_click", "escrow_click"];
const CLICK_COUNTER_FIELDS = Object.freeze({
  whatsapp_click: ["whatsapp_clicks", "whatsappClicks"],
  call_click: ["call_clicks", "callClicks"]
});

function engagementMonthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function verificationFields(business, now = Date.now()) {
  const eligible = isTierOneVerificationEligible(business);
  const level = verificationLevelFor(business, now);
  return {
    tier1VerificationEligible: eligible,
    verification_level: level,
    verificationLevel: level
  };
}

function queueVendorNotification({ business, type, message, cycleKey, extra = {} }) {
  const businessId = business.id || business.ownerUid || "";
  const notificationRef = db.collection("vendor_notifications")
    .doc(safeDocumentId(`${businessId}:${type}:${cycleKey || ""}`));
  return notificationRef.set({
    businessId,
    businessName: business.name || "",
    phone: normalizePhone(String(business.whatsapp || business.phone || "")),
    type,
    channel: "whatsapp",
    status: "queued",
    message,
    createdAt: FieldValue.serverTimestamp(),
    ...extra
  }, { merge: true });
}

const BUYER_REQUEST_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const BUYER_REQUEST_MAX_VENDORS = 5;

function whatsappCloudConfig() {
  const token = String(process.env.WHATSAPP_ACCESS_TOKEN || "");
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "");
  return token && phoneNumberId ? { token, phoneNumberId } : null;
}

async function sendWhatsAppText(to, message) {
  const config = whatsappCloudConfig();
  if (!config) return { sent: false, reason: "not_configured" };
  const response = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(config.phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { preview_url: true, body: message }
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    logger.error("WhatsApp Cloud API rejected a buyer lead", {
      status: response.status,
      message: result?.error?.message || "Unknown error"
    });
    throw new Error(result?.error?.message || `WhatsApp API returned ${response.status}.`);
  }
  return { sent: true, messageId: result?.messages?.[0]?.id || "" };
}



async function applyVerifiedPayment(transactionData) {
  const rawMetadata = parseMetadata(transactionData.metadata);
  const planCode = paystackTopVerifiedPlanCode.value();
  const oneTimeAmountKobo = configuredOneTimeAmountKobo();
  const paymentRef = db.collection("payments").doc(safeDocumentId(transactionData.reference));
  const intentRef = db.collection("payment_intents").doc(safeDocumentId(transactionData.reference));
  const subscriptionCode = transactionData.subscription?.subscription_code ||
    transactionData.subscription_code || "";
  const subscriptionRef = subscriptionCode
    ? db.collection("paystack_subscriptions").doc(safeDocumentId(subscriptionCode))
    : null;
  const subscriptionSnap = subscriptionRef ? await subscriptionRef.get() : null;
  const uid = rawMetadata.ownerUid || subscriptionSnap?.data()?.ownerUid || "";
  const recurringRenewal = Boolean(subscriptionCode && subscriptionSnap?.exists);
  const metadata = {
    ...rawMetadata,
    ownerUid: uid,
    businessId: rawMetadata.businessId || uid,
    purpose: rawMetadata.purpose || (recurringRenewal ? "top_verified_monthly" : "")
  };
  const verifiedTransaction = { ...transactionData, metadata };
  if (!isSuccessfulTopVerifiedPayment(verifiedTransaction, { planCode, oneTimeAmountKobo })) {
    throw new HttpsError("failed-precondition", "This transaction is not a valid Top Verified payment.");
  }
  if (!uid) throw new HttpsError("failed-precondition", "The payment is not linked to a business owner.");

  const businessRef = db.collection("businesses").doc(uid);
  return db.runTransaction(async (transaction) => {
    const [paymentSnap, businessSnap, intentSnap, currentSubscriptionSnap] = await Promise.all([
      transaction.get(paymentRef),
      transaction.get(businessRef),
      transaction.get(intentRef),
      subscriptionRef ? transaction.get(subscriptionRef) : Promise.resolve(null)
    ]);
    if (!intentSnap.exists && !recurringRenewal) {
      throw new HttpsError("failed-precondition", "This payment was not started from an authorized badge checkout.");
    }
    if (intentSnap.exists) {
      const intent = intentSnap.data();
      const intentPlanCode = intent.planCode || "";
      if (intent.kind !== "top_verified" || intent.ownerUid !== uid ||
        intent.amount !== Number(transactionData.amount) ||
        intent.purpose !== metadata.purpose ||
        intentPlanCode !== (metadata.planCode || "")) {
        throw new HttpsError("failed-precondition", "The Paystack payment does not match its badge checkout.");
      }
    } else {
      const subscription = currentSubscriptionSnap?.data();
      const paidPlanCode = transactionData.plan_code || transactionData.plan?.plan_code ||
        transactionData.plan?.code || "";
      if (!currentSubscriptionSnap?.exists || subscription.ownerUid !== uid ||
        subscription.planCode !== planCode || paidPlanCode !== planCode ||
        Number(transactionData.amount) !== TOP_VERIFIED_AMOUNT_KOBO ||
        rawMetadata.ownerUid && rawMetadata.ownerUid !== uid) {
        throw new HttpsError("failed-precondition", "This renewal does not match an active Top Verified subscription.");
      }
    }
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
    const paidPlanCode = transactionData.plan_code || (typeof transactionData.plan === "string"
      ? transactionData.plan
      : transactionData.plan?.plan_code || metadata.planCode || "");
    const currentBusiness = businessSnap.data();
    const tierOneEligible = isTierOneVerificationEligible(currentBusiness);
    const verificationLevel = currentBusiness.tier2Verified === true || currentBusiness.physicalVerified === true
      ? VERIFICATION_LEVELS.TIER_2
      : VERIFICATION_LEVELS.TIER_1;
    transaction.set(paymentRef, {
      ownerUid: uid,
      businessId: uid,
      reference: transactionData.reference,
      planCode: paidPlanCode,
      amount: Number(transactionData.amount),
      currency: "NGN",
      purpose: metadata.purpose,
      status: "success",
      createdAt: verifiedAt
    });
    transaction.set(businessRef, tierOneEligible
      ? {
          isTopVerified: true,
          verified: true,
          verifiedBadge: true,
          verifiedAt,
          verifiedUntil,
          verifiedExpiresAt: verifiedUntil,
          badgeExpiresAt: verifiedUntil,
          badge_expires_at: verifiedUntil,
          tier1Verified: true,
          tier1VerificationEligible: true,
          tier1VerifiedAt: verifiedAt,
          tier1VerificationPending: false,
          verification_level: verificationLevel,
          verificationLevel,
          topVerifiedPaymentReference: transactionData.reference
        }
      : {
          tier1Verified: false,
          tier1VerificationEligible: false,
          tier1VerificationPending: true,
          tier1RequirementsCheckedAt: verifiedAt,
          verification_level: verificationLevelFor(currentBusiness),
          verificationLevel: verificationLevelFor(currentBusiness),
          topVerifiedPaymentReference: transactionData.reference
        }, { merge: true });
    if (intentSnap.exists) {
      transaction.set(intentRef, {
        status: "completed",
        completedAt: verifiedAt
      }, { merge: true });
    } else {
      transaction.set(subscriptionRef, {
        lastPaymentReference: transactionData.reference,
        lastPaidAt: verifiedAt
      }, { merge: true });
    }
    return { alreadyApplied: false, activated: tierOneEligible };
  });
}

exports.beginTopVerifiedCheckout = onCall(async (request) => {
  try {
    const uid = requireUser(request);
    const publicKey = paystackPublicKey.value();
    const planCode = paystackTopVerifiedPlanCode.value();
    if (!publicKey || !planCode) {
      throw new HttpsError("failed-precondition", "Paystack public key and monthly plan code must be configured before checkout.");
    }
    const businessSnap = await db.collection("businesses").doc(uid).get();
    if (!businessSnap.exists || businessSnap.data().ownerUid !== uid) {
      throw new HttpsError("failed-precondition", "Publish your business profile before starting checkout.");
    }
    const email = request.auth.token.email || businessSnap.data().ownerEmail;
    if (!isValidEmail(email)) {
      throw new HttpsError("failed-precondition", "Add a valid email address to your account before checkout.");
    }
    const tierOneEligible = isTierOneVerificationEligible(businessSnap.data());
    const oneTimeAmountKobo = configuredOneTimeAmountKobo();
    if (request.data?.optionsOnly === true) {
      return {
        publicKey,
        planCode,
        currency: "NGN",
        amount: TOP_VERIFIED_AMOUNT_KOBO,
        oneTimeAmountKobo,
        tierOneEligible
      };
    }
    const plan = await paystackRequest(`/plan/${encodeURIComponent(planCode)}`);
    if (Number(plan.amount) !== TOP_VERIFIED_AMOUNT_KOBO ||
      plan.interval !== "monthly" ||
      (plan.currency && plan.currency !== "NGN")) {
      throw new HttpsError("failed-precondition", "The configured Paystack plan must be ₦5,000 NGN billed monthly.");
    }
    if (!tierOneEligible) {
      throw new HttpsError("failed-precondition", "Add a CAC RC/BN number and a live shop photo or shop-front video URL before activating Tier 1 · Digital Verified.");
    }
    const paymentType = request.data?.paymentType === "one-time" ? "one-time" : "monthly";
    if (paymentType === "one-time" && !oneTimeAmountKobo) {
      throw new HttpsError("failed-precondition", "The one-time badge option is not configured.");
    }
    const reference = randomBytes(18).toString("hex");
    const amount = paymentType === "one-time" ? oneTimeAmountKobo : TOP_VERIFIED_AMOUNT_KOBO;
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new HttpsError("failed-precondition", "The Top Verified amount must be a positive integer in kobo.");
    }
    const purpose = paymentType === "one-time" ? "top_verified_30_day" : "top_verified_monthly";
    await db.collection("payment_intents").doc(safeDocumentId(reference)).create({
      kind: "top_verified",
      ownerUid: uid,
      amount,
      currency: "NGN",
      purpose,
      planCode: paymentType === "one-time" ? "" : planCode,
      status: "pending",
      createdAt: FieldValue.serverTimestamp()
    });
    return {
      publicKey,
      planCode,
      currency: "NGN",
      amount,
      paymentType,
      purpose,
      reference,
      oneTimeAmountKobo
    };
  } catch (error) {
    rethrowUnhandledServiceError("beginTopVerifiedCheckout failed", error, "Could not initialize Top Verified checkout.", {
      uid: request.auth?.uid || "",
      paymentType: request.data?.paymentType || ""
    });
  }
});

exports.verifyTopVerifiedPayment = onCall(async (request) => {
  try {
    const uid = requireUser(request);
    const reference = getString(request.data?.reference, "Payment reference", 128);
    const transactionData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
    const metadata = parseMetadata(transactionData.metadata);
    if (metadata.ownerUid !== uid) {
      throw new HttpsError("permission-denied", "This payment belongs to a different account.");
    }
    return await applyVerifiedPayment(transactionData);
  } catch (error) {
    rethrowUnhandledServiceError("verifyTopVerifiedPayment failed", error, "Payment was received, but the Top Verified badge could not be saved yet. Please retry verification; do not pay again.", {
      uid: request.auth?.uid || ""
    });
  }
});

// This callable only needs the public key, so it must not require PAYSTACK_SECRET_KEY.
// A missing secret must never stop a service checkout before the handler can explain why.
exports.beginServiceCheckout = onCall(async (request) => {
  const service = request.data?.service;
  try {
    const serviceName = getString(service, "Service", 100);
    const amount = SERVICE_PRICES_KOBO[serviceName];
    if (!amount || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new HttpsError("invalid-argument", "Choose a supported service.");
    }
    const publicKey = paystackPublicKey.value();
    if (!publicKey) throw new HttpsError("failed-precondition", "Paystack public key must be configured before checkout.");
    const email = getString(request.data?.email, "Email address", 254);
    if (!isValidEmail(email)) {
      throw new HttpsError("invalid-argument", "Enter a valid email address.");
    }
    const businessName = getString(request.data?.businessName, "Business name", 120);
    const city = getString(request.data?.city, "City", 100);
    const phone = getString(request.data?.phone, "Phone number", 40);
    if (!/^[+()\d.\-\s]+$/.test(phone) || phone.replace(/\D/g, "").length < 7 || phone.replace(/\D/g, "").length > 15) {
      throw new HttpsError("invalid-argument", "Enter a valid phone or WhatsApp number.");
    }
    const reference = randomBytes(18).toString("hex");
    const ownerUid = request.auth?.uid || "";
    const intent = {
      kind: "paid_service",
      service: serviceName,
      amount,
      currency: "NGN",
      email,
      businessName,
      city,
      phone,
      ownerUid,
      status: "pending",
      createdAt: FieldValue.serverTimestamp()
    };
    await db.collection("payment_intents").doc(safeDocumentId(reference)).create(intent);
    return {
      publicKey,
      currency: "NGN",
      amount,
      reference,
      service: serviceName,
      email,
      metadata: {
        purpose: "paid_service",
        service: serviceName,
        businessName,
        city,
        phone,
        ownerUid
      }
    };
  } catch (error) {
    rethrowUnhandledServiceError("beginServiceCheckout failed", error, "Service checkout could not be started. Please retry in a moment, or contact support if it continues.", {
      service: typeof service === "string" ? service.slice(0, 100) : "",
      uid: request.auth?.uid || ""
    });
  }
});

async function applyPaidServicePayment(transactionData) {
  const metadata = parseMetadata(transactionData.metadata);
  if (!isSuccessfulServicePayment(transactionData)) {
    throw new HttpsError("failed-precondition", "This transaction is not a valid paid service order.");
  }
  const paymentRef = db.collection("payments").doc(safeDocumentId(transactionData.reference));
  const serviceRequestRef = db.collection("service_requests").doc(safeDocumentId(transactionData.reference));
  const intentRef = db.collection("payment_intents").doc(safeDocumentId(transactionData.reference));
  return db.runTransaction(async (transaction) => {
    const [paymentSnap, orderSnap, intentSnap] = await Promise.all([
      transaction.get(paymentRef),
      transaction.get(serviceRequestRef),
      transaction.get(intentRef)
    ]);
    if (!intentSnap.exists) {
      throw new HttpsError("failed-precondition", "This payment was not started from an authorized service checkout.");
    }
    const intent = intentSnap.data();
    if (intent.kind !== "paid_service" || intent.service !== metadata.service ||
      intent.amount !== Number(transactionData.amount) ||
      intent.ownerUid !== (metadata.ownerUid || "") ||
      intent.businessName !== metadata.businessName ||
      intent.city !== metadata.city ||
      intent.phone !== metadata.phone) {
      throw new HttpsError("failed-precondition", "The Paystack payment does not match its service checkout.");
    }
    if (paymentSnap.exists && orderSnap.exists) {
      return { alreadyApplied: true, serviceRequestId: serviceRequestRef.id };
    }
    if (paymentSnap.exists !== orderSnap.exists) {
      throw new HttpsError("internal", "The payment order is inconsistent. Contact support.");
    }
    transaction.set(paymentRef, {
      ownerUid: intent.ownerUid || null,
      reference: transactionData.reference,
      planCode: "",
      amount: Number(transactionData.amount),
      currency: "NGN",
      purpose: metadata.purpose,
      service: metadata.service,
      status: "success",
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.set(serviceRequestRef, {
      businessName: intent.businessName,
      city: intent.city,
      phone: intent.phone,
      email: intent.email,
      service: intent.service,
      requesterUid: intent.ownerUid || null,
      paymentReference: transactionData.reference,
      amount: Number(transactionData.amount),
      currency: "NGN",
      paymentStatus: "paid",
      intakeStatus: "awaiting",
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      paidAt: FieldValue.serverTimestamp()
    });
    transaction.set(intentRef, {
      status: "completed",
      completedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return { alreadyApplied: false, serviceRequestId: serviceRequestRef.id };
  });
}

exports.verifyPaidServicePayment = onCall(async (request) => {
  try {
    const reference = getString(request.data?.reference, "Payment reference", 128);
    const transactionData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
    const metadata = parseMetadata(transactionData.metadata);
    if (metadata.ownerUid && metadata.ownerUid !== request.auth?.uid) {
      throw new HttpsError("permission-denied", "This payment belongs to a different account.");
    }
    return await applyPaidServicePayment(transactionData);
  } catch (error) {
    rethrowUnhandledServiceError("verifyPaidServicePayment failed", error, "Payment was received, but the order could not be saved yet. Please retry verification; do not pay again.", {
      uid: request.auth?.uid || ""
    });
  }
});

async function submitPaidServiceIntakeHandler(request) {
  const serviceRequestId = getString(request.data?.serviceRequestId, "Service order", 128);
  const ref = db.collection("service_requests").doc(serviceRequestId);
  const streetAddress = getString(request.data?.streetAddress, "Street address", 200);
  const landmark = getString(request.data?.landmark, "Landmark", 160);
  const intake = {
    streetAddress,
    landmark,
    intakeSubmittedAt: FieldValue.serverTimestamp(),
    intakeStatus: "submitted"
  };
  const preferredInspectionWindow = request.data?.preferredInspectionWindow
    ? getString(request.data.preferredInspectionWindow, "Preferred inspection window", 160)
    : "";
  const businessAssets = request.data?.businessAssets
    ? getString(request.data.businessAssets, "Business assets and requirements", 2000)
    : "";
  const shopVideoUrl = request.data?.shopVideoUrl
    ? getString(request.data.shopVideoUrl, "Shop video URL", 500)
    : "";
  if (shopVideoUrl) {
    let url;
    try {
      url = new URL(shopVideoUrl);
    } catch {
      throw new HttpsError("invalid-argument", "Enter a valid shop video URL.");
    }
    if (url.protocol !== "https:") throw new HttpsError("invalid-argument", "Shop video URLs must use HTTPS.");
  }
  return db.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(ref);
    if (!orderSnap.exists || orderSnap.data().paymentStatus !== "paid") {
      throw new HttpsError("failed-precondition", "A verified service payment is required before submitting intake details.");
    }
    const order = orderSnap.data();
    if (order.requesterUid && order.requesterUid !== request.auth?.uid) {
      throw new HttpsError("permission-denied", "This service order belongs to a different account.");
    }
    if (order.intakeStatus === "submitted") return { accepted: true, alreadySubmitted: true };
    if (order.service === "Physical Shop Verification") {
      if (!preferredInspectionWindow) {
        throw new HttpsError("invalid-argument", "Preferred inspection window is required.");
      }
      intake.preferredInspectionWindow = preferredInspectionWindow;
    } else {
      if (!businessAssets) {
        throw new HttpsError("invalid-argument", "Business assets and setup requirements are required.");
      }
      intake.businessAssets = businessAssets;
      intake.shopVideoUrl = shopVideoUrl;
    }
    transaction.update(ref, intake);
    return { accepted: true };
  });
}

exports.submitPaidServiceIntake = onCall(async (request) => {
  try {
    return await submitPaidServiceIntakeHandler(request);
  } catch (error) {
    rethrowUnhandledServiceError("submitPaidServiceIntake failed", error, "Your intake could not be saved. Please retry; your payment is safe.", {
      uid: request.auth?.uid || ""
    });
  }
});

async function applySubscriptionEvent(event) {
  const data = event.data || {};
  const subscriptionCode = data.subscription_code || data.subscription?.subscription_code;
  if (typeof subscriptionCode !== "string" || !subscriptionCode) {
    throw new HttpsError("invalid-argument", "Subscription event is missing its subscription code.");
  }
  const subscriptionId = safeDocumentId(subscriptionCode);
  const subscriptionRef = db.collection("paystack_subscriptions").doc(subscriptionId);
  const eventRef = db.collection("paystack_webhook_events")
    .doc(safeDocumentId(`${event.event}:${subscriptionCode}:${JSON.stringify(data)}`));
  const metadata = parseMetadata(data.metadata || data.customer?.metadata);
  const existingSubscription = await subscriptionRef.get();
  let ownerUid = metadata.ownerUid || "";
  if (!ownerUid) ownerUid = existingSubscription.data()?.ownerUid || "";
  const email = data.customer?.email || data.email || "";
  if (!ownerUid && email) {
    const matches = await db.collection("businesses").where("ownerEmail", "==", email).limit(2).get();
    if (matches.size === 1) ownerUid = matches.docs[0].id;
  }
  const businessRef = ownerUid ? db.collection("businesses").doc(ownerUid) : null;
  await db.runTransaction(async (transaction) => {
    const [eventSnap, subscriptionSnap, businessSnap] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(subscriptionRef),
      businessRef ? transaction.get(businessRef) : Promise.resolve(null)
    ]);
    if (eventSnap.exists) return;
    const status = event.event === "subscription.create" ? "active" : "disabled";
    const subscriptionData = {
      subscriptionCode,
      planCode: data.plan?.plan_code || data.plan_code || subscriptionSnap?.data()?.planCode || "",
      ownerUid: ownerUid || subscriptionSnap?.data()?.ownerUid || "",
      status,
      updatedAt: FieldValue.serverTimestamp()
    };
    transaction.set(subscriptionRef, subscriptionData, { merge: true });
    transaction.create(eventRef, {
      event: event.event,
      subscriptionCode,
      createdAt: FieldValue.serverTimestamp()
    });
    if (businessRef && businessSnap?.exists) {
      transaction.set(businessRef, {
        paystackSubscriptionCode: subscriptionCode,
        paystackPlanCode: subscriptionData.planCode,
        paystackSubscriptionStatus: status,
        paystackSubscriptionUpdatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }
  });
}

exports.paystackWebhook = onRequest(async (request, response) => {
  const signature = request.get("x-paystack-signature");
  if (!signature || !/^[a-f0-9]{128}$/i.test(signature) || !request.rawBody) {
    response.status(400).send("Missing Paystack signature or body.");
    return;
  }
  let secret;
  try {
    secret = paystackSecretValue();
  } catch (error) {
    console.error("[paystackWebhook] Paystack secret is missing", {
      message: error?.message || String(error)
    });
    response.status(500).send("Paystack webhook secret is not configured.");
    return;
  }
  const expected = createHmac("sha512", secret).update(request.rawBody).digest();
  const actual = Buffer.from(signature, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    response.status(401).send("Invalid signature.");
    return;
  }

  const event = request.body;
  if (!["charge.success", "subscription.create", "subscription.disable"].includes(event?.event)) {
    response.status(200).send("Ignored.");
    return;
  }
  try {
    if (event.event === "charge.success") {
      if (typeof event.data?.reference !== "string") {
        response.status(400).send("Missing transaction reference.");
        return;
      }
      const transactionData = await paystackRequest(`/transaction/verify/${encodeURIComponent(event.data.reference)}`);
      const metadata = parseMetadata(transactionData.metadata);
      if (metadata.purpose === "paid_service") {
        await applyPaidServicePayment(transactionData);
      } else if (["top_verified_monthly", "top_verified_30_day"].includes(metadata.purpose)) {
        await applyVerifiedPayment(transactionData);
      } else {
        response.status(200).send("Ignored.");
        return;
      }
    } else {
      await applySubscriptionEvent(event);
    }
    response.status(200).send("Processed.");
  } catch (error) {
    console.error("[paystackWebhook] Could not apply Paystack webhook payment", {
      event: event?.event || "",
      reference: event?.data?.reference || "",
      code: error instanceof HttpsError ? error.code : error?.code || "",
      message: error?.message || String(error),
      stack: error?.stack || ""
    });
    response.status(error instanceof HttpsError ? 400 : 500).send(error?.message || "Could not verify payment.");
  }
});

function validPublishedProfile(business) {
  const phone = normalizePhone(String(business.phone || ""));
  const whatsapp = normalizePhone(String(business.whatsapp || ""));
  const validCac = !business.cac || /^(RC|BN)\s*-?\s*\d{4,12}$/i.test(String(business.cac).trim());
  let validShopVideoUrl = true;
  if (business.shopVideoUrl) {
    try {
      validShopVideoUrl = new URL(business.shopVideoUrl).protocol === "https:";
    } catch {
      validShopVideoUrl = false;
    }
  }
  return typeof business.name === "string" && business.name.trim().length >= 2 &&
    typeof business.category === "string" && business.category.trim().length > 0 &&
    typeof (business.hub || business.city) === "string" &&
    String(business.hub || business.city).trim().length > 0 &&
    typeof business.address === "string" && business.address.trim().length > 0 &&
    typeof business.description === "string" && business.description.trim().length >= 10 &&
    phone.length >= 10 && phone.length <= 15 &&
    whatsapp.length >= 10 && whatsapp.length <= 15 &&
    validCac && validShopVideoUrl;
}

async function findReferralBusiness(referrerCode) {
  const direct = await db.collection("businesses").doc(referrerCode).get();
  if (direct.exists) {
    if (!validPublishedProfile(direct.data())) {
      throw new HttpsError("failed-precondition", "The referral business profile is not complete and published.");
    }
    return direct;
  }
  const bySlug = await db.collection("businesses").where("slug", "==", referrerCode).limit(2).get();
  if (bySlug.size === 1) {
    if (!validPublishedProfile(bySlug.docs[0].data())) {
      throw new HttpsError("failed-precondition", "The referral business profile is not complete and published.");
    }
    return bySlug.docs[0];
  }
  if (bySlug.size > 1) throw new HttpsError("failed-precondition", "This referral slug matches more than one business.");
  const allBusinesses = await db.collection("businesses").get();
  const matches = allBusinesses.docs.filter((item) =>
    String(item.data().slug || item.data().name || "")
      .toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") === referrerCode
  );
  if (matches.length !== 1) {
    throw new HttpsError(matches.length ? "failed-precondition" : "not-found", "The referral business could not be found uniquely.");
  }
  if (!validPublishedProfile(matches[0].data())) {
    throw new HttpsError("failed-precondition", "The referral business profile is not complete and published.");
  }
  return matches[0];
}

exports.publishBusinessProfile = onCall(async (request) => {
  const uid = requireUser(request);
  const businessRef = db.collection("businesses").doc(uid);
  const businessSnap = await businessRef.get();
  if (!businessSnap.exists || businessSnap.data().ownerUid !== uid || !validPublishedProfile(businessSnap.data())) {
    throw new HttpsError("failed-precondition", "Complete and publish a valid business profile with working contact details first.");
  }
  const business = businessSnap.data();
  const phones = [...new Set([normalizePhone(String(business.phone)), normalizePhone(String(business.whatsapp))])];
  const referrerCode = typeof request.data?.referrerCode === "string" ? request.data.referrerCode.trim() : "";
  const referrerSeenAt = Number(request.data?.referrerSeenAt);
  let referrerRef = null;
  let referrerUid = "";
  if (referrerCode) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(referrerCode)) {
      throw new HttpsError("invalid-argument", "The referral code is not valid.");
    }
    const account = await getAuth().getUser(uid);
    const accountCreatedAt = new Date(account.metadata.creationTime).getTime();
    if (!Number.isFinite(referrerSeenAt) ||
      accountCreatedAt < referrerSeenAt - 5 * 60 * 1000 ||
      accountCreatedAt - referrerSeenAt > 30 * 24 * 60 * 60 * 1000) {
      throw new HttpsError("failed-precondition", "Referral credit is available only to new accounts created from a referral link.");
    }
    const referrerSnap = await findReferralBusiness(referrerCode);
    referrerUid = referrerSnap.data().ownerUid;
    if (referrerSnap.id === uid || typeof referrerUid !== "string" || referrerUid === uid) {
      throw new HttpsError("invalid-argument", "A business cannot refer itself.");
    }
    referrerRef = referrerSnap.ref;
  }

  const contactQueries = [];
  for (const phone of phones) {
    for (const field of ["phoneNormalized", "whatsappNormalized", "phone", "whatsapp"]) {
      contactQueries.push(db.collection("businesses").where(field, "==", phone).limit(10).get());
    }
  }
  const contactMatches = await Promise.all(contactQueries);
  const duplicate = new Map(contactMatches.flatMap((snapshot) =>
    snapshot.docs.map((item) => [item.id, item])
  ));
  for (const [id, match] of duplicate) {
    if (id === uid) continue;
    const matchedPhones = [match.data().phone, match.data().whatsapp]
      .map(value => normalizePhone(String(value || "")));
    if (matchedPhones.some(phone => phones.includes(phone))) {
      throw new HttpsError("already-exists", "These contact details are already used by another published business.");
    }
  }

  const claimRefs = phones.map(phone => db.collection("business_contact_claims").doc(safeDocumentId(phone)));
  const oldPhones = [...new Set([business.phoneNormalized, business.whatsappNormalized].filter(Boolean))];
  const oldClaimRefs = oldPhones
    .filter(phone => !phones.includes(phone))
    .map(phone => db.collection("business_contact_claims").doc(safeDocumentId(phone)));
  return db.runTransaction(async (transaction) => {
    const refs = [businessRef, ...claimRefs, ...oldClaimRefs, ...(referrerRef ? [referrerRef] : [])];
    const snapshots = await transaction.getAll(...refs);
    const currentBusinessSnap = snapshots[0];
    if (!currentBusinessSnap.exists || currentBusinessSnap.data().ownerUid !== uid || !validPublishedProfile(currentBusinessSnap.data())) {
      throw new HttpsError("failed-precondition", "The published business profile changed. Save it again and retry.");
    }
    for (let index = 0; index < claimRefs.length; index += 1) {
      const claimSnap = snapshots[1 + index];
      if (claimSnap.exists && claimSnap.data().businessId !== uid) {
        throw new HttpsError("already-exists", "These contact details are already claimed by another business.");
      }
    }
    const oldClaimsOffset = 1 + claimRefs.length;
    for (let index = 0; index < oldClaimRefs.length; index += 1) {
      const oldClaimSnap = snapshots[oldClaimsOffset + index];
      if (oldClaimSnap.exists && oldClaimSnap.data().businessId === uid) {
        transaction.delete(oldClaimRefs[index]);
      }
    }
    for (let index = 0; index < claimRefs.length; index += 1) {
      transaction.set(claimRefs[index], {
        businessId: uid,
        ownerUid: uid,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
    const currentBusiness = currentBusinessSnap.data();
    const newBusinessData = {
      phoneNormalized: phones[0],
      whatsappNormalized: phones[1] || phones[0],
      contactVerified: true,
      contactVerifiedAt: FieldValue.serverTimestamp(),
      // Server-owned marketplace counters; clients can never write these fields.
      lead_clicks: Number(currentBusiness.lead_clicks ?? 0),
      completed_escrow_count: Number(currentBusiness.completed_escrow_count ?? 0),
      trust_status: currentBusiness.trust_status || "probation",
      kyc_status: currentBusiness.kyc_status || "unverified",
      is_google_verified: currentBusiness.is_google_verified === true,
      ...verificationFields(currentBusiness)
    };
    let credited = false;
    const referrerIndex = 1 + claimRefs.length + oldClaimRefs.length;
    const referrerSnap = referrerRef ? snapshots[referrerIndex] : null;
    if (referrerRef && referrerSnap?.exists && currentBusinessSnap.data().referralCreditGiven !== true) {
      if (referrerSnap.data().ownerUid !== referrerUid) {
        throw new HttpsError("not-found", "The referral business could not be found.");
      }
      const currentReferralCount = Number(referrerSnap.data().verifiedReferrals ?? referrerSnap.data().referralCount ?? 0);
      const currentClaimable = Number(referrerSnap.data().claimableReferrals ??
        Math.max(0, currentReferralCount - Number(referrerSnap.data().referralRewardsClaimed || 0) * 15));
      transaction.set(referrerRef, {
        referralCount: currentReferralCount + 1,
        verifiedReferrals: currentReferralCount + 1,
        claimableReferrals: currentClaimable + 1
      }, { merge: true });
      Object.assign(newBusinessData, {
        referredBy: referrerUid,
        referralCreditGiven: true,
        referralCreditedAt: FieldValue.serverTimestamp()
      });
      credited = true;
    }
    transaction.set(businessRef, newBusinessData, { merge: true });
    return { credited };
  });
});

exports.deleteBusinessProfile = onCall(async (request) => {
  const uid = requireUser(request);
  const businessRef = db.collection("businesses").doc(uid);
  return db.runTransaction(async (transaction) => {
    const businessSnap = await transaction.get(businessRef);
    if (!businessSnap.exists) return { deleted: false };
    if (businessSnap.data().ownerUid !== uid) {
      throw new HttpsError("permission-denied", "You can only delete your own business profile.");
    }
    const phones = [...new Set([
      businessSnap.data().phoneNormalized,
      businessSnap.data().whatsappNormalized
    ].filter(Boolean))];
    const claimRefs = phones.map(phone => db.collection("business_contact_claims").doc(safeDocumentId(phone)));
    const claims = claimRefs.length ? await transaction.getAll(...claimRefs) : [];
    const referrerId = businessSnap.data().referredBy;
    const referrerRef = businessSnap.data().referralCreditGiven === true && typeof referrerId === "string"
      ? db.collection("businesses").doc(referrerId)
      : null;
    const referrerSnap = referrerRef ? await transaction.get(referrerRef) : null;
    claims.forEach((claimSnap, index) => {
      if (claimSnap.exists && claimSnap.data().businessId === uid) transaction.delete(claimRefs[index]);
    });
    if (referrerSnap?.exists) {
      const referrals = Number(referrerSnap.data().verifiedReferrals ?? referrerSnap.data().referralCount ?? 0);
      const claimable = Number(referrerSnap.data().claimableReferrals ??
        Math.max(0, referrals - Number(referrerSnap.data().referralRewardsClaimed || 0) * 15));
      transaction.set(referrerRef, {
        referralCount: Math.max(0, Number(referrerSnap.data().referralCount || referrals) - 1),
        verifiedReferrals: Math.max(0, referrals - 1),
        claimableReferrals: Math.max(0, claimable - 1)
      }, { merge: true });
    }
    transaction.delete(businessRef);
    return { deleted: true };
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
    const claimableReferrals = Number(business.claimableReferrals ?? Math.max(0, referrals - rewardsClaimed * 15));
    if (claimableReferrals < 15) {
      throw new HttpsError("failed-precondition", "You need 15 more verified referrals to claim this badge.");
    }
    if (!isTierOneVerificationEligible(business)) {
      throw new HttpsError("failed-precondition", "Add a CAC RC/BN number and a live shop photo or shop-front video URL before activating Tier 1 · Digital Verified.");
    }
    const verifiedAt = Timestamp.now();
    const verifiedUntil = Timestamp.fromMillis(verifiedAt.toMillis() + TOP_VERIFIED_DAYS_MS);
    const verificationLevel = business.tier2Verified === true || business.physicalVerified === true
      ? VERIFICATION_LEVELS.TIER_2
      : VERIFICATION_LEVELS.TIER_1;
    transaction.update(businessRef, {
      referralRewardsClaimed: rewardsClaimed + 1,
      claimableReferrals: claimableReferrals - 15,
      isTopVerified: true,
      verified: true,
      verifiedBadge: true,
      verifiedAt,
      verifiedUntil,
      verifiedExpiresAt: verifiedUntil,
      badgeExpiresAt: verifiedUntil,
      badge_expires_at: verifiedUntil,
      tier1Verified: true,
      tier1VerificationEligible: true,
      tier1VerifiedAt: verifiedAt,
      tier1VerificationPending: false,
      verification_level: verificationLevel,
      verificationLevel
    });
    return { verifiedUntil: verifiedUntil.toMillis() };
  });
});

exports.trackBusinessEngagement = onCall(async (request) => {
  const businessId = getString(request.data?.businessId, "Business", 128);
  const sessionKey = getString(request.data?.sessionKey, "Engagement session", 160);
  const type = getString(request.data?.type, "Engagement type", 32);
  if (!ENGAGEMENT_TYPES.includes(type)) {
    throw new HttpsError("invalid-argument", "Choose a valid engagement type.");
  }
  const isProfileView = type === "profile_view";
  const businessRef = db.collection("businesses").doc(businessId);
  const engagementRef = db.collection("business_engagement_events")
    .doc(safeDocumentId(`${businessId}:${type}:${sessionKey}`));
  const inquiryEventRef = db.collection("buyer_inquiry_events")
    .doc(safeDocumentId(`${businessId}:${sessionKey}`));
  return db.runTransaction(async (transaction) => {
    const refs = isProfileView
      ? [businessRef, engagementRef]
      : [businessRef, engagementRef, inquiryEventRef];
    const snapshots = await transaction.getAll(...refs);
    const businessSnap = snapshots[0];
    const engagementSnap = snapshots[1];
    const inquirySnap = isProfileView ? null : snapshots[2];
    if (!businessSnap.exists) throw new HttpsError("not-found", "This business listing is no longer available.");
    const business = businessSnap.data();
    if (isProfileView && engagementSnap.exists) {
      return {
        counted: false,
        type,
        profile_views: readEngagementCount(business, "profile_views", "profileViews")
      };
    }
    const now = FieldValue.serverTimestamp();
    const updates = {};
    if (isProfileView) {
      updates.profile_views = readEngagementCount(business, "profile_views", "profileViews") + 1;
      updates.profileViews = updates.profile_views;
      updates.last_profile_view_at = now;
    } else {
      const counterFields = CLICK_COUNTER_FIELDS[type];
      if (counterFields) {
        const [snakeField, camelField] = counterFields;
        updates[snakeField] = readEngagementCount(business, snakeField, camelField) + 1;
        updates[camelField] = updates[snakeField];
      }
      updates.lead_clicks = readEngagementCount(business, "lead_clicks", "leadClicks") + 1;
      updates.leadClicks = updates.lead_clicks;
      updates.last_lead_click_at = now;
      if (type !== "escrow_click") {
        const inquiries = readEngagementCount(business, "buyer_inquiries", "buyerInquiries") + 1;
        updates.buyer_inquiries = inquiries;
        updates.buyerInquiries = inquiries;
        updates.last_inquiry_at = now;
        updates.lastBuyerInquiryAt = now;
        const monthKey = engagementMonthKey();
        updates.buyer_inquiries_month = business.inquiry_month_key === monthKey
          ? Number(business.buyer_inquiries_month || 0) + 1
          : 1;
        updates.inquiry_month_key = monthKey;
        if (!inquirySnap?.exists) {
          transaction.set(inquiryEventRef, {
            businessId,
            type,
            createdAt: now
          });
        }
      }
    }
    const previousEngagement = engagementSnap?.exists ? engagementSnap.data() : null;
    transaction.set(engagementRef, {
      businessId,
      type,
      count: Number(previousEngagement?.count || 0) + 1,
      firstAt: previousEngagement?.firstAt || now,
      updatedAt: now
    }, { merge: true });
    transaction.set(businessRef, updates, { merge: true });
    return {
      counted: true,
      type,
      profile_views: updates.profile_views ?? readEngagementCount(business, "profile_views", "profileViews"),
      buyer_inquiries: updates.buyer_inquiries ?? readEngagementCount(business, "buyer_inquiries", "buyerInquiries"),
      whatsapp_clicks: updates.whatsapp_clicks ?? readEngagementCount(business, "whatsapp_clicks", "whatsappClicks"),
      call_clicks: updates.call_clicks ?? readEngagementCount(business, "call_clicks", "callClicks"),
      lead_clicks: updates.lead_clicks ?? readEngagementCount(business, "lead_clicks", "leadClicks")
    };
  });
});

exports.submitBuyerRequest = onCall(async (request) => {
  const data = request.data || {};
  const requestDetails = getString(data.requestDetails ?? data.need ?? data.message, "What you need", 300);
  if (requestDetails.length < 5) {
    throw new HttpsError("invalid-argument", "Describe what you need in a few words.");
  }
  const city = getString(data.city, "City", 80);
  const buyerPhone = normalizePhone(getString(data.buyerPhone ?? data.buyerWhatsapp, "Buyer WhatsApp number", 30));
  if (!/^\d{10,15}$/.test(buyerPhone)) {
    throw new HttpsError("invalid-argument", "Enter a valid buyer WhatsApp number with a country code.");
  }
  const category = typeof data.category === "string" ? data.category.trim().slice(0, 120) : "";
  const sourcePath = typeof data.sourcePath === "string" && data.sourcePath.startsWith("/")
    ? data.sourcePath.slice(0, 200)
    : "";
  const bucket = Math.floor(Date.now() / BUYER_REQUEST_DEDUPE_WINDOW_MS);
  const requestId = safeDocumentId([
    "buyer_request",
    buyerPhone,
    city.toLowerCase(),
    category.toLowerCase(),
    requestDetails.toLowerCase(),
    bucket
  ].join(":"));
  const requestRef = db.collection("buyer_requests").doc(requestId);
  const rateRef = db.collection("buyer_request_rate_limits").doc(safeDocumentId(`buyer_rate:${buyerPhone}`));
  const existing = await requestRef.get();
  if (existing.exists) {
    const existingData = existing.data();
    return {
      duplicate: true,
      requestId,
      matchedVendors: Number(existingData.matchedVendors || 0),
      alertsSent: Number(existingData.alertsSent || 0),
      alertsQueued: Number(existingData.alertsQueued || 0)
    };
  }

  const snapshot = await db.collection("businesses").get();
  const businesses = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const vendors = selectTopVerifiedLeadVendors(businesses, {
    city,
    category,
    limit: BUYER_REQUEST_MAX_VENDORS
  }).filter((vendor) => vendor.id || vendor.ownerUid);
  const message = buildBuyerLeadMessage({ city, requestDetails, buyerPhone });
  const leads = vendors.map((vendor) => {
    const businessId = vendor.id || vendor.ownerUid;
    return {
      businessId,
      vendor,
      phone: normalizePhone(String(vendor.whatsapp || vendor.phone || "")),
      notificationRef: db.collection("vendor_notifications")
        .doc(safeDocumentId(`buyer_lead:${requestId}:${businessId}`))
    };
  });

  let duplicate = false;
  await db.runTransaction(async (transaction) => {
    const [currentSnap, rateSnap] = await transaction.getAll(requestRef, rateRef);
    if (currentSnap.exists) {
      duplicate = true;
      return;
    }
    if (rateSnap.exists) {
      const lastRequestAt = rateSnap.data()?.lastRequestAt;
      const lastMillis = typeof lastRequestAt?.toMillis === "function"
        ? lastRequestAt.toMillis()
        : Number(lastRequestAt) || 0;
      if (lastMillis > Date.now() - BUYER_REQUEST_DEDUPE_WINDOW_MS) {
        throw new HttpsError("resource-exhausted", "Please wait a few minutes before broadcasting another request.");
      }
    }
    transaction.set(requestRef, {
      requestDetails,
      city,
      category,
      buyerWhatsapp: buyerPhone,
      sourcePath,
      status: leads.length ? "routed" : "awaiting_vendors",
      matchedVendors: leads.length,
      vendorIds: leads.map((lead) => lead.businessId),
      alertsSent: 0,
      alertsQueued: leads.length,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    leads.forEach((lead) => {
      transaction.set(lead.notificationRef, {
        businessId: lead.businessId,
        businessName: lead.vendor.name || "",
        phone: lead.phone,
        type: "buyer_lead",
        channel: "whatsapp",
        status: "queued",
        message,
        requestId,
        buyerCity: city,
        buyerCategory: category,
        buyerWhatsapp: buyerPhone,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    });
    transaction.set(rateRef, {
      buyerPhone,
      lastRequestAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + BUYER_REQUEST_DEDUPE_WINDOW_MS * 2)
    }, { merge: true });
    transaction.set(db.collection("platform_metrics").doc("overview"), {
      total_buyer_requests: FieldValue.increment(1),
      total_buyer_leads_routed: FieldValue.increment(leads.length),
      last_buyer_request_at: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  });

  if (duplicate) {
    const existingData = (await requestRef.get()).data() || {};
    return {
      duplicate: true,
      requestId,
      matchedVendors: Number(existingData.matchedVendors || 0),
      alertsSent: Number(existingData.alertsSent || 0),
      alertsQueued: Number(existingData.alertsQueued || 0)
    };
  }

  let alertsSent = 0;
  if (leads.length) {
    const deliveries = await Promise.all(leads.map(async (lead) => {
      try {
        const result = await sendWhatsAppText(lead.phone, message);
        return { ...lead, ...result };
      } catch (error) {
        return { ...lead, sent: false, error: error.message };
      }
    }));
    const batch = db.batch();
    deliveries.forEach((delivery) => {
      if (delivery.sent) alertsSent += 1;
      batch.set(delivery.notificationRef, {
        status: delivery.sent ? "sent" : "queued",
        sentAt: delivery.sent ? FieldValue.serverTimestamp() : null,
        providerMessageId: delivery.messageId || "",
        deliveryError: delivery.sent ? "" : (delivery.reason || delivery.error || ""),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    });
    batch.set(requestRef, {
      alertsSent,
      alertsQueued: leads.length - alertsSent,
      deliveryMode: alertsSent ? "whatsapp_cloud" : "admin_queue",
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    await batch.commit();
  }

  return {
    requestId,
    matchedVendors: leads.length,
    alertsSent,
    alertsQueued: leads.length - alertsSent
  };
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
    const inquiryCount = readEngagementCount(business, "buyer_inquiries", "buyerInquiries") + 1;
    transaction.set(eventRef, {
      businessId,
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.set(businessRef, {
      buyer_inquiries: inquiryCount,
      buyerInquiries: inquiryCount,
      last_inquiry_at: FieldValue.serverTimestamp(),
      lastBuyerInquiryAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return { counted: true, buyerInquiries: inquiryCount };
  });
});

exports.expireMyTopVerifiedBadge = onCall(async (request) => {
  const uid = requireUser(request);
  const businessRef = db.collection("businesses").doc(uid);
  return db.runTransaction(async (transaction) => {
    const businessSnap = await transaction.get(businessRef);
    if (!businessSnap.exists || businessSnap.data().ownerUid !== uid) return { expired: false };
    const business = businessSnap.data();
    const expiry = getVerifiedExpiryMillis(business);
    if (business.isTopVerified !== true || !Number.isFinite(expiry) || expiry > Date.now()) {
      return { expired: false };
    }
    if (business.paystackSubscriptionStatus === "active") return { expired: false };
    transaction.update(businessRef, {
      ...downgradeBadgeFields(business, expiry),
      topVerifiedExpiredAt: FieldValue.serverTimestamp()
    });
    return { expired: true };
  });
});

exports.submitBusinessReview = onCall(async (request) => {
  const businessId = getString(request.data?.businessId, "Business", 128);
  const reviewerKey = getString(request.data?.reviewerKey, "Review session", 160);
  const inquirySessionKey = getString(request.data?.inquirySessionKey, "Contact session", 160);
  const rating = Number(request.data?.rating);
  const comment = typeof request.data?.comment === "string" ? request.data.comment.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpsError("invalid-argument", "Choose a rating from 1 to 5 stars.");
  }
  if (comment.length > 500) throw new HttpsError("invalid-argument", "Review comments must be 500 characters or fewer.");
  const businessRef = db.collection("businesses").doc(businessId);
  const reviewRef = db.collection("business_reviews").doc(safeDocumentId(`${businessId}:${reviewerKey}`));
  const inquiryRef = db.collection("buyer_inquiry_events")
    .doc(safeDocumentId(`${businessId}:${inquirySessionKey}`));
  return db.runTransaction(async (transaction) => {
    const [businessSnap, reviewSnap, inquirySnap] = await Promise.all([
      transaction.get(businessRef),
      transaction.get(reviewRef),
      transaction.get(inquiryRef)
    ]);
    if (!businessSnap.exists) throw new HttpsError("not-found", "This business listing is no longer available.");
    if (!inquirySnap.exists) {
      throw new HttpsError("failed-precondition", "Contact the business from this browser session before reviewing it.");
    }
    if (reviewSnap.exists) return { submitted: false, alreadySubmitted: true };
    const business = businessSnap.data();
    const reviewCount = Number(business.reviewCount || 0);
    const ratingAverage = Number(business.ratingAverage || 0);
    const nextReviewCount = reviewCount + 1;
    const nextRatingAverage = Math.round(((ratingAverage * reviewCount + rating) / nextReviewCount) * 100) / 100;
    transaction.create(reviewRef, {
      businessId,
      rating,
      comment,
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.update(businessRef, {
      ratingAverage: nextRatingAverage,
      reviewCount: nextReviewCount
    });
    return { submitted: true, ratingAverage: nextRatingAverage, reviewCount: nextReviewCount };
  });
});

exports.reportBusinessListing = onCall(async (request) => {
  const businessId = getString(request.data?.businessId, "Business", 128);
  const reportKey = getString(request.data?.reportKey, "Report session", 160);
  const reason = getString(request.data?.reason, "Report reason", 80);
  const note = typeof request.data?.note === "string" ? request.data.note.trim() : "";
  if (!["Incorrect details", "Business closed", "Suspicious listing", "Other"].includes(reason)) {
    throw new HttpsError("invalid-argument", "Choose a valid report reason.");
  }
  if (note.length > 500) throw new HttpsError("invalid-argument", "Report details must be 500 characters or fewer.");
  const reportRef = db.collection("listing_reports").doc(safeDocumentId(`${businessId}:${reportKey}`));
  const businessRef = db.collection("businesses").doc(businessId);
  const result = await db.runTransaction(async (transaction) => {
    const [businessSnap, reportSnap] = await Promise.all([
      transaction.get(businessRef),
      transaction.get(reportRef)
    ]);
    if (!businessSnap.exists) throw new HttpsError("not-found", "This business listing is no longer available.");
    if (reportSnap.exists) return { submitted: false, alreadySubmitted: true };
    transaction.create(reportRef, {
      businessId,
      reason,
      note,
      status: "new",
      createdAt: FieldValue.serverTimestamp()
    });
    return { submitted: true };
  });
  if (result.submitted) {
    await enforceAutoSuspension(businessId, businessRef);
  }
  return result;
});

// Three unique reports inside seven days take a shop out of the feed until an
// admin reviews it; products are flagged so they disappear for buyers too.
async function enforceAutoSuspension(businessId, businessRef) {
  try {
    const snapshot = await db.collection("listing_reports")
      .where("businessId", "==", businessId)
      .limit(100)
      .get();
    const cutoff = Date.now() - AUTO_SUSPEND_WINDOW_MS;
    const recent = snapshot.docs.filter(docSnap => {
      const createdAt = docSnap.data().createdAt;
      const millis = createdAt?.toMillis ? createdAt.toMillis() : 0;
      return millis >= cutoff;
    });
    if (!shouldAutoSuspend(recent.length)) return;
    const batch = db.batch();
    batch.set(businessRef, {
      trust_status: "suspended",
      suspended_reason: "auto_report_threshold",
      suspended_at: FieldValue.serverTimestamp()
    }, { merge: true });
    const products = await db.collection("products").where("business_id", "==", businessId).limit(200).get();
    products.docs.forEach(docSnap => {
      batch.set(docSnap.ref, { status: "flagged", moderation_reason: "business_suspended" }, { merge: true });
    });
    await batch.commit();
  } catch (error) {
    console.warn("[reportBusinessListing] Could not apply auto suspension", {
      businessId,
      message: error?.message || String(error)
    });
  }
}

function downgradeBadgeFields(business, expiry) {
  const verificationLevel = business.tier2Verified === true || business.physicalVerified === true
    ? VERIFICATION_LEVELS.TIER_2
    : VERIFICATION_LEVELS.STANDARD;
  return {
    isTopVerified: false,
    verified: false,
    verifiedBadge: false,
    tier1Verified: false,
    verification_level: verificationLevel,
    verificationLevel,
    badge_expires_at: Number.isFinite(expiry) ? Timestamp.fromMillis(expiry) : null,
    topVerifiedExpiredAt: FieldValue.serverTimestamp()
  };
}

async function runBadgeLifecycle(now = Date.now()) {
  const snapshot = await db.collection("businesses").get();
  let expiredCount = 0;
  let renewalReminders = 0;
  let upsellsQueued = 0;
  for (const businessDoc of snapshot.docs) {
    const business = { id: businessDoc.id, ...businessDoc.data() };
    if (!business.name) continue;
    try {
      const expiry = getVerifiedExpiryMillis(business);
      const city = business.hub || business.city || "your city";
      const monthlyInquiries = Number(business.buyer_inquiries_month ?? 0);
      const totalInquiries = readEngagementCount(business, "buyer_inquiries", "buyerInquiries");
      const profileViews = readEngagementCount(business, "profile_views", "profileViews");

      if (isBadgeReminderDue(business, now)) {
        const inquiries = monthlyInquiries || totalInquiries;
        await queueVendorNotification({
          business,
          type: "renewal_reminder",
          message: `Hello ${business.name}, your Gold ★ Top Verified badge in ${city} expires in 3 days. You received ${inquiries} buyer inquiries this month. Renew with Paystack here: ${BADGE_RENEWAL_URL}`,
          cycleKey: String(expiry),
          extra: {
            renewalUrl: BADGE_RENEWAL_URL,
            buyer_inquiries_month: inquiries,
            badge_expires_at: new Date(expiry).toISOString()
          }
        });
        await businessDoc.ref.set({
          renewalReminderQueuedAt: FieldValue.serverTimestamp(),
          renewalReminderExpiryAt: expiry
        }, { merge: true });
        renewalReminders += 1;
      }

      if (isBadgeExpiryDue(business, now)) {
        await queueVendorNotification({
          business,
          type: "badge_expired",
          message: `Hello ${business.name}, your Gold ★ Top Verified badge has expired and ${business.name} has lost its pinned #1 priority spot in ${city}. Reactivate with Paystack here: ${BADGE_RENEWAL_URL}`,
          cycleKey: String(expiry),
          extra: {
            renewalUrl: BADGE_RENEWAL_URL,
            badge_expires_at: new Date(expiry).toISOString()
          }
        });
        await businessDoc.ref.set({
          ...downgradeBadgeFields(business, expiry),
          badgeExpiryNoticeQueuedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        expiredCount += 1;
      }

      if (isProofOfDemandUpsellDue(business)) {
        await queueVendorNotification({
          business,
          type: "proof_of_demand_upsell",
          message: `Hello ${business.name}, buyers on SwiftFind HQ viewed your shop ${profileViews} times recently—while Top Verified shops in ${city} capture 5x more direct WhatsApp leads. Lock in your Gold ★ Top Verified badge for ₦5,000/month here: ${BADGE_UPGRADE_URL}`,
          cycleKey: "once",
          extra: {
            profile_views: profileViews,
            buyer_inquiries: totalInquiries,
            upgradeUrl: BADGE_UPGRADE_URL
          }
        });
        await businessDoc.ref.set({
          proofOfDemandUpsellQueuedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        upsellsQueued += 1;
      }
    } catch (error) {
      logger.error("Badge lifecycle failed for business", { businessId: businessDoc.id, error });
    }
  }
  logger.info("Badge lifecycle run finished", {
    expiredCount,
    renewalReminders,
    upsellsQueued,
    threshold: PROOF_OF_DEMAND_THRESHOLD,
    reminderWindowMs: BADGE_EXPIRY_REMINDER_WINDOW_MS
  });
  return { expiredCount, renewalReminders, upsellsQueued };
}

exports.expireTopVerifiedBadges = onSchedule({ schedule: "every 24 hours", timeZone: "Africa/Lagos" }, async () => {
  await runBadgeLifecycle();
});

exports.sitemap = onRequest(async (request, response) => {
  if (request.method !== "GET") {
    response.set("Allow", "GET").status(405).send("Method not allowed.");
    return;
  }
  try {
    const snapshot = await db.collection("businesses").get();
    const businesses = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    response.set("Content-Type", "application/xml; charset=utf-8");
    response.set("Cache-Control", "public, max-age=300");
    response.status(200).send(buildSitemapXml(businesses));
  } catch (error) {
    logger.error("Could not generate the business sitemap", error);
    response.status(500).send("Could not generate sitemap.");
  }
});

// Public REST surface used by the KYC, claim, crowdsourced-phone, and image
// upload flows. Firebase Hosting rewrites /api/** here.
exports.api = onRequest({ cors: true }, apiHandler);

exports.createProduct = productCallables.createProduct;
exports.setProductStock = productCallables.setProductStock;
exports.renewProduct = productCallables.renewProduct;
exports.deleteProduct = productCallables.deleteProduct;

// Buyer confirmation flips the order to ready_for_payout; this trigger then
// splits the platform fee into the admin account and pays the verified seller.
exports.payoutEscrowOnRelease = payoutEscrowOnRelease;
exports.verifyNinAndReleasePayout = verifyNinAndReleasePayout;

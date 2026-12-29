const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions");
const {
  VERIFICATION_LEVELS,
  getVerifiedExpiryMillis,
  verificationLevelFor,
  readEngagementCount,
  selectTopVerifiedLeadVendors,
  buildBuyerLeadMessage
} = require("./domain");
const { buildSitemapXml } = require("./sitemap");
const { apiHandler } = require("./api");
const productCallables = require("./products");
const { shouldAutoSuspend, AUTO_SUSPEND_WINDOW_MS } = require("./lib/moderation");

initializeApp();

const db = getFirestore();
const TOP_VERIFIED_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(value) {
  return typeof value === "string" && EMAIL_REGEX.test(value.trim());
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

function safeDocumentId(value) {
  return createHash("sha256").update(value).digest("hex");
}

const ENGAGEMENT_TYPES = ["profile_view", "whatsapp_click", "call_click"];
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
      throw new HttpsError("failed-precondition", "Publish your business profile before requesting priority verification.");
    }
    const business = businessSnap.data();
    const referrals = Number(business.referralCount || 0);
    const rewardsClaimed = Number(business.referralRewardsClaimed || 0);
    const claimableReferrals = Number(business.claimableReferrals ?? Math.max(0, referrals - rewardsClaimed * 15));
    if (claimableReferrals < 15) {
      throw new HttpsError("failed-precondition", "You need 15 more verified referrals to request priority verification.");
    }
    transaction.update(businessRef, {
      referralRewardsClaimed: rewardsClaimed + 1,
      claimableReferrals: claimableReferrals - 15,
      verificationPriority: true,
      verificationPriorityRequestedAt: FieldValue.serverTimestamp()
    });
    return { priority: true };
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
      {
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
  for (const businessDoc of snapshot.docs) {
    const business = { id: businessDoc.id, ...businessDoc.data() };
    if (!business.name) continue;
    try {
      const expiry = getVerifiedExpiryMillis(business);
      if (isBadgeExpiryDue(business, now)) {
        await businessDoc.ref.set({
          ...downgradeBadgeFields(business, expiry),
          badgeExpiryNoticeQueuedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        expiredCount += 1;
      }
    } catch (error) {
      logger.error("Badge lifecycle failed for business", { businessId: businessDoc.id, error });
    }
  }
  logger.info("Badge lifecycle run finished", { expiredCount });
  return { expiredCount };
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

const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");

const {
  buildPayoutPlan,
  shouldProcessPayout,
  resolvePlatformFeePercent,
  PAYOUT_STATUS
} = require("./lib/escrow");
const {
  readSecret,
  createTransferRecipient,
  initiateTransfer,
  PaymentError
} = require("./lib/payments");
const { namesMatch } = require("./lib/kyc");

const PROBATION_ESCROW_TARGET = 3;

function db() {
  return getFirestore();
}

async function markBlocked(ref, reason, extra = {}) {
  await ref.set({
    payoutStatus: PAYOUT_STATUS.BLOCKED,
    payoutBlockedReason: reason,
    payoutCheckedAt: FieldValue.serverTimestamp(),
    ...extra
  }, { merge: true });
  logger.warn("[escrow] Payout blocked", { orderId: ref.id, reason });
}

async function creditCompletedEscrow(businessId, sellerUid) {
  const store = db();
  const businessRef = store.collection("businesses").doc(businessId);
  const kycRef = store.collection("seller_kyc").doc(sellerUid);
  const [businessSnap] = await Promise.all([businessRef.get(), kycRef.get()]);
  if (!businessSnap.exists) return;
  const completed = Number(businessSnap.data().completed_escrow_count || 0) + 1;
  const trustStatus = completed >= PROBATION_ESCROW_TARGET ? "verified" : "probation";
  const batch = store.batch();
  batch.set(businessRef, {
    completed_escrow_count: FieldValue.increment(1),
    trust_status: trustStatus,
    trust_updated_at: FieldValue.serverTimestamp()
  }, { merge: true });
  batch.set(kycRef, {
    completed_escrow_count: FieldValue.increment(1),
    trust_status: trustStatus
  }, { merge: true });
  const products = await store.collection("products").where("business_id", "==", businessId).limit(200).get();
  products.docs.forEach(docSnap => {
    batch.set(docSnap.ref, { business_trust_status: trustStatus }, { merge: true });
  });
  await batch.commit();
}

exports.payoutEscrowOnRelease = onDocumentUpdated("escrow_orders/{orderId}", async (event) => {
  const before = event.data?.before?.data?.() || {};
  const after = event.data?.after?.data?.() || {};
  if (!shouldProcessPayout(before, after)) return;

  const orderId = event.params.orderId;
  const ref = event.data.after.ref;
  const feePercent = resolvePlatformFeePercent(process.env.ESCROW_PLATFORM_FEE_PERCENT);

  await ref.set({ payoutStatus: PAYOUT_STATUS.PROCESSING, payoutCheckedAt: FieldValue.serverTimestamp() }, { merge: true });

  try {
    const order = { ...after, orderId };
    const businessSnap = await db().collection("businesses").doc(String(order.businessId || "")).get();
    if (!businessSnap.exists) {
      await markBlocked(ref, "business_not_found");
      return;
    }
    const business = businessSnap.data();
    let sellerUid = business.ownerUid || "";
    if (!sellerUid) {
      // Legacy owner listings use the owner's uid as the document id.
      const directKyc = await db().collection("seller_kyc").doc(String(order.businessId || "")).get();
      if (directKyc.exists) sellerUid = order.businessId;
    }
    if (!sellerUid) {
      await markBlocked(ref, "seller_not_claimed");
      return;
    }
    const kycSnap = await db().collection("seller_kyc").doc(sellerUid).get();
    const sellerKyc = kycSnap.exists ? kycSnap.data() : null;
    const plan = buildPayoutPlan({ order, sellerKyc, feePercent });
    if (!plan.ok) {
      await markBlocked(ref, plan.reason);
      return;
    }
    if (!namesMatch(sellerKyc.verified_full_name, plan.account.accountName)) {
      await markBlocked(ref, "bank_name_mismatch");
      return;
    }

    const secret = readSecret(process.env);
    if (!secret) {
      await markBlocked(ref, "paystack_not_configured");
      return;
    }

    const sellerRecipient = await createTransferRecipient({
      secret,
      name: plan.account.accountName,
      accountNumber: plan.account.accountNumber,
      bankCode: plan.account.bankCode
    });
    const sellerTransfer = await initiateTransfer({
      secret,
      amountKobo: plan.split.sellerNetNgn * 100,
      recipientCode: sellerRecipient.recipient_code,
      reason: `Swift Find escrow payout for ${order.businessName || business.name || "shop"}`,
      reference: `ESCROW_PAYOUT_${orderId}`.slice(0, 90)
    });

    const platformFeeNgn = Number.isInteger(Number(order.feeNgn)) ? Number(order.feeNgn) : plan.split.platformFeeNgn;
    let platformFeeTransfer = null;
    let platformFeeRetained = true;
    const adminBank = String(process.env.ADMIN_PAYOUT_BANK_CODE || "").trim();
    const adminAccount = String(process.env.ADMIN_PAYOUT_ACCOUNT_NUMBER || "").replace(/\D/g, "");
    if (platformFeeNgn > 0 && adminBank && /^\d{10}$/.test(adminAccount)) {
      const adminRecipient = await createTransferRecipient({
        secret,
        name: process.env.ADMIN_PAYOUT_ACCOUNT_NAME || "Swift Find Platform",
        accountNumber: adminAccount,
        bankCode: adminBank
      });
      platformFeeTransfer = await initiateTransfer({
        secret,
        amountKobo: platformFeeNgn * 100,
        recipientCode: adminRecipient.recipient_code,
        reason: "Swift Find escrow platform fee",
        reference: `ESCROW_FEE_${orderId}`.slice(0, 90)
      });
      platformFeeRetained = false;
    }

    await ref.set({
      status: "paid_out",
      paidOutAt: FieldValue.serverTimestamp(),
      payoutStatus: PAYOUT_STATUS.PAID,
      payoutCompletedAt: FieldValue.serverTimestamp(),
      platformFeePercent: feePercent,
      platformFeeNgn,
      sellerPayoutNgn: plan.split.sellerNetNgn,
      sellerRecipientCode: sellerRecipient.recipient_code,
      sellerTransferCode: sellerTransfer?.transfer_code || "",
      platformFeeRetained,
      platformFeeTransferCode: platformFeeTransfer?.transfer_code || "",
      payoutAccountName: plan.account.accountName,
      payoutBankCode: plan.account.bankCode,
      payoutAccountLast4: plan.account.accountNumber.slice(-4)
    }, { merge: true });

    await creditCompletedEscrow(String(order.businessId), sellerUid);
    logger.info("[escrow] Payout completed", { orderId, sellerUid, platformFeeNgn });
  } catch (error) {
    const reason = error instanceof PaymentError ? error.code : "payout_error";
    logger.error("[escrow] Payout failed", { orderId, reason, message: error.message });
    await ref.set({
      payoutStatus: PAYOUT_STATUS.FAILED,
      payoutFailureReason: reason,
      payoutFailureMessage: String(error.message || "").slice(0, 300),
      payoutCheckedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  }
});

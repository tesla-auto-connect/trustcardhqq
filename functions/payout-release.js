const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { logger } = require("firebase-functions");

const {
  assertPlausibleNin,
  hashNin,
  verifyNinWithProvider,
  calculateAge,
  parseDateOfBirth,
  namesMatch,
  KycProviderError,
  KYC_STATUS,
  TRUST_STATUS,
  UNDERAGE_MESSAGE,
  MIN_SELLER_AGE
} = require("./lib/kyc");
const { computeEscrowSplit, resolvePlatformFeePercent, MAX_PLATFORM_FEE_NGN } = require("./lib/escrow");
const {
  readSecret,
  resolveBankAccount,
  createTransferRecipient,
  initiateTransfer,
  PaymentError
} = require("./lib/payments");

function db() {
  return getFirestore();
}

function requiredString(value, field, maxLength = 2_500_000) {
  const clean = String(value ?? "").trim();
  if (!clean) throw new HttpsError("invalid-argument", `${field} is required.`);
  if (clean.length > maxLength) throw new HttpsError("invalid-argument", `${field} is too large.`);
  return clean;
}

async function markRejected({ orderRef, kycRef, businessRef, status, reason, extra = {} }) {
  await kycRef.set({
    kyc_status: status,
    rejection_reason: reason,
    kyc_verified_at: FieldValue.serverTimestamp(),
    ...extra
  }, { merge: true });
  await businessRef.set({
    kyc_status: status,
    trust_status: TRUST_STATUS.SUSPENDED,
    account_locked: true,
    kyc_rejection_reason: reason
  }, { merge: true });
  await orderRef.set({
    payoutStatus: "blocked",
    payoutBlockedReason: reason,
    payoutCheckedAt: FieldValue.serverTimestamp()
  }, { merge: true });
}

// Blaze-only release path. Spark keeps payout_requests for admin release.
exports.verifyNinAndReleasePayout = onCall({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in as the seller to request payout.");

  const orderId = requiredString(request.data?.orderId, "orderId", 80);
  const ninSlipImage = requiredString(request.data?.nin_slip_image, "nin_slip_image");
  const selfieImage = requiredString(request.data?.selfie_image, "selfie_image");
  const bankCode = requiredString(request.data?.bank_code, "bank_code", 10);
  const accountNumber = String(request.data?.account_number ?? "").replace(/\D/g, "");
  if (!/^\d{10}$/.test(accountNumber)) {
    throw new HttpsError("invalid-argument", "Enter a valid 10-digit NUBAN account number.");
  }

  let nin;
  try {
    nin = assertPlausibleNin(request.data?.nin);
  } catch (error) {
    if (error instanceof KycProviderError) throw new HttpsError("invalid-argument", error.message);
    throw error;
  }

  const salt = process.env.NIN_HASH_SALT || "";
  if (!salt) throw new HttpsError("failed-precondition", "NIN_HASH_SALT is not configured.");
  const ninHash = hashNin(nin, salt);
  const store = db();
  const orderRef = store.collection("escrow_orders").doc(orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "Escrow order not found.");
  const order = { ...orderSnap.data(), orderId };
  if (["paid_out", "RELEASED"].includes(order.status)) throw new HttpsError("already-exists", "This escrow order is already paid out.");
  if (!["ready_for_payout", "DELIVERY_CONFIRMED"].includes(order.status)) {
    throw new HttpsError("failed-precondition", "The buyer must confirm receipt before payout.");
  }

  const businessRef = store.collection("businesses").doc(String(order.businessId || ""));
  const businessSnap = await businessRef.get();
  if (!businessSnap.exists) throw new HttpsError("not-found", "The seller business was not found.");
  const business = businessSnap.data();
  if (business.ownerUid !== uid && order.businessId !== uid) {
    throw new HttpsError("permission-denied", "Only the seller can request this payout.");
  }

  const kycRef = store.collection("seller_kyc").doc(uid);
  const registryRef = store.collection("nin_registry").doc(ninHash);
  const [kycSnap, registrySnap, duplicateSnap] = await Promise.all([
    kycRef.get(),
    registryRef.get(),
    store.collection("seller_kyc").where("nin_hash", "==", ninHash).limit(5).get()
  ]);
  if (registrySnap.exists && registrySnap.data().uid !== uid) {
    throw new HttpsError("already-exists", "This NIN is already verified on another Swift Find account.");
  }
  if (duplicateSnap.docs.some(docSnap => docSnap.id !== uid)) {
    throw new HttpsError("already-exists", "This NIN is already verified on another Swift Find account.");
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
    if (error instanceof KycProviderError) throw new HttpsError("failed-precondition", error.message);
    throw error;
  }

  if (!verification.faceMatchPassed) {
    await markRejected({
      orderRef,
      kycRef,
      businessRef,
      status: KYC_STATUS.REJECTED_MISMATCH,
      reason: "face_mismatch",
      extra: { face_match_score: verification.faceMatchScore }
    });
    throw new HttpsError("permission-denied", "The selfie did not match NIMC (score below 80%).");
  }

  const age = calculateAge(verification.dateOfBirth);
  if (age === null) throw new HttpsError("failed-precondition", "NIMC returned an unusable date of birth.");
  if (age < MIN_SELLER_AGE) {
    await markRejected({
      orderRef,
      kycRef,
      businessRef,
      status: KYC_STATUS.REJECTED_UNDERAGE,
      reason: "underage",
      extra: { calculated_age: age, verified_dob: Timestamp.fromDate(parseDateOfBirth(verification.dateOfBirth) || new Date(verification.dateOfBirth)) }
    });
    try {
      await getAuth().updateUser(uid, { disabled: true });
    } catch (error) {
      logger.error("[payout] Could not lock underage account", { uid, message: error.message });
    }
    throw new HttpsError("permission-denied", UNDERAGE_MESSAGE);
  }

  let bank;
  try {
    bank = await resolveBankAccount({
      provider: process.env.PAYMENT_PROVIDER || "paystack",
      bankCode,
      accountNumber,
      env: process.env
    });
  } catch (error) {
    if (error instanceof PaymentError) throw new HttpsError("failed-precondition", error.message);
    throw error;
  }
  if (!namesMatch(verification.fullName, bank.accountName)) {
    throw new HttpsError(
      "permission-denied",
      `The bank account name (${bank.accountName}) must match your NIN name (${verification.fullName}).`
    );
  }

  const split = computeEscrowSplit(order.itemPriceNgn, resolvePlatformFeePercent(process.env.ESCROW_PLATFORM_FEE_PERCENT));
  const secret = readSecret(process.env);
  if (!secret) throw new HttpsError("failed-precondition", "PAYSTACK_SECRET_KEY is not configured.");

  const dobTimestamp = Timestamp.fromDate(parseDateOfBirth(verification.dateOfBirth) || new Date(verification.dateOfBirth));
  await Promise.all([
    kycRef.set({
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
      payout_bank_code: bankCode,
      payout_account_number: accountNumber,
      payout_account_name: bank.accountName,
      payout_verified_at: FieldValue.serverTimestamp(),
      kyc_verified_at: FieldValue.serverTimestamp()
    }, { merge: true }),
    registryRef.set({ uid, createdAt: FieldValue.serverTimestamp() }, { merge: true }),
    orderRef.set({ payoutStatus: "processing", payoutCheckedAt: FieldValue.serverTimestamp() }, { merge: true })
  ]);

  try {
    const sellerRecipient = await createTransferRecipient({
      secret,
      name: bank.accountName,
      accountNumber,
      bankCode
    });
    const sellerTransfer = await initiateTransfer({
      secret,
      amountKobo: split.sellerNetNgn * 100,
      recipientCode: sellerRecipient.recipient_code,
      reason: `Swift Find escrow payout for ${order.businessName || business.name || "shop"}`,
      reference: `ESCROW_PAYOUT_${orderId}`.slice(0, 90)
    });

    let platformFeeTransfer = null;
    let platformFeeRetained = true;
    const adminBank = String(process.env.ADMIN_PAYOUT_BANK_CODE || "").trim();
    const adminAccount = String(process.env.ADMIN_PAYOUT_ACCOUNT_NUMBER || "").replace(/\D/g, "");
    if (split.platformFeeNgn > 0 && adminBank && /^\d{10}$/.test(adminAccount)) {
      const adminRecipient = await createTransferRecipient({
        secret,
        name: process.env.ADMIN_PAYOUT_ACCOUNT_NAME || "Swift Find Platform",
        accountNumber: adminAccount,
        bankCode: adminBank
      });
      platformFeeTransfer = await initiateTransfer({
        secret,
        amountKobo: split.platformFeeNgn * 100,
        recipientCode: adminRecipient.recipient_code,
        reason: "Swift Find escrow platform fee",
        reference: `ESCROW_FEE_${orderId}`.slice(0, 90)
      });
      platformFeeRetained = false;
    }

    const payoutRecord = {
      orderId,
      businessId: order.businessId,
      businessName: order.businessName || business.name || "",
      buyerUid: order.buyerUid || "",
      sellerUid: uid,
      itemPriceNgn: split.itemPriceNgn,
      feePercent: split.platformFeePercent,
      feeNgn: split.platformFeeNgn,
      sellerNetNgn: split.sellerNetNgn,
      totalNgn: split.buyerTotalNgn,
      bank_code: bankCode,
      account_number: accountNumber,
      account_name: bank.accountName,
      nin_hash: ninHash,
      verified_full_name: verification.fullName,
      verified_dob: dobTimestamp,
      selfie_data_url: selfieImage,
      nin_slip_data_url: ninSlipImage,
      nimc_verified: true,
      verification_method: "nimc_paystack_release",
      status: "released",
      createdAt: FieldValue.serverTimestamp(),
      requestedAt: FieldValue.serverTimestamp(),
      reviewedAt: FieldValue.serverTimestamp(),
      paidAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      paystackTransferCode: sellerTransfer?.transfer_code || ""
    };
    await Promise.all([
      store.collection("payout_requests").doc(orderId).set(payoutRecord, { merge: true }),
      orderRef.set({
        status: "RELEASED",
        paidOutAt: FieldValue.serverTimestamp(),
        payoutStatus: "paid",
        payoutCompletedAt: FieldValue.serverTimestamp(),
        platformFeePercent: split.platformFeePercent,
        platformFeeNgn: split.platformFeeNgn,
        platformFeeCapNgn: MAX_PLATFORM_FEE_NGN,
        sellerPayoutNgn: split.sellerNetNgn,
        sellerRecipientCode: sellerRecipient.recipient_code,
        sellerTransferCode: sellerTransfer?.transfer_code || "",
        platformFeeRetained,
        platformFeeTransferCode: platformFeeTransfer?.transfer_code || "",
        payoutAccountName: bank.accountName,
        payoutBankCode: bankCode,
        payoutAccountLast4: accountNumber.slice(-4)
      }, { merge: true })
    ]);

    logger.info("[payout] Escrow payout released", { orderId, uid, feeNgn: split.platformFeeNgn });
    return {
      ok: true,
      orderId,
      feePercent: split.platformFeePercent,
      feeNgn: split.platformFeeNgn,
      sellerPayoutNgn: split.sellerNetNgn,
      transferCode: sellerTransfer?.transfer_code || ""
    };
  } catch (error) {
    const reason = error instanceof PaymentError ? error.code : "payout_error";
    await orderRef.set({
      payoutStatus: "failed",
      payoutFailureReason: reason,
      payoutFailureMessage: String(error.message || "").slice(0, 300),
      payoutCheckedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    logger.error("[payout] Escrow payout failed", { orderId, reason, message: error.message });
    throw new HttpsError("internal", "Paystack could not complete the transfer. The admin has been alerted.");
  }
});

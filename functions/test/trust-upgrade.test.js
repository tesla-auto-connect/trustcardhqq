const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  RELEASED_ORDER_STATUSES,
  shouldProcessPayout,
  buildPayoutPlan,
  computeEscrowSplit
} = require("../lib/escrow");

const repoRoot = path.join(__dirname, "..", "..");
const readRepoFile = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("hero copy targets buyers who are avoiding scams", () => {
  const index = readRepoFile("index.html");
  assert.match(index, /Verify Any Vendor Before You Transfer Money/);
  assert.match(index, /Don't send funds to strangers/);
  assert.match(index, /Find a Verified Vendor/);

  const app = readRepoFile("app.js");
  assert.match(app, /BUYER_TRUST_COPY/);
  assert.match(app, /Verify Any Vendor Before You Transfer Money/);
});

test("escrow checkout collects buyer name and delivery details with a 3-step explainer", () => {
  const index = readRepoFile("index.html");
  assert.match(index, /id="escrow-buyer-name"/);
  assert.match(index, /id="escrow-delivery-details"/);
  assert.match(index, /Buyer locks funds/);
  assert.match(index, /Vendor delivers/);
  assert.match(index, /Funds released/);
  assert.match(index, /id="escrow-track-modal"/);

  const owner = readRepoFile("owner.js");
  assert.match(owner, /amountKobo: totalPaid \* 100/);
  assert.match(owner, /PAYSTACK_PUBLIC_KEY/);
  assert.doesNotMatch(owner, /sk_live_/);
});

test("escrow ledger writes the canonical statuses and tracking fields", () => {
  const owner = readRepoFile("owner.js");
  for (const status of ["HELD_IN_ESCROW", "DELIVERY_CONFIRMED", "RELEASED"]) {
    assert.match(owner, new RegExp(status), `owner.js must know ${status}`);
  }
  for (const field of [
    "paystackReference", "vendorId", "buyerEmail", "buyerName", "itemAmount",
    "escrowFee", "totalPaid", "createdAt", "deliveryDetails", "trackingId"
  ]) {
    assert.match(owner, new RegExp(`\\b${field}\\b`), `owner.js must write ${field}`);
  }
  const escrowWrite = owner.slice(
    owner.indexOf('doc(collection(db, "escrow_orders"))'),
    owner.indexOf("rememberPendingEscrow({ orderId: orderRef.id")
  );
  for (const field of ["vendorId", "buyerEmail", "itemAmount", "escrowFee", "totalPaid", "deliveryDetails", "trackingId"]) {
    assert.match(escrowWrite, new RegExp(`\\b${field}\\b`), `the escrow order write must include ${field}`);
  }

  const rules = readRepoFile("firestore.rules");
  assert.match(rules, /status == "HELD_IN_ESCROW"/);
  assert.match(rules, /status == "DELIVERY_CONFIRMED"/);
  assert.match(rules, /status == "RELEASED"/);
  assert.match(rules, /function escrowBuyerDeliveryConfirm\(\)/);
  assert.match(rules, /function escrowAdminRelease\(\)/);
  assert.match(rules, /request\.resource\.data\.trackingId == orderId/);
});

test("public trust ledger surfaces status, verified-since, escrow count and badge countdown", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /function businessTrustLedger/);
  assert.match(owner, /Verified since/);
  assert.match(owner, /completed_escrow_count/);
  assert.match(owner, /Badge expires in/);
  assert.match(owner, /Active Verified/);
  assert.match(owner, /Unverified · Proceed with Caution/);
  assert.match(owner, /Suspended \/ Flagged · Do Not Pay/);
  assert.match(owner, /Suspended\/Flagged|Escrow disabled · vendor suspended/);

  const app = readRepoFile("app.js");
  assert.match(app, /function appTrustLedger/);
  assert.match(app, /function appTrustStrip/);
  assert.match(app, /function escrowTotals/);
});

test("share kit exposes a WhatsApp bio/invoice link and an in-browser trust card", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /copyWhatsAppTrustPitch/);
  assert.match(owner, /buildWhatsAppTrustPitch/);
  assert.match(owner, /function paintTrustCard/);
  assert.match(owner, /createElement\("canvas"\)/);
  assert.match(owner, /https:\/\/swiftfindhq\.com\.ng\/business\//);
  assert.match(owner, /Verified on SwiftFind HQ/);

  const index = readRepoFile("index.html");
  assert.match(index, /Copy WhatsApp Bio \/ Invoice Link/);
  assert.match(index, /Verified on SwiftFind HQ/);
});

test("self-serve vendor flow keeps admin authority in the rules", () => {
  const rules = readRepoFile("firestore.rules");
  assert.match(rules, /function ownerSelfServeBadgeRenewal\(\)/);
  assert.match(rules, /documents\/paystack_subscriptions\/\$\(request\.resource\.data\.topVerifiedPaymentReference\)/);
  assert.match(rules, /"websiteUrl", "instagramUrl", "facebookUrl"/);
  assert.match(rules, /request\.auth\.token\.email == "swiftfindhq@gmail\.com"/);
  assert.match(rules, /allow update: if isAdmin\(\) \|\|/);

  const owner = readRepoFile("owner.js");
  assert.match(owner, /async function activateSelfServeBadge/);
  assert.match(owner, /biz-website-url/);
});

test("server payout path understands the delivery-confirmed status", () => {
  assert.deepEqual([...RELEASED_ORDER_STATUSES], ["DELIVERY_CONFIRMED", "ready_for_payout"]);
  assert.equal(shouldProcessPayout({ status: "HELD_IN_ESCROW" }, { status: "DELIVERY_CONFIRMED" }), true);
  assert.equal(shouldProcessPayout({ status: "DELIVERY_CONFIRMED" }, { status: "DELIVERY_CONFIRMED" }), false);
  assert.equal(shouldProcessPayout({ status: "HELD_IN_ESCROW" }, { status: "RELEASED" }), false);

  const plan = buildPayoutPlan({
    order: { orderId: "ORDER12345", status: "DELIVERY_CONFIRMED", itemPriceNgn: 100000 },
    sellerKyc: {
      kyc_status: "verified",
      payout_bank_code: "058",
      payout_account_number: "0123456789",
      payout_account_name: "Chinedu Okafor"
    }
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.split.platformFeeNgn, 3000);
  assert.equal(plan.split.sellerNetNgn, computeEscrowSplit(100000).sellerNetNgn);
});

test("claim flow is free ownership first and billing second", () => {
  const index = readRepoFile("index.html");
  const owner = readRepoFile("owner.js");
  const app = readRepoFile("app.js");

  // Step 1: claiming and customising is free and comes before any checkout UI.
  assert.match(index, /Claim &amp; Verify — free to start/);
  assert.match(index, /1 · Claim &amp; customize · ₦0/);
  assert.match(index, /id="claim-verify-panel"/);
  assert.match(index, /Save Profile Free &amp; Preview Trust Card \(₦0\)/);
  assert.match(index, /onclick="saveFreeClaimAndPreview\(\)"/);
  assert.match(index, /Saving and publishing is free/);

  // Step 2: the completed Trust Card preview is stamped pending, not hidden behind pay.
  assert.match(index, /id="claim-trust-preview"/);
  assert.match(index, /id="claim-trust-preview-canvas"/);
  assert.match(index, /width="1080" height="1920"/);
  assert.match(index, /Pending Verification ⚠️/);
  assert.match(index, /id="claim-preview-whatsapp"/);
  assert.match(index, /id="claim-preview-instagram"/);
  assert.match(index, /id="claim-preview-link"/);

  // Step 3: billing sits directly under the preview canvas and links to Paystack.
  const canvasAt = index.indexOf('id="claim-trust-preview-canvas"');
  const billingAt = index.indexOf('id="claim-activate-billing"');
  assert.ok(canvasAt > -1 && billingAt > canvasAt, "billing must render after the trust card preview");
  assert.match(index, /Activate Verified Badge \(₦5,000\)/);
  assert.match(index, /onclick="activateVerifiedBadgeFromPreview\(\)"/);

  // The free save path must not touch Paystack at all.
  const freeSave = owner.slice(
    owner.indexOf("window.saveFreeClaimAndPreview = async () => {"),
    owner.indexOf("window.activateVerifiedBadgeFromPreview = async () => {")
  );
  assert.ok(freeSave.length > 0, "saveFreeClaimAndPreview must exist");
  assert.doesNotMatch(freeSave, /openPaystackCheckout|startTopVerifiedCheckout|TOP_VERIFIED_AMOUNT_KOBO/);
  assert.match(freeSave, /saveOwnerBusinessProfile\(\)/);
  assert.match(freeSave, /updateClaimTrustPreview\(\)/);

  // The preview paints the pending stamp and the vendor's handles.
  assert.match(owner, /function drawPendingVerificationStamp/);
  assert.match(owner, /function paintTrustCard\(business, profileUrl, options = \{\}\)/);
  assert.match(owner, /options\.pending === true/);
  assert.match(owner, /function trustCardHandleLine/);
  assert.match(owner, /Instagram \$\{instagram\}/);
  assert.match(owner, /WhatsApp \+\$\{whatsapp\}/);

  // Activation collects payment only after the profile exists.
  const activate = owner.slice(
    owner.indexOf("window.activateVerifiedBadgeFromPreview = async () => {"),
    owner.indexOf("window.renderAdminClaimRequests")
  );
  assert.match(activate, /if \(!dashboardListingId\)/);
  assert.match(activate, /startTopVerifiedCheckout\(\)/);

  assert.match(app, /CLAIM_FLOW_COPY/);
  assert.match(app, /Claim & Verify — free to start/);
  assert.match(app, /Save Profile Free & Preview Trust Card/);
  assert.match(app, /Activate Verified Badge/);
});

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

function balancedBlock(source, startIndex) {
  let depth = 0;
  for (let i = startIndex; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  throw new Error("unbalanced block");
}

function extractWindowHandler(source, name) {
  const marker = `window.${name} = `;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`could not extract window.${name} from owner.js`);
  const bodyStart = source.indexOf("{", start);
  return `${source.slice(start, bodyStart + balancedBlock(source, bodyStart).length)};`;
}

function objectKeys(block) {
  return [...block.matchAll(/^\s{2,}([A-Za-z_][A-Za-z0-9_]*):/gm)].map(m => m[1]);
}

function allowedKeysFor(rules, functionName) {
  const start = rules.indexOf(`function ${functionName}()`);
  assert.ok(start > -1, `${functionName} must exist in firestore.rules`);
  const body = rules.slice(start, start + 4000);
  const listMatch = body.match(/affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(listMatch, `${functionName} must constrain affected keys`);
  return [...listMatch[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
}

test("paid badge activation writes exactly what firestore.rules allows, automatically", () => {
  const owner = readRepoFile("owner.js");
  const rules = readRepoFile("firestore.rules");

  const activationStart = owner.indexOf("await updateDoc(businessRef, {", owner.indexOf("async function activateSelfServeBadge"));
  const activationBlock = balancedBlock(owner, activationStart + "await updateDoc(businessRef, ".length);
  const written = objectKeys(activationBlock);
  const allowed = allowedKeysFor(rules, "ownerSelfServeBadgeRenewal");
  const unexpected = written.filter(key => !allowed.includes(key));
  assert.deepEqual(unexpected, [], "activation must not write rule-protected fields");
  for (const required of ["isTopVerified", "verified", "verifiedUntil", "topVerifiedPaymentReference", "topVerifiedPaymentStatus"]) {
    assert.ok(written.includes(required), `activation must write ${required}`);
  }

  // firestore.rules caps a self-serve badge at 31 days from the request time.
  assert.match(rules, /request\.resource\.data\.verifiedUntil <= request\.time \+ duration\.value\(31, 'd'\)/);
  const activation = owner.slice(owner.indexOf("async function activateSelfServeBadge"), owner.indexOf("async function saveTopVerifiedSubscription"));
  assert.match(activation, /Math\.min\(/, "badge expiry must be clamped inside the rule window");
  assert.match(activation, /now \+ TOP_VERIFIED_DAYS_MS/, "badge expiry must be capped at 30 days from now");
  assert.match(activation, /badgeExpiresAt/, "the paid subscription window must bound the badge");
  assert.match(activation, /expiresAtMs <= now/, "a spent payment reference must not activate a lapsed badge");

  // Activation is automatic: no admin queue in the subscription record.
  assert.match(owner, /activationStatus: "auto_activated"/);
  assert.doesNotMatch(owner, /activationStatus: "pending_admin_review"/);
  assert.match(rules, /activationStatus in \["auto_activated", "pending_admin_review"\]/);

  // One-off ₦5,000 charge per 30-day badge: a recurring Paystack plan would keep
  // charging with no webhook on Spark to extend the badge.
  const checkout = owner.slice(owner.indexOf("window.startTopVerifiedCheckout = async () => {"), owner.indexOf("function servicePayLabel"));
  assert.doesNotMatch(checkout, /^\s{6}plan: /m, "badges must not start a recurring Paystack plan");
  assert.match(checkout, /amountKobo: TOP_VERIFIED_AMOUNT_KOBO/);
  assert.match(checkout, /purpose: "top_verified_30_day_badge"/);

  // A live badge blocks a second payment instead of failing after the charge.
  assert.match(checkout, /isTopVerifiedActive\(business\)/);
  assert.match(checkout, /Badge Already Active/);

  // Activation and eligibility read the same business document.
  assert.match(owner, /const snapshot = await getDoc\(await resolveOwnerBusinessRef\(\)\);/);

  // Lapsed badges downgrade themselves: the client clears the stale flag and the
  // rules permit that key on an expired badge.
  const downgradeBlock = balancedBlock(owner, owner.indexOf("function downgradedBadgeFields") + "function downgradedBadgeFields(business, expiryMillis) ".length);
  const downgradeKeys = objectKeys(downgradeBlock);
  const downgradeAllowed = allowedKeysFor(rules, "ownerBadgeExpiryDowngrade");
  assert.deepEqual(downgradeKeys.filter(key => !downgradeAllowed.includes(key)), []);
  assert.match(owner, /paystackSubscriptionStatus: "expired"/);
  assert.doesNotMatch(
    owner.slice(owner.indexOf("async function expireOwnTopVerifiedBadge"), owner.indexOf("function scheduleTopVerifiedExpiryRefresh")),
    /paystackSubscriptionStatus === "active"\) return/
  );

  // Billing block reflects the paid badge without another click.
  assert.match(owner, /function renderClaimBillingState/);
  assert.match(owner, /Badge active until \$\{badgeExpiryLabel\(business\)\}/);
  assert.match(readRepoFile("index.html"), /id="claim-activate-btn"/);
});

// ---------------------------------------------------------------------------
// Verification paths (CAC vs informal) and the free admin bypass
// ---------------------------------------------------------------------------

const vm = require("node:vm");

function extractDeclaration(source, name) {
  const declarations = [
    new RegExp(`^function ${name}\\(`, "m"),
    new RegExp(`^async function ${name}\\(`, "m"),
    new RegExp(`^const ${name} =`, "m"),
    new RegExp(`^let ${name} =`, "m")
  ];
  for (const declaration of declarations) {
    const match = declaration.exec(source);
    if (!match) continue;
    const start = match.index;
    if (match[0].startsWith("function") || match[0].startsWith("async")) {
      // The first "{" after the keyword can belong to a default parameter
      // (`business = {}`), so scan for the brace at paren depth zero.
      let depth = 0;
      let bodyStart = -1;
      for (let index = source.indexOf("(", start); index < source.length; index += 1) {
        const char = source[index];
        if (char === "(") depth += 1;
        else if (char === ")") depth -= 1;
        else if (char === "{" && depth === 0) { bodyStart = index; break; }
      }
      if (bodyStart < 0) throw new Error(`could not find the body of ${name}`);
      return source.slice(start, bodyStart + balancedBlock(source, bodyStart).length);
    }
    const end = source.indexOf(";\n", start);
    return source.slice(start, end + 1);
  }
  throw new Error(`could not extract ${name} from owner.js`);
}

// Runs the real owner.js helpers instead of a copy of their logic.
function loadVerificationHelpers() {
  const owner = readRepoFile("owner.js");
  const names = [
    "VERIFICATION_TYPES", "isValidCacNumber", "normalizeCacNumber",
    "isValidHttpsUrl", "hasLiveShopProof", "businessCityLabel",
    "listingCountry", "listingCountryCode", "sanitizeAfricanPhone", "isValidAfricanMobile",
    "listingPhone", "listingWhatsApp", "listingHasContactChannels", "listingWhatsAppUrl",
    "businessRating", "businessReviewCount", "starRatingMarkup",
    "verificationTypeOf", "verificationTypeOptionLabel", "verificationTypeBadgeLabel",
    "hasValidWhatsApp", "hasPhysicalAddress", "hasActiveSocialHandle",
    "verificationRequirements", "missingVerificationRequirements", "isBadgeVerificationEligible",
    "directorySlug", "businessVerificationUrl"
  ];
  const sandbox = { URL, URLSearchParams, console, ...require("../../scripts/africa_phone.mjs"), ...require("../../scripts/africa_geo.mjs") };
  vm.createContext(sandbox);
  vm.runInContext(names.map(name => extractDeclaration(owner, name)).join("\n\n"), sandbox);
  return sandbox;
}

const proofShop = {
  name: "Chinedu Auto Parts",
  hub: "Nnewi",
  address: "Shop 14, Nkwo Nnewi Market",
  whatsapp: "2348031234567",
  photo: "data:image/png;base64,AAAA",
  instagramUrl: "https://instagram.com/chineduautoparts"
};

test("Option A (with CAC) requires a CAC number, Option B (informal) does not", () => {
  const helpers = loadVerificationHelpers();

  const cacShop = { ...proofShop, cac: "BN 3490123", verification_type: "cac" };
  const informalShop = { ...proofShop, verification_type: "informal" };

  const cacRequirements = helpers.verificationRequirements(cacShop, "cac").map(item => item.label);
  const informalRequirements = helpers.verificationRequirements(informalShop, "informal").map(item => item.label);

  assert.ok(cacRequirements.includes("CAC RC / BN / IT number"));
  assert.ok(!cacRequirements.some(label => /address|handle/i.test(label)));
  assert.ok(!informalRequirements.includes("CAC RC / BN / IT number"));
  assert.ok(informalRequirements.includes("Physical shop address or landmark"));
  assert.ok(informalRequirements.includes("Active Instagram, Facebook or website handle"));
  assert.ok(informalRequirements.includes("Valid African WhatsApp mobile number"));
  assert.ok(informalRequirements.includes("Live shop photo or shop-front video"));

  assert.equal(helpers.isBadgeVerificationEligible(cacShop, "cac"), true);
  assert.equal(helpers.isBadgeVerificationEligible({ ...cacShop, cac: "" }, "cac"), false);
  assert.equal(helpers.isBadgeVerificationEligible(informalShop, "informal"), true, "no CAC must not block Option B");
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, instagramUrl: "", facebookUrl: "", websiteUrl: "" }, "informal"),
    false,
    "Option B needs an active social handle"
  );
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, address: "Nnewi" }, "informal"),
    false,
    "Option B needs a real address or landmark"
  );
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, whatsapp: "08031234567" }, "informal"),
    true,
    "a local number is expanded to +234 using the shop's city"
  );
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, whatsapp: "0123456" }, "informal"),
    false,
    "a short code is never accepted as a WhatsApp number"
  );
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, whatsapp: "+14155550100" }, "informal"),
    false,
    "numbers outside Africa are rejected"
  );
  assert.equal(
    helpers.isBadgeVerificationEligible({ ...informalShop, photo: "", shopVideoUrl: "" }, "informal"),
    false,
    "both paths need live shop proof"
  );

  assert.equal(helpers.verificationTypeOf(informalShop), "informal");
  assert.equal(helpers.verificationTypeOf(cacShop), "cac");
  assert.equal(helpers.verificationTypeBadgeLabel(informalShop), "Shop Verified");
  assert.equal(helpers.verificationTypeBadgeLabel(cacShop), "CAC Verified");
  assert.equal(helpers.verificationTypeOptionLabel("cac"), "Option A · CAC Verified");
  assert.equal(helpers.verificationTypeOptionLabel("informal"), "Option B · Shop Verified");
});

test("CAC numbers accept RC, BN and IT and normalise to one canonical form", () => {
  const helpers = loadVerificationHelpers();
  for (const value of ["RC 1234567", "BN 3490123", "IT 90210", "rc-1234567", "bn 123456789012"]) {
    assert.equal(helpers.isValidCacNumber(value), true, `${value} must be accepted`);
  }
  for (const value of ["", "RC", "1234567", "XYZ 1234567", "RC 12"]) {
    assert.equal(helpers.isValidCacNumber(value), false, `${value} must be rejected`);
  }
  assert.equal(helpers.normalizeCacNumber("rc-1234567"), "RC 1234567");
  assert.equal(helpers.normalizeCacNumber("BN  3490123"), "BN 3490123");
  assert.equal(helpers.normalizeCacNumber("not a cac"), "");
});

test("admins verify any shop for free without touching Paystack", () => {
  const owner = readRepoFile("owner.js");
  const rules = readRepoFile("firestore.rules");

  const grantStart = owner.indexOf("async function adminGrantVerifiedBadge");
  assert.ok(grantStart > -1, "adminGrantVerifiedBadge must exist");
  const grant = owner.slice(grantStart, owner.indexOf("async function saveTopVerifiedSubscription"));

  assert.match(grant, /if \(!isAuthorizedAdmin\(currentUser\)\) throw new Error\("Admin access only\."\)/);
  assert.match(grant, /topVerifiedPaymentStatus: "admin_grant"/);
  assert.match(grant, /TOP_VERIFIED_DAYS_MS/, "the free badge still runs for 30 days");
  assert.match(grant, /verification_type: type/);
  assert.match(grant, /cacVerified: type === VERIFICATION_TYPES\.CAC/);
  assert.doesNotMatch(grant, /saveTopVerifiedSubscription/);
  assert.doesNotMatch(grant, /openPaystackCheckout/);
  assert.doesNotMatch(grant, /paystack_subscriptions/);

  // The admin path is taken before any Paystack call is reached.
  const checkoutStart = owner.indexOf("window.startTopVerifiedCheckout = async () => {");
  const checkout = owner.slice(checkoutStart, owner.indexOf("function servicePayLabel"));
  assert.ok(
    checkout.indexOf("isAuthorizedAdmin(currentUser)") < checkout.indexOf("openPaystackCheckout("),
    "the admin branch must return before Paystack opens"
  );
  assert.match(checkout, /adminGrantVerifiedBadge/);

  const previewStart = owner.indexOf("window.activateVerifiedBadgeFromPreview");
  const preview = owner.slice(previewStart, owner.indexOf("window.deleteMyBusiness"));
  assert.ok(
    preview.indexOf("adminGrantVerifiedBadge") < preview.indexOf("window.openVerifyModal()"),
    "the preview button must verify admins before the payment modal"
  );

  // The admin control center uses the same free grant for any business.
  const adminHandler = owner.slice(owner.indexOf('const badgeButton = event.target.closest("[data-admin-badge-action]")'));
  const adminSlice = adminHandler.slice(0, adminHandler.indexOf("adminControlCenterListenersAttached = true"));
  assert.match(adminSlice, /await adminGrantVerifiedBadge\(businessId\)/);
  assert.match(adminSlice, /Verified Free \(Admin · ₦0\)/);

  // firestore.rules carries the admin grant without a payment record.
  assert.match(rules, /function adminFreeBadgeActivation\(\)/);
  assert.match(rules, /allow update: if isAdmin\(\) \|\|\s*\n\s*adminFreeBadgeActivation\(\)/);
  const adminRule = rules.slice(
    rules.indexOf("function adminFreeBadgeActivation()"),
    rules.indexOf("function referralCounterAdjustment()")
  );
  assert.doesNotMatch(adminRule, /paystack_subscriptions/, "a free admin grant never needs a subscription document");
  const allowed = allowedKeysFor(rules, "adminFreeBadgeActivation");
  const written = objectKeys(balancedBlock(grant, grant.indexOf("await updateDoc(businessRef, ") + "await updateDoc(businessRef, ".length));
  assert.deepEqual(written.filter(key => !allowed.includes(key)), [], "admin grant must stay inside the badge fields");
  assert.ok(written.includes("topVerifiedGrantedBy"), "the admin grant must be attributed");
});

test("verification path, identity lock and proof make it into firestore.rules", () => {
  const owner = readRepoFile("owner.js");
  const rules = readRepoFile("firestore.rules");
  const index = readRepoFile("index.html");

  // Selector in the claim/verify UI.
  assert.match(index, /name="verification-type" value="cac"/);
  assert.match(index, /name="verification-type" value="informal"/);
  assert.match(index, /id="biz-cac-block"/);
  assert.match(index, /id="badge-lock-note"/);
  assert.match(index, /id="claim-verify-requirements"/);
  assert.match(index, /id="claim-preview-verification"/);
  assert.match(index, /Option A · Registered business \(with CAC\)/);
  assert.match(index, /Option B · Informal \/ unregistered business \(no CAC\)/);
  assert.match(owner, /window\.handleVerificationTypeChange =/);

  // Path-aware proof is enforced by the rules, not only by the browser.
  assert.match(rules, /function badgeVerificationProof\(\)/);
  assert.match(rules, /badgeVerificationProof\(\) &&\s*\n\s*request\.resource\.data\.topVerifiedPaymentReference is string/);
  // The badge proof accepts any African mobile, not only +234 numbers.
  assert.match(rules, /validAfricanMobile\(request\.resource\.data\.get\('whatsapp', ''\)\)/);
  assert.ok(rules.includes("^(RC|BN|IT) ?-? ?[0-9]{4,12}$"), "the rules must accept RC, BN and IT numbers");
  assert.match(rules, /verification_type', ''\) in \["cac", "informal"\]/);
  assert.match(rules, /cacVerified', true\) == false/, "Option B must not claim a CAC verification");

  // Activation payload stays inside the renewal allow-list that now also permits
  // the verification type fields.
  const activation = owner.slice(
    owner.indexOf("async function activateSelfServeBadge"),
    owner.indexOf("async function adminGrantVerifiedBadge")
  );
  assert.match(activation, /verification_type: verificationTypeOf\(business\)/);
  assert.match(activation, /cacVerified: verificationTypeOf\(business\) === VERIFICATION_TYPES\.CAC/);
  const renewalAllowed = allowedKeysFor(rules, "ownerSelfServeBadgeRenewal");
  assert.ok(renewalAllowed.includes("verification_type"));
  assert.ok(renewalAllowed.includes("cacVerified"));

  // Identity lock: UI readonly for owners, hard block in the rules.
  assert.match(rules, /function badgeIdentityLock\(\)/);
  assert.match(rules, /affectedKeys\(\)\.hasAny\(\["name", "cac"\]\)/);
  assert.match(rules, /!badgeIdentityLock\(\)/);
  assert.match(owner, /function applyBadgeFieldLocks\(business\)/);
  assert.match(owner, /input\.readOnly = locked/);
  assert.match(owner, /isTopVerifiedActive\(business\) && !isAuthorizedAdmin\(currentUser\)/);

  // Buyers see which proof backs the badge on the public cards too.
  const appJs = readRepoFile("app.js");
  assert.match(appJs, /function topVerifiedBadgeLabel\(item\)/);
  assert.match(appJs, /return "CAC Verified"|\? "CAC Verified" : "Shop Verified"/);
  assert.match(appJs, /<span class="badge-top">\$\{topVerifiedBadgeLabel\(item\)\}<\/span>/);

  // The verification type is a first-class profile field.
  assert.match(rules, /"ownerEmail", "createdAt", "updatedAt", "slug", "verification_type"/);
  assert.match(rules, /"verification_type", "cacVerified"/);
  assert.match(owner, /verification_type: readSelectedVerificationType\(\)/);
});

test("the trust card share link never repeats the business id as its own referral", () => {
  const helpers = loadVerificationHelpers();
  const buildUrl = helpers.businessVerificationUrl;

  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts & Electricals", id: "osm-way-1" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts-electricals?id=osm-way-1"
  );
  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts", id: "abc123", referredBy: "abc123" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts?id=abc123",
    "a shop must never be its own referrer"
  );
  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts", id: "abc123", referredBy: "vendor9" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts?id=abc123&ref=vendor9",
    "a real referrer is still credited"
  );
  assert.equal(
    buildUrl({ name: "Mandi", id: "abc123" }, "abc123", "vendor9"),
    "https://swiftfindhq.com.ng/business/mandi?id=abc123&ref=vendor9",
    "an explicit referral argument wins over the stored code"
  );
  assert.equal(buildUrl({ name: "Mandi" }), "https://swiftfindhq.com.ng/business/mandi");
  assert.ok(!buildUrl({ name: "Mandi", id: "abc123" }).includes("ref="), "no stray ref parameter");
});

test("the pending verification stamp clears the status and verified-since rows", () => {
  const owner = readRepoFile("owner.js");
  const names = [ // declaration order: the centre is derived from the other three
    "TRUST_CARD_PILL_BOTTOM_Y", "TRUST_CARD_PENDING_STAMP_HEIGHT",
    "TRUST_CARD_PENDING_LEDGER_START_Y", "TRUST_CARD_PENDING_STAMP_CENTER_Y"
  ];
  const sandbox = {};
  vm.createContext(sandbox);
  // `const` bindings stay in the script's lexical scope, so publish them explicitly.
  vm.runInContext(
    `${names.map(name => extractDeclaration(owner, name)).join("\n")}\nglobalThis.__constants = { ${names.join(", ")} };`,
    sandbox
  );
  const constants = sandbox.__constants;
  for (const name of names) {
    assert.ok(Number.isFinite(constants[name]), `${name} must resolve to a number, got ${constants[name]}`);
  }

  // Measure the tilted banner from the drawing code rather than trusting the constant.
  const stampBody = owner.slice(owner.indexOf("function drawPendingVerificationStamp"), owner.indexOf("function paintTrustCard"));
  const box = /roundedRectPath\(context, -([\d.]+), -([\d.]+), ([\d.]+), ([\d.]+), [\d.]+\)/.exec(stampBody);
  const tilt = /context\.rotate\((-?[\d.]+)\)/.exec(stampBody);
  assert.ok(box && tilt, "the stamp must be a tilted rounded rectangle");
  const halfWidth = Number(box[1]);
  const halfHeight = Number(box[2]);
  assert.equal(Number(box[3]), halfWidth * 2);
  assert.equal(Number(box[4]), halfHeight * 2);
  const angle = Math.abs(Number(tilt[1]));
  const footprint = Math.ceil(2 * (halfWidth * Math.sin(angle) + halfHeight * Math.cos(angle)));
  assert.equal(constants.TRUST_CARD_PENDING_STAMP_HEIGHT, footprint, "the documented stamp footprint must match the drawing");

  const stampTop = constants.TRUST_CARD_PENDING_STAMP_CENTER_Y - footprint / 2;
  const stampBottom = constants.TRUST_CARD_PENDING_STAMP_CENTER_Y + footprint / 2;
  const firstRowTop = constants.TRUST_CARD_PENDING_LEDGER_START_Y - 30; // 27px Arial ascent
  assert.ok(stampTop > constants.TRUST_CARD_PILL_BOTTOM_Y, "the stamp must not touch the status pill");
  assert.ok(stampBottom < firstRowTop, "the stamp must not touch the Status / Verified since rows");

  assert.match(owner, /if \(pending\) drawPendingVerificationStamp\(context, TRUST_CARD_PENDING_STAMP_CENTER_Y\)/);
  assert.match(owner, /const ledgerStart = pending \? TRUST_CARD_PENDING_LEDGER_START_Y : TRUST_CARD_LEDGER_START_Y;/);

  // The old 960x124 banner tilted 0.16 rad needed ~276px, more than the 149px gap.
  const oldFootprint = Math.ceil(2 * (480 * Math.sin(0.16) + 62 * Math.cos(0.16)));
  assert.ok(oldFootprint > firstRowTop - constants.TRUST_CARD_PILL_BOTTOM_Y, "the old banner could not fit, which is why it overlapped");
});

// The directory cache stores listings as JSON, so Timestamps arrive as
// { seconds, nanoseconds }. A badge must still read as active from that shape.
test("cached listings keep their badge active after a JSON round-trip", () => {
  const owner = readRepoFile("owner.js");
  const sandbox = { console };
  vm.createContext(sandbox);
  vm.runInContext(
    ["ledgerMillis", "isTopVerifiedActive"].map(name => extractDeclaration(owner, name)).join("\n\n"),
    sandbox
  );
  const now = Date.now();
  const futureSeconds = Math.floor((now + 5 * 86400000) / 1000);

  assert.equal(sandbox.ledgerMillis({ seconds: futureSeconds, nanoseconds: 0 }), futureSeconds * 1000);
  assert.equal(sandbox.ledgerMillis({ seconds: futureSeconds, nanoseconds: 500000000 }), futureSeconds * 1000 + 500);
  assert.equal(sandbox.ledgerMillis({ toMillis: () => 1234 }), 1234);
  assert.equal(sandbox.ledgerMillis("not-a-date"), NaN);

  const cached = { isTopVerified: true, verifiedUntil: { seconds: futureSeconds, nanoseconds: 0 } };
  assert.equal(sandbox.isTopVerifiedActive(cached, now), true, "a cached Timestamp object must still be an active badge");
  assert.equal(sandbox.isTopVerifiedActive({ top_verified: true, badge_expires_at: { seconds: futureSeconds } }, now), true);
  assert.equal(sandbox.isTopVerifiedActive({ isTopVerified: true, verifiedUntil: { seconds: 1000 } }, now), false);
  assert.equal(sandbox.isTopVerifiedActive({ verified: true }, now), false, "the badge still needs a live expiry");

  const app = readRepoFile("app.js");
  assert.match(app, /value\.seconds \?\? value\._seconds/, "app.js must read cached Timestamps too");
  assert.match(app, /item\.isTopVerified !== true && item\.top_verified !== true/);
});

test("badge activation writes every field the public cards read", () => {
  const owner = readRepoFile("owner.js");
  const required = [
    "isTopVerified", "top_verified", "verified", "verifiedBadge", "tier1Verified",
    "verifiedSince", "verifiedAt", "verifiedUntil", "verifiedExpiresAt",
    "badgeExpiresAt", "badge_expires_at", "verification_level", "verificationLevel",
    "verification_type", "cacVerified", "trust_status"
  ];
  const adminGrant = owner.slice(owner.indexOf("async function adminGrantVerifiedBadge"), owner.indexOf("async function saveTopVerifiedSubscription"));
  const selfServe = owner.slice(owner.indexOf("async function activateSelfServeBadge"), owner.indexOf("// Admins verify a shop for ₦0 from the dashboard"));
  for (const [label, body] of [["adminGrantVerifiedBadge", adminGrant], ["activateSelfServeBadge", selfServe]]) {
    for (const field of required) {
      assert.match(body, new RegExp(`\\b${field}:`), `${label} must write ${field}`);
    }
    assert.match(body, /await reloadDirectoryListing\(businessRef\);/, `${label} must refresh the public listing`);
    assert.match(body, /trust_status: "verified"/, `${label} must publish the verified marker`);
  }

  // Revoking and expiring clear the marker so the card cannot stay verified.
  assert.match(owner, /trust_status: "unverified"/);
  const downgrade = owner.slice(owner.indexOf("function downgradedBadgeFields"), owner.indexOf("async function expireOwnTopVerifiedBadge"));
  assert.match(downgrade, /trust_status: "unverified"/);
});

test("a badge write refreshes the rendered listing instead of waiting for a reload", () => {
  const owner = readRepoFile("owner.js");
  const sync = owner.slice(owner.indexOf("function syncDirectoryListing"), owner.indexOf("async function reloadDirectoryListing"));
  assert.match(sync, /firebaseBusinesses = merge\(firebaseBusinesses\)/);
  assert.match(sync, /additionalBusinesses = merge\(additionalBusinesses\)/);
  assert.match(sync, /sharedBusiness = \{ \.\.\.sharedBusiness, \.\.\.data, id: businessId \}/);
  assert.match(sync, /if \(!touched\) return false;/, "an unloaded listing must not wipe the cache");
  assert.match(sync, /window\.saveSwiftFindCache\?\.\(firebaseBusinesses\)/);
  assert.match(sync, /window\.renderLiveDirectory\(\)/);

  const reload = owner.slice(owner.indexOf("async function reloadDirectoryListing"), owner.indexOf("window.renderLiveDirectory = () => {"));
  assert.match(reload, /await getDoc\(businessRef\)/, "the refresh must read what Firestore actually stored");
  assert.match(reload, /syncDirectoryListing\(businessRef\.id, \{ id: businessRef\.id, \.\.\.fresh\.data\(\) \}\)/);

  // The card's gold badge, amber ring and claim button share one verified flag.
  const cardStart = owner.indexOf("grid.innerHTML = filtered.map(b => {");
  const card = owner.slice(cardStart, owner.indexOf('}).join("");', cardStart));
  assert.match(card, /const cardVerified = Boolean\(b\.verified\) \|\| trustState === TRUST_STATES\.ACTIVE_VERIFIED;/);
  assert.match(card, /\$\{cardVerified \? `<span class="gold-badge/);
  assert.match(card, /\$\{!cardVerified && b\.id && \(!b\.ownerUid \|\| b\.ownerUid !== currentUser\?\.uid\)/, "a verified shop must not offer a claim button");
});

test("app.js agrees with the dashboard about verified shops", () => {
  const app = readRepoFile("app.js");
  const state = app.slice(app.indexOf("function appVerifiedLevel"), app.indexOf("function appTrustLedger"));
  for (const marker of ["verification_level", "tier1Verified", "verified === true", "verifiedBadge === true", "trust_status === \"verified\""]) {
    assert.ok(state.includes(marker), `app.js verification state must honour ${marker}`);
  }

  const listings = app.slice(app.indexOf("function renderListings"), app.indexOf("function filterListings"));
  assert.match(
    listings,
    /appTrustState\(item\) === "active_verified" \|\| item\.ownerUid \? "" : appClaimCta\(item, businessId\)/,
    "app.js must not print Claim This Business on a verified or claimed shop"
  );
  assert.match(listings, /appTrustStrip\(item\)/);
});

test("the rules let a badge write publish the trust marker", () => {
  const rules = readRepoFile("firestore.rules");
  const admin = rules.slice(rules.indexOf("function adminFreeBadgeActivation"), rules.indexOf("function referralCounterAdjustment"));
  assert.match(admin, /get\('trust_status', 'verified'\) in \["verified", "unverified"\]/);
  assert.match(admin, /"cacVerified", "trust_status", "topVerifiedPaymentStatus"/);

  const renewal = rules.slice(rules.indexOf("function ownerSelfServeBadgeRenewal"), rules.indexOf("function adminFreeBadgeActivation"));
  assert.match(renewal, /get\('trust_status', 'verified'\) == "verified"/);
  assert.match(renewal, /"verification_type", "cacVerified", "trust_status"/);

  const downgrade = rules.slice(rules.indexOf("function ownerBadgeExpiryDowngrade"), rules.indexOf("allow update", rules.indexOf("function ownerBadgeExpiryDowngrade")));
  assert.match(downgrade, /get\('trust_status', 'unverified'\) == "unverified"/);
  assert.match(downgrade, /"trust_status", "paystackSubscriptionStatus"/);

  // Owners still cannot self-assign the marker through a plain profile edit.
  const profile = rules.slice(rules.indexOf("function ownerProfileUpdate"), rules.indexOf("function ownerBadgeClaim"));
  assert.doesNotMatch(profile.split("hasOnly([")[1] || "", /trust_status/, "profile edits must not set trust_status");
});

// A cached card is only a first paint. Entries that predate the badge fields, or
// that claim a badge from an old cache, must be re-read from Firestore.
test("stale cached listings are re-read from Firestore", () => {
  const owner = readRepoFile("owner.js");
  const names = [
    "ledgerMillis", "DIRECTORY_CACHE_MAX_AGE_MS", "DIRECTORY_REVALIDATE_LIMIT",
    "revalidatedListingIds", "cachedListingNeedsRefresh"
  ];
  const sandbox = { console };
  vm.createContext(sandbox);
  vm.runInContext(names.map(name => extractDeclaration(owner, name)).join("\n\n"), sandbox);
  const now = Date.now();
  const needsRefresh = item => sandbox.cachedListingNeedsRefresh(item, now);

  assert.equal(needsRefresh({ id: "osm-way-1", name: "Sims" }), true, "no trust_status means an old import");
  assert.equal(needsRefresh({ id: "osm-way-2", trust_status: "probation" }), true, "no updatedAt means an unknown age");
  assert.equal(
    needsRefresh({ id: "osm-way-3", trust_status: "probation", updatedAt: 1234 }),
    false,
    "a plain unverified import is stable and must not cost a read"
  );
  assert.equal(
    needsRefresh({ id: "osm-way-4", trust_status: "verified", updatedAt: now, isTopVerified: true, verifiedUntil: now + 86400000 }),
    false,
    "a badge claim from a fresh cache is trusted"
  );
  assert.equal(
    sandbox.cachedListingNeedsRefresh({ id: "osm-way-5", trust_status: "verified", updatedAt: now, isTopVerified: true }, NaN),
    true,
    "a badge claim with no cache timestamp is re-read"
  );
  assert.equal(
    sandbox.cachedListingNeedsRefresh({ id: "osm-way-6", trust_status: "verified", updatedAt: now, isTopVerified: true }, now - 3600000),
    true,
    "a badge claim from a cache older than the max age is re-read"
  );
  // A JSON Timestamp counts as a real updatedAt, and each listing is asked once.
  const cachedDoc = { id: "osm-way-7", trust_status: "verified", updatedAt: { seconds: 1000 }, isTopVerified: true };
  assert.equal(sandbox.cachedListingNeedsRefresh(cachedDoc, now), false, "a JSON updatedAt counts as a real timestamp");
  assert.equal(sandbox.cachedListingNeedsRefresh(cachedDoc, Number.NaN), true);
  vm.runInContext('revalidatedListingIds.add("osm-way-7")', sandbox);
  assert.equal(sandbox.cachedListingNeedsRefresh(cachedDoc, Number.NaN), false, "a listing is revalidated once per session");

  // Wiring: the cache path revalidates, and the patches are batched into one render.
  assert.match(owner, /revalidateCachedListings\(cacheSnapshot\.data, cacheSnapshot\.savedAt\)/);
  const revalidate = owner.slice(owner.indexOf("async function revalidateCachedListings"), owner.indexOf("function syncDirectoryListing"));
  assert.match(revalidate, /slice\(0, DIRECTORY_REVALIDATE_LIMIT\)/, "the refresh is bounded");
  assert.match(revalidate, /syncDirectoryListing\(businessId, \{ id: businessId, \.\.\.snapshot\.data\(\) \}, \{ render: false \}\)/);
  assert.match(revalidate, /if \(changed\) \{\s*window\.saveSwiftFindCache\?\.\(firebaseBusinesses\);\s*window\.renderLiveDirectory\(\);/);
  assert.match(owner, /window\.getSwiftFindCacheSnapshot = function/);
  assert.match(owner, /window\.reloadDirectoryListingById = async \(businessId\) =>/);

  // The cache is read during module init, so its revalidation state must be
  // declared above that call site or the consts are still in their TDZ.
  const seedCall = owner.indexOf("revalidateCachedListings(cacheSnapshot.data");
  assert.ok(seedCall > 0);
  for (const name of ["DIRECTORY_CACHE_MAX_AGE_MS", "DIRECTORY_REVALIDATE_LIMIT", "revalidatedListingIds"]) {
    const declaration = owner.indexOf(`const ${name} =`);
    assert.ok(declaration > 0 && declaration < seedCall, `${name} must be declared before the cache seed runs`);
  }
});

test("the loaded script is cache-busted and JS is served no-cache", () => {
  const index = readRepoFile("index.html");
  assert.match(index, /<script type="module" src="\/owner\.js\?v=\d+"><\/script>/);
  // One preload, on the versioned URL: an unversioned preload downloads the
  // bundle a second time and re-caches the URL the bump was meant to avoid.
  const preloads = index.match(/<link rel="modulepreload" href="([^"]+)"/g) || [];
  assert.equal(preloads.length, 1, "index.html must preload the bundle once");
  assert.match(preloads[0], /\/owner\.js\?v=\d+"/);
  assert.doesNotMatch(index, /app\.js\?v=/, "index.html does not load app.js; owner.js is the live bundle");

  const hosting = JSON.parse(readRepoFile("firebase.json"));
  // The live domain is GitHub Pages, so the query bump is what actually reaches
  // phones; these header rules cover the Firebase host. `**/*.js` does not match
  // root-level files there, so both depths are listed explicitly.
  for (const source of ["*.js", "**/*.js", "*.html", "**/*.html"]) {
    const header = hosting.hosting.headers.find(entry => entry.source === source);
    assert.ok(header, `hosting must set a cache header for ${source}`);
    assert.equal(header.headers[0].key, "Cache-Control");
    assert.equal(header.headers[0].value, "no-cache", "mobile browsers must revalidate instead of serving a stale script");
  }

  const app = readRepoFile("app.js");
  assert.match(app, /function appCachedListingNeedsRefresh\(item, cacheSavedAt\)/);
  assert.match(app, /function revalidateAppListings\(list, cacheSavedAt\)/);
  assert.match(app, /revalidateAppListings\(businesses, Number\.NaN\)/);
});

// "Claim This Business" on an imported OpenStreetMap listing used to throw
// "CLAIM_REQUEST_KEY is not defined" before the claim was even stored, because
// the key was never declared. This runs the real claim path for Sims.
test("claiming an OpenStreetMap listing stores the pending claim", async () => {
  const owner = readRepoFile("owner.js");
  const names = [
    "CLAIM_REQUEST_KEY", "currentClaim", "listingCountry", "listingCountryCode",
    "sanitizeAfricanPhone", "isValidAfricanMobile", "businessCityLabel",
    "readPendingClaim", "clearPendingClaim", "submitClaimRequest"
  ];
  const stored = new Map();
  const toasts = [];
  const added = [];
  const views = [];
  const auth = [];
  let existingDocs = [];
  const sandbox = {
    console,
    window: {
      openAuth: flag => auth.push(flag),
      showView: view => views.push(view),
      setTimeout: () => 0
    },
    document: { getElementById: () => null },
    localStorage: {
      getItem: key => (stored.has(key) ? stored.get(key) : null),
      setItem: (key, value) => stored.set(key, String(value)),
      removeItem: key => stored.delete(key)
    },
    setTimeout: () => 0,
    showToast: (title, message, tone) => toasts.push({ title, message, tone }),
    attachClaimPreviewListeners: () => {},
    updateClaimTrustPreview: () => {},
    currentUser: null,
    db: {},
    collection: (...args) => ({ type: "collection", args }),
    where: (...args) => ({ type: "where", args }),
    limit: count => ({ type: "limit", count }),
    query: (...args) => ({ type: "query", args }),
    getDocs: async () => ({ docs: existingDocs }),
    addDoc: async (ref, payload) => {
      added.push({ ref, payload });
      return { id: "claim-1" };
    },
    serverTimestamp: () => "SERVER_TIMESTAMP",
    ...require("../../scripts/africa_phone.mjs"),
    ...require("../../scripts/africa_geo.mjs")
  };
  vm.createContext(sandbox);
  vm.runInContext([
    ...names.map(name => extractDeclaration(owner, name)),
    extractWindowHandler(owner, "startBusinessClaim")
  ].join("\n\n"), sandbox);

  const businessId = "osm-way-496851833";
  await vm.runInContext(`window.startBusinessClaim("${businessId}", "Sims", "Ikeja", "Phone & Laptop Repairs")`, sandbox);

  assert.deepEqual(toasts, [], "claiming must not raise an error toast");
  assert.deepEqual(auth, [true], "a signed-out visitor is sent to auth, not an error");
  assert.ok(stored.has("swiftfind_pending_claim"), "the claim is stored under a declared key");
  const pending = JSON.parse(stored.get("swiftfind_pending_claim"));
  assert.equal(pending.businessId, businessId);
  assert.equal(pending.name, "Sims");
  assert.deepEqual({ ...sandbox.readPendingClaim() }, pending);

  // Signed in: the visitor lands on the dashboard with the claim still pending.
  sandbox.currentUser = { uid: "buyer-1", email: "buyer@example.com" };
  await vm.runInContext(`window.startBusinessClaim("${businessId}", "Sims", "Ikeja", "Phone & Laptop Repairs")`, sandbox);
  assert.deepEqual(views, ["dashboard"]);

  await sandbox.submitClaimRequest({ businessId, name: "Sims", hub: "Ikeja", claimantPhone: "0705 109 3233" });
  assert.equal(added.length, 1);
  assert.equal(added[0].ref.args[1], "claim_requests");
  assert.equal(added[0].payload.businessId, businessId);
  assert.equal(added[0].payload.businessName, "Sims");
  assert.equal(added[0].payload.claimantUid, "buyer-1");
  assert.equal(added[0].payload.claimantPhone, "2347051093233", "the phone is normalised before it is written");
  assert.equal(added[0].payload.status, "pending");
  assert.equal(added[0].payload.verificationStatus, "client_submitted");
  assert.equal(added[0].payload.requiresAdminReview, true);
  assert.equal(added[0].payload.createdAt, "SERVER_TIMESTAMP");

  existingDocs = [{ data: () => ({ businessId, status: "pending" }) }];
  await assert.rejects(
    sandbox.submitClaimRequest({ businessId, name: "Sims", hub: "Ikeja", claimantPhone: "07051093233" }),
    /already have a pending claim/
  );
  assert.equal(added.length, 1, "a duplicate claim is not written");

  sandbox.clearPendingClaim();
  assert.equal(stored.has("swiftfind_pending_claim"), false);
});

test("every storage key in owner.js is declared before it is used", () => {
  const owner = readRepoFile("owner.js");
  const used = new Set([...owner.matchAll(/\b([A-Z][A-Z0-9_]*_KEY)\b/g)].map(match => match[1]));
  assert.ok(used.has("CLAIM_REQUEST_KEY"));
  for (const key of used) {
    const declaration = new RegExp(`^\\s*const ${key} = "[^"]+";`, "m").exec(owner);
    assert.ok(declaration, `${key} must be declared as a string constant`);
    const declarationEnd = declaration.index + declaration[0].length;
    const firstUse = owner.indexOf(key, declarationEnd);
    assert.ok(firstUse > declarationEnd, `${key} must be declared before the code that reads it`);
  }
  // The claim flow reads currentClaim from claimPreviewBusiness(), which sits
  // thousands of lines above the dashboard block it used to be declared in.
  const claimDeclaration = owner.indexOf("let currentClaim = null;");
  const claimUse = owner.indexOf("currentClaim?.businessId");
  assert.ok(claimDeclaration > 0 && claimDeclaration < claimUse, "currentClaim must be declared above its first reader");
});

// Firebase Auth throws messages like "Firebase: Error (auth/invalid-credential)."
// Users must never see those, on login, signup or password reset.
test("auth errors are translated into plain language", () => {
  const owner = readRepoFile("owner.js");
  const sandbox = { console: { warn: () => {} } };
  vm.createContext(sandbox);
  vm.runInContext(
    ["AUTH_ERROR_MESSAGES", "authErrorCode", "authErrorMessage"]
      .map(name => extractDeclaration(owner, name))
      .join("\n\n"),
    sandbox
  );
  const message = (error, fallback) => sandbox.authErrorMessage(error, fallback);

  const incorrect = "Incorrect email or password. Please try again or use Forgot Password.";
  assert.equal(message({ code: "auth/invalid-credential" }), incorrect);
  assert.equal(message({ code: "auth/wrong-password" }), incorrect);
  assert.equal(message({ code: "auth/invalid-login-credentials" }), incorrect);
  // Older SDKs only put the code inside the message.
  assert.equal(message({ message: "Firebase: Error (auth/invalid-credential)." }), incorrect);
  assert.equal(message({ message: "Firebase: Error (auth/wrong-password)." }), incorrect);
  assert.equal(message({ code: "auth/user-not-found" }), "No account found with this email.");
  assert.equal(message({ code: "auth/email-already-in-use" }), "This email is already registered. Please log in.");
  assert.equal(message({ code: "auth/too-many-requests" }), "Too many failed attempts. Please try again shortly.");
  assert.equal(message({ code: "auth/weak-password" }), "Use at least 6 characters for your password.");

  // Unknown and malformed errors fall back to the caller's line, never the raw text.
  const raw = "Firebase: Error (auth/some-new-code).";
  assert.equal(message({ message: raw }), "Something went wrong. Please try again.");
  assert.equal(message({ code: "auth/some-new-code" }, "Try again."), "Try again.");
  assert.equal(message({ code: "SOME_CODE" }), "Something went wrong. Please try again.");
  assert.equal(message(new Error("Firebase: Error (auth/internal-error).")), "Something went wrong. Please try again.");
  for (const error of [{ code: "auth/some-new-code" }, { message: raw }, null, undefined]) {
    const text = message(error);
    assert.doesNotMatch(text, /Firebase|auth\//, "raw auth text must not reach the screen");
  }

  // Wiring: the three user-facing auth paths use the formatter.
  const reset = owner.slice(owner.indexOf("window.sendPasswordReset"), owner.indexOf("window.toggleAuthMode"));
  assert.match(reset, /authErrorMessage\(err, "Could not send a reset link/);
  assert.doesNotMatch(reset, /err\.message/);

  const login = owner.slice(owner.indexOf("window.handleEmailAuth"), owner.indexOf("window.logoutUser"));
  assert.match(login, /showToast\(\s*signingUp \? "Could Not Create Account" : "Could Not Log In",\s*authErrorMessage\(err/);
  assert.doesNotMatch(login, /err\.message/);

  const authInitStart = owner.indexOf("function initializeFirebaseAuth");
  const persistence = owner.slice(authInitStart, owner.indexOf('if (document.readyState === "loading")', authInitStart));
  assert.match(persistence, /authErrorMessage\(err, "Could not prepare sign-in/);
  assert.doesNotMatch(persistence, /err\.message/);
});

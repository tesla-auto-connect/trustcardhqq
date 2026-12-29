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
  assert.match(owner, /function businessProfileUrl\(business, absolute = false\)/);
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
  assert.match(index, /Get ★ Top Featured Placement \(₦5,000\)/);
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

test("paid featured placement writes exactly what firestore.rules allows, automatically", () => {
  const owner = readRepoFile("owner.js");
  const rules = readRepoFile("firestore.rules");

  const activationStart = owner.indexOf("await updateDoc(businessRef, {", owner.indexOf("async function activateSelfServeBadge"));
  const activationBlock = balancedBlock(owner, activationStart + "await updateDoc(businessRef, ".length);
  const written = objectKeys(activationBlock);
  const allowed = allowedKeysFor(rules, "ownerSelfServeFeaturedPlacement");
  const unexpected = written.filter(key => !allowed.includes(key));
  assert.deepEqual(unexpected, [], "featured activation must not write rule-protected fields");
  for (const required of ["is_featured", "isFeatured", "featured", "featured_expires_at", "topFeaturedPaymentReference", "topFeaturedPaymentStatus"]) {
    assert.ok(written.includes(required), `featured activation must write ${required}`);
  }
  for (const forbidden of ["is_verified", "isVerified", "isTopVerified", "verified", "verifiedBadge", "trust_status"]) {
    assert.ok(!written.includes(forbidden), `paying for placement must never write ${forbidden}`);
  }

  // firestore.rules caps a self-serve placement at 31 days from request time.
  assert.match(rules, /request\.resource\.data\.featured_expires_at <= request\.time \+ duration\.value\(31, 'd'\)/);
  const activation = owner.slice(owner.indexOf("async function activateSelfServeBadge"), owner.indexOf("async function saveTopVerifiedSubscription"));
  assert.match(activation, /Math\.min\(/, "placement expiry must be clamped inside the rule window");
  assert.match(activation, /now \+ TOP_VERIFIED_DAYS_MS/, "placement expiry must be capped at 30 days from now");
  assert.match(activation, /featuredExpiresAt/, "the paid subscription window must bound the placement");
  assert.match(activation, /expiresAtMs <= now/, "a spent payment reference must not activate a lapsed placement");

  // Activation is automatic: no admin queue in the subscription record.
  assert.match(owner, /activationStatus: "auto_activated"/);
  assert.doesNotMatch(owner, /activationStatus: "pending_admin_review"/);
  assert.match(rules, /activationStatus in \["auto_activated", "pending_admin_review"\]/);

  // One-off ₦5,000 charge per 30-day placement.
  const checkout = owner.slice(owner.indexOf("window.startTopVerifiedCheckout = async () => {"), owner.indexOf("function servicePayLabel"));
  assert.doesNotMatch(checkout, /^\s{6}plan: /m, "placement must not start a recurring Paystack plan");
  assert.match(checkout, /amountKobo: TOP_VERIFIED_AMOUNT_KOBO/);
  assert.match(checkout, /purpose: "top_verified_30_day_badge"/);
  assert.match(checkout, /isFeaturedActive\(business\)/);
  assert.match(checkout, /Featured Placement Active/);
  assert.doesNotMatch(checkout, /ensureTierOneEligibility\(/, "verification proof must not gate a paid placement");

  // Verification is admin only. The paid rule cannot touch the verified fields.
  const featuredRule = rules.slice(rules.indexOf("function ownerSelfServeFeaturedPlacement"), rules.indexOf("function ownerSelfServeBadgeRenewal"));
  assert.doesNotMatch(featuredRule, /"is_verified"|"isVerified"|"verified"|"trust_status"/);
  const businessUpdate = rules.slice(rules.indexOf("match /businesses/{businessId}"), rules.indexOf("match /products/"));
  assert.match(businessUpdate, /ownerSelfServeFeaturedPlacement\(\)/);
  assert.doesNotMatch(businessUpdate, /ownerSelfServeBadgeRenewal\(\)/, "owners must not buy verification");

  // Referral rewards also grant placement, never verification.
  const referral = owner.slice(owner.indexOf("window.claimReferralReward"), owner.indexOf("window.getThreeDayPendingVendors"));
  assert.match(referral, /is_featured: true/);
  assert.match(referral, /featured_expires_at/);
  assert.doesNotMatch(referral, /verifiedBadge: true|trust_status: "verified"/);

  // Admins carry both independent switches in the control center.
  assert.match(owner, /async function adminSetFeaturedPlacement\(businessId, featured\)/);
  assert.match(owner, /data-admin-feature-action/);
  assert.match(owner, /data-admin-badge-action/);
  assert.match(rules, /function adminFreeBadgeActivation\(\)/);
});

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
      const bodyStart = source.indexOf("{", start);
      return source.slice(start, bodyStart + balancedBlock(source, bodyStart).length);
    }
    const end = source.indexOf(";\n", start);
    return source.slice(start, end + 1);
  }
  throw new Error(`could not extract ${name} from owner.js`);
}

function loadVerificationHelpers() {
  const owner = readRepoFile("owner.js");
  const names = [
    "NIGERIAN_MOBILE_PREFIXES", "VERIFICATION_TYPES", "isValidCacNumber", "normalizeCacNumber",
    "isValidHttpsUrl", "hasLiveShopProof", "isValidNigerianMobile", "businessCityLabel",
    "verificationTypeOf", "verificationTypeOptionLabel", "verificationTypeBadgeLabel",
    "hasValidWhatsApp", "hasPhysicalAddress", "hasActiveSocialHandle",
    "verificationRequirements", "missingVerificationRequirements", "isBadgeVerificationEligible",
    "directorySlug", "businessSlugFor", "businessProfilePath", "businessProfileUrl",
    "businessVerificationUrl"
  ];
  const sandbox = { URL, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(names.map(name => extractDeclaration(owner, name)).join("\n\n"), sandbox);
  return sandbox;
}

test("the trust card share link never repeats the business id as its own referral", () => {
  const helpers = loadVerificationHelpers();
  const buildUrl = helpers.businessVerificationUrl;

  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts & Electricals", id: "osm-way-1" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts-electricals"
  );
  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts", id: "abc123", referredBy: "abc123" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts",
    "a shop must never be its own referrer"
  );
  assert.equal(
    buildUrl({ name: "Chinedu Auto Parts", id: "abc123", referredBy: "vendor9" }),
    "https://swiftfindhq.com.ng/business/chinedu-auto-parts?ref=vendor9",
    "a real referrer is still credited"
  );
  assert.equal(
    buildUrl({ name: "Mandi", id: "abc123" }, "abc123", "vendor9"),
    "https://swiftfindhq.com.ng/business/mandi?ref=vendor9",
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

test("admin verification writes every field the public cards read", () => {
  const owner = readRepoFile("owner.js");
  const required = [
    "is_verified", "isVerified", "isTopVerified", "top_verified", "verified", "verifiedBadge", "tier1Verified",
    "verifiedSince", "verifiedAt", "verifiedUntil", "verifiedExpiresAt",
    "badgeExpiresAt", "badge_expires_at", "verification_level", "verificationLevel",
    "verification_type", "cacVerified", "trust_status"
  ];
  const adminGrant = owner.slice(owner.indexOf("async function adminGrantVerifiedBadge"), owner.indexOf("async function saveTopVerifiedSubscription"));
  for (const field of required) {
    assert.match(adminGrant, new RegExp(`\\b${field}:`), `adminGrantVerifiedBadge must write ${field}`);
  }
  assert.match(adminGrant, /await reloadDirectoryListing\(businessRef\)/, "admin verification must refresh the public listing");
  assert.match(adminGrant, /trust_status: "verified"/, "admin verification must publish the verified marker");

  // Paying for placement does not write any verified field.
  const featured = owner.slice(owner.indexOf("async function activateSelfServeBadge"), owner.indexOf("// Admins verify a shop for ₦0 from the dashboard"));
  for (const field of ["is_verified", "isVerified", "isTopVerified", "verified", "verifiedBadge", "trust_status"]) {
    assert.doesNotMatch(featured, new RegExp(`\\b${field}:`), `paid placement must not write ${field}`);
  }
  assert.match(featured, /await reloadDirectoryListing\(businessRef\)/, "placement must refresh the public listing");
  assert.match(featured, /is_featured: true/);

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
  assert.match(card, /const cardVerified = isVerifiedBusiness\(b\) \|\| trustState === TRUST_STATES\.ACTIVE_VERIFIED;/);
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
    "CLAIM_REQUEST_KEY", "CLAIM_ROLES", "CLAIM_PLANS", "currentClaim",
    "sanitizeNigerianPhone", "sanitizeInternationalPhone", "isValidNigerianMobile",
    "NIGERIAN_MOBILE_PREFIXES", "readPendingClaim", "clearPendingClaim",
    "submitClaimRequest"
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
    serverTimestamp: () => "SERVER_TIMESTAMP"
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

  await sandbox.submitClaimRequest({ businessId, name: "Sims", claimantPhone: "0705 109 3233" });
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
    sandbox.submitClaimRequest({ businessId, name: "Sims", claimantPhone: "07051093233" }),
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

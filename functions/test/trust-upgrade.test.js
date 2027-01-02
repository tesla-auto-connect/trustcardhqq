const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const repoRoot = path.join(__dirname, "..", "..");
const readRepoFile = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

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

test("the promo box between the tabs and the directory heading is gone", () => {
  const index = readRepoFile("index.html");
  assert.doesNotMatch(index, /id="buyer-hero"/, "no hero promo box on the homepage");
  assert.doesNotMatch(index, /Find Trusted Local Businesses Across Africa/);
  assert.doesNotMatch(index, /Browse free business listings/);
  assert.doesNotMatch(index, /Verified-since date on every shop/);
  assert.doesNotMatch(index, /Find a Verified Vendor/);
  assert.doesNotMatch(index, /Verify Any Vendor Before You Transfer Money/);
  // The heading now follows the tabs directly, on the off-white page.
  const heading = index.indexOf('id="directory-heading"');
  const pills = index.indexOf('class="sf-filter-pills"');
  const strip = index.indexOf('id="category-grid"');
  const grid = index.indexOf('id="directory-grid"');
  assert.ok(heading > 0 && pills > heading && strip > pills && grid > strip, "heading, then pills, then categories, then the list");
  assert.match(index, /<body class="sf-has-bottom-nav bg-\[#F8FAFC\]/);
  assert.match(index, /Businesses &amp; Services/);
});

// Escrow is now the marketplace's product, but the directory, the free claim
// and the Verified badge stay free: no card form, no payment SDK in the page
// and no self-serve badge checkout. The escrow code lives in marketplace.js and
// the escrow gateway, never inside the directory module.
test("claiming and verification stay free while escrow lives outside the directory", () => {
  const index = readRepoFile("index.html");
  const owner = readRepoFile("owner.js");
  for (const pattern of [
    /Top Featured/i, /Claim Payment Settings/i, /admin-paystack-link/i,
    /admin-bank-name/i, /claim-plan/i, /payout-gate-modal/i, /verify-modal/i,
    /service-request-modal/i, /js\.paystack\.co/i, /checkout\.paystack\.com/i
  ]) {
    assert.doesNotMatch(index, pattern, `index.html must not contain ${pattern}`);
  }
  for (const symbol of [
    "PAYSTACK_PUBLIC_KEY", "startTopVerifiedCheckout", "activateSelfServeBadge",
    "renderAdminPaymentSettings", "saveAdminPaymentSettings", "openServiceRequest",
    "ESCROW_FEE_RATE", "createOrder", "escrow_gateway"
  ]) {
    assert.ok(!owner.includes(symbol), `owner.js must not contain ${symbol}`);
  }
  const marketplace = readRepoFile("marketplace.js");
  assert.match(marketplace, /escrow_gateway/, "the marketplace talks to the escrow gateway");
  assert.match(readRepoFile("services/payments.mjs"), /ESCROW_FEE_RATE = 0\.05/, "the 5% escrow fee is a named constant");
});

test("claim flow is free from first click to admin review", () => {
  const index = readRepoFile("index.html");
  const owner = readRepoFile("owner.js");
  assert.match(index, /Claim &amp; Verify — 100% free/);
  assert.match(index, /id="claim-verify-panel"/);
  assert.match(index, /id="claim-name"/);
  assert.match(index, /id="claim-role"/);
  assert.match(index, /id="claim-phone"/);
  assert.match(index, /onclick="saveFreeClaimAndPreview\(\)"/);
  assert.match(index, /Submit Free Claim \/ Verification Request/);
  assert.match(index, /No payment, card, bank transfer or checkout is required/);
  assert.match(index, /id="claim-trust-preview-canvas"/);
  assert.match(index, /Pending Verification ⚠️/);
  assert.match(owner, /claimType: "free_verification"/);
  assert.match(owner, /verificationSource: "admin_claim_approval"/);
  assert.doesNotMatch(owner, /paymentReference/);
});

test("admin verification writes every field the public cards read", () => {
  const owner = readRepoFile("owner.js");
  const required = [
    "is_verified", "isVerified", "isTopVerified", "top_verified", "verified", "verifiedBadge", "tier1Verified",
    "verifiedSince", "verifiedAt", "verifiedUntil", "verifiedExpiresAt",
    "badgeExpiresAt", "badge_expires_at", "verification_level", "verificationLevel",
    "verification_type", "cacVerified", "trust_status"
  ];
  const adminGrant = owner.slice(owner.indexOf("async function adminGrantVerifiedBadge"), owner.indexOf("window.createSwiftRefLink"));
  for (const field of required) {
    assert.match(adminGrant, new RegExp(`\\b${field}:`), `adminGrantVerifiedBadge must write ${field}`);
  }
  assert.match(adminGrant, /await reloadDirectoryListing\(businessRef\)/);
  assert.match(adminGrant, /trust_status: "verified"/);
  assert.doesNotMatch(adminGrant, /paystack|Paystack|payment|Payment/i);
});

test("a badge write refreshes the rendered listing instead of waiting for a reload", () => {
  const owner = readRepoFile("owner.js");
  const sync = owner.slice(owner.indexOf("function syncDirectoryListing"), owner.indexOf("async function reloadDirectoryListing"));
  assert.match(sync, /firebaseBusinesses = merge\(firebaseBusinesses\)/);
  assert.match(sync, /window\.saveSwiftFindCache\?\.\(firebaseBusinesses\)/);
  assert.match(sync, /window\.renderLiveDirectory\(\)/);

  const cardStart = owner.indexOf("grid.innerHTML = visibleBusinesses.map(b => {");
  const card = owner.slice(cardStart, owner.indexOf('}).join("");', cardStart));
  assert.match(card, /const cardVerified = isVerifiedBusiness\(b\) \|\| trustState === TRUST_STATES\.ACTIVE_VERIFIED;/);
  assert.match(card, /const verifiedPill = cardVerified[\s\S]*?bg-\[#DCFCE7\][\s\S]*?\$\{verifiedLabel\}<\/span>/);
  assert.match(card, /const verifiedLabel = tierOneBadge \? "Tier 1 Verified" : "Verified";/);
  assert.match(card, /const cardVerified = isVerifiedBusiness\(b\) \|\| trustState === TRUST_STATES\.ACTIVE_VERIFIED;/);
  assert.match(card, /mt-auto pt-3/, "the action button keeps its place at the card foot");
});

test("app.js agrees with the dashboard about verified shops", () => {
  const app = readRepoFile("app.js");
  const state = app.slice(app.indexOf("function appVerifiedLevel"), app.indexOf("function appTrustLedger"));
  for (const marker of ["verification_level", "tier1Verified", "verified === true", "verifiedBadge === true", "trust_status === \"verified\""]) {
    assert.ok(state.includes(marker), `app.js verification state must honour ${marker}`);
  }
  assert.match(app, /appTrustState\(item\) === "active_verified" \|\| item\.ownerUid \? "" : appClaimCta\(item, businessId\)/);
  assert.match(app, /appTrustStrip\(item\)/);
});

test("the rules let a free admin badge write publish the trust marker", () => {
  const rules = readRepoFile("firestore.rules");
  const admin = rules.slice(rules.indexOf("function adminFreeBadgeActivation"), rules.indexOf("function referralCounterAdjustment"));
  assert.match(admin, /get\('trust_status', 'verified'\) in \["verified", "unverified"\]/);
  assert.match(admin, /"cacVerified", "trust_status", "verificationSource"/);
  assert.doesNotMatch(admin, /topVerifiedPaymentStatus/);
  assert.doesNotMatch(rules, /paystack_subscriptions|escrow_orders|payout_requests|ownerSelfServeBadgeRenewal|ownerSelfServeFeaturedPlacement/);
  assert.match(rules, /function ownerVerificationPriority\(\)/);
});

test("the loaded scripts are cache-busted and JS is served no-cache", () => {
  const index = readRepoFile("index.html");
  assert.match(index, /<script type="module" src="\/owner\.js\?v=\d+"><\/script>/);
  assert.match(index, /<script type="module" src="\/marketplace\.js\?v=\d+"><\/script>/);
  const preloads = index.match(/<link rel="modulepreload" href="([^"]+)"/g) || [];
  assert.equal(preloads.length, 2);
  assert.match(preloads[0], /\/owner\.js\?v=\d+"/);
  assert.match(preloads[1], /\/marketplace\.js\?v=\d+"/);
  assert.doesNotMatch(index, /app\.js\?v=/);
  assert.doesNotMatch(index, /js\.paystack\.co/);
  // Both module tags must carry the same version as their preload, or a deploy
  // can mix an old script with a new one.
  const scriptVersion = index.match(/src="\/owner\.js\?v=(\d+)"/)?.[1];
  const preloadVersion = index.match(/modulepreload" href="\/owner\.js\?v=(\d+)"/)?.[1];
  assert.equal(scriptVersion, preloadVersion);
});

test("claiming an OpenStreetMap listing stores the free pending claim", async () => {
  const owner = readRepoFile("owner.js");
  const names = [
    "CLAIM_REQUEST_KEY", "CLAIM_ROLES", "currentClaim",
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
  assert.deepEqual(toasts, []);
  assert.deepEqual(auth, [true]);
  assert.ok(stored.has("swiftfind_pending_claim"));

  sandbox.currentUser = { uid: "buyer-1", email: "buyer@example.com" };
  await vm.runInContext(`window.startBusinessClaim("${businessId}", "Sims", "Ikeja", "Phone & Laptop Repairs")`, sandbox);
  assert.deepEqual(views, ["dashboard"]);

  await sandbox.submitClaimRequest({ businessId, name: "Sims", claimantPhone: "0705 109 3233" });
  assert.equal(added.length, 1);
  assert.equal(added[0].ref.args[1], "claim_requests");
  assert.equal(added[0].payload.claimType, "free_verification");
  assert.equal(added[0].payload.paymentReference, undefined);
  assert.equal(added[0].payload.claimantPhone, "2347051093233");
  assert.equal(added[0].payload.status, "pending");
  assert.equal(added[0].payload.requiresAdminReview, true);

  existingDocs = [{ data: () => ({ businessId, status: "pending" }) }];
  await assert.rejects(
    sandbox.submitClaimRequest({ businessId, name: "Sims", claimantPhone: "07051093233" }),
    /already have a pending claim/
  );
});

test("every storage key in owner.js is declared before it is used", () => {
  const owner = readRepoFile("owner.js");
  const used = new Set([...owner.matchAll(/\b([A-Z][A-Z0-9_]*_KEY)\b/g)].map(match => match[1]));
  assert.ok(used.has("CLAIM_REQUEST_KEY"));
  // Names that arrive through an import are module constants (SUPABASE_ANON_KEY),
  // not localStorage keys, so the declaration rule does not apply to them.
  const imported = owner.split("\n").filter(line => line.startsWith("import ")).join("\n");
  for (const key of used) {
    if (imported.includes(key)) continue;
    const declaration = new RegExp(`^\\s*const ${key} = "[^"]+";`, "m").exec(owner);
    assert.ok(declaration, `${key} must be declared as a string constant`);
    const declarationEnd = declaration.index + declaration[0].length;
    const firstUse = owner.indexOf(key, declarationEnd);
    assert.ok(firstUse > declarationEnd, `${key} must be declared before the code that reads it`);
  }
});

test("referral rewards request free priority verification, never a badge", () => {
  const owner = readRepoFile("owner.js");
  const referral = owner.slice(owner.indexOf("window.claimReferralReward"), owner.indexOf("window.getThreeDayPendingVendors"));
  assert.match(referral, /verificationPriority: true/);
  assert.doesNotMatch(referral, /verifiedBadge: true|trust_status: "verified"|is_featured|featured_expires_at/);
  const rules = readRepoFile("firestore.rules");
  assert.match(rules, /request\.resource\.data\.verificationPriority == true/);
});

test("the WhatsApp outreach queue still filters and sends a free claim invite", () => {
  const owner = readRepoFile("owner.js");
  for (const filter of ["country", "state", "city", "category"]) {
    assert.match(owner, new RegExp(`adminOutreachFilters\\.${filter}`));
  }
  assert.match(owner, /function buildClaimInviteMessage\(business\)/);
  assert.match(owner, /businessClaimUrl\(business\)/);
  assert.match(owner, /outreachStatus: "contacted"/);
  assert.match(owner, /https:\/\/wa\.me\/\$\{phone\}\?text=/);
  assert.doesNotMatch(owner, /Top Verified slots|slotsLine|monthly subscription/);
});

test("programmatic SEO still emits LocalBusiness data with review stars", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /"@type": "LocalBusiness"/);
  assert.match(owner, /aggregateRating/);
  assert.match(owner, /ratingValue/);
  assert.match(owner, /reviewCount/);
  assert.match(owner, /telephone/);
  assert.match(owner, /PostalAddress/);
  assert.match(readRepoFile("sitemap.xml"), /<urlset/);
  assert.match(readRepoFile("robots.txt"), /Sitemap:/);
});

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
  assert.equal(
    sandbox.authErrorMessage({ code: "auth/invalid-credential" }),
    "Incorrect email or password. Please try again or use Forgot Password."
  );
  assert.equal(sandbox.authErrorMessage({ code: "auth/too-many-requests" }), "Too many failed attempts. Please try again shortly.");
  assert.doesNotMatch(sandbox.authErrorMessage({ message: "Firebase: Error (auth/new-code)." }), /Firebase|auth\//);
});

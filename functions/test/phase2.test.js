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

function loadOwnerHelpers(names, extraSandbox = {}) {
  const owner = readRepoFile("owner.js");
  const sandbox = { URL, URLSearchParams, console, ...extraSandbox };
  vm.createContext(sandbox);
  vm.runInContext(names.map(name => extractDeclaration(owner, name)).join("\n\n"), sandbox);
  return sandbox;
}

test("claim requests capture the owner, role, WhatsApp and are always free", async () => {
  const owner = readRepoFile("owner.js");
  const names = [
    "CLAIM_ROLES", "sanitizeNigerianPhone", "sanitizeInternationalPhone",
    "isValidNigerianMobile", "NIGERIAN_MOBILE_PREFIXES", "isValidHttpsUrl", "submitClaimRequest"
  ];
  const added = [];
  const sandbox = loadOwnerHelpers(names, {
    currentUser: { uid: "owner-gh", email: "owner@example.com" },
    db: {},
    collection: (...args) => ({ type: "collection", args }),
    where: (...args) => ({ type: "where", args }),
    limit: count => ({ type: "limit", count }),
    query: (...args) => ({ type: "query", args }),
    getDocs: async () => ({ docs: [] }),
    addDoc: async (ref, payload) => {
      added.push({ ref, payload });
      return { id: "claim-gh" };
    },
    serverTimestamp: () => "SERVER_TIMESTAMP"
  });

  await sandbox.submitClaimRequest({
    businessId: "accra-shop",
    name: "Accra Shop",
    claimantName: "Ama Mensah",
    claimantRole: "manager",
    claimantPhone: "+233 20 123 4567",
    cacDocumentUrl: "",
    message: "I manage this shop."
  });

  assert.equal(added.length, 1);
  assert.equal(added[0].ref.args[1], "claim_requests");
  assert.equal(added[0].payload.claimantName, "Ama Mensah");
  assert.equal(added[0].payload.claimantRole, "manager");
  assert.equal(added[0].payload.claimantPhone, "233201234567", "international WhatsApp numbers are stored in E.164 digits");
  assert.equal(added[0].payload.claimType, "free_verification");
  assert.equal(added[0].payload.paymentReference, undefined);
  assert.equal(added[0].payload.paymentProofUrl, undefined);
  assert.equal(added[0].payload.status, "pending");
  assert.equal(added[0].payload.verificationStatus, "client_submitted");
});

test("the claim form is free and the admin payment settings are gone", () => {
  const index = readRepoFile("index.html");
  for (const id of ["claim-name", "claim-role", "claim-phone", "claim-cac-url", "claim-verify-feedback"]) {
    assert.match(index, new RegExp(`id="${id}"`), `index.html must contain #${id}`);
  }
  assert.match(index, /Submit Free Claim \/ Verification Request/);
  assert.match(index, /No payment, card, bank transfer or checkout is required/);
  for (const id of [
    "claim-plan", "claim-payment-reference", "claim-payment-proof", "claim-payment-instructions",
    "admin-paystack-link", "admin-flutterwave-link", "admin-bank-name",
    "admin-bank-account-name", "admin-bank-account-number",
    "admin-payment-note", "admin-verified-price", "admin-featured-price",
    "admin-payment-settings-feedback"
  ]) {
    assert.doesNotMatch(index, new RegExp(`id="${id}"`), `index.html must not contain #${id}`);
  }
  assert.doesNotMatch(index, /Save Claim Payment Settings/);
});

test("one-click approval claims the listing and turns on the verified badge", () => {
  const owner = readRepoFile("owner.js");
  const approve = owner.slice(
    owner.indexOf("window.approveClaimRequest = async"),
    owner.indexOf("window.dismissClaimRequest")
  );
  for (const field of [
    "ownerUid: claimantUid",
    "claimed: true",
    "claimStatus: \"approved\"",
    "outreachStatus: \"claimed\"",
    "isVerified: true",
    "isTopVerified: true",
    "verified: true",
    "trust_status: \"verified\"",
    "verifiedUntil: Timestamp.fromMillis",
    "reloadDirectoryListing(businessRef)",
    "grantedBadge:"
  ]) {
    assert.ok(approve.includes(field), `approval must write ${field}`);
  }
  assert.match(owner, /Approve Claim \/ Verify/);
  assert.match(owner, /reviewedBy:/);
  assert.doesNotMatch(approve, /featuredUntil/);
  assert.doesNotMatch(approve, /topVerifiedPaymentStatus/);
});

test("the WhatsApp outreach queue filters by country, city, category and status", () => {
  const owner = readRepoFile("owner.js");
  const tabs = owner.slice(owner.indexOf("const OUTREACH_TABS"), owner.indexOf("const OUTREACH_QUERY_LIMIT"));
  for (const status of ["uncontacted", "contacted", "claimed"]) {
    assert.ok(tabs.includes(`id: "${status}"`), `outreach tabs must include ${status}`);
  }
  assert.match(owner, /let adminOutreachFilters = \{ country: "", state: "", city: "", category: "" \};/);
  assert.match(owner, /setAdminOutreachFilter\('country'/);
  assert.match(owner, /setAdminOutreachFilter\('city'/);
  assert.match(owner, /setAdminOutreachFilter\('category'/);
  assert.match(owner, /where\("outreachStatus", "==", status\)/);
  assert.match(owner, /function normalizeOutreachStatus/);
});

test("Send Claim Invite opens wa.me and moves the listing to contacted", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /window\.sendClaimInvite = async function/);
  const invite = owner.slice(owner.indexOf("window.sendClaimInvite = async function"), owner.indexOf("window.sendOutreachFollowUp"));
  assert.match(invite, /buildClaimInviteMessage\(business\)/);
  assert.match(invite, /openWhatsAppWithMessage\(phone, message\)/);
  assert.match(invite, /outreachStatus: "contacted"/);
  assert.match(invite, /outreachIntent: "claim_invite"/);
  assert.match(owner, /data-outreach-action="claim-invite"/);
  assert.match(owner, /function openWhatsAppWithMessage[\s\S]*wa\.me/);
  assert.match(owner, /function buildClaimInviteMessage[\s\S]*Claim & verify here: \$\{link\}/);
});

test("claim invite URLs use the clean profile path and open the claim flow", () => {
  const helpers = loadOwnerHelpers([
    "directorySlug", "businessSlugFor", "businessProfilePath", "businessProfileUrl",
    "businessVerificationUrl", "businessClaimUrl"
  ]);
  const url = helpers.businessClaimUrl({ id: "accra-1", name: "Accra Pharmacy", slug: "accra-pharmacy" });
  assert.equal(url, "https://swiftfindhq.com.ng/business/accra-pharmacy?claim=1");
  assert.doesNotMatch(url, /[?&]id=/, "clean profile URLs must not carry the document id");
  assert.match(readRepoFile("owner.js"), /get\("claim"\) === "1"/);
});

test("country routes and geo-aware LocalBusiness JSON-LD are wired", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /if \(segments\[0\] === "country"/);
  assert.match(owner, /businessCountryLabel/);
  assert.match(owner, /businessCountryCode/);
  assert.match(owner, /@type": "LocalBusiness"/);
  assert.match(owner, /aggregateRating/);
  assert.match(owner, /bestRating: 5/);
  assert.match(owner, /addressCountry: businessCountryCode\(business\)/);
  assert.match(owner, /meta\[property="og:title"\]/);
  assert.match(owner, /meta\[name="description"\]/);
  assert.match(owner, /cityLabel && categoryLabel/);
  assert.match(owner, /Businesses & Services in \$\{cityHeading\}/);
  assert.match(owner, /const cityHeading = `\$\{cityLabel\}, \$\{countryLabel \|\| "Nigeria"\}`;/);
});

test("sitemap build is free-tier and refreshes robots.txt on a schedule", () => {
  const builder = readRepoFile("scripts/build-sitemap.mjs");
  assert.match(builder, /supabaseUrl/);
  assert.match(builder, /SUPABASE_ANON_KEY/);
  assert.doesNotMatch(builder, /firebase-admin/);
  assert.match(builder, /writeFile\(path\.join\(repoRoot, "sitemap\.xml"\)/);
  assert.match(builder, /writeFile\(path\.join\(repoRoot, "robots\.txt"\)/);

  const workflow = readRepoFile(".github/workflows/sitemap.yml");
  assert.match(workflow, /cron: "0 3 \* \* \*"/);
  assert.match(workflow, /node scripts\/build-sitemap\.mjs/);
  assert.match(workflow, /git add -A/);
  assert.match(builder, /buildStaticSeoPages/);
  assert.match(builder, /writeSeoPage/);

  const robots = readRepoFile("robots.txt");
  assert.match(robots, /Sitemap: https:\/\/swiftfindhq\.com\.ng\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/dashboard/);
  assert.match(robots, /Disallow: \/admin/);
});

test("non-Nigerian African listings keep a valid WhatsApp action", () => {
  const helpers = loadOwnerHelpers([
    "isValidNigerianMobile", "NIGERIAN_MOBILE_PREFIXES", "sanitizeNigerianPhone",
    "sanitizeInternationalPhone", "formatWhatsApp", "listingPhone"
  ]);
  assert.equal(helpers.sanitizeInternationalPhone("+244 923 542 868"), "244923542868");
  assert.equal(helpers.sanitizeInternationalPhone("+233 20 123 4567"), "233201234567");
  assert.equal(helpers.sanitizeInternationalPhone("0705 109 3233"), "2347051093233");
  assert.equal(helpers.sanitizeInternationalPhone("123"), "");
  assert.equal(helpers.listingPhone({ whatsapp: "244923542868" }), "244923542868");
});

test("the public directory country filter builds country routes and narrows cities", () => {
  const owner = readRepoFile("owner.js");
  const routeBuilder = extractDeclaration(owner, "routePathFromFilters");
  assert.match(owner, /function populateCountryOptions\(/);
  assert.match(owner, /window\.loadCitiesWorldwide = \(\) =>/);
  assert.match(owner, /businessCountryLabel\(business\) === country/);
  assert.match(routeBuilder, /return `\/country\/\$\{countrySlug\}`/);
  assert.match(routeBuilder, /`\/country\/\$\{countrySlug\}\/\$\{citySlug\}`/);
});

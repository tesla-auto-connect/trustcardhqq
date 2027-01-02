const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function cardSource() {
  const owner = read("owner.js");
  const start = owner.indexOf("grid.innerHTML = visibleBusinesses.map(b => {");
  assert.ok(start > 0, "the directory card template moved; update this test");
  return owner.slice(start, owner.indexOf('}).join("");', start));
}

function detailSheetSource() {
  const owner = read("owner.js");
  const start = owner.indexOf("window.openShopDetailModal = async (businessId) => {");
  assert.ok(start > 0, "the shop detail sheet moved; update this test");
  return owner.slice(start, owner.indexOf("window.closeShopDetailModal = () => {"));
}

test("the dashboard reports Supabase totals, not Firestore", () => {
  const index = read("index.html");
  assert.match(index, /Live Supabase totals/);
  assert.doesNotMatch(index, /Live Firestore totals/);
});

test("the directory list is one full-width card per row on every screen", () => {
  const index = read("index.html");
  assert.match(index, /id="directory-grid" class="shops-grid"/, "the grid uses the shops-grid class");
  assert.doesNotMatch(index, /id="directory-grid" class="grid grid-cols-2/, "no 2-up mobile grid");
  assert.match(index, /\.shops-grid \{\s*display: grid;\s*grid-template-columns: 1fr;\s*gap: 14px;/, "always a single column");
  assert.doesNotMatch(index, /\.shops-grid \{ grid-template-columns: repeat\([34],/, "the list never becomes a multi-up grid");
});

test("listing cards share one height, lift on hover and keep 44px tap targets", () => {
  const index = read("index.html");
  assert.match(index, /\.sf-listing-card \{[\s\S]*?height: 100%;/);
  assert.match(index, /\.sf-listing-card:hover,[\s\S]*?transform: translateY\(-2px\);/);
  assert.match(index, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.sf-listing-card:hover[\s\S]*?transform: none;/, "reduced motion keeps cards still");
  assert.match(index, /\.sf-card-cta \{[\s\S]*?height: 44px;[\s\S]*?border-radius: 8px;/, "the action button is 44px tall with an 8px radius");
  assert.match(index, /\.sf-card-cta--whatsapp \{ background: #109B5A; \}/);
  assert.match(index, /\.sf-card-cta--call \{ background: #2855A1; \}/);
  assert.doesNotMatch(index, /sf-card-cta--map/, "there is no map button");

  const card = cardSource();
  // The banner is full-bleed, so the padding moved from the article to the body
  // and the generated family palette replaces the old single accent.
  assert.match(card, /class="sf-listing-card group flex flex-col overflow-hidden rounded-xl border border-\[#E2E8F0\] bg-white p-0/);
  assert.match(card, /<div class="px-\[18px\] pt-3">/, "the text keeps the 18px gutter");
  assert.match(card, /mt-auto pt-3/, "the action button sits at the bottom of every card");
  assert.match(index, /\.sf-card-cta--chat \{/, "the quiet chat action is styled");
  assert.match(index, /\.sf-card-cta--escrow \{/, "the escrow action is the loud one");
});

test("the card is a clean text row: name, category · city, description, rating", () => {
  const card = cardSource();
  assert.doesNotMatch(card, /renderBusinessEmblem/, "no initials emblem box on the card");
  assert.doesNotMatch(card, /aspect-\[16\/10\]/, "no cover photo pushing the text down");
  assert.match(card, /<h3 class="min-w-0 text-\[18px\] font-bold leading-snug text-\[#0F172A\]">\$\{escapeHtml\(b\.name\)\}<\/h3>/);
  assert.match(card, /<p class="mt-1 text-\[14px\] font-semibold text-\[#64748B\]">\$\{escapeHtml\(b\.category\)\} • \$\{escapeHtml\(cityLabel\)\}<\/p>/);
  assert.match(card, /const cityLabel = businessCityLabel\(b\) \|\| businessCountryLabel\(b\) \|\| "Nigeria";/);
  assert.match(card, /line-clamp-2 text-\[14px\] leading-relaxed text-\[#334155\][^>]*>\$\{escapeHtml\(summary\)\}/, "two-line service description");
  assert.match(card, /const ratingRow = reviewCount > 0[\s\S]*?text-\[14px\][\s\S]*?#F59E0B[\s\S]*?review\$\{reviewCount === 1 \? "" : "s"\}/);
  assert.doesNotMatch(card, /No reviews yet/, "the empty rating placeholder is gone");
  assert.match(card, /\$\{ratingRow\}/);
});

test("only a verified shop gets the mint pill; unverified shops carry no badge", () => {
  const card = cardSource();
  assert.match(card, /const verifiedPill = cardVerified[\s\S]*?bg-\[#DCFCE7\][\s\S]*?text-\[#15803D\][\s\S]*?\$\{verifiedLabel\}<\/span>/);
  assert.match(card, /const verifiedLabel = tierOneBadge \? "Tier 1 Verified" : "Verified";/);
  assert.match(card, /: "";\s*\n\s*\/\/ Buyers only see a rating/, "no pill markup when the shop is unverified");
  assert.doesNotMatch(card, /Unverified/, "the card never prints an Unverified badge");
  assert.doesNotMatch(card, /Unclaimed/, "the card never prints an Unclaimed badge");
  assert.doesNotMatch(card, /sf-status-pill/);
  // The pill is the only element in the header row's right-hand slot.
  assert.match(card, /<div class="flex items-start justify-between gap-2">[\s\S]*?\$\{verifiedPill\}[\s\S]*?<\/div>/);
});

test("the card sells through escrow while the sheet keeps the direct contact action", () => {
  const card = cardSource();
  const owner = read("owner.js");
  // Escrow first on the card; the WhatsApp/Call action is still the shared one
  // everywhere else, so it lives on in listingContactActionHtml.
  assert.match(card, /const contactAction = escrowCardActions\(b\);/);
  assert.doesNotMatch(card, /listingWhatsAppUrl|wa\.me/, "a card never exposes the seller's number");
  const actionStart = owner.indexOf("function listingContactActionHtml(");
  const action = owner.slice(actionStart, owner.indexOf("\n}\n", actionStart) + 3);
  assert.match(action, /const whatsappHref = presetHref \|\| listingWhatsAppUrl\(business\);/);
  assert.match(action, /const telHref = listingTelUrl\(business\);/);
  assert.match(action, /"sf-card-cta sf-card-cta--whatsapp"/);
  assert.match(action, /"sf-card-cta sf-card-cta--call"/);
  assert.match(action, /if \(whatsappHref\) \{[\s\S]*?data-listing-channel="whatsapp"[\s\S]*?Chat on WhatsApp<\/a>`;/);
  assert.match(action, /if \(telHref\) \{[\s\S]*?data-listing-channel="call"[\s\S]*?Call Business<\/a>`;/);
  assert.match(action, /No contact number yet/, "a shop with no number says so instead of faking an action");
  assert.doesNotMatch(action, /listingMapsUrl/, "the card action has no map fallback");
  assert.doesNotMatch(card, /wa\.me/, "the card never builds its own WhatsApp URL");
});

test("the directory never renders a row a buyer cannot contact", () => {
  const owner = read("owner.js");
  assert.match(owner, /const directoryBusinesses = allBusinesses\.filter\(b => Boolean\(b\.id\) && Boolean\(b\.name\) && Boolean\(listingPhone\(b\)\)\);/);
  assert.match(read("supabase/db.js"), /function withContactNumber\(builder\) \{\s*return builder\.not\("phone", "is", null\)\.neq\("phone", ""\);/, "the page query only reads rows with a number");
});

test("tapping the card body opens the shop detail sheet", () => {
  const card = cardSource();
  const owner = read("owner.js");
  assert.match(card, /class="sf-card-open" data-shop-detail="\$\{escapeHtml\(b\.id\)\}"/);
  assert.match(owner, /window\.openShopDetailModal = async \(businessId\) => \{/);
  assert.match(owner, /window\.closeShopDetailModal = \(\) => \{/);
  assert.match(owner, /const detailButton = event\.target\.closest\("\[data-shop-detail\]"\)/);
  assert.match(read("index.html"), /id="shop-detail-modal"[\s\S]*?id="shop-detail-body"/);
});

test("the secondary links live in the detail sheet, not on the card", () => {
  const card = cardSource();
  const sheet = detailSheetSource();
  assert.doesNotMatch(card, /Review this shop|Read \/ write a review/, "the card keeps one action only");
  assert.match(sheet, />Details<\/a>/);
  assert.match(sheet, />Reviews<\/a>/);
  assert.match(sheet, /Read \/ write a review/);
  assert.match(sheet, /data-claim-business="true"/);
  assert.match(sheet, /Claim this listing · Free/);
  assert.match(sheet, /data-support-business-id/);
  assert.match(sheet, /data-report-business-id/);
  assert.match(sheet, /listingMapsUrl\(business\)/);
  assert.doesNotMatch(card, /class="fa-(solid|brands|regular)/, "cards must not depend on an icon font");
});

test("the detail sheet resolves a shop the first page never loaded", () => {
  const owner = read("owner.js");
  const sheet = detailSheetSource();
  assert.match(sheet, /const business = await resolveListingBusiness\(businessId\);/);
  assert.match(owner, /async function resolveListingBusiness\(idOrSlug\) \{/);
  assert.match(owner, /where\("slug", "==", cleanSlug\)/, "the slug lookup still asks Supabase");
  assert.match(sheet, /if \(cleanStaleListingUrl\(\)\) window\.renderLiveDirectory\?\.\(\);/);
});

test("the cards still track WhatsApp and call engagement", () => {
  const owner = read("owner.js");
  const handler = owner.slice(
    owner.indexOf("window.handleListingChannel = async (businessId, channel) => {"),
    owner.indexOf("window.openSupportModal = (businessId, name, address) => {")
  );
  assert.match(handler, /const business = await resolveListingBusiness\(businessId\);/);
  assert.match(handler, /trackContactClick\(business\.id, "whatsapp_click"\)/);
  assert.match(handler, /trackContactClick\(business\.id, "call_click"\)/);
  assert.match(handler, /window\.location\.href = listingTelUrl\(business\)/);
  assert.match(handler, /listingWhatsAppUrl\(business\)/);
  assert.doesNotMatch(handler, /Shop Not Loaded/, "a stale link never flashes an error toast");
});

test("initials and emblem tones come from the real helpers", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("const EMBLEM_TONES");
  const emblemStart = owner.indexOf("function renderBusinessEmblem");
  const end = owner.indexOf("\n}\n", emblemStart) + 3;
  assert.ok(start > 0 && end > start, "the emblem helpers moved; update this test");
  const helpers = new Function(`
    const window = {};
    const escapeHtml = value => String(value ?? "").replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&#39;", '"': "&quot;" }[c]));
    ${owner.slice(start, end)}
    return { businessInitials, businessEmblemTone, renderBusinessEmblem, emblemIconName, EMBLEM_TONES };
  `)();

  assert.equal(helpers.businessInitials("ShopRite Lagos"), "SL");
  assert.equal(helpers.businessInitials("Kola"), "K");
  assert.equal(helpers.businessInitials("   "), "?");
  assert.equal(helpers.businessInitials("7 Stars Motors"), "7S");
  const tone = helpers.businessEmblemTone({ name: "ShopRite Lagos", category: "Supermarket & Provisions" });
  assert.ok(helpers.EMBLEM_TONES.includes(tone));
  assert.deepEqual(
    tone,
    helpers.businessEmblemTone({ name: "ShopRite Lagos", category: "Supermarket & Provisions" })
  );
  const tones = new Set(
    ["ShopRite", "Spar", "Kola", "Ada", "Bola", "Chidi"].map(name => helpers.businessEmblemTone({ name }))
  );
  assert.ok(tones.size > 1, "emblem tones should vary between shops");
  assert.equal(helpers.emblemIconName("Pharmacy & Patent Medicine"), "cross");
  assert.equal(helpers.emblemIconName("Something Unknown"), "storefront");
});

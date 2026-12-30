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

test("the dashboard reports Supabase totals, not Firestore", () => {
  const index = read("index.html");
  assert.match(index, /Live Supabase totals/);
  assert.doesNotMatch(index, /Live Firestore totals/);
});

test("listing cards share one height, lift on hover and keep 44px tap targets", () => {
  const index = read("index.html");
  assert.match(index, /id="directory-grid" class="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"/);
  assert.match(index, /\.sf-listing-card \{[\s\S]*?height: 100%;/);
  assert.match(index, /\.sf-listing-card:hover,[\s\S]*?transform: translateY\(-2px\);/);
  assert.match(index, /\.sf-card-action \{ min-height: 44px; \}/);
  assert.match(index, /@media \(prefers-reduced-motion: reduce\)/);

  const card = cardSource();
  assert.match(card, /class="sf-listing-card group flex flex-col overflow-hidden rounded-xl border border-\[#E2E8F0\] bg-white p-4 sm:p-5/);
  assert.match(card, /mt-auto space-y-2 pt-3/, "the action button sits at the bottom of every card");
});

test("the card header shows the emblem, the name and a category · city subtitle", () => {
  const card = cardSource();
  assert.match(card, /renderBusinessEmblem\(b, \{ size: "sm" \}\)/);
  assert.match(card, /<h3 class="line-clamp-2 text-\[18px\] font-bold[^"]*text-\[#0F172A\]"><a href="\$\{profileHref\}"/);
  assert.match(card, /\$\{escapeHtml\(b\.category\)\} • \$\{escapeHtml\(cityLabel\)\}/);
  assert.match(card, /const cityLabel = businessCityLabel\(b\) \|\| businessCountryLabel\(b\) \|\| "Nigeria";/);
});

test("a verified business gets the mint pill and its rating; unverified shops lean on the trust ledger", () => {
  const card = cardSource();
  assert.match(card, /const verifiedPill = cardVerified[\s\S]*?bg-\[#DCFCE7\][\s\S]*?text-\[#15803D\][\s\S]*?>Verified<\/span>/);
  assert.doesNotMatch(card, /sf-status-pill/, "one status statement per card: the trust ledger, not a second chip");
  assert.match(card, /const ratingRow = reviewCount > 0[\s\S]*?#F59E0B[\s\S]*?review\$\{reviewCount === 1 \? "" : "s"\}/);
  assert.match(card, /: "";\n    \/\/ WhatsApp/, "an unreviewed shop renders no rating row at all");
  assert.doesNotMatch(card, /No reviews yet/, "the empty rating placeholder is gone");
  assert.match(card, /\$\{verifiedPill\}/);
  assert.match(card, /\$\{ratingRow\}/);
  assert.match(card, /line-clamp-2 text-\[13px\] leading-relaxed text-\[#334155\][^>]*>\$\{escapeHtml\(summary\)\}/, "short service description");
  assert.match(card, /renderTrustLedger\(b, \{ compact: true \}\)/);
});

test("the card body keeps the profile address, links and free Claim link", () => {
  const card = cardSource();
  assert.match(card, /use href="#icon-pin"/);
  assert.match(card, /addressLabel\.toLowerCase\(\) !== cityLabel\.toLowerCase\(\)/);
  assert.match(card, /listingMapsUrl\(b\)[\s\S]{0,160}line-clamp-2/);
  assert.match(card, /isProfileRoute \? `[\s\S]*?renderPublicLinks\(b\)/, "shop links belong to the profile view");
  assert.match(card, /Claim this listing · Free/);
  assert.match(card, /data-claim-business="true"/);
  assert.match(card, /data-support-business-id/);
  assert.match(card, /data-report-business-id/);
  assert.doesNotMatch(card, /class="fa-(solid|brands|regular)/, "cards must not depend on an icon font");
});

test("the card swaps WhatsApp for a call button when the shop has no WhatsApp number", () => {
  const card = cardSource();
  assert.match(card, /const whatsappHref = listingWhatsAppUrl\(b\);/);
  assert.match(card, /const telHref = listingTelUrl\(b\);/);
  assert.match(card, /const contactAction = whatsappHref[\s\S]*?rounded-lg bg-\[#109B5A\][\s\S]*?Chat on WhatsApp<\/a>`[\s\S]*?: telHref[\s\S]*?rounded-lg bg-\[#2855A1\][\s\S]*?Call Business<\/a>`/);
  assert.match(card, /href="\$\{escapeHtml\(whatsappHref\)\}"[\s\S]*?data-listing-channel="whatsapp"/);
  assert.match(card, /href="\$\{escapeHtml\(telHref\)\}"[\s\S]*?data-listing-channel="call"/);
  assert.match(card, /\$\{isProfileRoute \? "Review this shop" : "Details"\}/);
});

test("the cards still track WhatsApp and call engagement", () => {
  const owner = read("owner.js");
  const handler = owner.slice(
    owner.indexOf("window.handleListingChannel = (businessId, channel) => {"),
    owner.indexOf("window.openSupportModal = (businessId, name, address) => {")
  );
  assert.match(handler, /trackContactClick\(business\.id, "whatsapp_click"\)/);
  assert.match(handler, /trackContactClick\(business\.id, "call_click"\)/);
  assert.match(handler, /window\.location\.href = listingTelUrl\(business\)/);
  assert.match(handler, /listingWhatsAppUrl\(business\)/);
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

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function ownerSlice(startMarker, endMarker) {
  const owner = read("owner.js");
  const start = owner.indexOf(startMarker);
  const end = owner.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `could not slice ${startMarker}`);
  return owner.slice(start, end);
}

function stripModel() {
  const source = ownerSlice("const CATEGORY_STRIP = [", "function businessInitials(name) {");
  return new Function(`const window = {};\n${source}\nreturn { CATEGORY_STRIP, categoryGroupFor, matchesCategorySelection };`)();
}

function cardSource() {
  const owner = read("owner.js");
  const start = owner.indexOf("grid.innerHTML = visibleBusinesses.map(b => {");
  assert.ok(start > 0, "the directory card template moved");
  return owner.slice(start, owner.indexOf('}).join("");', start));
}

function categories() {
  return new Function(`${ownerSlice("const CATEGORIES = [", "];")}];\nreturn CATEGORIES;`)();
}

test("the hero puts the question and one search row above the directory", () => {
  const index = read("index.html");
  const header = index.slice(index.indexOf("<header class=\"sf-app-header"), index.indexOf("</header>"));
  assert.match(header, /<h1 class="sf-hero-title sf-hero-question pb-2\.5">What are you looking for\?<\/h1>/);
  assert.match(header, /class="sf-search-row pb-3\.5"/);
  assert.match(header, /placeholder="I am looking for\.\.\."/);
  assert.match(header, /id="filter-location"/);
  assert.match(header, /<option value="">All Nigeria<\/option>/);
  assert.match(header, /onchange="handleLocationFilterChange\(this\.value\)"/);
  assert.match(header, /id="nav-actions"/);
  assert.ok(header.indexOf("id=\"filter-location\"") < header.indexOf("id=\"search-input\""), "the location pill sits left of the search field");
  assert.ok(header.indexOf("What are you looking for?") < header.indexOf("sf-search-row"), "the question sits above the search row");
});

test("the header is a deep navy block with the emerald pin and a My Dashboard pill", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /\.sf-app-header \{[\s\S]*?background: linear-gradient\(135deg, #0F1E36, #0B172A\);[\s\S]*?border-bottom-left-radius: 20px;[\s\S]*?border-bottom-right-radius: 20px;/, "navy hero keeps its rounded bottom corners");
  const headerRule = index.slice(index.indexOf(".sf-app-header {"), index.indexOf("}", index.indexOf(".sf-app-header {")));
  assert.doesNotMatch(headerRule, /#1D4ED8/, "the bright blue hero background is gone");
  assert.match(index, /<symbol id="brand-pin-check"[\s\S]*?fill="currentColor"[\s\S]*?stroke="#FFFFFF"/);
  assert.match(index, /sf-brand-mark[\s\S]*?<use href="#brand-pin-check"><\/use>/);
  assert.match(index, /text-\[15px\] font-extrabold tracking-tight text-white sm:text-xl">Swift Find HQ</);
  assert.match(owner, /const dashboardButton = \(action\) => `<button type="button" onclick="\$\{action\}" class="[^"]*rounded-full border border-slate-500\/80[^"]*">My Dashboard<\/button>`/, "the dashboard pill is outlined in dark slate");
  assert.match(owner, /nav\.innerHTML = dashboardButton\("goToDashboard\(\)"\);/);
  assert.match(owner, /nav\.innerHTML = dashboardButton\("openAuth\(false\)"\);/);
  assert.doesNotMatch(owner, /const listButton = /, "the top bar keeps one pill; listing lives in the Sell tab");
});

test("the active filter pill is emerald and the card CTAs keep emerald vs royal blue", () => {
  const index = read("index.html");
  assert.match(index, /\.sf-filter-pill\[aria-selected="true"\] \{\s*background: #109B5A;\s*border-color: #109B5A;\s*color: #fff;/);
  assert.match(index, /\.sf-card-cta--whatsapp \{ background: #109B5A; \}/);
  assert.match(index, /\.sf-card-cta--call \{ background: #2855A1; \}/);
  assert.match(index, /\.sf-brand-mark \{[\s\S]*?rgba\(16, 155, 90, 0\.18\)/, "the pin mark keeps an emerald tint on navy");
});

test("the Home and Saved tabs return to the national first page", () => {
  const owner = read("owner.js");
  // One navigation brings the address bar, the views and the grid back home.
  assert.match(owner, /function resetDirectoryToHomeRoute\(\) \{\n  sfRouter\.navigate\("\/", \{ replace: true, reason: "home" \}\);/);
  assert.match(owner, /sfRouter\.navigate\("\/", \{ replace: true, reason: "home" \}\);\n  window\.refreshDirectoryFromServer\?\.\(\{ reset: true \}\)/);
  const home = owner.slice(owner.indexOf('if (tab === "home")'), owner.indexOf('if (tab === "sell")'));
  assert.match(home, /resetDirectoryToHomeRoute\(\);/);
  assert.equal((home.match(/resetDirectoryToHomeRoute\(\);/g) || []).length, 2, "Home and Saved both reset");
});

test("the location picker is dynamic and defaults to All Nigeria", () => {
  const owner = read("owner.js");
  assert.match(owner, /function populateLocationOptions\(force = false\)/);
  assert.match(owner, /option\("", "All Nigeria"\)/);
  assert.match(owner, /countries\.map\(country => option\(`country:\$\{country\}`, country\)\)/);
  assert.match(owner, /cities\.map\(city => option\(`city:\$\{city\}`, city\)\)/);
  assert.match(owner, /window\.handleLocationFilterChange = \(value\) => \{/);
  assert.match(owner, /window\.syncLocationFilterFromRoute = \(\) => \{/);
  // the picker is refreshed whenever the catalogue or a route changes
  assert.match(owner, /if \(current && countries\.has\(current\)\) countrySelect\.value = current;\n  populateLocationOptions\(\);/);
  assert.match(owner, /hubSelect\.classList\.toggle\("hidden", !country \|\| cities\.size === 0\);\n  populateLocationOptions\(\);/);
  // The router hands the renderer an already-parsed route.
  assert.match(owner, /function renderDirectoryRoute\(\{ route, gen \}\) \{/);
  assert.match(owner, /applyDirectoryRoute\(route\);\n  renderCategoryStrip\(\);\n  populateLocationOptions\(\);/);
  // a deep link such as /onitsha must survive the option rebuild
  assert.match(
    owner,
    /select\.value = "";\n  \}\n  \/\/ The rebuild resets the pill[\s\S]*?window\.syncLocationFilterFromRoute\?\.\(\);/,
    "populateLocationOptions re-applies the routed city"
  );
});

test("the home grid is four category tiles per row on the off-white page", () => {
  const index = read("index.html");
  assert.match(index, /<div id="category-grid" class="sf-cat-grid" role="tablist"/);
  assert.match(index, /\.sf-cat-grid \{\s*display: grid;\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);\s*gap: 0\.5rem;/, "four columns");
  assert.match(index, /\.sf-cat-tile \{[\s\S]*?background: #fff;/);
  assert.match(index, /\.sf-cat-tile\[aria-selected="true"\] \{[\s\S]*?#1D4ED8/);
  assert.match(index, /\.sf-cat-icon--indigo \{ background: #EEF2FF; color: #1D4ED8; \}/);
  assert.match(index, /\.sf-cat-icon--orange \{ background: #FFF7ED; color: #EA580C; \}/);
  assert.match(index, /<body class="sf-has-bottom-nav bg-\[#F8FAFC\]/, "the page background is #F8FAFC");
});

test("the category grid renders the eight requested tiles and filters on tap", () => {
  const owner = read("owner.js");
  assert.match(owner, /function renderCategoryStrip\(\)/);
  assert.match(owner, /aria-selected="\$\{selected \? "true" : "false"\}" data-cat-tile=/);
  assert.match(owner, /window\.selectHomeCategory = \(tileId\) => \{/);
  const { HOME_CATEGORY_TILES } = new Function(
    `const CATEGORY_GROUP_PREFIX = "group:";\n${owner.slice(owner.indexOf("const HOME_CATEGORY_TILES = ["), owner.indexOf("function renderCategoryStrip()"))}\nreturn { HOME_CATEGORY_TILES };`
  )();
  const labels = HOME_CATEGORY_TILES.map(tile => tile.label);
  assert.deepEqual(labels, [
    "List Shop", "Trending", "Vehicles & Parts", "Phones & Tablets",
    "Electronics", "Fashion", "Services", "Supermarkets"
  ]);
  const { CATEGORY_STRIP } = stripModel();
  for (const tile of HOME_CATEGORY_TILES.filter(item => item.value)) {
    const group = tile.value.startsWith("group:") ? tile.value.slice(6) : "";
    const known = group ? CATEGORY_STRIP.some(entry => entry.id === group) : categories().includes(tile.value);
    assert.ok(known, `${tile.label} points at a filter that does not exist: ${tile.value}`);
  }
  assert.equal(HOME_CATEGORY_TILES.filter(tile => tile.action === "list").length, 1, "one tile opens the listing flow");
  assert.equal(HOME_CATEGORY_TILES.filter(tile => tile.action === "trending").length, 1, "one tile sorts by rating");
});

test("every stored category belongs to exactly one shelf", () => {
  const { CATEGORY_STRIP, matchesCategorySelection } = stripModel();
  const seen = new Map();
  for (const group of CATEGORY_STRIP) {
    for (const category of group.categories) {
      assert.ok(!seen.has(category), `${category} appears in ${seen.get(category)} and ${group.label}`);
      seen.set(category, group.label);
    }
  }
  const { CATEGORY_STRIP: groups } = stripModel();
  for (const category of categories()) {
    assert.ok(seen.has(category), `${category} is not reachable from the strip`);
    const group = groups.find((entry) => entry.label === seen.get(category));
    assert.ok(
      matchesCategorySelection({ category }, `group:${group.id}`),
      `${category} does not match the ${group.label} chip`
    );
  }
  assert.equal(matchesCategorySelection({ category: "Restaurants & Food" }, ""), true);
  assert.equal(matchesCategorySelection({ category: "Restaurants & Food" }, "group:restaurants"), true);
  assert.equal(matchesCategorySelection({ category: "Supermarket & Provisions" }, "group:restaurants"), false);
  assert.equal(matchesCategorySelection({ category: "Pharmacy & Patent Medicine" }, "Pharmacy & Patent Medicine"), true);
});

test("a shelf filter reaches Supabase as an IN list and survives the URL", () => {
  const owner = read("owner.js");
  const db = read("supabase/db.js");
  assert.match(owner, /const group = categoryGroupFor\(category\);/);
  assert.match(owner, /categories: group \? group\.categories : \[\]/);
  assert.match(owner, /if \(needle\.startsWith\("group-"\)\)/);
  assert.match(db, /categories = \[\]/);
  assert.match(db, /builder\.in\("category", categoryList\)/);
  assert.match(owner, /\(!cat \|\| matchesCategorySelection\(b, cat\)\)/);
});

test("cards use a single-column mobile list inside a clean white container", () => {
  const index = read("index.html");
  const card = cardSource();
  assert.match(index, /id="directory-grid" class="shops-grid"\s*>/, "the list grid is the shops-grid");
  assert.match(index, /\.shops-grid \{\s*display: grid;\s*grid-template-columns: 1fr;\s*gap: 14px;/, "one column of full-width cards");
  assert.match(card, /class="sf-listing-card group flex flex-col overflow-hidden rounded-xl border border-\[#E2E8F0\] bg-white p-0/, "white rounded container with a full-bleed banner");
  // Every listing gets the generated brand banner, so no shop depends on an
  // owner uploading artwork, and the old gradient placeholder is gone.
  assert.match(card, /renderBusinessBanner\(b, \{ variant: isProfileRoute \? "profile" : "card" \}\)/, "the card paints the auto-generated banner");
  assert.match(card, /<div class="px-\[18px\] pt-3">/, "the card body keeps the 18px gutter");
  assert.doesNotMatch(card, /sf-banner-pattern/, "no gradient placeholder banner");
  assert.doesNotMatch(card, /aspect-\[16\/10\]/, "no owner cover photo on the list row");
  const sheet = read("owner.js").slice(
    read("owner.js").indexOf("window.openShopDetailModal = async (businessId) => {"),
    read("owner.js").indexOf("window.closeShopDetailModal = () => {")
  );
  assert.match(sheet, /const storefrontPhoto = \//, "only a real https photo becomes the sheet cover");
  assert.match(sheet, /class="h-40 w-full rounded-xl border border-slate-100 object-cover"/);
});

test("the badge emblem is a white square with tone-matched icon and initials", () => {
  const owner = read("owner.js");
  const index = read("index.html");
  assert.match(owner, /if \(options\.variant === "badge"\) \{/);
  assert.match(owner, /class="sf-emblem-badge\$\{className\}" style="color:\$\{tone\.from\}"/);
  assert.match(index, /\.sf-emblem-badge \{[\s\S]*?background: #fff;/);
  assert.match(index, /\.sf-emblem-badge span \{ font-size: 11px; font-weight: 900;/);
});

test("card actions are the escrow pair: chat in-app, then pay into escrow", () => {
  const index = read("index.html");
  assert.match(index, /\.sf-card-cta \{[\s\S]*?width: 100%;[\s\S]*?height: 44px;[\s\S]*?border-radius: 8px;/);
  const card = cardSource();
  assert.match(card, /const contactAction = escrowCardActions\(b\);/);
  const ownerSource = read("owner.js");
  const action = ownerSource.slice(ownerSource.indexOf("function escrowCardActions("), ownerSource.indexOf("window.chatWithBusiness ="));
  assert.match(action, /data-chat-business=/, "the card starts an in-platform escrow chat");
  assert.match(action, /data-escrow-business=/, "the card opens the escrow storefront");
  assert.match(ownerSource.slice(ownerSource.indexOf("window.chatWithBusiness =")), /escrowCall\?\.\("startBusinessChat"/, "chat goes through the escrow gateway, not WhatsApp");
  assert.match(action, /data-escrow-business=/, "the buy button carries the business id");
  assert.match(ownerSource.slice(ownerSource.indexOf("window.buyFromBusiness")), /`\/vendor\/\$\{encodeURIComponent\(target\)\}`/, "buy opens the escrow storefront");
  // The seller's public number stays in the detail sheet, never on the card.
  assert.doesNotMatch(card, /listingWhatsAppUrl|wa\.me|listingTelUrl/, "no seller number on a directory card");
  assert.doesNotMatch(card, /sf-card-cta--map|View on Map/, "map-only listings are gone");
  // Claim, support and report are one tap away inside the sheet.
  const owner = read("owner.js");
  const sheet = owner.slice(
    owner.indexOf("window.openShopDetailModal = async (businessId) => {"),
    owner.indexOf("window.closeShopDetailModal = () => {")
  );
  assert.match(sheet, /data-claim-business="true"/);
  assert.match(sheet, /data-support-business-id/);
  assert.match(sheet, /data-report-business-id/);
});

test("the dashboard still lets owners publish a logo and a storefront photo", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /id="biz-logo" type="file" accept="image\/png,image\/jpeg,image\/webp" onchange="handleLogoUpload\(event\)"/);
  assert.match(index, /id="biz-photo"/);
  assert.match(owner, /const storefrontPhoto = \/\^https:/, "the sheet renders the published storefront photo");
});

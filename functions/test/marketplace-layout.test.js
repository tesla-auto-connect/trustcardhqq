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

test("the header puts search first, with an All Locations picker", () => {
  const index = read("index.html");
  const header = index.slice(index.indexOf("<header class=\"sf-app-header"), index.indexOf("</header>"));
  assert.match(header, /id="search-input"/);
  assert.match(header, /placeholder="Search pharmacies, mechanics, supermarkets\.\.\."/);
  assert.match(header, /id="filter-location"/);
  assert.match(header, /<option value="">All Locations<\/option>/);
  assert.match(header, /onchange="handleLocationFilterChange\(this\.value\)"/);
  assert.match(header, /id="nav-actions"/);
  assert.ok(header.indexOf("id=\"search-input\"") < header.indexOf("</form>"), "search sits inside the header form");
});

test("the header keeps the navy brand and the emerald list button", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /\.sf-app-header \{[\s\S]*?background: #0B172A;/);
  assert.match(index, /<symbol id="brand-pin-check"[\s\S]*?fill="currentColor"[\s\S]*?stroke="#FBBF24"/);
  assert.match(index, /sf-brand-mark[\s\S]*?<use href="#brand-pin-check"><\/use>/);
  assert.match(index, /text-\[14px\] font-extrabold tracking-tight text-white sm:text-xl">Swift Find HQ</);
  assert.match(owner, /const listButton = '<button type="button" onclick="startAddBusinessFlow\(\)"[^']*rounded-full bg-\[#109B5A\]/);
  assert.match(owner, /const dashboardButton = \(action\) => `<button type="button" onclick="\$\{action\}" class="[^"]*border border-white\/40[^"]*">My Dashboard<\/button>`/);
  assert.match(owner, /nav\.innerHTML = `\$\{guideButton\}\$\{dashboardButton\("showView\('dashboard'\)"\)\}\$\{listButton\}`/);
});

test("the location picker is dynamic and defaults to every location", () => {
  const owner = read("owner.js");
  assert.match(owner, /function populateLocationOptions\(force = false\)/);
  assert.match(owner, /option\("", "All Locations"\)/);
  assert.match(owner, /countries\.map\(country => option\(`country:\$\{country\}`, country\)\)/);
  assert.match(owner, /cities\.map\(city => option\(`city:\$\{city\}`, city\)\)/);
  assert.match(owner, /window\.handleLocationFilterChange = \(value\) => \{/);
  assert.match(owner, /window\.syncLocationFilterFromRoute = \(\) => \{/);
  // the picker is refreshed whenever the catalogue or a route changes
  assert.match(owner, /if \(current && countries\.has\(current\)\) countrySelect\.value = current;\n  populateLocationOptions\(\);/);
  assert.match(owner, /hubSelect\.classList\.toggle\("hidden", !country \|\| cities\.size === 0\);\n  populateLocationOptions\(\);/);
  assert.match(owner, /applyDirectoryRoute\(parseDirectoryRoute\(\)\);\n  renderCategoryStrip\(\);\n  populateLocationOptions\(\);/);
});

test("the category strip floats white cards with gradient badges and an emerald active ring", () => {
  const index = read("index.html");
  assert.match(index, /<div id="category-strip" class="sf-category-strip" role="tablist"/);
  assert.match(index, /\.sf-category-strip \{[\s\S]*?overflow-x: auto;/);
  assert.match(index, /\.sf-category-chip \{[\s\S]*?background: #fff;/);
  assert.match(index, /\.sf-category-chip\[aria-selected="true"\] \{[\s\S]*?#059669/);
  assert.match(index, /\.sf-category-badge \{[\s\S]*?border-radius: 9999px;/);
});

test("the strip renders curated shelves with an active state", () => {
  const owner = read("owner.js");
  assert.match(owner, /function renderCategoryStrip\(\)/);
  assert.match(owner, /aria-selected="\$\{selected \? "true" : "false"\}"/);
  assert.match(owner, /linear-gradient\(135deg, \$\{tone\.from\}, \$\{tone\.to\}\)/);
  assert.match(owner, /window\.selectCategoryChip = \(value\) => \{/);
  const { CATEGORY_STRIP } = stripModel();
  const labels = CATEGORY_STRIP.map((group) => group.label);
  for (const label of ["All", "Supermarkets", "Restaurants", "Auto & Parts", "Pharmacy", "Electronics", "Real Estate", "Fashion", "Services"]) {
    assert.ok(labels.includes(label), `missing strip label ${label}`);
  }
  assert.equal(CATEGORY_STRIP[0].id, "", "the first chip clears the filter");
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
  assert.match(index, /\.shops-grid \{\s*display: grid;\s*grid-template-columns: 1fr;\s*gap: 16px;/, "one column, 16px gap");
  assert.match(index, /@media \(min-width: 768px\) \{\s*\.shops-grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(card, /class="sf-listing-card group flex flex-col overflow-hidden rounded-xl border border-\[#E2E8F0\] bg-white p-\[18px\]/, "white rounded container");
  // The storefront photo and the trust ledger moved into the detail sheet, so
  // the list row stays a clean text card with a single action button.
  assert.doesNotMatch(card, /sf-banner-pattern/, "no gradient placeholder banner");
  assert.doesNotMatch(card, /aspect-\[16\/10\]/, "no cover photo on the list row");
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

test("card actions are one full-width button that keeps its tracking hooks", () => {
  const index = read("index.html");
  assert.match(index, /\.sf-card-cta \{[\s\S]*?width: 100%;[\s\S]*?height: 44px;[\s\S]*?border-radius: 8px;/);
  const card = cardSource();
  assert.match(card, /data-listing-channel="whatsapp"[\s\S]*?data-engagement-type="whatsapp_click"/);
  assert.match(card, /data-listing-channel="call"[\s\S]*?data-engagement-type="call_click"/);
  assert.match(card, /sf-card-cta sf-card-cta--whatsapp[\s\S]*?Chat on WhatsApp/);
  assert.match(card, /sf-card-cta sf-card-cta--call[\s\S]*?Call Now/);
  assert.match(card, /sf-card-cta sf-card-cta--map[\s\S]*?View on Map \/ Claim Shop/);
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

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
  assert.match(index, /\.sf-app-header \{[\s\S]*?background: #0A1128;/);
  assert.match(index, /<symbol id="brand-pin-check"[\s\S]*?fill="currentColor"[\s\S]*?stroke="#FBBF24"/);
  assert.match(index, /sf-brand-mark[\s\S]*?<use href="#brand-pin-check"><\/use>/);
  assert.match(index, /text-\[14px\] font-extrabold tracking-tight text-white sm:text-xl">Swift Find HQ</);
  assert.match(owner, /const listButton = '<button type="button" onclick="startAddBusinessFlow\(\)"[^']*rounded-full bg-\[#059669\]/);
  assert.match(owner, />My Dashboard<\/button>\$\{listButton\}/);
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

test("cards use a 2-up mobile grid and a photo-or-gradient banner", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /id="directory-grid" class="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"/);
  const card = cardSource();
  assert.match(card, /aspect-\[16\/10\]/);
  assert.match(card, /const bannerPhoto = String\(b\.photo \|\| ""\)\.trim\(\) \|\| businessLogoSrc\(b\);/);
  assert.match(card, /class="h-full w-full object-cover transition duration-300 group-hover:scale-\[1\.04\]"/);
  assert.match(card, /background-image:linear-gradient\(135deg, \$\{bannerTone\.from\}, \$\{bannerTone\.to\}\)/);
  assert.match(card, /sf-banner-pattern/);
  assert.match(card, /sf-status-pill absolute left-2 top-2/);
  assert.match(card, /#10b981/, "verified pill dot is emerald");
  assert.match(card, /#f59e0b/, "unclaimed pill dot is amber");
  assert.match(card, /rounded-2xl border bg-white/, "16px corners");
});

test("the badge emblem is a white square with tone-matched icon and initials", () => {
  const owner = read("owner.js");
  const index = read("index.html");
  assert.match(owner, /if \(options\.variant === "badge"\) \{/);
  assert.match(owner, /class="sf-emblem-badge\$\{className\}" style="color:\$\{tone\.from\}"/);
  assert.match(index, /\.sf-emblem-badge \{[\s\S]*?background: #fff;/);
  assert.match(index, /\.sf-emblem-badge span \{ font-size: 11px; font-weight: 900;/);
});

test("card actions stay pill-shaped and keep their tracking hooks", () => {
  const owner = read("owner.js");
  const index = read("index.html");
  assert.match(index, /\.sf-card-pill \{[\s\S]*?border-radius: 9999px;/);
  const card = cardSource();
  assert.match(card, /data-listing-channel="whatsapp"[\s\S]*?data-engagement-type="whatsapp_click"/);
  assert.match(card, /data-listing-channel="call"[\s\S]*?data-engagement-type="call_click"/);
  assert.match(card, /sf-card-pill sf-card-action min-w-0 flex-1 overflow-hidden bg-\[#0A1128\] text-white/);
  assert.match(card, /data-claim-business="true"/);
  assert.match(card, /data-support-business-id/);
  assert.match(card, /data-report-business-id/);
});

test("the dashboard still lets owners publish a logo and a storefront photo", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /id="biz-logo" type="file" accept="image\/png,image\/jpeg,image\/webp" onchange="handleLogoUpload\(event\)"/);
  assert.match(index, /id="biz-photo"/);
  assert.match(owner, /bannerPhoto = String\(b\.photo \|\| ""\)\.trim\(\) \|\| businessLogoSrc\(b\)/);
});

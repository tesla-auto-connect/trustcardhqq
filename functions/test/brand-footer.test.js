const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function indexSection(startMarker, endMarker) {
  const index = read("index.html");
  const start = index.indexOf(startMarker);
  const end = index.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `could not slice ${startMarker}`);
  return index.slice(start, end);
}

function ownerFunction(name, endMarker) {
  const owner = read("owner.js");
  const start = owner.indexOf(name);
  assert.ok(start > 0, `could not find ${name}`);
  return owner.slice(start, owner.indexOf(endMarker, start));
}

function sliceSource(owner, startMarker, endMarker) {
  const start = owner.indexOf(startMarker);
  const end = owner.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `could not slice ${startMarker}`);
  return owner.slice(start, end);
}

function africaSource(owner) {
  const start = owner.indexOf("const AFRICA_COUNTRIES = [");
  return owner.slice(start, owner.indexOf("];", start) + 2);
}

function sliceSource(owner, startMarker, endMarker) {
  const start = owner.indexOf(startMarker);
  const end = owner.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `could not slice ${startMarker}`);
  return owner.slice(start, end);
}

function africaSource() {
  const geo = read("scripts/africa_geo.mjs");
  const start = geo.indexOf("export const AFRICA_COUNTRIES = [");
  return geo.slice(start, geo.indexOf("];", start) + 2).replace("export ", "");
}

// The flag constants are hoisted above the init that paints the row, so the
// tests have to lift them out by name instead of slicing one contiguous block.
function flagConstants(owner) {
  const start = owner.indexOf("const FOOTER_FLAG_PRIORITY");
  const priority = owner.slice(start, owner.indexOf("\n", start));
  const artStart = owner.indexOf("const FOOTER_FLAG_ART = {", start);
  const art = owner.slice(artStart, owner.indexOf("\n};", artStart) + 3);
  return `${priority}\n${art}`;
}

function flagHelpers(owner) {
  return sliceSource(owner, "function footerFlagCountries()", "window.startClaimListingFromFooter");
}

function flagModel() {
  const owner = read("owner.js");
  const window = { syncFooterCountryFlags: () => {} };
  return new Function(
    "window",
    `${africaSource()}\n${flagConstants(owner)}\n${flagHelpers(owner)}
return { FOOTER_FLAG_PRIORITY, FOOTER_FLAG_ART, footerFlagCountries, flagGradient, filterDirectoryByCountry: window.filterDirectoryByCountry };`
  )(window);
}

test("the header logo is an emerald pin with a white check and Swift Find HQ wording", () => {
  const index = read("index.html");
  assert.match(index, /<symbol id="brand-pin-check" viewBox="0 0 24 24" fill="none">/);
  assert.match(index, /<path d="M12 2\.2[^"]*" fill="currentColor"\/>/);
  assert.match(index, /<path d="M8\.85 9\.15l2\.15 2\.15 4\.15-4\.15" stroke="#FFFFFF"/);

  const header = indexSection('<header class="sf-app-header', "</header>");
  assert.match(header, /<span class="sf-brand-mark" aria-hidden="true"><svg class="h-\[26px\] w-\[26px\] text-\[#109B5A\]"/);
  assert.match(header, /<use href="#brand-pin-check"><\/use>/);
  assert.match(header, /font-extrabold tracking-tight text-white sm:text-xl">Swift Find HQ</);
  assert.doesNotMatch(header, />SF</, "the lettered mark is gone");
});

test("the sign-in view is a centred white card with the same logo and bold legal links", () => {
  const index = read("index.html");
  const auth = indexSection('<section id="view-auth"', "</section>");

  assert.match(auth, /<div class="mx-auto flex min-h-\[62vh\] w-full max-w-md items-center justify-center">/);
  assert.match(auth, /<div class="sf-auth-card w-full p-6 sm:p-7">/);
  assert.match(auth, /<span class="sf-auth-mark" aria-hidden="true"><svg class="h-9 w-9 text-emerald-600"[\s\S]*?<use href="#brand-pin-check"><\/use>/);
  assert.match(auth, /id="auth-title">Sign in to Swift Find HQ</);
  assert.match(auth, /id="auth-email" type="email"/);
  assert.match(auth, /id="auth-password" type="password"/);
  assert.match(auth, /id="auth-submit-btn"/);
  assert.doesNotMatch(auth, /google/i, "email and password stay the only providers");
  assert.match(auth, /onclick="openLegalModal\('termsModal'\)" class="font-bold[^"]*">Terms of Service</);
  assert.match(auth, /onclick="openLegalModal\('privacyModal'\)" class="font-bold[^"]*">Privacy Policy</);

  assert.match(index, /\.sf-auth-card \{[\s\S]*?background: #fff;/);
  assert.match(index, /\.sf-auth-input:focus \{[\s\S]*?border-color: #059669;/);
});

test("the auth card copy follows the sign-in and sign-up modes", () => {
  const openAuth = ownerFunction("window.openAuth = (signup = true, intent = null) => {", "window.sendPasswordReset");
  assert.match(openAuth, /signup \? "Create your Swift Find HQ account" : "Sign in to Swift Find HQ"/);
  assert.match(openAuth, /const subtitle = document\.getElementById\("auth-subtitle"\);/);
  assert.match(read("owner.js"), /let isSignupMode = false;/, "the card opens in sign-in mode");
});

test("the footer is a midnight-navy block with an expandable explore panel", () => {
  const index = read("index.html");
  const footer = indexSection("<!-- FOOTER -->", "</footer>");

  assert.match(index, /\.sf-footer \{ background: #0F172A; \}/);
  assert.match(footer, /class="sf-footer px-4 pb-20 pt-8 text-slate-300 sm:px-6"/);
  assert.match(footer, /id="footer-explore-toggle" aria-expanded="false" aria-controls="footer-explore-panel" onclick="toggleFooterExplore\(\)"/);
  assert.match(footer, /Explore Cities &amp; Categories/);
  assert.match(footer, /<div id="footer-explore-panel" class="hidden border-t border-white\/10 px-4 py-4">/);
  assert.match(footer, /<nav aria-label="Browse cities"[\s\S]*?<a href="\/lagos"/);
  assert.match(footer, /<nav aria-label="Browse categories"[\s\S]*?<a href="\/category\/pharmacy-patent-medicine"/);
  assert.match(read("owner.js"), /window\.toggleFooterExplore = \(\) => \{/);
});

test("the footer link grid is two columns of bold white links", () => {
  const index = read("index.html");
  const footer = indexSection("<!-- FOOTER -->", "</footer>");
  const nav = footer.slice(footer.indexOf('<nav aria-label="Swift Find HQ links"'), footer.indexOf("</nav>", footer.indexOf('<nav aria-label="Swift Find HQ links"')));

  assert.match(nav, /class="grid max-w-2xl grid-cols-2 gap-x-6 gap-y-2\.5 text-\[13px\]"/);
  for (const label of ["About Swift Find", "Terms of Service", "Privacy Policy", "WhatsApp Support", "Email Us", "Guide Manual", "List Your Business", "Claim a Listing", "Marketplace", "Messages", "Notifications", "Sell free", "Photo Credits"]) {
    assert.match(nav, new RegExp(`class="sf-footer-link">${label}<\\/a>`), `missing footer link ${label}`);
  }
  assert.equal(nav.match(/class="sf-footer-link"/g).length, 13);
  assert.match(index, /\.sf-footer-link \{\s*font-weight: 700;\s*color: #fff;/);
  assert.match(nav, /onclick="startAddBusinessFlow\(\)" class="sf-footer-link">List Your Business</);
  assert.match(nav, /onclick="startClaimListingFromFooter\(\)" class="sf-footer-link">Claim a Listing</);
});

test("the country flag row scrolls horizontally with painted flags and ISO codes", () => {
  const index = read("index.html");
  const footer = indexSection("<!-- FOOTER -->", "</footer>");
  assert.match(footer, /<div id="footer-country-flags" class="sf-flag-row mt-2" role="group"/);
  assert.match(index, /\.sf-flag-row \{[\s\S]*?overflow-x: auto;/);
  assert.match(index, /\.sf-flag-badge \{[\s\S]*?height: 60px;[\s\S]*?border-radius: 17px;/);
  assert.match(index, /\.sf-flag-art \{[\s\S]*?background-image: var\(--flag-bg/);
  assert.doesNotMatch(read("owner.js"), /127397/, "flags are painted, not emoji");

  const owner = read("owner.js");
  assert.match(owner, /function renderFooterCountryFlags\(\)/);
  assert.match(owner, /style="--flag-bg: \$\{flagGradient\(country\.iso2\)\}"/);
  assert.match(owner, /<span class="sf-flag-code">\$\{escapeHtml\(country\.iso2\)\}<\/span>/);
  assert.match(owner, /onclick="filterDirectoryByCountry\(this\.dataset\.countryFlag\)"/);
  assert.match(owner, /renderCategoryStrip\(\);\n  populateLocationOptions\(\);\n  renderFooterCountryFlags\(\);/);
});

test("the flag row leads with the codes the task names", () => {
  const { FOOTER_FLAG_PRIORITY, footerFlagCountries } = flagModel();
  for (const code of ["NG", "GH", "KE", "CI", "UG", "TZ", "ZA", "CM", "RW"]) {
    assert.ok(FOOTER_FLAG_PRIORITY.includes(code), `${code} is missing from the flag row`);
  }
  const countries = footerFlagCountries();
  assert.deepEqual(countries.slice(0, 9).map((country) => country.iso2), ["NG", "GH", "KE", "CI", "UG", "TZ", "ZA", "CM", "RW"]);
  assert.equal(new Set(countries.map((country) => country.iso2)).size, countries.length, "no duplicate flags");
  assert.ok(countries.length >= 50, "the whole African country list scrolls in");
});

test("tapping a flag filters the directory by that country", () => {
  const owner = read("owner.js");
  const calls = [];
  const selects = {};
  const element = (id) => (selects[id] = { id, value: "", scrollIntoView: () => calls.push(`scroll:${id}`) });
  const document = { getElementById: (id) => selects[id] || element(id) };
  const window = {
    showView: (view) => calls.push(`view:${view}`),
    switchMarketplaceView: (view) => calls.push(`tab:${view}`),
    handleDirectoryFilterChange: () => calls.push("filter")
  };
  const model = new Function(
    "document",
    "window",
    "escapeHtml",
    "stableHash",
    "currentDirectoryRoute",
    `${africaSource()}\n${flagConstants(owner)}\n${flagHelpers(owner)}
return { renderFooterCountryFlags, flagGradient, filterDirectoryByCountry: window.filterDirectoryByCountry };`
  )(document, window, (value) => String(value), () => 7, { country: "", city: "" });

  assert.match(model.flagGradient("NG"), /^linear-gradient\(90deg, #008751/);
  assert.ok(model.flagGradient("XX").startsWith("linear-gradient(135deg, hsl("), "unknown codes fall back to a painted tile");

  const row = { dataset: {}, innerHTML: "", querySelectorAll: () => [] };
  selects["footer-country-flags"] = row;
  model.renderFooterCountryFlags();
  assert.match(row.innerHTML, /data-country-flag="Nigeria"/);
  assert.match(row.innerHTML, /<span class="sf-flag-code">NG<\/span>/);
  assert.match(row.innerHTML, /--flag-bg: linear-gradient/);
  assert.equal(row.dataset.rendered, "true");

  selects["filter-country"] = { value: "" };
  selects["filter-state"] = { value: "Lagos State" };
  selects["filter-hub"] = { value: "Ikeja" };
  model.filterDirectoryByCountry("Ghana");
  assert.equal(selects["filter-country"].value, "Ghana");
  assert.equal(selects["filter-state"].value, "");
  assert.equal(selects["filter-hub"].value, "");
  assert.ok(calls.includes("filter"), "the route handler runs after the country changes");
  assert.ok(calls.includes("view:home"));
});

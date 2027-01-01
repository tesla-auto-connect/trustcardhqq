const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function postProductView() {
  const index = read("index.html");
  const start = index.indexOf('id="view-post-product"');
  assert.ok(start > 0, "the dedicated post product view moved");
  return index.slice(start, index.indexOf("<!-- VIEW 2", start));
}

test("the Post Product button opens a dedicated page instead of an in-page jump", () => {
  const index = read("index.html");
  assert.match(index, /id="post-product-cta"[^>]*onclick="startPostProductFlow\(\)"/);
  assert.doesNotMatch(index, /href="#"[^>]*>\s*\+?\s*Post Product/i, "the CTA must not be a placeholder link");

  // The page is a router route, so one call both writes the URL and paints it.
  const owner = read("owner.js");
  const route = owner.slice(owner.indexOf("window.goToPostProduct = () => {"));
  assert.match(route.slice(0, 300), /sfRouter\.navigate\("\/post-product", \{ reason: "post-product" \}\)/);
});

test("/post-product parses as its own route, not a city filter", () => {
  const routes = read("services/routes.mjs");
  const parseStart = routes.indexOf("function parseRoute(pathname = \"/\", search = \"\") {");
  assert.ok(parseStart > -1, "parseRoute moved; update this test");
  const parse = routes.slice(parseStart, routes.indexOf("\n  }", parseStart));
  assert.match(parse, /segments\[0\] === "post-product"/);
  assert.match(parse, /route\.postProduct = true/);
  assert.ok(
    parse.indexOf('segments[0] === "post-product"') < parse.indexOf("cityLookup("),
    "the post product guard must run before the city fallback"
  );
  assert.match(routes, /postProduct: false,/);
  assert.match(routes, /if \(route\.postProduct\) return "post-product";/);
});

test("every field the form promises is on the page", () => {
  const view = postProductView();
  const required = {
    "pp-title": /placeholder="Dell Latitude 7490/,
    "pp-category": /<select id="pp-category"/,
    "pp-price": /id="pp-price"/,
    "pp-condition": /id="pp-condition"/,
    "pp-desc": /<textarea id="pp-desc"/,
    "pp-location": /id="pp-location"/,
    "pp-whatsapp": /id="pp-whatsapp"/,
    "pp-photo": /id="pp-photo"[^>]*type="file"/
  };
  Object.entries(required).forEach(([id, pattern]) => {
    assert.ok(view.includes(`id="${id}"`), `missing field ${id}`);
    assert.match(view, pattern, `${id} lost its input type or placeholder`);
  });
  assert.match(view, /onsubmit="submitPostProduct\(event\)"/);
  assert.match(view, /Category|category/);
  assert.match(view, /WhatsApp/);
});

test("the page shows a sign-in gate and comes back after login", () => {
  const view = postProductView();
  assert.match(view, /id="post-product-gate"/);
  assert.match(view, /id="post-product-gate-auth"[^>]*onclick="openAuth\(false\)"/);

  // The router, not the Firebase callback, repaints the page after sign-in: the
  // callback hands one landing to the router and paints nothing itself.
  const owner = read("owner.js");
  const renderer = owner.slice(owner.indexOf("function renderDirectoryRoute("), owner.indexOf("function renderResolvedRoute("));
  assert.match(renderer, /window\.showView\?\.\("post-product"\)/);
  assert.match(renderer, /renderPostProductPage\(\)/);
  assert.match(renderer, /if \(currentDirectoryRoute\.postProduct\) \{/);
  const authStart = owner.indexOf("onAuthStateChanged(auth, (user) => {");
  const auth = owner.slice(authStart, authStart + 2600);
  assert.match(auth, /sfRouter\.landAfterSignIn\(\)/);
  assert.doesNotMatch(auth, /showView\("post-product"\)/, "a second redirect inside the callback shakes the screen");
});

test("submitting needs auth, a claimed shop and a valid WhatsApp number", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("window.submitPostProduct = async (event) => {");
  assert.ok(start > 0);
  const source = owner.slice(start, owner.indexOf("window.postProduct = async", start));
  assert.match(source, /if \(!currentUser\)[\s\S]*openAuth\(false\)/);
  assert.match(source, /whatsAppMobileNumber\(whatsapp\)/);
  assert.match(source, /CATEGORIES\.includes\(category\)/);
  assert.match(source, /PRODUCT_CONDITIONS\.includes\(condition\)/);
  assert.match(source, /price >= 1000/);
  assert.match(source, /publishProductListing\(/);
});

test("the dashboard and the dedicated page share one product write path", () => {
  const owner = read("owner.js");
  assert.equal((owner.match(/async function publishProductListing\(/g) || []).length, 1);
  assert.equal(
    (owner.match(/addDoc\(collection\(db, "products"\)/g) || []).length,
    1,
    "product creation must go through publishProductListing only"
  );
  const dashboard = owner.slice(owner.indexOf("window.postProduct = async"), owner.indexOf("// --- Module 7"));
  assert.match(dashboard, /publishProductListing\(\{/);
  const page = owner.slice(owner.indexOf("window.submitPostProduct = async"));
  assert.match(page.slice(0, 4000), /publishProductListing\(\{/);
});

test("a posted item carries its own location and WhatsApp for the feed card", () => {
  const owner = read("owner.js");
  const publish = owner.slice(owner.indexOf("async function publishProductListing("));
  const body = publish.slice(0, publish.indexOf("\nfunction populatePostProductCategories"));
  // The row itself is built in services/marketplace.mjs now; owner.js must pass
  // the item's own location and number into it.
  assert.match(body, /location: itemLocation/);
  assert.match(body, /whatsapp: contactWhatsApp/);
  assert.match(body, /whatsAppMobileNumber\(whatsapp \|\| resolvedBusiness\.whatsapp/);

  const draft = read("services/marketplace.mjs").slice(read("services/marketplace.mjs").indexOf("export function buildProductDraft("));
  assert.match(draft, /location,/, "the row keeps the item location");
  assert.match(draft, /contact_whatsapp: whatsapp/, "the row keeps the item WhatsApp");
  assert.match(draft, /business_city: location/, "the feed card reads business_city");

  const handlers = owner.slice(owner.indexOf("function attachProductFeedHandlers"));
  assert.match(
    handlers.slice(0, 1200),
    /whatsAppMobileNumber\(product\.contact_whatsapp/,
    "the feed WhatsApp button must prefer the item's own number"
  );
});

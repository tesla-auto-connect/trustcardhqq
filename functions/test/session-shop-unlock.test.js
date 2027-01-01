const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("/post-product decides from the session store, not from a stale mirror", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("async function renderPostProductPage");
  assert.ok(start > 0, "renderPostProductPage moved; update this test");
  const body = owner.slice(start, owner.indexOf("window.renderPostProductPage = renderPostProductPage;", start));

  assert.match(body, /if \(!session\.isResolved\(\)\)/, "the page must know when the provider has not answered");
  // The unresolved paint is a skeleton that reserves the form's height; the
  // sign-in card is only ever painted for a confirmed signed-out visitor.
  assert.match(body, /post-product-skeleton/, "the unresolved paint must reserve the form space");
  assert.match(body, /showSkeleton\(\)/);
  assert.match(body, /const user = session\.user\(\) \|\| currentUser \|\| null;/, "the signed-in user comes from the session");
  assert.match(body, /gate\.classList\.toggle\("hidden", canPost\)/);
  // A paint before the answer is exactly what produced the sign-in card under a
  // signed-in header, so the unresolved branch must return before it decides.
  const unresolved = body.slice(body.indexOf("if (!session.isResolved())"), body.indexOf("const user = session.user()"));
  assert.match(unresolved, /return;/);
});

test("the session subscription repaints the post-product page and the inventory gate", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("session.subscribe(({ user }) => {");
  assert.ok(start > 0);
  const body = owner.slice(start, owner.indexOf("});", start));
  assert.match(body, /if \(isPostProductViewOpen\(\)\) renderPostProductPage\(\);/);
  assert.match(body, /refreshInventoryGate\(\)\.catch/);
  assert.match(body, /const changed = currentUser\?\.uid !== next\?\.uid;/);
  // "nobody is signed in" is an answer too, so the guard must not short-circuit
  // the repaint when both sides are null.
  assert.doesNotMatch(body, /if \(currentUser\?\.uid === next\?\.uid\) return;/);
});

test("the signed-out headline is no longer the first paint", () => {
  const index = read("index.html");
  const start = index.indexOf('id="view-post-product"');
  const view = index.slice(start, index.indexOf("<!-- VIEW 2", start));
  const gate = view.slice(view.indexOf('id="post-product-gate"'), view.indexOf('id="post-product-form"'));
  assert.doesNotMatch(gate, />Sign in to post a product</, "the gate must not ship a signed-out headline");
  assert.match(gate, /Checking your account/);
  assert.match(gate, /id="post-product-gate-shop"[^>]*onclick="createMyShopNow\(event\)"/);
});

test("one click creates the shop and unlocks inventory", () => {
  const owner = read("owner.js");
  const shop = owner.slice(owner.indexOf("async function ensureDefaultShop("));
  const body = shop.slice(0, shop.indexOf("window.createMyShopNow"));
  assert.match(body, /ownerUid: user\.uid/, "the shop is created for the signed-in account");
  assert.match(body, /await setDoc\(ref, payload, \{ merge: true \}\)/);
  // The db function rejects any field outside OWNER_PROFILE_FIELDS, so the
  // default shop must not try to write claimed/trust_status/badge state.
  ["claimed:", "is_claimed:", "trust_status:", "verification_level:"].forEach((field) => {
    assert.ok(!body.includes(field), `the default shop must not write ${field}`);
  });
  assert.match(owner, /window\.createMyShopNow = async/);
  assert.match(owner, /ensureDefaultShop\(\{ auto: true \}\)/, "sign-up onboards the shop automatically");
});

test("the inventory panel unlocks itself instead of sitting on a static lock", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("async function refreshInventoryGate(");
  assert.ok(start > 0);
  const body = owner.slice(start, owner.indexOf("window.refreshInventoryGate", start));
  assert.match(body, /const unlocked = Boolean\(user && listing && isBusinessClaimed\(listing\)\)/);
  assert.match(body, /tools\.classList\.toggle\("hidden", !unlocked\)/);
  assert.match(body, /lock\.classList\.toggle\("hidden", unlocked\)/);
  assert.match(body, /inventory-unlock-btn/);
  assert.match(body, /Claim \/ Create My Shop Now/);

  const section = owner.slice(owner.indexOf("window.applyDashboardSection = (section"));
  assert.match(section.slice(0, 1600), /if \(active === "products"\) refreshInventoryGate\(\)/);
  assert.match(owner, /refreshInventoryGate\(\{ shop: initialListing \}\)/);
});

test("the AI catalogue button lives in the unlocked inventory tools", () => {
  const index = read("index.html");
  const tools = index.slice(index.indexOf('id="inventory-tools"'), index.indexOf('id="my-products-list"'));
  assert.match(tools, /id="ai-catalog-btn"[^>]*onclick="generateAiProducts\(event\)"/);
  assert.match(tools, /Generate AI Products &amp; Photos for My Category/);
  assert.match(tools, /onsubmit="postProduct\(event\)"/);
});

test("every product still goes through the single write path", () => {
  const owner = read("owner.js");
  assert.equal((owner.match(/addDoc\(collection\(db, "products"\)/g) || []).length, 1);
  const writer = owner.slice(owner.indexOf("async function writeCatalogPlan("));
  assert.match(writer.slice(0, 1400), /publishProductListing\(\{/);
  assert.match(writer.slice(0, 1800), /source: AI_CATALOG_SOURCE/);
});

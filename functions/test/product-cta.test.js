const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function feedMarkup() {
  const index = read("index.html");
  const start = index.indexOf('id="view-feed"');
  assert.ok(start > 0, "the products feed view moved");
  return index.slice(start, index.indexOf("</main>", start));
}

test("the products feed leads with an emerald + Post Product button", () => {
  const feed = feedMarkup();
  const buttonStart = feed.indexOf('id="post-product-cta"');
  assert.ok(buttonStart > 0, "the feed has no + Post Product button");
  const button = feed.slice(buttonStart, feed.indexOf("</button>", buttonStart));
  assert.match(button, /onclick="startPostProductFlow\(\)"/);
  assert.match(button, /\+ Post Product/);
  assert.match(button, /bg-emerald-(500|600)/, "the CTA must be emerald");
  assert.ok(buttonStart < feed.indexOf('id="products-feed-grid"'), "the CTA must sit above the grid");
  assert.ok(buttonStart < feed.indexOf('id="product-search"'), "the CTA must be the first thing in the feed");
  assert.match(button, /aria-label="Post a product to the marketplace"/);
});

test("an empty feed still offers the post button", () => {
  const feed = feedMarkup();
  const emptyStart = feed.indexOf('id="products-feed-empty"');
  assert.ok(emptyStart > 0);
  const empty = feed.slice(emptyStart, feed.indexOf("</div>", emptyStart));
  assert.match(empty, /startPostProductFlow\(\)/);
});

test("the post flow opens /post-product and sends guests through sign-in", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("window.startPostProductFlow = () => {");
  assert.ok(start > 0, "startPostProductFlow is missing");
  const source = owner.slice(start, owner.indexOf("};", start));

  assert.match(source, /window\.goToPostProduct\(\)/);
  assert.match(source, /if \(currentUser\) return;/);
  assert.match(source, /window\.openAuth\(false, "post-product"\)/, "the gate remembers the post page, not the dashboard");
  assert.doesNotMatch(source, /showView\("dashboard"\)/, "guests must land on the post page, not the dashboard");

  const routeStart = owner.indexOf("window.goToPostProduct = () => {");
  assert.ok(routeStart > 0, "goToPostProduct is missing");
  const route = owner.slice(routeStart, routeStart + 300);
  assert.match(route, /sfRouter\.navigate\("\/post-product", \{ reason: "post-product" \}\)/, "one call writes the URL and paints the page");
  const renderer = owner.slice(owner.indexOf("function renderDirectoryRoute("), owner.indexOf("function renderResolvedRoute("));
  assert.match(renderer, /window\.showView\?\.\("post-product"\)/);
  assert.match(renderer, /renderPostProductPage\(\)/);

  // The page itself explains the two free gates instead of failing silently.
  const page = owner.slice(owner.indexOf("async function renderPostProductPage"), owner.indexOf("window.renderPostProductPage"));
  assert.match(page, /isBusinessClaimed\(shop\)/);
  // Posting only needs a claimed shop. The NIN identity check moved to the
  // withdrawal step, so the post page must not gate on KYC again.
  assert.doesNotMatch(page, /sellerKyc\?\.kyc_status === "verified"/);
  assert.match(page, /post-product-gate-title/);
  assert.match(page, /post-product-gate-auth/);
  assert.match(page, /pp-location/);
  assert.match(page, /pp-whatsapp/);
});

test("the new owner.js and service worker builds are cache-busted", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  const version = index.match(/src="\/owner\.js\?v=(\d+)"/);
  assert.ok(version, "owner.js must be versioned in index.html");
  assert.match(index, new RegExp(`href="/owner\\.js\\?v=${version[1]}"`), "the modulepreload link must match the script tag");
  assert.ok(Number(version[1]) >= 67, `expected owner.js?v>=67, saw ${version[1]}`);
  const sw = Number((owner.match(/const SW_ASSET_VERSION = "(\d+)";/) || [])[1]);
  assert.ok(sw >= 20, `expected SW_ASSET_VERSION>=20, saw ${sw}`);
});

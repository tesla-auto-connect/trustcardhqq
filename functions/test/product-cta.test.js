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

test("the post flow sends guests to sign-in, the unclaimed to the claim panel, sellers to the form", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("window.startPostProductFlow = () => {");
  assert.ok(start > 0, "startPostProductFlow is missing");
  const source = owner.slice(start, owner.indexOf("};", start));

  assert.match(source, /if \(!currentUser\)/);
  assert.match(source, /window\.openAuth\(false\)/);
  assert.match(source, /sellerKyc\?\.kyc_status === "verified" \|\| ownerBusinessClaimed/);
  assert.match(source, /window\.showView\("dashboard"\)/);
  assert.match(source, /id="inventory-lock"|getElementById\("inventory-lock"\)/);
  assert.match(source, /revealInventoryForm\(\)/);

  const reveal = owner.slice(owner.indexOf("function revealInventoryForm"));
  assert.match(reveal, /getElementById\("inventory-panel"\)/);
  assert.match(reveal, /id="product-title"|getElementById\("product-title"\)/);
  assert.match(reveal, /scrollIntoView/);
  assert.match(reveal, /focus\(/);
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

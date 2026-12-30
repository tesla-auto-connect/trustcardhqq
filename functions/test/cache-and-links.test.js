const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function ownerSlice(startMarker, endMarker) {
  const owner = read("owner.js");
  const start = owner.indexOf(startMarker);
  assert.ok(start > 0, `${startMarker} moved; update this test`);
  const end = owner.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} moved; update this test`);
  return owner.slice(start, end);
}

test("the service worker is versioned, network-first for the shell and takes over at once", () => {
  const sw = read("sw.js");
  const assetVersion = /const SW_ASSET_VERSION = "(\d+)";/.exec(read("owner.js"))[1];
  assert.match(sw, new RegExp(`const SW_VERSION = new URL\\(self\\.location\\.href\\)\\.searchParams\\.get\\("v"\\) \\|\\| "${assetVersion}";`), "the unversioned fallback matches the current asset version");
  assert.match(sw, /const CACHE_NAME = `swiftfind-shell-v\$\{SW_VERSION\}`;/);
  assert.match(sw, /self\.skipWaiting\(\)/, "a new worker activates without waiting for every tab to close");
  assert.match(sw, /self\.clients\.claim\(\)/, "the new worker claims the open tabs");
  assert.match(sw, /keys\.filter\(\(key\) => key !== CACHE_NAME\)\.map\(\(key\) => caches\.delete\(key\)\)/, "old caches are dropped");
  assert.match(sw, /const NETWORK_FIRST_EXTENSIONS = \["\.js", "\.mjs", "\.css", "\.html", "\.json", "\.webmanifest"\];/);
  assert.match(sw, /if \(request\.mode === "navigate"\) return true;/, "a navigation never serves a stale build");
  assert.match(sw, /async function networkFirst\(request\)[\s\S]*?await fetch\(request\)[\s\S]*?cache\.put\(request, response\.clone\(\)\)/);
  assert.match(sw, /async function staleWhileRevalidate\(request\)/, "images still render instantly from the cache");
  assert.match(sw, /request\.mode === "navigate"[\s\S]*?cache\.match\("\/index\.html", \{ ignoreSearch: true \}\)/, "offline falls back to the shell");
});

test("owner.js registers the versioned worker and reloads once when it takes over", () => {
  const owner = read("owner.js");
  assert.match(owner, /const SW_ASSET_VERSION = "\d+";/);
  assert.match(owner, /navigator\.serviceWorker\.register\(`\/sw\.js\?v=\$\{SW_ASSET_VERSION\}`, \{ scope: "\/", updateViaCache: "none" \}\)/);
  assert.match(owner, /registration\.update\(\)/, "the browser is asked to check for a new worker");
  assert.match(owner, /navigator\.serviceWorker\.addEventListener\("controllerchange", \(\) => \{[\s\S]*?window\.location\.reload\(\);/);
});

test("index.html and owner.js agree on the asset version", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  const scriptVersion = index.match(/<script type="module" src="\/owner\.js\?v=(\d+)"><\/script>/);
  assert.ok(scriptVersion, "the module script is cache-busted");
  assert.match(index, new RegExp(`<link rel="modulepreload" href="/owner\\.js\\?v=${scriptVersion[1]}">`), "modulepreload keeps the same version");
});

test("a share link resolves the shop from Supabase before it is called dead", () => {
  const owner = read("owner.js");
  const resolver = ownerSlice("async function resolveListingBusiness(idOrSlug) {", "// A deleted or mistyped shop link");
  assert.match(resolver, /const cached = findDirectoryBusiness\(key\)/);
  assert.match(resolver, /getDoc\(doc\(db, "businesses", key\)\)/, "an id link asks Supabase directly");
  assert.match(resolver, /lookupDirectoryBusinessBySlug\(key\.replace\(\/\^\\\/\?\(business\|shop\)\\\/\/i, ""\)\)/, "a slug link falls back to the slug query");
  assert.match(resolver, /feedBusinessCache\.set\(business\.id, business\)/);
  assert.match(resolver, /if \(byId\.status === "fulfilled" && byId\.value\.exists\(\)\)/);

  const bootstrap = ownerSlice("const startDirectorySync = () => {", "loadStaticDirectoryFeed({ persist: true, merge: false })");
  assert.match(bootstrap, /resolveListingBusiness\(sharedBusinessId\)\.then\(\(shared\) => \{/);
  assert.match(bootstrap, /if \(cleanStaleListingUrl\(\)\) triggerDirectoryRender\(\);/);
  assert.doesNotMatch(bootstrap, /showToast\(/, "a dead link never raises a toast");
});

test("a dead shop link cleans the URL instead of trapping the buyer", () => {
  const cleanup = ownerSlice("function cleanStaleListingUrl() {", "// --- Shop detail sheet");
  assert.match(cleanup, /const listingKeys = \["biz", "id", "shop", "business"\];/);
  assert.match(cleanup, /window\.history\.replaceState\(null, "", target\)/);
  assert.match(cleanup, /currentDirectoryRoute\.businessSlug = "";/);
  assert.match(cleanup, /highlightedShopId = "";/);
  assert.match(cleanup, /return true;/);
});

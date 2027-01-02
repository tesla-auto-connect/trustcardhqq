const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function slice(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start > -1, `${startMarker} moved; update this test`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} moved; update this test`);
  return source.slice(start, end);
}

test("the boot dispatch is parked until the shell exists and then painted once", () => {
  const owner = read("owner.js");

  // shellReady is read by the renderer before it is assigned, so it must be
  // declared above the boot call or the whole module dies in its TDZ.
  const declared = owner.indexOf("let shellReady = false;");
  const boot = owner.indexOf("\nsfRouter.start({ render: renderResolvedRoute });");
  assert.ok(declared > -1 && boot > -1, "the boot pass or the shell flag moved; update this test");
  assert.ok(declared < boot, "shellReady must be declared before the router boots");

  const renderer = slice(owner, "function renderRouteForState(state) {", "  const { kind, status, route, gen } = state;");
  assert.match(renderer, /if \(!shellReady\) return;/, "a pre-shell pass must not paint");

  const ready = slice(owner, "function refreshRouterWhenShellIsReady() {", "\n}");
  assert.match(ready, /shellReady = true;/);
  assert.match(
    ready,
    /sfRouter\.refresh\(\{ reason: "shell-ready", force: firstPaint \}\)/,
    "the first shell-ready pass is a paint, not a deduped no-op"
  );
  assert.doesNotMatch(ready, /force: true/, "a second shell-ready pass must stay deduped");
});

test("a protected route never swaps pages before the session answers", () => {
  const owner = read("owner.js");
  const pending = slice(owner, "function renderSessionPending() {", "\n}");
  assert.doesNotMatch(pending, /showView/, "the sign-in card may only paint from the GATE render");
  assert.doesNotMatch(pending, /openAuth/, "the card is not opened while the guard is undecided");
  assert.match(pending, /sf-session-pending/, "the visitor still sees that the session is resolving");
});

test("the service worker takes over a controlled page without reloading the first visit", () => {
  const owner = read("owner.js");
  const handler = slice(owner, 'navigator.serviceWorker.addEventListener("controllerchange"', "  });");
  assert.match(handler, /let swController = Boolean\(navigator\.serviceWorker\.controller\);|swController/,
    "the handler has to know whether the page started under a controller");
  assert.match(handler, /replacingAControlledPage/, "the first claim is not a deploy replacing an old build");
  assert.match(handler, /if \(swReloaded \|\| !replacingAControlledPage\) return;/);
  assert.match(handler, /window\.location\.reload\(\);/, "a real takeover still reloads once");
});

test("the buyer safety ticker is part of the first paint, not injected after it", () => {
  const index = read("index.html");
  const bodyAt = index.indexOf("<body");
  const tickerAt = index.indexOf('id="swift-top-ticker"');
  const headerAt = index.indexOf('class="sf-app-header', bodyAt);
  assert.ok(tickerAt > bodyAt, "index.html must ship the ticker in its own markup");
  assert.ok(headerAt > tickerAt, "the ticker sits above the header it used to push down");
  assert.equal(index.split('id="swift-top-ticker"').length - 1, 1, "the banner ships exactly once");

  const owner = read("owner.js");
  const injector = slice(owner, "function injectTopSafetyTicker() {", "document.body.insertBefore(ticker");
  assert.match(injector, /if \(document\.getElementById\("swift-top-ticker"\)\) return;/, "the injector stays a fallback");
});

test("index.html advertises the current branding and support address", () => {
  const index = read("index.html");
  const title = /<title>([^<]+)<\/title>/.exec(index);
  assert.ok(title, "index.html needs a title");
  assert.match(title[1], /SwiftFind HQ/);
  assert.match(title[1], /Verified Business Directory/);
  assert.doesNotMatch(title[1], /Africa's Verified Business Directory, Shops & Services</, "the old snippet is gone");

  const description = /<meta name="description" content="([^"]+)"/.exec(index);
  assert.ok(description, "index.html needs a meta description");
  assert.match(description[1], /SwiftFind HQ/);
  assert.match(description[1], /support@swiftfindhq\.com\.ng/);
  assert.ok(description[1].length <= 200, "the snippet stays inside what a search engine shows");

  assert.match(index, /<meta name="author" content="SwiftFind HQ"/);
  const jsonLd = JSON.parse(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/.exec(index)[1]);
  const organisation = jsonLd.find((node) => node["@type"] === "Organization");
  assert.ok(organisation, "the JSON-LD needs the publisher with its contact address");
  assert.equal(organisation.email, "support@swiftfindhq.com.ng");
  assert.equal(organisation.contactPoint[0].email, "support@swiftfindhq.com.ng");
  assert.match(read("owner.js"), /const PLATFORM_TITLE = "SwiftFind HQ \| Verified Business Directory/);
});

test("no shipped file still carries the old personal address", () => {
  const offenders = [];
  const testDir = path.join(repoRoot, "functions", "test") + path.sep;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const target = path.join(dir, entry.name);
      // The suite asserts the absence of the address, so it may name it.
      if (target.startsWith(testDir)) continue;
      if (entry.isDirectory()) {
        walk(target);
        continue;
      }
      if (!/\.(html|js|mjs|cjs|json|md|txt|xml|rules|sql|toml)$/.test(entry.name)) continue;
      if (fs.readFileSync(target, "utf8").includes("victoraustin09967@gmail.com")) {
        offenders.push(path.relative(repoRoot, target));
      }
    }
  };
  walk(repoRoot);
  assert.deepEqual(offenders, [], "the old personal address must never ship");
});

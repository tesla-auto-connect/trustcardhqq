const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const ORIGIN = "https://swiftfindhq.com.ng";

test("404.html hands every clean deep link back to the app shell", () => {
  const html = read("404.html");
  assert.ok(html.length < 1600, "the 404 page stays a lightweight bounce");
  assert.match(html, /<meta name="robots" content="noindex">/, "the bounce page must stay out of the index");
  assert.match(
    html,
    /var target = window\.location\.pathname \+ window\.location\.search \+ window\.location\.hash;/,
    "the bounce keeps the path, the query and the hash"
  );
  assert.match(html, /window\.location\.replace\("\/\?route=" \+ encodeURIComponent\(target\)\)/);
  assert.match(html, /<noscript><meta http-equiv="refresh" content="0; url=\/"><\/noscript>/, "no-JS visitors still reach the app");
});

test("?route= is restored before the router parses the path", () => {
  const owner = read("owner.js");
  const router = read("services/router.mjs");

  // The router calls prepare() (which restores ?route= and settles the alias)
  // before it parses the URL it is about to render.
  const prepareAt = router.indexOf("prepare();");
  const parseAt = router.indexOf("const next = resolveState(reason);");
  assert.ok(prepareAt > -1 && parseAt > -1, "the router must prepare the URL before it parses it");
  assert.ok(prepareAt < parseAt, "?route= must be rewritten before the route is parsed");

  const wiring = /const sfRouter = createRouter\(\{([\s\S]*?)\n\}\);/.exec(owner);
  assert.ok(wiring, "the app router moved; update this test");
  const prepare = wiring[1].indexOf("restoreSpaFallbackPath();");
  const normalize = wiring[1].indexOf("normalizeDirectoryPath();");
  assert.ok(prepare > -1 && normalize > -1, "the router's prepare hook owns both URL rewrites");
  assert.ok(prepare < normalize, "the alias settles after the fallback path is restored");

  const restore = /function restoreSpaFallbackPath\(\) \{([\s\S]*?)\n\}/.exec(owner)[1];
  assert.match(restore, /params\.get\("route"\)/);
  assert.match(restore, /window\.history\.replaceState/, "the restored path must not add a history entry");
  assert.match(restore, /requested\.startsWith\("\/"\) && !requested\.startsWith\("\/\/"\)/, "only same-origin paths are restored");
});

test("the boot router only uses window calls that exist at module load", () => {
  const owner = read("owner.js");
  const bootAt = owner.indexOf("\nsfRouter.start({ render: renderResolvedRoute });");
  const showViewAt = owner.indexOf("window.showView = (v) => {");
  assert.ok(bootAt > -1 && showViewAt > -1, "the boot call or window.showView moved; update this test");
  assert.ok(bootAt < showViewAt, "the first routing pass still runs before window.showView is assigned");

  // Everything the boot pass paints must be optional-chained, because the
  // render functions are only usable once the shell has assigned them.
  const renderer = owner.slice(owner.indexOf("function renderDashboardRoute("), owner.indexOf("function renderDirectoryRoute("));
  assert.doesNotMatch(renderer, /window\.showView\(/, "a hard window.showView call throws at module load and kills the rest of owner.js");
  assert.doesNotMatch(renderer, /window\.applyDashboardSection\(/);
  assert.match(renderer, /window\.showView\?\.\("dashboard"\)/);

  // The section list moved to services/routes.mjs, which is imported before any
  // render runs, so the boot pass can never read it from its TDZ.
  assert.match(owner, /import \{[^}]*DASHBOARD_SECTIONS[^}]*\} from "\/services\/routes\.mjs";/);
  assert.match(read("services/routes.mjs"), /export const DASHBOARD_SECTIONS = Object\.freeze\(\[/);
});

test("/shop/<slug> opens the business profile and settles on /business/<slug>", () => {
  const owner = read("owner.js");
  assert.match(read("services/routes.mjs"), /if \(segments\[0\] === "business" \|\| segments\[0\] === "shop"\) \{/);
  const normalize = /function normalizeDirectoryPath\(\) \{([\s\S]*?)\n\}/.exec(owner);
  assert.ok(normalize, "normalizeDirectoryPath moved; update this test");
  assert.match(normalize[1], /`\/business\/\$\{slug\}`/);
  assert.match(normalize[1], /pathname\.toLowerCase\(\)/, "a typed /Nnewi settles on /nnewi");
  assert.match(normalize[1], /window\.history\.replaceState/);
  // The prepare hook in the router keeps the order: restore the ?route= bounce
  // first, then settle the /shop → /business alias.
  const prepare = /prepare: \(\) => \{\n\s*restoreSpaFallbackPath\(\);\n\s*normalizeDirectoryPath\(\);\n\s*\}/.exec(owner);
  assert.ok(prepare, "the alias must settle after the fallback path is restored");
});

test("path segments are matched case-insensitively", () => {
  assert.match(
    read("services/routes.mjs"),
    /const segments = splitPath\(pathname\)\.map\(\(segment\) => segment\.toLowerCase\(\)\);/
  );
});

test("no shipped page or script carries a dead href=# link", () => {
  for (const file of ["index.html", "owner.js", "app.js"]) {
    assert.ok(!/href="#"|href='#'/.test(read(file)), `${file} still has an href="#" placeholder`);
  }
});

test("the deploy root carries a valid sitemap, feed and robots.txt", () => {
  const sitemap = read("sitemap.xml");
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.ok(sitemap.trimEnd().endsWith("</urlset>"));

  const feed = JSON.parse(read("data/listings.json"));
  assert.equal(feed.source, "supabase", "the offline feed must be rebuilt from Supabase");
  assert.ok(Array.isArray(feed.listings) && feed.listings.length > 100, "the feed must carry the directory");
  assert.equal(feed.count, feed.listings.length);

  const robots = read("robots.txt");
  assert.match(robots, new RegExp(`^Sitemap: ${ORIGIN.replace(/\./g, "\\.")}\\/sitemap\\.xml$`, "m"));
  assert.ok(fs.existsSync(path.join(repoRoot, "CNAME")), "GitHub Pages needs the custom domain file at the root");
});

test("every sitemap URL resolves to a file in the deployed root", () => {
  const locations = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.ok(locations.length > 1000, `expected the full sitemap, got ${locations.length}`);
  const missing = [];
  for (const location of locations) {
    assert.ok(location.startsWith(`${ORIGIN}/`), `${location} must stay on the canonical origin`);
    const relative = location.slice(ORIGIN.length + 1).replace(/\/$/, "");
    const candidates = relative ? [`${relative}.html`, `${relative}/index.html`] : ["index.html"];
    if (!candidates.some((candidate) => fs.existsSync(path.join(repoRoot, candidate)))) missing.push(location);
  }
  assert.deepEqual(missing, [], "GitHub Pages would answer 404 for these sitemap URLs");
});

test("the share and support buttons are populated before they are shown", () => {
  const index = read("index.html");
  for (const id of ["share-live-shop", "support-modal-whatsapp", "support-modal-email"]) {
    assert.ok(index.includes(`id="${id}"`), `${id} is missing from index.html`);
  }
  const owner = read("owner.js");
  const support = /window\.openSupportModal = \(businessId, name, address\) => \{([\s\S]*?)\n\};/.exec(owner);
  assert.ok(support, "openSupportModal moved; update this test");
  assert.ok(
    support[1].indexOf('support-modal-whatsapp")') < support[1].indexOf('support-modal")?.classList.remove("hidden")'),
    "the WhatsApp link must be set before the modal opens"
  );
  assert.ok(
    support[1].indexOf('support-modal-email")') < support[1].indexOf('support-modal")?.classList.remove("hidden")'),
    "the email link must be set before the modal opens"
  );
  assert.match(owner, /shareButton\.href = `https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(/, "the share button gets its wa.me href");
});

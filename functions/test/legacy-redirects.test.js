const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const ORIGIN = "https://swiftfindhq.com.ng";

test("every pruned route answers with a redirect stub instead of a 404", () => {
  const manifest = JSON.parse(read("data/legacy-redirects.json"));
  const routes = Object.entries(manifest.routes || {});
  assert.equal(manifest.count, routes.length);
  assert.ok(routes.length >= 500, `expected the pruned routes, got ${routes.length}`);
  const liveRoutes = new Set(JSON.parse(read(".seo-pages.json")));
  for (const [route, target] of routes) {
    assert.match(route, /^\/[a-z0-9/-]+$/, `unexpected route ${route}`);
    assert.ok(target === "/" || liveRoutes.has(target), `${route} points at a page that does not exist: ${target}`);
    const file = path.join(repoRoot, `${route.slice(1)}.html`);
    assert.ok(fs.existsSync(file), `${route} has no stub file`);
    const html = fs.readFileSync(file, "utf8");
    assert.ok(html.includes(`<link rel="canonical" href="${ORIGIN}${target}"`), `${route} needs a canonical link`);
    assert.ok(html.includes(`<meta http-equiv="refresh" content="0; url=${ORIGIN}${target}"`), `${route} needs a meta refresh`);
    assert.ok(html.includes('content="noindex,follow"'), `${route} must stay out of the index`);
    assert.ok(html.includes("location.replace("), `${route} needs the script redirect`);
    assert.ok(html.length < 1400, `${route} stub should stay lightweight`);
  }
});

test("redirect stubs stay out of the sitemap and the page manifest", () => {
  const routes = Object.keys(JSON.parse(read("data/legacy-redirects.json")).routes || {});
  const sitemap = read("sitemap.xml");
  const liveRoutes = new Set(JSON.parse(read(".seo-pages.json")));
  for (const route of routes) {
    assert.ok(!sitemap.includes(`<loc>${ORIGIN}${route}</loc>`), `${route} must not appear in sitemap.xml`);
    assert.ok(!liveRoutes.has(route), `${route} must not be treated as a live SEO page`);
  }
});

test("the redirect generator leaves live pages alone", () => {
  const source = read("scripts/build-legacy-redirects.mjs");
  assert.match(source, /if \(liveRoutes\.has\(`\/\$\{relative\}`\)\)/);
  assert.match(source, /export function redirectStubHtml/);
  assert.match(source, /meta http-equiv="refresh"/);
  assert.match(source, /rel="canonical"/);
  assert.match(source, /content="noindex,follow"/);
});

test("the stub builder escapes its target and keeps the query string", async () => {
  const module = await import(pathToFileURL(path.join(repoRoot, "scripts", "build-legacy-redirects.mjs")).href);
  const hostile = module.redirectStubHtml(`/shop"><script>alert(1)</script>`);
  assert.ok(!hostile.includes("<script>alert(1)</script>"), "the target must be escaped");
  assert.match(hostile, /&quot;/);

  const home = module.redirectStubHtml("/");
  assert.match(home, /<meta http-equiv="refresh" content="0; url=https:\/\/swiftfindhq\.com\.ng\/"/);
  assert.match(home, /location\.replace\("https:\/\/swiftfindhq\.com\.ng\/" \+ location\.search \+ location\.hash\)/);
});

test("every stub directory has an entry point instead of a 301 to a 404", () => {
  const routes = Object.keys(JSON.parse(read("data/legacy-redirects.json")).routes || {});
  const liveRoutes = new Set(JSON.parse(read(".seo-pages.json")));
  const parents = new Set(
    routes.map((route) => path.posix.dirname(route.slice(1))).filter((parent) => parent && parent !== ".")
  );
  assert.ok(parents.size > 50, `expected stub directories, got ${parents.size}`);
  for (const parent of parents) {
    const file = path.join(repoRoot, parent, "index.html");
    assert.ok(fs.existsSync(file), `${parent}/ needs an index.html`);
    const html = fs.readFileSync(file, "utf8");
    const route = liveRoutes.has(`/${parent}`) ? `/${parent}` : "/";
    assert.ok(
      html.includes(`location.replace("/?route=" + encodeURIComponent(target)`),
      `${parent}/index.html must hand the route back to the app`
    );
    assert.ok(html.includes(`var target = ${JSON.stringify(route)}`), `${parent}/ index must restore ${route}`);
    assert.ok(html.includes('content="noindex,follow"'), `${parent}/ index must stay out of the index`);
    assert.ok(html.length < 1400, `${parent}/ index should stay lightweight`);
  }
});

test("the directory entry stub escapes its route", async () => {
  const module = await import(pathToFileURL(path.join(repoRoot, "scripts", "build-legacy-redirects.mjs")).href);
  const hostile = module.spaBounceHtml(`/a"><script>alert(1)</script>`);
  assert.ok(!hostile.includes("<script>alert(1)</script>"), "the route must be escaped");
  assert.match(hostile, /&quot;/);
  assert.match(module.spaBounceHtml("/lagos"), /var target = "\/lagos"/);
});

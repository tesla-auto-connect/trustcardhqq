const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("robots.txt advertises the canonical sitemap", () => {
  assert.match(read("robots.txt"), /^Sitemap: https:\/\/swiftfindhq\.com\.ng\/sitemap\.xml$/m);
});

test("IndexNow key file matches its public filename", () => {
  const key = "3645fd8a4ca457742d0acd1da1f4a3c4";
  assert.equal(read(`${key}.txt`), key);
});

test("daily SEO refresh submits Search Console and pings IndexNow", () => {
  const workflow = read(".github/workflows/sitemap.yml");
  assert.match(workflow, /google-github-actions\/auth@v2/);
  assert.match(workflow, /https:\/\/www\.googleapis\.com\/auth\/webmasters/);
  assert.match(workflow, /scripts\/submit-search-console\.mjs/);
  assert.match(workflow, /scripts\/ping-indexnow\.mjs/);
  assert.match(workflow, /https:\/\/swiftfindhq\.com\.ng\/sitemap\.xml/);
  const gsc = read("scripts/submit-search-console.mjs");
  assert.match(gsc, /webmasters\/v3/);
  assert.match(gsc, /method: "PUT"/);
  const indexnow = read("scripts/ping-indexnow.mjs");
  assert.match(indexnow, /api\.indexnow\.org\/indexnow/);
  assert.match(indexnow, /keyLocation/);
});

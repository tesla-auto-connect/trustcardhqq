const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("directory search parses the query with the search_vector config", () => {
  const schema = read("supabase/schema.sql");
  const vector = schema.match(/search_vector tsvector generated always as \(\s*to_tsvector\('([a-z]+)'/);
  assert.ok(vector, "businesses.search_vector must be built with an explicit config");

  const db = read("supabase/db.js");
  const call = db.match(/textSearch\("search_vector", safe, \{ type: "([a-z]+)", config: "([a-z]+)" \}\)/);
  assert.ok(call, "fetchBusinessPage must pass an explicit type and config to textSearch");
  assert.equal(call[1], "wfts", "websearch semantics, not a literal config name");
  assert.equal(call[2], vector[1], "the query config must match to_tsvector()");
  assert.doesNotMatch(db, /type: "websearch"/);
});

test("the service worker is versioned so a stale CDN copy cannot pin the shell", () => {
  const owner = read("owner.js");
  assert.match(owner, /const SW_ASSET_VERSION = "\d+";/);
  assert.match(owner, /register\(`\/sw\.js\?v=\$\{SW_ASSET_VERSION\}`/);
  assert.match(owner, /updateViaCache: "none"/);

  const sw = read("sw.js");
  assert.match(sw, /searchParams\.get\("v"\)/);
  assert.match(sw, /const CACHE_NAME = `swiftfind-shell-v\$\{SW_VERSION\}`;/);
  const importVersion = read("owner.js").match(/from "\/supabase\/db\.js\?v=(\d+)"/);
  assert.ok(importVersion, "owner.js must import a versioned database module");
  assert.match(
    read("sw.js"),
    new RegExp(`"\\/supabase\\/db\\.js\\?v=${importVersion[1]}"`),
    "the service worker must precache the same database module URL"
  );
});

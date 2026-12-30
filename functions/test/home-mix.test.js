const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function mixModel() {
  const db = read("supabase/db.js");
  const start = db.indexOf("const HOME_MIX_COUNTRY =");
  const end = db.indexOf("async function countBusinessRows");
  assert.ok(start > 0 && end > start, "the mix helpers moved");
  const source = db.slice(start, end).replace(/^export /gm, "");
  return new Function(`${source}\nreturn { HOME_MIX_COUNTRY, HOME_MIX_COUNTRY_PER_BLOCK, homeMixBlocks, homeMixPage };`)();
}

// Replays the virtual feed the two PostgREST lists produce, so a page can be
// checked the way a visitor sees it.
function virtualFeed(blocks) {
  return blocks.flatMap((block) => Array.from({ length: block.size }, (_, index) => ({
    key: block.key,
    index: block.start + index
  })));
}

test("the default feed interleaves five Nigerian shops with one from the rest of Africa", () => {
  const { HOME_MIX_COUNTRY, homeMixBlocks } = mixModel();
  assert.equal(HOME_MIX_COUNTRY, "Nigeria");
  const blocks = homeMixBlocks(259, 1184);
  assert.deepEqual(blocks.slice(0, 4), [
    { key: "country", start: 0, size: 5 },
    { key: "other", start: 0, size: 1 },
    { key: "country", start: 5, size: 5 },
    { key: "other", start: 1, size: 1 }
  ]);
  assert.equal(blocks.reduce((sum, block) => sum + block.size, 0), 259 + 1184, "every listing appears once");
  const panAfrican = blocks.filter((block) => block.key === "other");
  assert.equal(panAfrican.length, 1184);
  const firstBlockIndexes = blocks
    .map((block, index) => (block.key === "other" ? index : -1))
    .filter((index) => index >= 0)
    .slice(0, 52);
  assert.equal(firstBlockIndexes.length, 52);
  assert.equal(blocks[0].key, "country", "a Nigerian shop opens the feed");
  assert.equal(firstBlockIndexes[0], 1, "the first pan-African shop follows the first five Nigerian ones");
});

test("a homepage page holds about 250 Nigerian and 50 pan-African listings", () => {
  const { homeMixBlocks, homeMixPage } = mixModel();
  const blocks = homeMixBlocks(259, 1184);
  const feed = virtualFeed(blocks);
  const counts = { country: 0, other: 0 };
  let delivered = [];
  for (let page = 0; page < 13; page += 1) {
    const ranges = homeMixPage(blocks, page * 24, 24);
    for (const range of ranges) {
      for (let index = 0; index < range.size; index += 1) {
        const entry = feed.find((item) => item.key === range.key && item.index === range.start + index);
        assert.ok(entry, `missing ${range.key} row ${range.start + index}`);
        counts[range.key] += 1;
        delivered.push(entry);
      }
    }
    delivered = delivered.slice(0, page * 24 + 24);
  }
  assert.equal(delivered.length, 13 * 24);
  assert.ok(counts.country >= 250 && counts.country <= 262, `expected ~250 Nigerian rows, saw ${counts.country}`);
  assert.ok(counts.other >= 48 && counts.other <= 56, `expected ~50 pan-African rows, saw ${counts.other}`);
  assert.equal(new Set(delivered.map((entry) => `${entry.key}:${entry.index}`)).size, delivered.length, "no duplicate rows across pages");
});

test("paging the mix is contiguous, unique and stable per offset", () => {
  const { homeMixBlocks, homeMixPage } = mixModel();
  const blocks = homeMixBlocks(11, 4);
  const feed = virtualFeed(blocks);
  const seen = [];
  for (let offset = 0; offset < feed.length; offset += 5) {
    const ranges = homeMixPage(blocks, offset, 5);
    const rows = [];
    for (const range of ranges) {
      for (let index = 0; index < range.size; index += 1) {
        rows.push(`${range.key}:${range.start + index}`);
      }
    }
    assert.deepEqual(rows, feed.slice(offset, offset + 5).map((entry) => `${entry.key}:${entry.index}`), `page at ${offset}`);
    seen.push(...rows);
  }
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, feed.length);
});

test("the mix degrades cleanly when Nigeria or the rest of Africa runs out", () => {
  const { homeMixBlocks, homeMixPage } = mixModel();
  assert.deepEqual(homeMixBlocks(3, 0), [{ key: "country", start: 0, size: 3 }]);
  assert.deepEqual(homeMixBlocks(0, 2), [{ key: "other", start: 0, size: 1 }, { key: "other", start: 1, size: 1 }]);
  assert.deepEqual(homeMixBlocks(2, 2), [
    { key: "country", start: 0, size: 2 },
    { key: "other", start: 0, size: 1 },
    { key: "other", start: 1, size: 1 }
  ]);
  const blocks = homeMixBlocks(259, 1184);
  const tail = homeMixPage(blocks, 259 + 52, 5);
  assert.equal(tail.every((range) => range.key === "other"), true, "after the Nigerian shops the rest continues");
});

test("only the unscoped homepage feed is mixed; a country, city or search stays exact", () => {
  const db = read("supabase/db.js");
  const page = db.slice(db.indexOf("export async function fetchBusinessPage"), db.indexOf("export async function fetchBusinessPage") + 2000);
  assert.match(page, /if \(!String\(search\)\.trim\(\) && !keyword && !country && !city && !state && !category && !categoryList\.length\) \{/);
  assert.match(page, /return fetchMixedBusinessPage\(\{ offset, pageSize \}\);/);
  const mixed = db.slice(db.indexOf("async function fetchMixedBusinessPage"), db.indexOf("// Exact database-wide counters"));
  assert.match(mixed, /countBusinessRows\(builder => withContactNumber\(builder\.eq\("country", HOME_MIX_COUNTRY\)\)\)/);
  assert.match(mixed, /countBusinessRows\(builder => withContactNumber\(builder\.neq\("country", HOME_MIX_COUNTRY\)\)\)/);
  const ordered = db.slice(db.indexOf("function businessOrderQuery"), db.indexOf("async function fetchMixedBusinessPage"));
  assert.match(mixed, /businessOrderQuery\(builder => \(range\.key === "country"/);
  assert.match(ordered, /\.order\("is_top_verified", \{ ascending: false, nullsFirst: false \}\)[\s\S]*?\.order\("claimed", \{ ascending: false, nullsFirst: false \}\)[\s\S]*?\.order\("name", \{ ascending: true \}\)/);
  // the scoped branch keeps its exact filters untouched
  assert.match(page, /if \(country\) builder = builder\.eq\("country", country\);/);
  assert.match(page, /builder = builder\.or\(`city\.ilike\.%\$\{cityPattern\}%,hub\.ilike\.%\$\{cityPattern\}%`\);/);
  assert.match(page, /if \(state\) builder = builder\.eq\("state", state\);/);
  assert.match(page, /builder\.textSearch\("search_vector", safe/);
});

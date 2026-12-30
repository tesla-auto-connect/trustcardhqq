const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const load = () => import(pathToFileURL(path.join(repoRoot, "scripts", "product-import.mjs")).href);

test("a pasted link is normalised to a fetchable http(s) URL or rejected", async () => {
  const { normalizeProductLink } = await load();
  assert.equal(normalizeProductLink("  https://www.jumia.com.ng/apple-iphone-15.html "), "https://www.jumia.com.ng/apple-iphone-15.html");
  assert.equal(normalizeProductLink("jumia.com.ng/item"), "https://jumia.com.ng/item", "a bare host gains https://");
  assert.equal(normalizeProductLink("javascript:alert(1)"), "", "script URLs never reach fetch");
  assert.equal(normalizeProductLink("data:text/html,<h1>x</h1>"), "");
  assert.equal(normalizeProductLink("ftp://shop.ng/file"), "");
  assert.equal(normalizeProductLink("localhost"), "", "a host without a dot is not a public shop");
  assert.equal(normalizeProductLink(""), "");
});

test("the import walks the direct URL and then keyless CORS mirrors", async () => {
  const { productImportFetchUrls, productImportPayloadText } = await load();
  const urls = productImportFetchUrls("https://shop.ng/p/1?a=b");
  assert.equal(urls[0], "https://shop.ng/p/1?a=b", "the direct fetch is tried first");
  assert.equal(urls.length, 3);
  assert.ok(urls[1].startsWith("https://api.allorigins.win/raw?url="));
  assert.ok(urls[2].startsWith("https://api.allorigins.win/get?url="));
  assert.ok(urls[1].includes(encodeURIComponent("https://shop.ng/p/1?a=b")), "the target is encoded");
  assert.deepEqual(productImportFetchUrls("not a link"), []);

  const wrapped = JSON.stringify({ contents: "<html>page</html>" });
  assert.equal(productImportPayloadText(urls[2], wrapped), "<html>page</html>", "the JSON mirror is unwrapped");
  assert.equal(productImportPayloadText(urls[1], "<html>page</html>"), "<html>page</html>");
  assert.equal(productImportPayloadText(urls[2], "not json"), "");
});

test("OpenGraph tags fill the title, photo, description and price", async () => {
  const { parseProductMetadata } = await load();
  const html = `<!doctype html><html><head>
    <title>Ignored when og:title exists</title>
    <meta property="og:title" content="iPhone 13 Pro &amp; Max 256GB" />
    <meta property="og:description" content="Clean UK used iPhone with original box." />
    <meta property="og:image" content="/media/iphone.jpg" />
    <meta property="product:price:amount" content="485,000.00" />
  </head><body></body></html>`;
  const meta = parseProductMetadata(html, "https://shop.ng/p/iphone");
  assert.equal(meta.title, "iPhone 13 Pro & Max 256GB");
  assert.equal(meta.description, "Clean UK used iPhone with original box.");
  assert.equal(meta.image, "https://shop.ng/media/iphone.jpg", "a relative og:image is resolved against the page");
  assert.equal(meta.price, 485000);
});

test("twitter tags, the title tag and JSON-LD cover shops without OpenGraph", async () => {
  const { parseProductMetadata } = await load();
  const twitter = parseProductMetadata(
    `<meta name="twitter:title" content="Standing Fan"><meta name="twitter:image" content="https://cdn.ng/fan.png">`,
    "https://shop.ng/fan"
  );
  assert.equal(twitter.title, "Standing Fan");
  assert.equal(twitter.image, "https://cdn.ng/fan.png");

  const titleOnly = parseProductMetadata("<title>  Gas Cooker  &amp; Hose  </title>", "https://shop.ng/x");
  assert.equal(titleOnly.title, "Gas Cooker & Hose");

  const jsonLd = parseProductMetadata(
    `<script type="application/ld+json">{"@type":"Product","name":"Solar Inverter","image":["https://cdn.ng/inv.jpg"],"offers":{"@type":"Offer","price":"1250000"}}</script>`,
    "https://shop.ng/inv"
  );
  assert.equal(jsonLd.title, "Solar Inverter");
  assert.equal(jsonLd.image, "https://cdn.ng/inv.jpg");
  assert.equal(jsonLd.price, 1250000);
});

test("imported copy never carries links, emails or phone numbers into a listing", async () => {
  const { parseProductMetadata } = await load();
  const meta = parseProductMetadata(
    `<meta property="og:title" content="Office Chair" />
     <meta property="og:description" content="Call 0803 123 4567, mail sales@shop.ng or order at https://shop.ng/chair today." />`,
    "https://shop.ng/chair"
  );
  assert.equal(meta.title, "Office Chair");
  assert.doesNotMatch(meta.description, /0803|sales@|https?:/i);
  assert.match(meta.description, /today/, "the harmless words survive the scrub");
});

test("a long page title is clipped to the 120 character form limit", async () => {
  const { parseProductMetadata } = await load();
  const meta = parseProductMetadata(`<meta property="og:title" content="${"Ankara ".repeat(40)}" />`, "https://shop.ng/a");
  assert.ok(meta.title.length <= 120, `saw ${meta.title.length} characters`);
  assert.ok(meta.title.endsWith("\u2026"));
});

test("the sell form leads with the paste-a-link importer", () => {
  const index = read("index.html");
  const form = index.slice(index.indexOf('onsubmit="postProduct(event)"'));
  const importStart = form.indexOf('id="product-import-url"');
  assert.ok(importStart > 0, "the product form has no link importer");
  assert.ok(importStart < form.indexOf('id="product-title"'), "the importer sits above the title field");
  const block = form.slice(Math.max(0, importStart - 500), form.indexOf('id="product-title"'));
  assert.match(block, /Paste product link \(Instagram, WhatsApp catalog, Jumia, or store website\)/);
  assert.match(block, /<button id="product-import-btn" type="button" onclick="importProductFromLink\(\)"/, "Import must not submit the form");
  assert.match(block, /bg-\[#109B5A\]/, "the Import button uses the emerald brand colour");
  assert.match(block, /id="product-import-feedback"/, "a blocked site needs somewhere to explain itself");
});

test("owner.js imports the parser and fills the form from the page", () => {
  const owner = read("owner.js");
  assert.match(owner, /from "\/scripts\/product-import\.mjs\?v=\d+"/, "the parser is a versioned module");
  const start = owner.indexOf("window.importProductFromLink = async () => {");
  assert.ok(start > 0, "importProductFromLink is missing");
  const source = owner.slice(start, owner.indexOf("\n};", start));
  assert.match(source, /normalizeProductLink\(input\?\.value\)/);
  assert.match(source, /fetchProductPageHtml\(url\)/);
  assert.match(source, /parseProductMetadata\(html, url\)/);
  assert.match(source, /setField\("product-title", meta\.title\)/);
  assert.match(source, /setField\("product-desc", meta\.description\)/);
  assert.match(source, /setField\("product-price"/);
  assert.match(source, /importedProductImage = meta\.image/);
  assert.match(source, /blocked the preview/, "a blocked site gets a graceful message, not a crash");

  const post = owner.slice(owner.indexOf("window.postProduct = async (event) => {"));
  assert.match(post, /const importedImage = file \? "" : importedProductImage/);
  assert.match(post, /image_urls: file \? \[compressed\] : \(importedImage \? \[importedImage\]/, "the imported photo is saved with the product");
  assert.match(owner, /importedProductImage = "";\n  \["product-title"/, "the reset clears the imported photo");
});

test("the vendor feed sync is optional, free and documented", async () => {
  const workflow = read(".github/workflows/auto-products.yml");
  assert.match(workflow, /scripts\/import-vendor-feed\.mjs/);
  assert.match(workflow, /secrets\.VENDOR_FEED_URL/);
  assert.match(workflow, /secrets\.VENDOR_FEED_BUSINESS_ID/);
  assert.match(workflow, /secrets\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(workflow, /configured == 'true'/, "the job exits early when no feed is set");
  assert.match(workflow, /cron: "0 3 \* \* \*"/);

  const script = read("scripts/import-vendor-feed.mjs");
  assert.match(script, /on_conflict=id/);
  assert.match(script, /resolution=merge-duplicates/);
  assert.match(script, /nothing to sync/, "an unconfigured run is a no-op");

  const { parseFeed } = await import(pathToFileURL(path.join(repoRoot, "scripts", "import-vendor-feed.mjs")).href);
  const rss = `<rss><channel><item><title><![CDATA[Ankara Fabric]]></title><description>Six yards.</description>
    <link>https://shop.ng/ankara</link><enclosure url="https://shop.ng/a.jpg"/><g:price>12,500.00 NGN</g:price></item></channel></rss>`;
  assert.deepEqual(parseFeed(rss, "application/rss+xml"), [{
    title: "Ankara Fabric",
    description: "Six yards.",
    link: "https://shop.ng/ankara",
    image: "https://shop.ng/a.jpg",
    price: 12500
  }]);
  const json = parseFeed(JSON.stringify({ items: [{ name: "Generator", price: "₦450,000", image: "g.jpg", link: "https://shop.ng/g" }] }), "application/json");
  assert.equal(json[0].title, "Generator");
  assert.equal(json[0].price, 450000);
});

test("the importer build is cache-busted for returning phones", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  const version = Number((index.match(/src="\/owner\.js\?v=(\d+)"/) || [])[1]);
  assert.ok(version >= 83, `expected owner.js?v>=83, saw ${version}`);
  const sw = Number((owner.match(/const SW_ASSET_VERSION = "(\d+)";/) || [])[1]);
  assert.ok(sw >= 33, `expected SW_ASSET_VERSION>=33, saw ${sw}`);
  assert.match(read("sw.js"), new RegExp(`searchParams\\.get\\("v"\\) \\|\\| "${sw}";`), "the worker fallback matches owner.js");
});

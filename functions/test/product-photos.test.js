const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const photos = () => import(pathToFileURL(path.join(repoRoot, "product-photos.js")).href);

// Shipped demo rows in public.businesses/products; the card must show a photo
// of the same product family for each of them.
const DEMO_TITLES = [
  ["Handcrafted oak dining set — table + 6 chairs", "Carpentry & Furniture Making", "furniture"],
  ["Ankara two-piece set — made to measure", "Fashion Designer & Tailor", "fashion"],
  ["Toyota Corolla 2012 front bumper — primed", "Auto Spare Parts & Accessories", "carParts"],
  ["3.5kVA solar inverter + 200Ah battery", "Electronics & Gadgets", "solar"],
  ["Dell Latitude 7490 — 16GB RAM, 512GB SSD", "Electronics & Gadgets", "laptop"],
  ["iPhone 12 Pro Max 256GB — factory unlocked", "Phone & Laptop Repairs", "smartphone"]
];

test("every curated photo ships in the repo as a real JPEG", async () => {
  const { PRODUCT_PHOTOS } = await photos();
  for (const [key, src] of Object.entries(PRODUCT_PHOTOS)) {
    assert.match(src, /^\/images\/products\/[a-z0-9-]+\.jpg$/, `${key} must be a local product photo`);
    const file = path.join(repoRoot, src);
    assert.ok(fs.existsSync(file), `${key}: ${src} is missing`);
    const bytes = fs.readFileSync(file);
    assert.ok(bytes.length > 20 * 1024, `${key}: ${src} looks like a stub`);
    assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], `${key}: ${src} is not a JPEG`);
  }
});

test("each demo product title maps to a photo of the same product family", async () => {
  const { productPhotoKey } = await photos();
  for (const [title, category, expected] of DEMO_TITLES) {
    assert.equal(productPhotoKey({ title, category }), expected, `${title} mapped to the wrong photo`);
  }
});

test("a description alone still resolves a product family", async () => {
  const { productPhotoKey } = await photos();
  assert.equal(productPhotoKey({ title: "Bulk order", description: "50kg bags of Portland cement delivered" }), "building");
  assert.equal(productPhotoKey({ description: "Fresh jollof rice, grilled chicken and plantain" }), "food");
  assert.equal(productPhotoKey({ description: "something nobody can classify" }), "marketplace");
});

test("description text cannot hijack a clearly named item", async () => {
  const { productPhotoKey } = await photos();
  assert.equal(
    productPhotoKey({ title: "Dell Latitude 7490 — 16GB RAM", description: "5-hour battery, charger included" }),
    "laptop"
  );
  assert.equal(
    productPhotoKey({ title: "iPhone 12 Pro Max", description: "Battery health 91%" }),
    "smartphone"
  );
});

test("a seller's own upload always wins", async () => {
  const { productPhotoSource } = await photos();
  const uploaded = "https://cdn.example.com/listing/oak.jpg";
  assert.deepEqual(productPhotoSource({ title: "Oak dining set", image_url: uploaded }), { src: uploaded, sample: false });
  assert.deepEqual(productPhotoSource({ title: "Oak dining set", images: ["", uploaded] }), { src: uploaded, sample: false });
  assert.deepEqual(
    productPhotoSource({ title: "Oak dining set", image_urls: ["data:image/jpeg;base64,AAAA"] }),
    { src: "data:image/jpeg;base64,AAAA", sample: false }
  );
});

test("random-image placeholders are treated as no photo at all", async () => {
  const { productPhotoSource } = await photos();
  const placeholders = [
    "https://picsum.photos/seed/dell7490/900/900",
    "https://placehold.co/600x400",
    "https://via.placeholder.com/300",
    "https://source.unsplash.com/random/900x900",
    "https://loremflickr.com/900/900/car"
  ];
  for (const image_url of placeholders) {
    const photo = productPhotoSource({ title: "Toyota Corolla front bumper", image_url });
    assert.equal(photo.sample, true, `${image_url} should not be trusted`);
    assert.equal(photo.src, "/images/products/corolla-front-bumper.jpg");
  }
  assert.equal(productPhotoSource({ title: "iPhone 12 Pro Max", image: "" }).sample, true);
});

test("the marketplace cards, gallery and feed all use the shared resolver", () => {
  const marketplace = read("marketplace.js");
  assert.match(marketplace, /import \{ productPhotoSource \} from "\/product-photos\.js\?v=\d+";/);
  assert.match(marketplace, /function productCard\(product\) \{\n  const photo = productPhotoSource\(product\);/);
  assert.match(marketplace, /const uploaded = productPhotoSource\(product\);/);
  assert.doesNotMatch(marketplace, /No photo uploaded/);

  const owner = read("owner.js");
  assert.match(owner, /import \{ productPhotoSource(, sampleProductPhoto)? \} from "\/product-photos\.js\?v=\d+";/);
  assert.equal((owner.match(/const photo = productPhotoSource\(product\);/g) || []).length >= 1, true);
  assert.doesNotMatch(owner, /\(product\.image_url \|\| product\.image_urls\?\.\[0\]\)/);
});

test("no listing paints a placeholder label over its photo", async () => {
  // The catalogue backfill writes shipped photos onto real rows, so a chip that
  // said "Sample photo" covered almost every card in the feed. The resolver still
  // reports `sample` for internal use, but no surface renders it.
  for (const file of ["owner.js", "marketplace.js", "product-photos.js"]) {
    const source = read(file);
    assert.doesNotMatch(source, /Sample photo/, file + " still paints a sample-photo chip");
    assert.doesNotMatch(source, /samplePhotoBadge/, file + " still builds a sample-photo badge");
  }
  const index = read("index.html");
  assert.doesNotMatch(index, /sf-sample-photo/, "the chip style is gone with the chip");
  const { productPhotoSource } = await photos();
  assert.equal(productPhotoSource({ title: "iPhone 12 Pro Max", image: "" }).sample, true,
    "the resolver still knows a shipped stand-in when it sees one");
});

test("every shipped product photo is credited in the footer credits page", () => {
  const dir = path.join(repoRoot, "images/products");
  const shipped = fs.readdirSync(dir).filter(name => name.endsWith(".jpg"));
  const credits = read("credits.html");
  assert.ok(shipped.length >= 20, "product photos went missing");
  for (const file of shipped) {
    assert.ok(credits.includes(`<code>${file}</code>`), `${file} is not credited`);
  }
  const credited = [...credits.matchAll(/<code>([a-z0-9-]+\.jpg)<\/code>/g)].map(match => match[1]);
  for (const file of credited) {
    assert.ok(shipped.includes(file), `credits.html names a missing file: ${file}`);
  }
  assert.match(read("index.html"), /<a href="\/credits\.html" class="sf-footer-link">Photo Credits<\/a>/);
});

test("the shipped bundle cache-busts the new module", () => {
  // GitHub Pages ignores the Firebase no-cache rules, so the ?v= query is the
  // only lever: the script, its preload and the service worker must agree on
  // one current version each, or a stale owner.js keeps running live.
  const index = read("index.html");
  const ownerVersion = /<script type="module" src="\/owner\.js\?v=(\d+)"><\/script>/.exec(index);
  assert.ok(ownerVersion, "owner.js is still a versioned module");
  assert.match(index, new RegExp(`<link rel="modulepreload" href="/owner\\.js\\?v=${ownerVersion[1]}">`), "the preload matches the script version");
  const marketplaceVersion = /<script type="module" src="\/marketplace\.js\?v=(\d+)"><\/script>/.exec(index);
  assert.ok(marketplaceVersion, "marketplace.js is still a versioned module");
  assert.match(index, new RegExp(`<link rel="modulepreload" href="/marketplace\\.js\\?v=${marketplaceVersion[1]}">`), "the preload matches the script version");
  const swVersion = /const SW_ASSET_VERSION = "(\d+)";/.exec(read("owner.js"))[1];
  assert.match(read("sw.js"), new RegExp(`searchParams\\.get\\("v"\\) \\|\\| "${swVersion}";`), "an unversioned /sw.js must not stay on an older build");
  assert.ok(Number(ownerVersion[1]) > 0 && Number(swVersion) > 0, "both versions are real numbers");
});

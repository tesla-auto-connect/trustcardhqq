const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSitemapEntries, buildSitemapXml, directorySlug, AFRICA_COUNTRIES } = require("../sitemap");

test("sitemap lists home, city, category, city/category and clean business URLs", () => {
  const businesses = [
    {
      id: "biz-1",
      name: "SwiftFix Mobile & Screen Lab",
      hub: "Nnewi",
      category: "Phone & Laptop Repairs",
      published: true
    },
    {
      id: "biz-2",
      name: "PrimeGadgets",
      city: "Onitsha",
      category: "Phones & Gadgets"
    },
    {
      id: "biz-3",
      name: "Hidden Draft Shop",
      hub: "Lagos",
      category: "Fashion Designer & Tailor",
      published: false
    }
  ];
  const locations = buildSitemapEntries(businesses).map((entry) => entry.loc);
  assert.ok(locations.includes("https://swiftfindhq.com.ng/"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/nnewi"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/onitsha"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/category/phone-laptop-repairs"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/nnewi/phone-laptop-repairs"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/business/swiftfix-mobile-screen-lab"));
  assert.ok(!locations.some((loc) => loc.includes("hidden-draft-shop")));
});

test("sitemap includes every configured city and category page", () => {
  const locations = buildSitemapEntries([]).map((entry) => entry.loc);
  for (const city of ["lagos", "abuja", "onitsha", "nnewi", "awka", "enugu"]) {
    assert.ok(locations.includes(`https://swiftfindhq.com.ng/${city}`), `missing /${city}`);
  }
  assert.ok(locations.includes("https://swiftfindhq.com.ng/category/tiles-marble-installation"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/category/phone-laptop-repairs"));
});

test("duplicate business slugs stay clean with a numeric suffix", () => {
  const locations = buildSitemapEntries([
    { id: "biz-1", name: "Same Name", hub: "Lagos", category: "Carpentry & Furniture Making" },
    { id: "biz-2", name: "Same Name", hub: "Lagos", category: "Carpentry & Furniture Making" }
  ]).map((entry) => entry.loc);
  assert.ok(locations.includes("https://swiftfindhq.com.ng/business/same-name"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/business/same-name-2"));
  assert.ok(locations.every(loc => !loc.includes("?id=")), "clean sitemap URLs never expose document ids");
});

test("sitemap includes the canonical category/city SEO route", () => {
  const locations = buildSitemapEntries([
    { id: "gh-1", name: "Kholibea Designs", slug: "kholibea-designs", country: "Ghana", hub: "Tema", category: "Fashion Designer & Tailor" }
  ]).map((entry) => entry.loc);
  assert.ok(locations.includes("https://swiftfindhq.com.ng/fashion-designers/tema"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/business/kholibea-designs"));
});

test("sitemap XML is valid and escapes business data", () => {
  const xml = buildSitemapXml([
    { id: "biz-1", name: "A & B <Shop>", hub: "Awka", category: "Auto Spare Parts & Accessories" }
  ]);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes("<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">"));
  assert.ok(xml.includes("https://swiftfindhq.com.ng/business/a-b-shop"));
  assert.ok(!xml.includes("<Shop>"));
});

test("directorySlug matches the client routing slug format", () => {
  assert.equal(directorySlug("Phone & Laptop Repairs"), "phone-laptop-repairs");
  assert.equal(directorySlug("  --Nnewi North--  "), "nnewi-north");
});

test("sitemap covers African country, city and category landing pages", () => {
  const locations = buildSitemapEntries([
    {
      id: "accra-1",
      name: "Accra Pharmacy",
      country: "Ghana",
      hub: "Accra",
      category: "Pharmacy & Patent Medicine"
    }
  ]).map((entry) => entry.loc);
  assert.ok(locations.includes("https://swiftfindhq.com.ng/country/ghana"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/country/ghana/accra"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/country/ghana/category/pharmacy-patent-medicine"));
  assert.ok(locations.includes("https://swiftfindhq.com.ng/country/ghana/accra/pharmacy-patent-medicine"));
});

test("every configured African country gets an indexable country page", () => {
  const locations = buildSitemapEntries([]).map((entry) => entry.loc);
  for (const country of AFRICA_COUNTRIES) {
    assert.ok(
      locations.includes(`https://swiftfindhq.com.ng/country/${directorySlug(country)}`),
      `missing country page for ${country}`
    );
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  createRouteParser,
  dashboardPath,
  dashboardSectionFromPath,
  normalizePath,
  parseMarketplaceRoute,
  slugPath
} from "../../services/routes.mjs";

const CITIES = ["Onitsha", "Ikeja", "Port Harcourt", "Victoria Island", "Garki"];
const CATEGORY_ALIASES = { phones: "Phone & Laptop Repairs", "fashion-designers": "Fashion Designer & Tailor" };
const CATEGORIES = ["Phone & Laptop Repairs", "Fashion Designer & Tailor", "Restaurants & Food"];
const COUNTRIES = ["Nigeria", "Ghana", "Kenya"];

const parser = createRouteParser({
  categoryAliases: CATEGORY_ALIASES,
  matchCategory: (value) => {
    const needle = String(value || "").toLowerCase();
    return CATEGORY_ALIASES[needle] || CATEGORIES.find((name) => slugPath(name) === needle) || "";
  },
  matchCountry: (value) => COUNTRIES.find((name) => slugPath(name) === String(value || "").toLowerCase()) || "",
  knownCities: () => CITIES,
  findState: (value) => (["anambra", "lagos"].includes(String(value).toLowerCase()) ? { name: String(value)[0].toUpperCase() + String(value).slice(1) } : null),
  stateForCity: (city) => (city === "Onitsha" ? "Anambra" : "Lagos"),
  countryForCity: () => "Nigeria"
});

test("the home route is empty and classifies as the directory", () => {
  assert.deepEqual(parser.parseRoute("/", ""), {
    country: "", city: "", state: "", category: "", businessSlug: "", businessId: "",
    reviewSlug: "", productSlug: "", productCity: "", postProduct: false, mkt: null
  });
  assert.equal(parser.classifyRoute({ path: "/", route: parser.parseRoute("/", "") }), "directory");
});

test("/post-product is its own page and wins over the city fallback", () => {
  const route = parser.parseRoute("/post-product", "");
  assert.equal(route.postProduct, true);
  assert.equal(route.city, "", "a city with the same shape would swallow the page");
  assert.equal(parser.classifyRoute({ path: "/post-product", route }), "post-product");
});

test("a crawlable /product/<city>/<slug> keeps its feed behaviour", () => {
  const route = parser.parseRoute("/product/ikeja/oak-dining-set", "");
  assert.equal(route.productCity, "ikeja");
  assert.equal(route.productSlug, "oak-dining-set");
  assert.equal(route.mkt, null, "/product/<id> is a marketplace page, /product/<city>/<slug> is not");
});

test("business, review, city, state, country and category links all resolve", () => {
  const business = parser.parseRoute("/business/acme-stores", "?id=abc123");
  assert.equal(business.businessSlug, "acme-stores");
  assert.equal(business.businessId, "abc123");
  assert.equal(parser.parseRoute("/shop/legacy-shop", "").businessSlug, "legacy-shop");

  const review = parser.parseRoute("/review/acme-stores", "?id=abc123");
  assert.equal(review.reviewSlug, "acme-stores");
  assert.equal(review.businessId, "abc123");

  const city = parser.parseRoute("/onitsha", "");
  assert.equal(city.city, "Onitsha");
  assert.equal(city.state, "Anambra");

  const cityCategory = parser.parseRoute("/onitsha/phones", "");
  assert.equal(cityCategory.city, "Onitsha");
  assert.equal(cityCategory.category, "Phone & Laptop Repairs");

  const alias = parser.parseRoute("/phones/lagos", "");
  assert.equal(alias.category, "Phone & Laptop Repairs");
  assert.equal(alias.city, "Lagos");
  assert.equal(alias.country, "Nigeria");

  const state = parser.parseRoute("/state/anambra/restaurants-food", "");
  assert.equal(state.state, "Anambra");
  assert.equal(state.category, "Restaurants & Food");

  const country = parser.parseRoute("/country/ghana/category/phones", "");
  assert.equal(country.country, "Ghana");
  assert.equal(country.category, "Phone & Laptop Repairs");

  const category = parser.parseRoute("/category/fashion-designers", "");
  assert.equal(category.category, "Fashion Designer & Tailor");
});

test("marketplace pages are parsed before any directory fallback", () => {
  assert.deepEqual(parseMarketplaceRoute(["listings"]), { name: "listings", param: "" });
  assert.deepEqual(parseMarketplaceRoute(["messages"]), { name: "messages", param: "" });
  assert.deepEqual(parseMarketplaceRoute(["messages", "Thread-9"]), { name: "chat", param: "Thread-9" }, "thread ids keep their case");
  assert.deepEqual(parseMarketplaceRoute(["checkout", "order-1"]), { name: "checkout", param: "order-1" });
  assert.deepEqual(parseMarketplaceRoute(["product", "demo-oak-dining"]), { name: "product", param: "demo-oak-dining" });
  assert.equal(parseMarketplaceRoute(["checkout"]), null, "a bare /checkout is a directory path, not a page");
  assert.equal(parseMarketplaceRoute(["onitsha"]), null);
  assert.equal(parser.classifyRoute({ path: "/listings", route: parser.parseRoute("/listings", "") }), "marketplace");
});

test("auth and dashboard paths are recognised with trailing slashes and case", () => {
  assert.equal(parser.classifyRoute({ path: "/login/", route: parser.parseRoute("/login/", "") }), "auth");
  assert.equal(parser.classifyRoute({ path: "/REGISTER", route: parser.parseRoute("/REGISTER", "") }), "auth");
  assert.equal(parser.classifyRoute({ path: "/dashboard", route: {} }), "dashboard");
  assert.equal(parser.classifyRoute({ path: "/dashboard/wallet", route: {} }), "dashboard");
  assert.equal(parser.classifyRoute({ path: "/dashboard/nonsense", route: {} }), "dashboard");
});

test("dashboard sections round-trip through the URL", () => {
  assert.equal(dashboardPath("overview"), "/dashboard");
  assert.equal(dashboardPath("wallet"), "/dashboard/wallet");
  assert.equal(dashboardPath("nonsense"), "/dashboard", "an unknown section is the overview, never a broken URL");
  assert.equal(dashboardSectionFromPath("/dashboard/wallet"), "wallet");
  assert.equal(dashboardSectionFromPath("/dashboard/"), "overview");
  assert.equal(dashboardSectionFromPath("/dashboard/not-a-section"), "overview");
});

test("routePathFor builds the canonical URL for the filters on screen", () => {
  assert.equal(parser.routePathFor({}), "/");
  assert.equal(parser.routePathFor({ city: "Onitsha" }), "/onitsha");
  assert.equal(parser.routePathFor({ city: "Port Harcourt", category: "Phone & Laptop Repairs" }), "/port-harcourt/phone-laptop-repairs");
  assert.equal(parser.routePathFor({ country: "Ghana" }), "/country/ghana");
  assert.equal(parser.routePathFor({ country: "Ghana", category: "Phones" }), "/country/ghana/category/phones");
  assert.equal(parser.routePathFor({ state: "Anambra", category: "Phones" }), "/state/anambra/phones");
  assert.equal(parser.routePathFor({ category: "Restaurants & Food" }), "/category/restaurants-food");
});

test("normalizePath keeps the query and produces one leading slash", () => {
  assert.equal(normalizePath("dashboard"), "/dashboard");
  assert.equal(normalizePath("/dashboard/"), "/dashboard");
  assert.equal(normalizePath("//listings//"), "/listings");
  assert.equal(normalizePath("/search?q=shoe"), "/search?q=shoe");
  assert.equal(normalizePath(""), "/");
});

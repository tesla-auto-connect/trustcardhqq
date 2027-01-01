// URL ⇄ route. Pure parsing that used to live inside owner.js, split out so it
// can be unit-tested without a DOM and so the router, the sitemap scripts and
// the SEO page generator all read the same rules.
//
// Everything that needs the live catalogue (which cities exist, which businesses
// are loaded) is injected, because those lists grow while the app runs.

export const DASHBOARD_SECTIONS = Object.freeze(["overview", "edit-shop", "products", "wallet", "verify", "plans"]);

export function slugPath(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function splitPath(pathname = "/") {
  return String(pathname || "/").split("/").filter(Boolean);
}

export function trimPath(pathname = "/") {
  const clean = String(pathname || "/").split("?")[0];
  const trimmed = clean.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

export function normalizePath(path = "/") {
  const raw = String(path || "/").trim();
  if (!raw) return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  const [pathPart, ...rest] = withSlash.split("?");
  const query = rest.join("?");
  const clean = pathPart.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return `${clean || "/"}${query ? `?${query}` : ""}`;
}

export function isAuthPath(pathname = "/") {
  const clean = trimPath(pathname).toLowerCase();
  return clean === "/login" || clean === "/register";
}

export function isDashboardPath(pathname = "/") {
  return /^\/dashboard(\/[a-z-]+)?$/.test(trimPath(pathname).toLowerCase());
}

export function dashboardSectionFromPath(pathname = "/") {
  const clean = trimPath(pathname).toLowerCase();
  if (clean === "/dashboard") return "overview";
  const match = clean.match(/^\/dashboard\/([a-z-]+)$/);
  return match && DASHBOARD_SECTIONS.includes(match[1]) ? match[1] : "overview";
}

export function dashboardPath(section = "overview") {
  const active = DASHBOARD_SECTIONS.includes(String(section || "").replace(/^\//, ""))
    ? String(section).replace(/^\//, "")
    : "overview";
  return active === "overview" ? "/dashboard" : `/dashboard/${active}`;
}

// /product/<id>   → the live feed item (SPA)
// /product/<city>/<slug> → the crawlable page from the sitemap
// /messages/<id>  → one chat thread
export function parseMarketplaceRoute(rawSegments = []) {
  const head = String(rawSegments[0] || "").toLowerCase();
  // Ids keep their case: /messages/<Id> and /order/<Id> are compared verbatim.
  const second = rawSegments[1] || "";
  const third = rawSegments[2] || "";
  if (head === "listings" || head === "notifications" || head === "admin") return { name: head, param: "" };
  if (head === "messages") return second ? { name: "chat", param: second } : { name: "messages", param: "" };
  if (head === "checkout" && second) return { name: "checkout", param: second };
  if (head === "order" && second) return { name: "order", param: second };
  if (head === "vendor" && second) return { name: "vendor", param: second };
  if (head === "product" && second && !third) return { name: "product", param: second };
  return null;
}

export function emptyRoute() {
  return {
    country: "",
    city: "",
    state: "",
    category: "",
    businessSlug: "",
    businessId: "",
    reviewSlug: "",
    productSlug: "",
    productCity: "",
    postProduct: false,
    mkt: null
  };
}

export function createRouteParser({
  categoryAliases = {},
  matchCategory = (value) => String(value || ""),
  matchCountry = (value) => String(value || ""),
  knownCities = () => [],
  findState = () => null,
  stateForCity = () => "",
  countryForCity = () => ""
} = {}) {
  const cityLookup = (slug) => knownCities().find((name) => slugPath(name) === slug) || "";
  const categoryFor = (slug) => (slug ? matchCategory(slug) : "");

  function parseRoute(pathname = "/", search = "") {
    const segments = splitPath(pathname).map((segment) => segment.toLowerCase());
    const params = new URLSearchParams(search || "");
    const route = emptyRoute();
    const marketplace = parseMarketplaceRoute(splitPath(pathname));
    if (marketplace) {
      route.mkt = marketplace;
      return route;
    }

    // /post-product is its own page, not a directory filter, so it is parsed
    // before the city and category fallbacks swallow the first segment.
    if (segments[0] === "post-product") {
      route.postProduct = true;
      return route;
    }

    if (segments[0] === "product" && segments[2]) {
      route.productCity = segments[1] || "";
      route.productSlug = segments[2] || "";
      return route;
    }

    if (segments[0] === "review" && segments[1]) {
      route.reviewSlug = segments[1].toLowerCase();
      route.businessId = params.get("id") || "";
      return route;
    }

    if (segments[0] === "business" || segments[0] === "shop") {
      route.businessSlug = (segments[1] || "").toLowerCase();
      route.businessId = params.get("biz") || params.get("id") || params.get("shop") || params.get("business") || "";
      route.legacyBusinessId = !route.businessSlug && Boolean(route.businessId);
      return route;
    }

    // /fashion-designers/tema, /auto-parts/nnewi, /phones/lagos
    const alias = categoryAliases[String(segments[0] || "").toLowerCase()];
    if (alias && segments[1]) {
      const cityName = cityLookup(segments[1].toLowerCase());
      route.category = alias;
      route.city = cityName || segments[1].replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
      route.state = stateForCity(route.city);
      route.country = countryForCity(route.city);
      return route;
    }

    if (segments[0] === "category" && segments[1]) {
      route.category = categoryFor(segments[1]);
      return route;
    }

    // /country/ghana, /country/ghana/accra, /country/ghana/category/<category>
    if (segments[0] === "country" && segments[1]) {
      route.country = matchCountry(segments[1]) || segments[1].replace(/-/g, " ");
      if (segments[2] === "category" && segments[3]) {
        route.category = categoryFor(segments[3]);
      } else if (segments[2]) {
        const knownCity = cityLookup(segments[2].toLowerCase());
        route.city = knownCity || segments[2].replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
        route.state = knownCity ? stateForCity(knownCity) : "";
        if (segments[3]) route.category = categoryFor(segments[3]);
      }
      return route;
    }

    // /state/anambra, /state/anambra/<category>, /state/anambra/category/<category>
    if (segments[0] === "state" && segments[1]) {
      const state = findState(segments[1]);
      if (state) {
        route.state = state.name;
        const categorySlug = segments[2] === "category" ? segments[3] : segments[2];
        route.category = categoryFor(categorySlug);
      }
      return route;
    }

    // /onitsha, /onitsha/phone-laptop-repairs, /ikeja, /port-harcourt ...
    const city = cityLookup((segments[0] || "").toLowerCase());
    if (city) {
      route.city = city;
      route.state = stateForCity(city);
      if (segments[1]) route.category = categoryFor(segments[1]);
      return route;
    }

    const state = findState(segments[0]);
    if (state) {
      route.state = state.name;
      if (segments[1]) route.category = categoryFor(segments[1]);
    }
    return route;
  }

  // The inverse: the canonical URL for the filters currently on screen.
  function routePathFor({ country = "", city = "", state = "", category = "" } = {}) {
    const countrySlug = country ? slugPath(country) : "";
    const citySlug = city ? slugPath(city) : "";
    const categorySlug = category ? slugPath(category) : "";
    if (countrySlug) {
      if (citySlug && categorySlug) return `/country/${countrySlug}/${citySlug}/${categorySlug}`;
      if (citySlug) return `/country/${countrySlug}/${citySlug}`;
      if (categorySlug) return `/country/${countrySlug}/category/${categorySlug}`;
      return `/country/${countrySlug}`;
    }
    if (citySlug && categorySlug) return `/${citySlug}/${categorySlug}`;
    if (citySlug) return `/${citySlug}`;
    if (state && categorySlug) return `/state/${slugPath(state)}/${categorySlug}`;
    if (state) return `/state/${slugPath(state)}`;
    if (categorySlug) return `/category/${categorySlug}`;
    return "/";
  }

  // Which page a URL belongs to. This is the exact decision chain the boot
  // router used to spell out inline, now expressed once.
  function classifyRoute({ path = "/", route = emptyRoute() } = {}) {
    if (isDashboardPath(path)) return "dashboard";
    if (isAuthPath(path)) return "auth";
    if (route.mkt) return "marketplace";
    if (route.postProduct) return "post-product";
    return "directory";
  }

  return { parseRoute, routePathFor, classifyRoute };
}

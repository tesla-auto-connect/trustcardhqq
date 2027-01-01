const SITE_ORIGIN = "https://swiftfindhq.com.ng";
const DIRECTORY_CITIES = ["Lagos", "Abuja", "Onitsha", "Nnewi", "Awka", "Enugu"];
const AFRICA_COUNTRIES = [
  "Algeria", "Angola", "Benin", "Botswana", "Burkina Faso", "Burundi",
  "Cabo Verde", "Cameroon", "Central African Republic", "Chad", "Comoros",
  "Congo", "Cote d'Ivoire", "DR Congo", "Djibouti", "Egypt", "Equatorial Guinea",
  "Eritrea", "Eswatini", "Ethiopia", "Gabon", "Gambia", "Ghana", "Guinea",
  "Guinea-Bissau", "Kenya", "Lesotho", "Liberia", "Libya", "Madagascar",
  "Malawi", "Mali", "Mauritania", "Mauritius", "Morocco", "Mozambique",
  "Namibia", "Niger", "Nigeria", "Rwanda", "Sao Tome and Principe", "Senegal",
  "Seychelles", "Sierra Leone", "Somalia", "South Africa", "South Sudan",
  "Sudan", "Tanzania", "Togo", "Tunisia", "Uganda", "Zambia", "Zimbabwe"
];
const DIRECTORY_CATEGORIES = [
  "Auto Spare Parts & Accessories", "Auto Mechanic & Rewire", "Electricals & Solar Installation",
  "Building Materials & Plumbing", "Phone & Laptop Repairs", "Electronics & Gadgets", "Fashion Designer & Tailor",
  "Hair Salon & Barbing", "Catering & Event Planning", "Restaurants & Food", "Welding & Metal Fabrication",
  "Carpentry & Furniture Making", "Aluminum & Glass Works", "POP & Interior Decoration",
  "Logistics, Dispatch & Haulage", "Generator Repair & Servicing", "AC & Refrigerator Technician",
  "Printing Press & Branding", "POS & Mobile Money Agent", "Pharmacy & Patent Medicine",
  "Supermarket & Provisions", "Agro-Allied & Poultry", "Real Estate & Property Agent",
  "Graphic Design & Web Development", "Photography & Videography", "Makeup Artist & Gele",
  "Shoe Making & Leather Works", "Laundry & Dry Cleaning", "Car Wash & Detailing",
  "Vulcanizer & Tire Alignment", "Solar & Inverter Sales", "Security & CCTV Installation",
  "Borehole Drilling & Water Treatment", "Tiles & Marble Installation",
  "Banks & Financial Services", "Hotels & Guest Houses", "Hospitals & Clinics", "Markets & Trading"
];

function directorySlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}


// Short category slugs used by the `/[category]/[city]` landing pages.
const CATEGORY_SEO_ALIASES = {
  "Fashion Designer & Tailor": "fashion-designers",
  "Auto Spare Parts & Accessories": "auto-parts",
  "Auto Mechanic & Rewire": "auto-mechanics",
  "Phone & Laptop Repairs": "phones",
  "Electronics & Gadgets": "electronics",
  "Restaurants & Food": "restaurants",
  "Hair Salon & Barbing": "salons",
  "Building Materials & Plumbing": "builders",
  "Generator Repair & Servicing": "generators",
  "Solar & Inverter Sales": "solar",
  "Logistics, Dispatch & Haulage": "logistics",
  "Printing Press & Branding": "printing",
  "Pharmacy & Patent Medicine": "pharmacies",
  "Supermarket & Provisions": "supermarkets",
  "Photography & Videography": "photographers",
  "Banks & Financial Services": "banks",
  "Hotels & Guest Houses": "hotels",
  "Hospitals & Clinics": "hospitals",
  "Markets & Trading": "markets"
};

function toIsoDate(value) {
  if (!value) return "";
  const millis = typeof value.toMillis === "function"
    ? value.toMillis()
    : typeof value.toDate === "function"
      ? value.toDate().getTime()
      : value instanceof Date
        ? value.getTime()
        : Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : "";
}

function buildSitemapEntries(businesses = [], extraPaths = []) {
  const entries = new Map();
  const addEntry = (loc, lastmod) => {
    const existing = entries.get(loc);
    if (!existing || (lastmod && lastmod > existing.lastmod)) {
      entries.set(loc, { loc: `${SITE_ORIGIN}${loc}`, lastmod: lastmod || "" });
    }
  };
  addEntry("/");

  const countries = new Set(AFRICA_COUNTRIES.map(directorySlug));
  const categories = new Set(DIRECTORY_CATEGORIES.map(directorySlug));
  const pairs = new Set();
  const usedSlugs = new Set();
  const seenBusinessSlugs = new Set();
  const published = businesses
    .map((business) => ({ id: business.id, data: business }))
    .filter(({ data }) => data && data.published !== false &&
      data.trust_status !== "suspended" && data.account_locked !== true &&
      typeof data.name === "string" && data.name.trim());

  for (const { id, data } of published) {
    const lastmod = toIsoDate(data.updatedAt || data.createdAt);
    const city = String(data.hub || data.city || "").trim();
    const category = String(data.category || "").trim();
    const country = String(data.country || "").trim() || "Nigeria";
    const countrySlug = directorySlug(country);
    const citySlug = directorySlug(city);
    const categorySlug = directorySlug(category);
    const usableCitySlug = citySlug === "worldwide" ? "" : citySlug;
    if (countrySlug) countries.add(countrySlug);
    if (categorySlug) categories.add(categorySlug);
    if (usableCitySlug && categorySlug) {
      pairs.add(`/${usableCitySlug}/${categorySlug}`);
      const seoCategorySlug = CATEGORY_SEO_ALIASES[category] || categorySlug;
      pairs.add(`/${seoCategorySlug}/${usableCitySlug}`);
    }
    if (countrySlug) {
      addEntry(`/country/${countrySlug}`, lastmod);
      if (usableCitySlug) addEntry(`/country/${countrySlug}/${usableCitySlug}`, lastmod);
      if (categorySlug) addEntry(`/country/${countrySlug}/category/${categorySlug}`, lastmod);
      if (usableCitySlug && categorySlug) addEntry(`/country/${countrySlug}/${usableCitySlug}/${categorySlug}`, lastmod);
    }

    let businessSlug = String(data.slug || "").trim() || directorySlug(data.name) || "profile";
    if (usedSlugs.has(businessSlug)) {
      const base = businessSlug;
      let suffix = 2;
      while (usedSlugs.has(`${base}-${suffix}`)) suffix += 1;
      businessSlug = `${base}-${suffix}`;
    }
    usedSlugs.add(businessSlug);
    seenBusinessSlugs.add(id || businessSlug);
    addEntry(`/business/${businessSlug}`, lastmod);
  }

  // Product pages carry their own lastmod-less entries: a price change is the
  // only update and Google re-crawls a live product often enough on its own.
  for (const extra of extraPaths) {
    const clean = String(extra || "").trim();
    if (/^\/[a-z0-9][a-z0-9/-]*$/i.test(clean)) addEntry(clean);
  }

  for (const country of countries) addEntry(`/country/${country}`);
  for (const city of DIRECTORY_CITIES.map(directorySlug)) addEntry(`/${city}`);
  for (const category of categories) addEntry(`/category/${category}`);
  for (const pair of pairs) addEntry(pair);

  return [...entries.values()].sort((a, b) => a.loc.localeCompare(b.loc));
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;"
  })[character]);
}

function buildSitemapXml(businesses = [], extraPaths = []) {
  const entries = buildSitemapEntries(businesses, extraPaths);
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    entries.map((entry) => {
      const lastmod = entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : "";
      return `  <url><loc>${escapeXml(entry.loc)}</loc>${lastmod}</url>`;
    }).join("\n") +
    `\n</urlset>\n`;
}

function publicBusinessRecords(businesses = []) {
  return businesses
    .filter((data) => data && data.published !== false && data.trust_status !== "suspended" && data.account_locked !== true && typeof data.name === "string" && data.name.trim())
    .map((data) => {
      const city = String(data.hub || data.city || "").trim();
      const country = String(data.country || "").trim() || "Nigeria";
      const category = String(data.category || "").trim();
      return {
        ...data,
        city,
        country,
        category,
        citySlug: directorySlug(city),
        countrySlug: directorySlug(country),
        categorySlug: directorySlug(category),
        seoCategorySlug: CATEGORY_SEO_ALIASES[category] || directorySlug(category)
      };
    });
}

function uniqueBusinessSlugs(businesses = []) {
  const used = new Set();
  return new Map(businesses.map((business) => {
    let slug = String(business.slug || "").trim() || directorySlug(business.name) || "profile";
    if (used.has(slug)) {
      const base = slug;
      let suffix = 2;
      while (used.has(`${base}-${suffix}`)) suffix += 1;
      slug = `${base}-${suffix}`;
    }
    used.add(slug);
    return [business.id || slug, slug];
  }));
}

function slugLabelFromPath(slug, labelToSlug) {
  const found = [...labelToSlug.entries()].find(([, value]) => value === slug);
  return found ? found[0] : "";
}

function buildStaticSeoPages(businesses = []) {
  const published = publicBusinessRecords(businesses);
  const slugs = uniqueBusinessSlugs(published);
  const businessPages = published.map((business) => {
    const slug = slugs.get(business.id) || directorySlug(business.name) || "profile";
    business.seoSlug = slug;
    const title = `${business.name}${business.city ? ` in ${business.city}` : ""}${business.country ? `, ${business.country}` : ""} | SwiftFind HQ`;
    const rating = Number(business.ratingAverage) > 0 && Number(business.reviewCount) > 0
      ? ` ${Number(business.ratingAverage).toFixed(1)}★ from ${Number(business.reviewCount)} review${Number(business.reviewCount) === 1 ? "" : "s"}.`
      : "";
    const description = String(business.description || "").trim()
      ? String(business.description).trim().slice(0, 155)
      : `View ${business.name}${business.city ? ` in ${business.city}` : ""}, contact the shop directly on WhatsApp and see its SwiftFind trust status.${rating}`;
    return {
      path: `/business/${slug}`,
      title,
      description,
      heading: business.name,
      type: "business",
      business
    };
  });

  const labelToSlug = new Map([
    ...DIRECTORY_CATEGORIES.map((label) => [label, directorySlug(label)]),
    ...Object.entries(CATEGORY_SEO_ALIASES)
  ]);
  const categoryLabels = new Map();
  for (const business of published) {
    if (!business.category) continue;
    categoryLabels.set(business.category, directorySlug(business.category));
    categoryLabels.set(business.category, CATEGORY_SEO_ALIASES[business.category] || directorySlug(business.category));
    labelToSlug.set(business.category, CATEGORY_SEO_ALIASES[business.category] || directorySlug(business.category));
  }
  const cityLabels = new Map(DIRECTORY_CITIES.map((city) => [city, directorySlug(city)]));
  for (const business of published) {
    if (business.city) cityLabels.set(business.city, directorySlug(business.city));
  }
  const countryLabels = new Map(AFRICA_COUNTRIES.map((country) => [country, directorySlug(country)]));
  for (const business of published) {
    if (business.country) countryLabels.set(business.country, directorySlug(business.country));
  }

  const landingPaths = [...new Set(buildSitemapEntries(businesses).map((entry) => {
    try {
      return new URL(entry.loc).pathname;
    } catch {
      return "";
    }
  }))].filter((path) => path && path !== "/" && !path.startsWith("/business/"));

  const landingPages = landingPaths.map((path) => {
    const segments = path.split("/").filter(Boolean);
    let country = "";
    let city = "";
    let category = "";
    if (segments[0] === "country") {
      country = slugLabelFromPath(segments[1], countryLabels);
      if (segments[2] === "category") category = slugLabelFromPath(segments[3], labelToSlug);
      else {
        city = slugLabelFromPath(segments[2], cityLabels);
        category = slugLabelFromPath(segments[3], labelToSlug);
      }
    } else if (segments[0] === "category") {
      category = slugLabelFromPath(segments[1], labelToSlug);
    } else if (segments.length === 1) {
      city = slugLabelFromPath(segments[0], cityLabels);
      if (!city) category = slugLabelFromPath(segments[0], labelToSlug);
    } else if (segments.length === 2) {
      if (slugLabelFromPath(segments[1], cityLabels)) {
        category = slugLabelFromPath(segments[0], labelToSlug);
        city = slugLabelFromPath(segments[1], cityLabels);
      } else {
        city = slugLabelFromPath(segments[0], cityLabels);
        category = slugLabelFromPath(segments[1], labelToSlug);
      }
    }
    const matched = published.filter((business) => {
      if (country && business.country !== country) return false;
      if (city && business.city !== city) return false;
      if (category && business.category !== category) return false;
      return true;
    });
    const place = [city, country].filter(Boolean).join(", ");
    const subject = category ? `${category}${place ? ` in ${place}` : " across Africa"}` : place || "local businesses";
    return {
      path,
      title: `Verified ${subject} | SwiftFind HQ`,
      description: `Browse ${matched.length || "verified"} ${subject} on SwiftFind HQ. Compare shops, see trust badges and contact businesses directly on WhatsApp.`,
      heading: `Verified ${subject}`,
      type: "landing",
      country,
      city,
      category,
      businesses: matched.slice(0, 60)
    };
  });

  return { businessPages, landingPages };
}

// A product page lives at /product/<city>/<title-slug>-<id tail>. The id tail
// keeps two "iPhone 13" posts in the same city apart, and the SPA recomputes the
// exact same slug in owner.js (productPageSlug) for its in-app links.
// A six-character tail of a 32-bit hash. Truncating the id itself made every
// product of a shop whose id ends in the same word ("…-market") collide on the
// same URL, so the tail is derived from the whole id instead.
function productRouteId(product = {}) {
  const raw = String(product.id || "");
  if (!raw) return "item";
  let hash = 2166136261;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(6, "0").slice(-6);
}

function productPageSlug(product = {}) {
  const title = directorySlug(product.title || product.name || "item") || "item";
  return `${title}-${productRouteId(product)}`;
}

function productPagePath(product = {}) {
  const city = directorySlug(product.business_city || product.city || "");
  if (!city) return "";
  return `/product/${city}/${productPageSlug(product)}`;
}

function productIsPublic(product = {}) {
  if (!product || !String(product.title || "").trim()) return false;
  // A generated catalogue row fills the shop's shelf in the app; it is one of a
  // handful of templates repeated across 1,500 shops, so it must not become a
  // crawlable page. Only a vendor's own listing earns a /product URL.
  if (product.generated === true || String(product.source || "") === "ai_catalog") return false;
  if (String(product.status || "active") !== "active") return false;
  if (product.in_stock === false) return false;
  const expires = Date.parse(product.expires_at || product.expiresAt || "");
  if (Number.isFinite(expires) && expires < Date.now()) return false;
  return true;
}

function productPriceValue(product = {}) {
  const value = Number(String(product.price ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// Products are the newest crawlable surface: they carry the price, the
// condition and the seller's city, which is exactly what a "used iPhone in
// Onitsha" search wants. Financial/price data is only published when the seller
// gave a number, so a "Negotiable" listing never claims a price of zero.
function buildProductSeoPages(products = [], businesses = []) {
  const sellers = new Map((businesses || []).map((business) => [String(business.id || business.slug || ""), business]));
  const sellerBySlug = new Map((businesses || []).map((business) => [directorySlug(business.name), business]));
  const seen = new Set();
  const pages = [];
  for (const product of products) {
    if (!productIsPublic(product)) continue;
    const path = productPagePath(product);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const seller = sellers.get(String(product.business_id || "")) ||
      sellerBySlug.get(directorySlug(product.business_name)) || null;
    if (seller && (seller.trust_status === "suspended" || seller.account_locked === true)) continue;
    const city = String(product.business_city || product.city || "").trim();
    const title = String(product.title).trim();
    const price = productPriceValue(product);
    const condition = String(product.condition || "").trim();
    const sellerName = String(seller?.name || product.business_name || "a verified seller").trim();
    const description = String(product.description || "").trim();
    pages.push({
      path,
      type: "product",
      product: { ...product, city, sellerName, price },
      seller,
      title: `${title}${city ? ` in ${city}` : ""}${price ? ` — ₦${price.toLocaleString("en-NG")}` : ""} | SwiftFind HQ`,
      description: (description.slice(0, 140) ||
        `${title}${condition ? ` (${condition})` : ""} from ${sellerName}${city ? ` in ${city}` : ""}. Contact the seller directly on WhatsApp with no middleman.`).trim(),
      heading: title,
      city,
      condition
    });
  }
  return pages;
}

module.exports = {
  SITE_ORIGIN,
  productPageSlug,
  productPagePath,
  productIsPublic,
  buildProductSeoPages,
  AFRICA_COUNTRIES,
  directorySlug,
  DIRECTORY_CITIES,
  DIRECTORY_CATEGORIES,
  CATEGORY_SEO_ALIASES,
  buildSitemapEntries,
  buildSitemapXml,
  buildStaticSeoPages
};

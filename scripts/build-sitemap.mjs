// Zero-cost sitemap builder. Reads the public `businesses` table through the
// Supabase REST API using the publishable key, then writes sitemap.xml and
// robots.txt into the repository root for GitHub Pages / Firebase Hosting.
import { mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { whatsAppNumberForListing } from "./whatsapp-number.mjs";

const require = createRequire(import.meta.url);
const { SITE_ORIGIN, buildSitemapXml, buildStaticSeoPages, buildProductSeoPages } = require("../functions/sitemap.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const supabaseUrl = process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co";
const supabaseKey = process.env.SUPABASE_ANON_KEY || "sb_publishable_qrcDMVb1NgHFsl089hhmnw_9wvUzwf7";
const pageSize = 1000;

async function loadBusinesses() {
  const businesses = [];
  let offset = 0;
  try {
    while (true) {
      const url = new URL(`${supabaseUrl}/rest/v1/businesses`);
      url.searchParams.set("select", "id,data");
      url.searchParams.set("limit", String(pageSize));
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("order", "id.asc");
      const response = await fetch(url, {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      });
      if (!response.ok) throw new Error(`Supabase REST ${response.status}: ${await response.text()}`);
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) businesses.push({ id: row.id, ...(row.data || {}) });
      if (rows.length < pageSize) break;
      offset += rows.length;
    }
  } catch (error) {
    console.warn(`Supabase sitemap source unavailable (${error.message}); using data/listings.json.`);
  }
  if (businesses.length) return businesses;
  const payload = JSON.parse(await readFile(path.join(repoRoot, "data", "listings.json"), "utf8"));
  return (Array.isArray(payload) ? payload : payload.listings || []).map(item => ({ ...item }));
}

// The public products feed is the same `products` table the browser reads with
// the publishable key, so a product page is built from public data only.
async function loadProducts() {
  const products = [];
  let offset = 0;
  try {
    while (true) {
      const url = new URL(`${supabaseUrl}/rest/v1/products`);
      url.searchParams.set("select", "id,data,updated_at");
      url.searchParams.set("status", "eq.active");
      url.searchParams.set("limit", String(pageSize));
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("order", "id.asc");
      const response = await fetch(url, {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      });
      if (!response.ok) throw new Error(`Supabase REST ${response.status}: ${await response.text()}`);
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) products.push({ id: row.id, ...(row.data || {}) });
      if (rows.length < pageSize) break;
      offset += rows.length;
    }
  } catch (error) {
    console.warn(`Product pages skipped (${error.message}).`);
    return [];
  }
  return products;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&#39;",
    '"': "&quot;"
  })[character]);
}

function absolutePhone(value) {
  const digits = String(value || "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("0") && digits.length === 11) return `+234${digits.slice(1)}`;
  return `+${digits}`;
}

function localBusinessNode(business, pagePath) {
  const canonical = `${SITE_ORIGIN}/business/${business.seoSlug}`;
  const node = {
    "@type": "LocalBusiness",
    "@id": canonical,
    name: business.name,
    url: canonical,
    description: String(business.description || `${business.name} in ${[business.city, business.country].filter(Boolean).join(", ")}`).slice(0, 500),
    address: {
      "@type": "PostalAddress",
      streetAddress: String(business.address || "").slice(0, 240),
      addressLocality: business.city || "",
      addressRegion: String(business.state || business.hub || "").slice(0, 80),
      addressCountry: business.country || "Nigeria"
    }
  };
  const phone = absolutePhone(business.whatsapp || business.phone);
  if (phone) node.telephone = phone;
  if (/^https?:\/\//i.test(String(business.photo || ""))) node.image = business.photo;
  if (business.category) node.knowsAbout = business.category;
  if (business.hours) node.openingHours = String(business.hours).slice(0, 120);
  if (Number(business.ratingAverage) > 0 && Number(business.reviewCount) > 0) {
    node.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(Number(business.ratingAverage).toFixed(1)),
      reviewCount: Number(business.reviewCount),
      bestRating: 5,
      worstRating: 1
    };
  }
  if (pagePath) node.mainEntityOfPage = `${SITE_ORIGIN}${pagePath}`;
  return node;
}

function productJsonLd(page) {
  const product = page.product || {};
  const canonical = `${SITE_ORIGIN}${page.path}`;
  const node = {
    "@type": "Product",
    "@id": canonical,
    name: String(product.title || "").slice(0, 160),
    description: String(product.description || page.description || "").slice(0, 500),
    url: canonical,
    category: String(product.category || "").slice(0, 80) || undefined,
    itemCondition: product.condition === "Brand New"
      ? "https://schema.org/NewCondition"
      : product.condition === "Repair Service"
        ? "https://schema.org/UsedCondition"
        : product.condition ? "https://schema.org/UsedCondition" : undefined,
    brand: { "@type": "Brand", name: String(page.seller?.name || product.sellerName || "SwiftFind HQ").slice(0, 80) }
  };
  const image = String(product.image_url || product.image_urls?.[0] || "");
  if (/^https?:\/\//i.test(image)) node.image = [image];
  const price = Number(page.product?.price || 0);
  if (price > 0) {
    node.offers = {
      "@type": "Offer",
      price: price.toFixed(2),
      priceCurrency: String(product.currency || "NGN").slice(0, 3).toUpperCase(),
      availability: product.in_stock === false ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      url: canonical,
      seller: {
        "@type": "Organization",
        name: String(page.seller?.name || product.sellerName || "SwiftFind HQ").slice(0, 120),
        ...(page.seller && /^https?:\/\//i.test(String(page.seller.photo || "")) ? { logo: page.seller.photo } : {})
      }
    };
  }
  if (page.city) {
    node.availableAtOrFrom = {
      "@type": "Place",
      name: page.city,
      address: {
        "@type": "PostalAddress",
        addressLocality: page.city,
        addressRegion: String(page.seller?.state || "").slice(0, 80),
        addressCountry: String(page.seller?.country || "Nigeria")
      }
    };
  }
  return JSON.stringify({ "@context": "https://schema.org", ...node }).replace(/</g, "\\u003c");
}

function businessJsonLd(page) {
  return JSON.stringify(localBusinessNode(page.business, page.path)).replace(/</g, "\\u003c");
}

function landingJsonLd(page) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: page.title,
        description: page.description,
        url: `${SITE_ORIGIN}${page.path}`,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: page.businesses.length,
          itemListElement: page.businesses.map((business, index) => ({
            "@type": "ListItem",
            position: index + 1,
            url: `${SITE_ORIGIN}/business/${business.seoSlug}`,
            name: business.name
          }))
        }
      },
      ...page.businesses.map((business) => localBusinessNode(business, page.path))
    ]
  }).replace(/</g, "\\u003c");
}

function productImage(page) {
  const image = String(page.product?.image_url || page.product?.image_urls?.[0] || "");
  return /^https?:\/\//i.test(image) ? image : "";
}

function productDetailsHtml(page, phone, whatsappPhone) {
  const product = page.product || {};
  const price = Number(product.price || 0);
  const city = page.city || "";
  const sellerName = String(product.sellerName || "").slice(0, 120);
  const image = productImage(page);
  return `${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(product.title || "Product")}" style="width:100%;border-radius:14px;margin-bottom:14px" loading="eager" />` : ""}
       <p class="price" style="font-size:1.5rem;font-weight:800;color:#065f46;margin:0 0 6px">${price > 0 ? `₦${price.toLocaleString("en-NG")}` : "Price on request"}</p>
       ${page.condition ? `<p><span class="badge" style="display:inline-block;background:#ecfdf5;color:#065f46;border-radius:999px;padding:3px 10px;font-size:.75rem;font-weight:700">${escapeHtml(page.condition)}</span></p>` : ""}
       <p>${escapeHtml(String(product.category || "Item"))}${city ? ` · ${escapeHtml(city)}` : ""}</p>
       ${sellerName ? `<p>Sold by <strong>${escapeHtml(sellerName)}</strong>${page.seller && page.seller.trust_status === "verified" ? " · ★ Verified shop" : ""}</p>` : ""}
       ${phone ? `<p>Call: <a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a></p>` : ""}
       ${whatsappPhone ? `<p>WhatsApp: <a href="https://wa.me/${whatsappPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(`Hi, is "${String(product.title || "").slice(0, 60)}" still available on SwiftFind?`)}">${escapeHtml(whatsappPhone)}</a></p>` : ""}
       <p>${escapeHtml(String(product.description || "").slice(0, 900))}</p>
       ${page.seller ? `<p><a href="/business/${escapeHtml(page.seller.seoSlug || page.seller.slug || "")}">See the shop profile and trust status</a></p>` : ""}`;
}

function pageHtml(page) {
  const canonical = `${SITE_ORIGIN}${page.path}`;
  const appHref = `/?route=${encodeURIComponent(page.path)}`;
  const isProduct = page.type === "product";
  const isBusiness = page.type === "business";
  const business = isBusiness ? page.business : (isProduct ? page.seller : null);
  const phone = business ? absolutePhone(business.phone || business.whatsapp) : "";
  const whatsappPhone = business && business.hasWhatsApp ? absolutePhone(business.whatsappNumber || business.whatsapp) : "";
  const rating = business && Number(business.ratingAverage) > 0 && Number(business.reviewCount) > 0
    ? `<p class="rating">★ ${Number(business.ratingAverage).toFixed(1)} / 5 from ${Number(business.reviewCount)} review${Number(business.reviewCount) === 1 ? "" : "s"}</p>`
    : "";
  const details = isProduct
    ? productDetailsHtml(page, phone, whatsappPhone)
    : isBusiness
    ? `<p>${escapeHtml(business.category || "Local business")}${business.city ? ` · ${escapeHtml(business.city)}` : ""}${business.country ? `, ${escapeHtml(business.country)}` : ""}</p>
       <p>${escapeHtml(business.address || "")}</p>
       ${phone ? `<p>Call: <a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a></p>` : ""}
       ${whatsappPhone ? `<p>WhatsApp: <a href="https://wa.me/${whatsappPhone.replace(/[^0-9]/g, "")}">${escapeHtml(whatsappPhone)}</a></p>` : ""}
       ${rating}
       <p>${escapeHtml(business.description || "").slice(0, 900)}</p>`
    : `<p>${page.businesses.length} listing${page.businesses.length === 1 ? "" : "s"} shown.</p>
       <ul class="cards">${page.businesses.map((item) => `<li><a href="/business/${escapeHtml(item.seoSlug)}">${escapeHtml(item.name)}</a><span>${escapeHtml([item.city, item.country].filter(Boolean).join(", "))}</span></li>`).join("")}</ul>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(page.title)}</title>
  <meta name="description" content="${escapeHtml(page.description)}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta property="og:type" content="${isProduct ? "product" : isBusiness ? "business.business" : "website"}">
  <meta property="og:site_name" content="SwiftFind HQ">
  <meta property="og:title" content="${escapeHtml(page.title)}">
  <meta property="og:description" content="${escapeHtml(page.description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${escapeHtml(productImage(page) || (isBusiness && /^https?:\/\//i.test(String(business.photo || "")) ? business.photo : `${SITE_ORIGIN}/share.jpg`))}">
  ${isProduct && page.product.price > 0 ? `<meta property="product:price:amount" content="${page.product.price}">
  <meta property="product:price:currency" content="${escapeHtml(String(page.product.currency || "NGN").toUpperCase())}">
  <meta property="product:availability" content="${page.product.in_stock === false ? "out of stock" : "in stock"}">` : ""}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(page.title)}">
  <meta name="twitter:description" content="${escapeHtml(page.description)}">
  <script type="application/ld+json">${isProduct ? productJsonLd(page) : isBusiness ? businessJsonLd(page) : landingJsonLd(page)}</script>
  <style>
    :root{color-scheme:light}*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a}
    main{max-width:760px;margin:0 auto;padding:40px 20px}.brand{font-weight:800;color:#047857;text-decoration:none}
    h1{font-size:clamp(1.7rem,5vw,2.5rem);line-height:1.1;margin:18px 0 10px}.lede{color:#475569;font-size:1rem;line-height:1.6}
    .card{margin-top:28px;padding:22px;border:1px solid #e2e8f0;border-radius:18px;background:#fff;box-shadow:0 8px 24px rgba(15,23,42,.06)}
    .rating{color:#b45309;font-weight:700}.btn{display:inline-block;margin-top:18px;padding:13px 18px;border-radius:12px;background:#047857;color:#fff;text-decoration:none;font-weight:800}
    .secondary{display:inline-block;margin-top:12px;color:#1d4ed8;font-weight:700}.cards{list-style:none;padding:0;display:grid;gap:10px}
    .cards li{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #e2e8f0;padding:10px 0}.cards span{color:#64748b;font-size:.85rem}
  </style>
</head>
<body>
  <main>
    <a class="brand" href="/">SwiftFind HQ</a>
    <h1>${escapeHtml(page.heading)}</h1>
    <p class="lede">${escapeHtml(page.description)}</p>
    <section class="card">${details}</section>
    <a class="btn" href="${escapeHtml(appHref)}">Open the live SwiftFind page →</a>
    <p><a class="secondary" href="/">Browse all verified businesses across Nigeria and Africa</a></p>
  </main>
  <noscript><p class="lede">JavaScript is needed for the interactive profile. Use the link above to continue.</p></noscript>
  <script>
    (function () {
      // Serve crawlable HTML first, then boot the full SPA at the same clean URL.
      // Keeping the URL unchanged avoids a redirect chain for Google and users.
      if (window.__swiftfindShellBooted || !window.fetch) return;
      window.__swiftfindShellBooted = true;
      fetch("/index.html", { cache: "no-store" })
        .then(function (response) { return response.ok ? response.text() : ""; })
        .then(function (html) {
          if (!html || html.indexOf('id="view-home"') === -1) return;
          document.open();
          document.write(html);
          document.close();
        })
        .catch(function () {});
    })();
  </script>
</body>
</html>
`;
}

async function writeSeoPage(page) {
  const route = page.path.replace(/^\/+|\/+$/g, "");
  if (!route || route.includes("..")) return;
  const targetFile = path.join(repoRoot, `${route}.html`);
  await mkdir(path.dirname(targetFile), { recursive: true });
  await writeFile(targetFile, pageHtml(page), "utf8");
}

async function removeSeoPage(route) {
  const clean = String(route || "").replace(/^\/+|\/+$/g, "");
  if (!clean || clean.includes("..")) return;
  const targetDir = path.join(repoRoot, clean);
  if (!targetDir.startsWith(`${repoRoot}${path.sep}`)) return;
  await rm(`${targetDir}.html`, { force: true });
  await rm(path.join(targetDir, "index.html"), { force: true });
  let current = targetDir;
  while (current !== repoRoot && current.startsWith(`${repoRoot}${path.sep}`)) {
    try {
      await rmdir(current);
    } catch {
      break;
    }
    current = path.dirname(current);
  }
}

function timestampMillis(value) {
  if (value == null) return null;
  const millis = typeof value.toMillis === "function"
    ? value.toMillis()
    : typeof value.toDate === "function"
      ? value.toDate().getTime()
      : value instanceof Date
        ? value.getTime()
        : Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}

function publicListing(business) {
  const digits = String(business.phone || business.whatsapp || "").replace(/[^0-9]/g, "");
  const whatsappDigits = whatsAppNumberForListing(business);
  const hasWhatsApp = Boolean(whatsappDigits);
  const verified = business.isTopVerified === true || business.top_verified === true ||
    business.verified === true || business.verifiedBadge === true || business.is_verified === true;
  return {
    id: business.id,
    name: business.name,
    slug: business.seoSlug || business.slug || directorySlug(business.name),
    category: String(business.category || "").slice(0, 80),
    city: String(business.city || business.hub || "").slice(0, 80),
    hub: String(business.hub || business.city || "").slice(0, 80),
    state: String(business.state || "").slice(0, 80),
    country: String(business.country || "Nigeria").slice(0, 80),
    address: String(business.address || "").slice(0, 240),
    phone: digits,
    whatsapp: hasWhatsApp ? whatsappDigits : "",
    whatsappNumber: hasWhatsApp ? whatsappDigits : "",
    hasWhatsApp,
    description: String(business.description || "").slice(0, 500),
    photo: /^https:\/\//i.test(String(business.photo || "")) ? business.photo : "",
    // The category-matched cover the app renders, carried in the static feed so a
    // first paint and the live row agree on the shop's picture.
    coverPhoto: /^\/images\/[a-z0-9/_-]+\.(?:jpe?g|png|webp)$/i.test(String(business.coverPhoto || ""))
      ? business.coverPhoto
      : "",
    coverPosition: String(business.coverPosition || "").slice(0, 40),
    hours: String(business.hours || "").slice(0, 120),
    ratingAverage: Number(business.ratingAverage || 0) || 0,
    reviewCount: Number(business.reviewCount || 0) || 0,
    isTopVerified: verified,
    top_verified: verified,
    verified,
    verifiedBadge: verified,
    is_verified: verified,
    tier1Verified: verified,
    verifiedSince: timestampMillis(business.verifiedSince || business.verifiedAt),
    verifiedUntil: timestampMillis(business.verifiedUntil || business.badgeExpiresAt),
    trust_status: verified ? "verified" : String(business.trust_status || "unverified"),
    verification_level: String(business.verification_level || business.verificationLevel || (verified ? "tier_1" : "standard")),
    verification_type: String(business.verification_type || ""),
    cacVerified: business.cacVerified === true,
    claimed: business.claimed === true || business.is_claimed === true || Boolean(business.ownerUid),
    is_claimed: business.is_claimed === true || business.claimed === true || Boolean(business.ownerUid),
    ownerUid: String(business.ownerUid || "")
  };
}

async function writeListingFeed(businesses) {
  const listings = businesses
    .filter((business) => business && business.name && business.published !== false &&
      business.trust_status !== "suspended" && business.account_locked !== true)
    .map(publicListing)
    .filter((listing) => /^[1-9]\d{7,14}$/.test(listing.phone))
    .sort((a, b) => Number(b.isTopVerified) - Number(a.isTopVerified) ||
      a.country.localeCompare(b.country) || a.city.localeCompare(b.city) || a.name.localeCompare(b.name));
  const feedDir = path.join(repoRoot, "data");
  await mkdir(feedDir, { recursive: true });
  await writeFile(path.join(feedDir, "listings.json"), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: "supabase",
    count: listings.length,
    listings
  })}\n`, "utf8");
  return listings.length;
}

// The public catalogue is a contact list: every sitemap URL, SEO page and feed
// row has a number behind it, so no card is left without a WhatsApp or Call
// action. Phone-less OSM rows never reach the crawlable surface.
function hasContactNumber(business) {
  const digits = String(business?.phone || business?.whatsapp || "").replace(/[^0-9]/g, "");
  return /^[1-9]\d{7,14}$/.test(digits);
}

async function main() {
  const businesses = (await loadBusinesses()).filter(hasContactNumber);
  const productPages = buildProductSeoPages(await loadProducts(), businesses);
  const xml = buildSitemapXml(businesses, productPages.map((page) => page.path));
  const urlCount = (xml.match(/<url>/g) || []).length;
  if (urlCount > 50000) {
    throw new Error(`sitemap.xml would contain ${urlCount} URLs; split it before deploying.`);
  }
  await writeFile(path.join(repoRoot, "sitemap.xml"), xml, "utf8");
  const robots = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /dashboard",
    "Disallow: /admin",
    "# Country, city and category landing pages are listed in sitemap.xml.",
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    ""
  ].join("\n");
  await writeFile(path.join(repoRoot, "robots.txt"), robots, "utf8");

  // GitHub Pages serves 404.html for unknown paths, which kept deep links out of
  // Google. Emit lightweight, crawlable HTML for every sitemap route so each
  // business and landing page returns real 200 content before the SPA loads.
  const { businessPages, landingPages } = buildStaticSeoPages(businesses);
  const feedCount = await writeListingFeed(businesses);
  const seoPages = [...businessPages, ...landingPages, ...productPages];
  const manifestPath = path.join(repoRoot, ".seo-pages.json");
  let previousRoutes = [];
  try {
    previousRoutes = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    previousRoutes = [];
  }
  const currentRoutes = new Set(seoPages.map((page) => page.path));
  const removedRoutes = previousRoutes.filter((route) => !currentRoutes.has(route));
  for (const route of removedRoutes) await removeSeoPage(route);
  await registerRetiredRoutes(removedRoutes, currentRoutes);
  for (const page of seoPages) {
    await writeSeoPage(page);
  }
  await writeFile(manifestPath, `${JSON.stringify([...currentRoutes].sort(), null, 2)}\n`, "utf8");
  console.log(`Wrote sitemap.xml with ${urlCount} URLs from ${businesses.length} businesses and ${productPages.length} products, ${businessPages.length} business SEO pages, ${landingPages.length} landing SEO pages, ${productPages.length} product SEO pages, ${feedCount} static feed listings and refreshed robots.txt.`);
}

// A page whose last shop lost its number disappears from the sitemap. Left
// alone, GitHub Pages would answer 404 for every inbound link, so the route is
// recorded in the legacy manifest and build-legacy-redirects.mjs turns it into a
// stub that points at the nearest live page.
async function registerRetiredRoutes(removedRoutes, currentRoutes) {
  if (!removedRoutes.length) return;
  const manifestPath = path.join(repoRoot, "data", "legacy-redirects.json");
  let manifest = { routes: {} };
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    manifest = { routes: {} };
  }
  const routes = manifest.routes || {};
  let added = 0;
  for (const route of removedRoutes) {
    if (routes[route]) continue;
    routes[route] = nearestLiveRoute(route, currentRoutes);
    added += 1;
  }
  if (!added) return;
  await writeFile(manifestPath, `${JSON.stringify({ count: Object.keys(routes).length, routes }, null, 2)}\n`, "utf8");
  console.log(`Recorded ${added} retired route${added === 1 ? "" : "s"} for redirect stubs.`);
}

function nearestLiveRoute(route, currentRoutes) {
  const segments = String(route || "").split("/").filter(Boolean);
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const candidate = `/${segments.slice(0, length).join("/")}`;
    if (currentRoutes.has(candidate)) return candidate;
  }
  return "/";
}

main().catch((error) => {
  console.error("Could not build sitemap.xml:", error);
  process.exitCode = 1;
});

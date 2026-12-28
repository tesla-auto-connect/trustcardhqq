// 1. Paste your published Google Sheet CSV URL inside the quotes below when ready:
const GOOGLE_SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/16Po2WVTOxR8JWhx4vwjn7kLA2oBv8JXIYz1ivcCgIF4/export?format=csv";

// Buyer-first positioning: verification is a necessity before any transfer, and
// escrow is the default way to pay a vendor you have never met.
const BUYER_TRUST_COPY = Object.freeze({
  headline: "Verify Any Vendor Before You Transfer Money",
  subheadline: "Don't send funds to strangers—check their SwiftFind Trust Card or lock payment in Escrow. Every listing shows the verified-since date, completed escrow count and live badge status.",
  primaryCta: "Find a Verified Vendor",
  escrowCta: "Pay Safely via SwiftFind Escrow",
  escrowSteps: ["Buyer locks funds", "Vendor delivers", "Funds released"]
});

// Ownership flow for vendors: claim and customise for free, preview the finished
// Trust Card, and only then decide whether to pay for the verified badge.
const CLAIM_FLOW_COPY = Object.freeze({
  headline: "Claim & Verify — free to start",
  stepOne: "1 · Claim & customize · ₦0",
  stepTwo: "2 · Preview Trust Card",
  stepThree: "3 · Activate badge (optional)",
  pendingStamp: "Pending Verification ⚠️",
  freeSaveCta: "Save Profile Free & Preview Trust Card (₦0)",
  activateCta: "Activate Verified Badge (₦5,000)",
  body: "Sign in, complete your business details, add your WhatsApp and Instagram handles, and save for free. Nothing is charged until you choose to activate the verified badge."
});

const ESCROW_FEE_RATE = 0.03;
const ESCROW_FEE_MIN_NGN = 400;
const ESCROW_FEE_CAP_NGN = 5000;

// 2. Set your secret Owner Admin PIN (change "1234" to any PIN you want):
const ADMIN_PIN = "070627";

// 3. Starter directory database (automatically merges with your Google Sheet once connected):
let businesses = [
  {
    name: "SwiftFix Mobile & Screen Lab",
    category: "Phone & Laptop Repair",
    city: "Nnewi",
    address: "Opp. Nkwo Nnewi Main Market Gate, Nnewi",
    hours: "Mon - Sat: 8:00 AM - 6:30 PM",
    desc: "Express 45-minute iPhone & Samsung screen replacement, battery swaps, and motherboard repairs with warranty.",
    phone: "2348128745721",
    image: "",
    featured: true
  },
  {
    name: "PrimeGadgets UK-Used Hub",
    category: "Phones & Gadgets",
    city: "Onitsha",
    address: "Old Market Road Plaza, Suite 14, Onitsha",
    hours: "Mon - Sat: 8:30 AM - 6:00 PM",
    desc: "Factory-unlocked UK-used iPhones, Samsung flagships, and original GaN fast chargers with 7-day swap guarantee.",
    phone: "2348128745721",
    image: "",
    featured: true
  },
  {
    name: "VoltEdge Solar & Inverter Tech",
    category: "Solar & Electrical",
    city: "Awka",
    address: "Zik Avenue, Near Aroma Junction, Awka",
    hours: "24/7 Emergency Support",
    desc: "24/7 urgent inverter troubleshooting, lithium battery installation, and commercial solar setups.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "RapidRoute Dispatch & Waybill",
    category: "Logistics & Dispatch",
    city: "Lagos",
    address: "Ikeja Computer Village Hub, Lagos",
    hours: "Mon - Sun: 7:00 AM - 9:00 PM",
    desc: "Same-day city dispatch and inter-state express parcel waybill delivery with live rider updates.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "AutoCare Emergency Mobile Mechanic",
    category: "Auto & Mechanics",
    city: "Enugu",
    address: "Ogui Road Service Bay, Enugu",
    hours: "24/7 Roadside Assistance",
    desc: "24/7 roadside diagnostics, jump-starts, brake repairs, and urgent vehicle servicing.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "GlobalTech Wholesale & Export",
    category: "Phones & Gadgets",
    city: "Worldwide",
    address: "International Air Freight Hub",
    hours: "24/7 Online Orders",
    desc: "Bulk and single-unit factory unlocked smartphones shipped worldwide via insured DHL Express.",
    phone: "2348128745721",
    image: "",
    featured: true
  }
];

let currentlyDisplayed = [...businesses];

function isTopVerifiedActive(item, now = Date.now()) {
  if (item.isTopVerified !== true && item.top_verified !== true) return false;
  const expiry = item.verifiedUntil ?? item.verifiedExpiresAt ?? item.badgeExpiresAt ?? item.badge_expires_at;
  if (expiry == null) return false;
  return ledgerMillis(expiry) > now;
}

// Buyers need to know which proof backs the badge: a CAC number or an
// informal-shop check (photo, address, social handle).
function verificationTypeLabel(item) {
  const stored = String(item?.verification_type || item?.verificationType || "").toLowerCase();
  if (stored === "cac" || stored === "registered") return "CAC Verified";
  if (stored === "informal" || stored === "no_cac" || stored === "unregistered") return "Shop Verified";
  return /^(RC|BN|IT)\s*-?\s*\d{4,12}$/i.test(String(item?.cac || "").trim()) ? "CAC Verified" : "Shop Verified";
}

function topVerifiedBadgeLabel(item) {
  return `&#9733; Top Verified \u00B7 ${verificationTypeLabel(item)}`;
}

function isFeaturedListing(item) {
  return item.isTopVerified === true ? isTopVerifiedActive(item) : item.featured === true;
}

let topVerifiedExpiryTimer = null;

function scheduleTopVerifiedExpiryRefresh(items) {
  if (topVerifiedExpiryTimer) clearTimeout(topVerifiedExpiryTimer);
  const now = Date.now();
  const nextExpiry = items
    .filter(item => item.isTopVerified === true)
    .map(item => item.verifiedUntil ?? item.verifiedExpiresAt ?? item.badgeExpiresAt)
    .filter(expiry => expiry != null)
    .map(expiry => expiry && typeof expiry.toMillis === "function"
      ? expiry.toMillis()
      : expiry && typeof expiry.toDate === "function"
        ? expiry.toDate().getTime()
        : expiry instanceof Date
          ? expiry.getTime()
          : Number(expiry))
    .filter(expiry => Number.isFinite(expiry) && expiry > now)
    .sort((a, b) => a - b)[0];
  if (!nextExpiry) return;
  topVerifiedExpiryTimer = setTimeout(() => renderListings(currentlyDisplayed), Math.min(nextExpiry - now + 1, 2147483647));
}

function updateDirectorySeo(items) {
  const category = document.getElementById("categoryFilter")?.value || "";
  const city = document.getElementById("cityFilter")?.value || "";
  const title = category && city
    ? `Verified ${category} in ${city} | SwiftFind HQ`
    : city
      ? `Verified Businesses in ${city} | SwiftFind HQ`
      : category
        ? `Verified ${category} | SwiftFind HQ`
        : "Top Verified Businesses & Handwork Worldwide | SwiftFind HQ";
  const description = `Verify any vendor before you transfer money. Discover ${category ? category.toLowerCase() : "businesses and services"}${city ? ` in ${city}` : " worldwide"} on SwiftFind HQ — trust-card status, verified-since dates and escrow protection on every listing.`;
  document.title = title;
  const descriptionMeta = document.querySelector('meta[name="description"]');
  if (descriptionMeta) descriptionMeta.content = description;
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = `https://swiftfindhq.com.ng${window.location.pathname}`;
  const socialTitle = document.querySelector('meta[property="og:title"]');
  if (socialTitle) socialTitle.content = title;
  const socialDescription = document.querySelector('meta[property="og:description"]');
  if (socialDescription) socialDescription.content = description;
  const socialUrl = document.querySelector('meta[property="og:url"]');
  if (socialUrl) socialUrl.content = `https://swiftfindhq.com.ng${window.location.pathname}`;

  let structuredData = document.getElementById("directory-local-businesses");
  if (!structuredData) {
    structuredData = document.createElement("script");
    structuredData.id = "directory-local-businesses";
    structuredData.type = "application/ld+json";
    document.head.appendChild(structuredData);
  }
  structuredData.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": items.filter(item => item.name).map(item => {
      const url = item.id
        ? `https://swiftfindhq.com.ng/?biz=${encodeURIComponent(item.id)}`
        : "https://swiftfindhq.com.ng/";
      const schema = {
        "@type": "LocalBusiness",
        "@id": url,
        name: item.name,
        description: item.desc || "",
        url,
        telephone: item.phone ? `+${String(item.phone).replace(/\D/g, "")}` : undefined,
        image: /^https?:\/\//i.test(String(item.image || "")) ? item.image : undefined,
        address: {
          "@type": "PostalAddress",
          streetAddress: item.address || undefined,
          addressLocality: item.city || undefined,
          addressCountry: "NG"
        },
        openingHours: item.hours || undefined
      };
      if (Number(item.reviewCount) > 0) {
        schema.aggregateRating = {
          "@type": "AggregateRating",
          ratingValue: Number(item.ratingAverage),
          reviewCount: Number(item.reviewCount)
        };
      }
      return schema;
    })
  });
}

// --- Public trust ledger + escrow fee calculator ---------------------------
function escrowFeeForNgn(itemPriceNgn) {
  const price = Math.round(Number(itemPriceNgn));
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Math.min(ESCROW_FEE_CAP_NGN, Math.max(ESCROW_FEE_MIN_NGN, Math.round(price * ESCROW_FEE_RATE)));
}

function escrowTotals(itemPriceNgn) {
  const itemAmount = Math.max(0, Math.round(Number(itemPriceNgn) || 0));
  const escrowFee = escrowFeeForNgn(itemAmount);
  return { itemAmount, escrowFee, totalPaid: itemAmount + escrowFee };
}

function ledgerMillis(value) {
  if (value == null) return NaN;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    // Cached listings are JSON, so a Firestore Timestamp arrives as
    // { seconds, nanoseconds } and must still count as an expiry date.
    const seconds = Number(value.seconds ?? value._seconds);
    if (!Number.isFinite(seconds)) return NaN;
    const nanos = Number(value.nanoseconds ?? value._nanoseconds ?? 0);
    return seconds * 1000 + (Number.isFinite(nanos) ? Math.floor(nanos / 1e6) : 0);
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : NaN;
}

function firstLedgerMillis(source, keys) {
  for (const key of keys) {
    const millis = ledgerMillis(source?.[key]);
    if (Number.isFinite(millis) && millis > 0) return millis;
  }
  return NaN;
}

// Mirrors businessVerificationLevel() in owner.js: the badge, a stored tier, or
// an explicit verified marker all mean the shop cleared verification.
function appVerifiedLevel(item) {
  if (!item) return false;
  const level = String(item.verification_level || item.verificationLevel || "");
  return level === "tier_1" || level === "tier_2" ||
    item.tier1Verified === true || item.tier2Verified === true ||
    item.verified === true || item.verifiedBadge === true ||
    item.trust_status === "verified";
}

function appTrustState(item, now = Date.now()) {
  if (!item) return "unverified";
  const markers = [item.trust_status, item.listing_status, item.flag_status].map(value => String(value || "").toLowerCase());
  if (item.account_locked === true || item.suspended === true) return "suspended";
  if (markers.some(marker => ["suspended", "flagged", "locked"].includes(marker))) return "suspended";
  return isTopVerifiedActive(item, now) || appVerifiedLevel(item) ? "active_verified" : "unverified";
}

const APP_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const APP_REVALIDATE_LIMIT = 6;

// A cached card is only trusted while it can still be vouched for: entries from
// before the badge fields existed (no trust_status), entries with no updatedAt,
// and badge claims from a cache older than APP_CACHE_MAX_AGE_MS get re-read.
function appCachedListingNeedsRefresh(item, cacheSavedAt) {
  if (!item?.id) return false;
  if (!item.trust_status) return true;
  if (!Number.isFinite(ledgerMillis(item.updatedAt))) return true;
  const claimsBadge = item.isTopVerified === true || item.top_verified === true ||
    item.verified === true || item.verifiedBadge === true || item.tier1Verified === true ||
    ["tier_1", "tier_2"].includes(String(item.verification_level || item.verificationLevel || ""));
  if (!claimsBadge) return false;
  return !Number.isFinite(cacheSavedAt) || Date.now() - cacheSavedAt > APP_CACHE_MAX_AGE_MS;
}

// app.js holds no Firestore client; owner.js exposes the fetch. Asking it for a
// fresh document patches the listing and re-renders the directory.
function revalidateAppListings(list, cacheSavedAt) {
  if (typeof window.reloadDirectoryListingById !== "function") return 0;
  const ids = (list || [])
    .filter(item => appCachedListingNeedsRefresh(item, cacheSavedAt))
    .slice(0, APP_REVALIDATE_LIMIT)
    .map(item => item.id);
  ids.forEach(id => window.reloadDirectoryListingById(id));
  return ids.length;
}

function appTrustLedger(item, now = Date.now()) {
  const badgeExpiryMs = firstLedgerMillis(item, ["verifiedUntil", "verifiedExpiresAt", "badgeExpiresAt", "badge_expires_at"]);
  const badgeActive = Number.isFinite(badgeExpiryMs) && badgeExpiryMs > now;
  const state = appTrustState(item, now);
  const verifiedKeys = ["verifiedSince", "verifiedAt", "tier1VerifiedAt"];
  return {
    state,
    verifiedSinceMs: firstLedgerMillis(item, state === "active_verified" ? [...verifiedKeys, "createdAt"] : verifiedKeys),
    completedEscrow: Math.max(0, Math.floor(Number(item?.completed_escrow_count ?? item?.completedEscrowCount ?? 0))),
    badgeActive,
    badgeDaysLeft: badgeActive ? Math.ceil((badgeExpiryMs - now) / 86400000) : 0,
    badgeExpiryMs
  };
}

function appTrustStrip(item) {
  const ledger = appTrustLedger(item);
  const states = {
    active_verified: ["✅ Active Verified", "background:#dcfce7;color:#166534;border-color:#86efac"],
    unverified: ["⚠️ Unverified · Proceed with Caution", "background:#fef3c7;color:#92400e;border-color:#fcd34d"],
    suspended: ["⛔ Suspended / Flagged · Do Not Pay", "background:#fee2e2;color:#991b1b;border-color:#fca5a5"]
  };
  const [label, style] = states[ledger.state];
  const since = Number.isFinite(ledger.verifiedSinceMs)
    ? new Date(ledger.verifiedSinceMs).toLocaleDateString("en-NG", { month: "short", year: "numeric" })
    : "";
  const badgeText = ledger.badgeActive ? `Badge ${ledger.badgeDaysLeft}d left` : "No active badge";
  return `<div class="trust-strip" style="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;font-size:0.68rem;font-weight:700;">
    <span style="border:1px solid;border-radius:999px;padding:2px 8px;${style}">${label}</span>
    ${since ? `<span style="border:1px solid #e2e8f0;border-radius:999px;padding:2px 8px;background:#f8fafc;color:#475569;">Verified since ${since}</span>` : ""}
    <span style="border:1px solid #e2e8f0;border-radius:999px;padding:2px 8px;background:#f8fafc;color:#475569;">${ledger.completedEscrow} escrow deal${ledger.completedEscrow === 1 ? "" : "s"}</span>
    <span style="border:1px solid #e2e8f0;border-radius:999px;padding:2px 8px;background:#f8fafc;color:${ledger.badgeActive ? "#047857" : "#64748b"};">${badgeText}</span>
  </div>`;
}

function appTrustLedgerBlock(item) {
  const ledger = appTrustLedger(item);
  const badgeExpiry = ledger.badgeActive
    ? `${ledger.badgeDaysLeft} day(s) left (${new Date(ledger.badgeExpiryMs).toLocaleDateString("en-NG")})`
    : "No active badge";
  const since = Number.isFinite(ledger.verifiedSinceMs)
    ? new Date(ledger.verifiedSinceMs).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })
    : "Not verified yet";
  return `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:10px;margin:12px 0;background:#f8fafc;font-size:0.8rem;">
    <p style="margin:0 0 6px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:#475569;font-size:0.68rem;">Public trust ledger</p>
    ${appTrustStrip(item)}
    <div style="display:grid;gap:4px;color:#334155;">
      <div><strong>Verified since:</strong> ${since}</div>
      <div><strong>Completed escrow:</strong> ${ledger.completedEscrow}</div>
      <div><strong>Badge expiry:</strong> ${badgeExpiry}</div>
    </div>
  </div>`;
}

function appEscrowCta(item, businessId) {
  const suspended = appTrustState(item) === "suspended";
  return `<button type="button" onclick="openEscrowCheckout('${String(businessId).replace(/'/g, "")}')" ${suspended ? "disabled" : ""}
    style="display:block;width:100%;margin:8px 0;padding:12px;border:0;border-radius:12px;font-weight:800;font-size:0.85rem;color:${suspended ? "#94a3b8" : "#fff"};background:${suspended ? "#e2e8f0" : "#059669"};cursor:${suspended ? "not-allowed" : "pointer"};">
    🛡️ ${suspended ? "Escrow disabled · vendor suspended" : BUYER_TRUST_COPY.escrowCta}
  </button>`;
}

function appClaimStatusStamp(item) {
  const state = appTrustState(item);
  if (state === "active_verified") return "";
  return `<span style="display:inline-block;border:1px dashed #f59e0b;border-radius:999px;padding:2px 8px;font-size:0.66rem;font-weight:800;color:#92400e;background:#fffbeb;">${CLAIM_FLOW_COPY.pendingStamp}</span>`;
}

function appClaimCta(item, businessId) {
  const name = String(item?.name || "").replace(/'/g, "");
  const href = businessId || "";
  return `<button type="button" onclick="startBusinessClaim('${href}', '${name}')"
    style="display:block;width:100%;margin:8px 0 0;padding:10px;border:1px solid #bfdbfe;border-radius:12px;font-weight:800;font-size:0.78rem;color:#1d4ed8;background:#eff6ff;cursor:pointer;">
    ${CLAIM_FLOW_COPY.headline}
  </button>`;
}

function startBusinessClaim(businessId, name) {
  if (typeof window.startBusinessClaim === "function" && window.startBusinessClaim !== startBusinessClaim) {
    window.startBusinessClaim(businessId, name);
    return;
  }
  alert(`${CLAIM_FLOW_COPY.headline}: ${CLAIM_FLOW_COPY.body}`);
}

function openEscrowCheckout(businessId) {
  if (typeof window.openEscrowModal === "function") {
    window.openEscrowModal(businessId);
    return;
  }
  alert("Escrow checkout opens from the live SwiftFind app. Reload the homepage and open this profile there.");
}

function getCategoryLabel(category) {
  const icons = {
    "Phone & Laptop Repair": "Repair & Tech Lab",
    "Phones & Gadgets": "Verified Gadget Store",
    "Solar & Electrical": "Solar & Power Hub",
    "Auto & Mechanics": "24/7 Auto Service",
    "Logistics & Dispatch": "Express Logistics"
  };
  return icons[category] || "Verified Business";
}

function renderListings(list) {
  const grid = document.getElementById("directoryGrid");
  const count = document.getElementById("resultCount");

  const sorted = [...list].sort((a, b) =>
    Number(isTopVerifiedActive(b)) - Number(isTopVerifiedActive(a)) ||
    Number(isFeaturedListing(b)) - Number(isFeaturedListing(a))
  );
  currentlyDisplayed = sorted;
  scheduleTopVerifiedExpiryRefresh(sorted);
  updateDirectorySeo(sorted);

  count.textContent = `Showing ${sorted.length} vendor${sorted.length === 1 ? "" : "s"} · verification status shown on every card`;

  if (sorted.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:40px; background:#fff; border-radius:14px; border:1px solid #e2e8f0;">
      <h3>No vendor matches this filter yet</h3>
      <p style="color:#64748b; margin:8px 0 18px;">${BUYER_TRUST_COPY.subheadline}</p>
      <button type="button" onclick="document.getElementById('searchInput').value='';filterListings();" class="btn-nav">${BUYER_TRUST_COPY.primaryCta}</button>
    </div>`;
    return;
  }

  grid.innerHTML = sorted.map((item, idx) => {
    const featured = isFeaturedListing(item);
    const hasImg = item.image && item.image.startsWith("http");
    const bannerContent = hasImg
      ? `<img src="${item.image}" alt="${item.name}" class="card-img" loading="lazy" />`
      : `<span>${getCategoryLabel(item.category)}</span>`;
    const reviewLink = `/review/${String(item.name || "business").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    const businessId = item.id || String(item.name || "business").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

    return `
      <div class="card ${featured ? "featured" : ""}">
        <div class="card-img-wrap">
          ${bannerContent}
          ${featured ? `<span class="badge-top">${topVerifiedBadgeLabel(item)}</span>` : ""}
        </div>
        <div class="card-body">
          <div>
            <span class="cat-tag">${item.category}</span>
            <h3>${item.name}</h3>
            <div class="meta"><span>City: ${item.city}</span><span>Fast Response</span></div>
            <div class="meta"><span>★ ${Number(item.ratingAverage || 0).toFixed(1)} (${Number(item.reviewCount || 0)} reviews)</span></div>
            ${appTrustStrip(item)}
            ${appClaimStatusStamp(item)}
            <p class="desc">${item.desc}</p>
          </div>
          ${appEscrowCta(item, businessId)}
          ${appTrustState(item) === "active_verified" || item.ownerUid ? "" : appClaimCta(item, businessId)}
          <div class="actions">
            <a href="https://wa.me/${item.phone}?text=Hi%20${encodeURIComponent(item.name)},%20I%20found%20you%20on%20SwiftFind%20Directory%20and%20need%20urgent%20assistance." target="_blank" rel="noopener" class="btn btn-wa">WhatsApp</a>
            <a href="tel:+${item.phone}" class="btn btn-call">Call Now</a>
            <button onclick="openProfileModal(${idx})" class="btn btn-view">Details</button>
          </div>
          <a href="${reviewLink}" class="mt-2 block text-center text-xs font-semibold text-blue-700">Read / write a review</a>
        </div>
      </div>
    `;
  }).join("");
}

function filterListings() {
  const query = document.getElementById("searchInput").value.toLowerCase();
  const cat = document.getElementById("categoryFilter").value;
  const city = document.getElementById("cityFilter").value;

  const filtered = businesses.filter(b => {
    const matchesQuery =
      b.name.toLowerCase().includes(query) ||
      b.desc.toLowerCase().includes(query) ||
      b.category.toLowerCase().includes(query) ||
      b.city.toLowerCase().includes(query);
    const matchesCat = cat === "" || b.category === cat;
    const matchesCity = city === "" || b.city === city;
    return matchesQuery && matchesCat && matchesCity;
  });

  renderListings(filtered);
}

function quickFilter(category) {
  document.getElementById("categoryFilter").value = category;
  filterListings();
}

// Interactive Business Profile Modal
function openProfileModal(index) {
  const item = currentlyDisplayed[index];
  if (!item) return;
  const featured = isFeaturedListing(item);
  const businessId = item.id || String(item.name || "business").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const totals = escrowTotals(Number(item.price) || 0);

  document.getElementById("modalTitle").textContent = item.name;
  document.getElementById("modalContent").innerHTML = `
    <span class="cat-tag">${item.category}</span>
    ${featured ? `<span style="background:#f59e0b; color:#fff; font-size:0.72rem; font-weight:800; padding:3px 9px; border-radius:12px; margin-left:6px;">${topVerifiedBadgeLabel(item)}</span>` : ""}
    ${appTrustLedgerBlock(item)}
    <p style="margin:12px 0 16px; color:#334155; font-size:0.95rem;">${item.desc}</p>
    <div class="modal-detail-row"><strong>Location:</strong><span>${item.city}</span></div>
    <div class="modal-detail-row"><strong>Address:</strong><span>${item.address || "Contact via WhatsApp for exact shop pin"}</span></div>
    <div class="modal-detail-row"><strong>Hours:</strong><span>${item.hours || "Mon - Sat: 8:00 AM - 6:00 PM"}</span></div>
    <div class="modal-detail-row"><strong>Direct Line:</strong><span>+${item.phone}</span></div>
    ${appEscrowCta(item, businessId)}
    <ol style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;list-style:none;padding:0;margin:0 0 12px;text-align:center;font-size:0.7rem;font-weight:700;color:#065f46;">
      <li style="border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;padding:6px;">1. ${BUYER_TRUST_COPY.escrowSteps[0]}</li>
      <li style="border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;padding:6px;">2. ${BUYER_TRUST_COPY.escrowSteps[1]}</li>
      <li style="border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;padding:6px;">3. ${BUYER_TRUST_COPY.escrowSteps[2]}</li>
    </ol>
    <p style="margin:0 0 12px;font-size:0.75rem;color:#475569;">Escrow fee is 3% of the item amount (min ₦400, max ₦5,000). Example: ₦${totals.itemAmount.toLocaleString("en-NG")} item + ₦${totals.escrowFee.toLocaleString("en-NG")} fee = ₦${totals.totalPaid.toLocaleString("en-NG")} total payable.</p>
    <div class="modal-actions">
      <a href="https://wa.me/${item.phone}?text=Hi%20${encodeURIComponent(item.name)},%20I%20found%20your%20profile%20on%20SwiftFind%20Directory." target="_blank" rel="noopener" class="btn btn-wa">Chat on WhatsApp</a>
      <a href="tel:+${item.phone}" class="btn btn-call">Call Directly</a>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
      <button type="button" onclick="shareVendorTrustCard('${businessId.replace(/'/g, "")}')" style="padding:10px;border-radius:10px;border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;font-weight:800;font-size:0.75rem;">Copy WhatsApp Bio / Invoice Link</button>
      <button type="button" onclick="downloadVendorTrustCard('${businessId.replace(/'/g, "")}')" style="padding:10px;border-radius:10px;border:1px solid #fcd34d;background:#fffbeb;color:#92400e;font-weight:800;font-size:0.75rem;">Download Trust Card</button>
    </div>
  `;
  document.getElementById("profileModal").style.display = "flex";
}

function shareVendorTrustCard(businessId) {
  if (typeof window.copyBusinessWhatsAppPitch === "function") {
    window.copyBusinessWhatsAppPitch(businessId);
    return;
  }
  const url = `https://swiftfindhq.com.ng/business/${businessId}`;
  navigator.clipboard.writeText(`✅ Verified on SwiftFind HQ — verify before you pay: ${url}`)
    .then(() => alert("WhatsApp bio / invoice link copied."))
    .catch(() => alert(`Copy this link: ${url}`));
}

function downloadVendorTrustCard(businessId) {
  if (typeof window.downloadBusinessTrustCard === "function") {
    window.downloadBusinessTrustCard(businessId);
    return;
  }
  alert("The downloadable Trust Card is generated in-browser by the live SwiftFind app.");
}

function closeProfileModal() {
  document.getElementById("profileModal").style.display = "none";
}

function closeModalOnBackdrop(event) {
  if (event.target.id === "profileModal") {
    closeProfileModal();
  }
}

// Secret Owner Admin Dashboard
function openAdminPrompt() {
  const entered = prompt("Enter Owner Admin PIN:");
  if (entered === ADMIN_PIN) {
    toggleAdmin(true);
  } else if (entered !== null) {
    alert("Incorrect PIN.");
  }
}

function toggleAdmin(show) {
  const panel = document.getElementById("adminPanel");
  panel.style.display = show ? "block" : "none";
  if (show) {
    updateAdminDashboard();
    panel.scrollIntoView({ behavior: "smooth" });
  }
}

function updateAdminDashboard() {
  const total = businesses.length;
  const featuredCount = businesses.filter(isFeaturedListing).length;
  const cities = new Set(businesses.map(b => b.city)).size;
  const categories = new Set(businesses.map(b => b.category)).size;

  document.getElementById("adminStatsGrid").innerHTML = `
    <div class="stat-box"><strong>${total}</strong><span>Total Businesses</span></div>
    <div class="stat-box"><strong>${featuredCount}</strong><span>&#9733; Top Verified</span></div>
    <div class="stat-box"><strong>${cities}</strong><span>Active Cities</span></div>
    <div class="stat-box"><strong>${categories}</strong><span>Categories</span></div>
  `;

  document.getElementById("adminTableBody").innerHTML = businesses.map(b => `
    <tr>
      <td>${b.name}</td>
      <td>${b.city}</td>
      <td>${b.category}</td>
      <td>${isFeaturedListing(b) ? '<span style="color:#f59e0b; font-weight:700;">&#9733; Featured</span>' : "Free"}</td>
    </tr>
  `).join("");
}

// Google Sheet Auto-Sync (Instant Load + Background Refresh)
const CACHE_KEY = "swiftfind_sheet_cache";
const starterBusinesses = [...businesses];

async function loadFromGoogleSheet() {
  // 1. Show cached listings (or starter businesses) immediately
  const cached = localStorage.getItem(CACHE_KEY);
  if (cached) {
    try {
      const parsedCache = JSON.parse(cached);
      if (parsedCache.length > 0) {
        businesses = [...parsedCache, ...starterBusinesses];
      }
    } catch (e) {}
  }
  renderListings(businesses);
  revalidateAppListings(businesses, Number.NaN);

  // 2. Fetch latest Google Sheet rows in the background
  if (!GOOGLE_SHEET_CSV_URL) return;

  try {
    const res = await fetch(GOOGLE_SHEET_CSV_URL);
    const csv = await res.text();
    const rows = csv.split("\n").slice(1);
    const sheetItems = rows.map(row => {
      const cols = row.split(",");
      if (cols.length < 6) return null;
      return {
        name: cols[1]?.trim() || "",
        category: cols[2]?.trim() || "General",
        city: cols[3]?.trim() || "Nigeria",
        desc: cols[4]?.trim() || "",
        phone: cols[5]?.trim().replace(/[^0-9]/g, "") || "",
        address: cols[6]?.trim() || "",
        hours: cols[7]?.trim() || "",
        image: cols[8]?.trim() || "",
        featured: (cols[9]?.trim().toLowerCase() === "yes" || cols[9]?.trim().toLowerCase() === "true")
      };
    }).filter(item => item && item.name);

    if (sheetItems.length > 0) {
      localStorage.setItem(CACHE_KEY, JSON.stringify(sheetItems));
      businesses = [...sheetItems, ...starterBusinesses];
      renderListings(businesses);
    }
  } catch (e) {
    console.error("Sheet load error:", e);
  }
}

loadFromGoogleSheet();

loadFromGoogleSheet();
document.addEventListener("DOMContentLoaded", () => {
  // 1. Auto-fill Timestamp & Submit Form to SheetDB (Google Sheets)
  const swiftfindForm = document.getElementById("swiftfindForm");
  if (swiftfindForm) {
    swiftfindForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const timestampField = document.getElementById("formTimestamp");
      if (timestampField) {
        timestampField.value = new Date().toLocaleDateString("en-US");
      }

      const submitBtn = swiftfindForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : "Add Business Free →";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";
      }

      try {
        const response = await fetch("https://sheetdb.io/api/v1/rjxkmxuhhklva", {
          method: "POST",
          body: new FormData(swiftfindForm)
        });

        if (response.ok) {
          swiftfindForm.reset();
          const msg = document.createElement("p");
          msg.textContent = "✅ Business added! It is now saved in the directory.";
          msg.style.cssText = "color:#16a34a; font-weight:600; margin-top:10px; font-size:0.95rem;";
          swiftfindForm.appendChild(msg);
          setTimeout(() => msg.remove(), 6000);
        } else {
          alert("Submission failed. Please try again.");
        }
      } catch (err) {
        alert("Network error. Please check your connection.");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    });
  }

 
  // 2. Enforce 10-Message Limit & Trigger Upgrade Popup
  const MAX_FREE_MESSAGES = 10;
  const STORAGE_KEY = "swiftfind_msg_count";

  document.body.addEventListener("click", (e) => {
    // Detect either an <a href="...wa.me..."> link OR a <button> whose text is "WhatsApp"
    const waLink = e.target.closest('a[href*="wa.me"]');
    const clickedBtn = e.target.closest("button, a");
    const isBusinessWaBtn = clickedBtn && clickedBtn.textContent.trim().toLowerCase() === "whatsapp";

    if (!waLink && !isBusinessWaBtn) return;

    // Only exempt your "Book Setup →" support link, not business directory cards
    if (waLink && waLink.textContent.includes("Book Setup")) return;

    let count = parseInt(localStorage.getItem(STORAGE_KEY) || "0", 10);

    if (count >= MAX_FREE_MESSAGES) {
      e.preventDefault();
      e.stopImmediatePropagation(); // Stops onclick handlers on <button> elements too!
      const modal = document.getElementById("upgradeModal");
      if (modal) modal.style.display = "flex";
    } else {
      count += 1;
      localStorage.setItem(STORAGE_KEY, count.toString());
    }
  }, true); // "true" runs our check BEFORE any button's built-in onclick action!
});
// --- REFERRAL LINK TRACKING & GENERATOR ---
(function initReferralSystem() {
  const urlParams = new URLSearchParams(window.location.search);
  const refCode = urlParams.get("ref");

  // 1. Save referral code if visitor arrived via ?ref= link
  if (refCode && refCode.trim() !== "") {
    localStorage.setItem("swiftfind_referrer", refCode.trim());
  }
})();

function generateMyRefLink() {
  const input = document.getElementById("refNameInput");
  const outputBox = document.getElementById("refLinkResult");
  const linkInput = document.getElementById("generatedRefUrl");

  if (!input || !input.value.trim()) {
    alert("Please enter your name or phone number first.");
    return;
  }

  const cleanCode = input.value.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const fullLink = `${window.location.origin}/?ref=${encodeURIComponent(cleanCode)}`;

  linkInput.value = fullLink;
  outputBox.classList.remove("hidden");
}

function copyRefLink() {
  const linkInput = document.getElementById("generatedRefUrl");
  linkInput.select();
  navigator.clipboard.writeText(linkInput.value);
  alert("Referral link copied! Share it on WhatsApp.");
}
  

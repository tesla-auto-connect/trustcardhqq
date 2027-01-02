import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, setPersistence, browserLocalPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { db, collection, doc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, onSnapshot, query, where, orderBy, startAfter, limit, serverTimestamp, writeBatch, runTransaction, Timestamp, addDoc, fetchBusinessPage, fetchPlatformTotals, countBusinesses, setSupabaseAuthTokenProvider, reportWhatsAppNotWorking, consumeLeadCredit, logMissedLead, fetchFunnelMetrics, insertLeadEvent, insertInquiryEvent, fetchVendorInquiryTotals, fetchOutreachCounts, fetchProductsForBusinesses, claimBusinessWithToken } from "/supabase/db.js?v=12";
import { NIGERIA_STATES, NIGERIA_CITIES, findState, stateForCity } from "/scripts/nigeria_geo.mjs";
import { AFRICA_COUNTRIES, countryName, countryIso2 } from "/scripts/africa_geo.mjs";
import { normalizeProductLink, parseProductMetadata, productImportFetchUrls, productImportPayloadText } from "/scripts/product-import.mjs?v=1";
import { whatsAppMobileNumber, whatsAppStatusBlocksChat, callablePhoneNumber } from "/scripts/whatsapp-number.mjs?v=1";
import { productPhotoSource, sampleProductPhoto } from "/product-photos.js?v=3";
import { SUPABASE_FUNCTIONS_URL, SUPABASE_ANON_KEY } from "/supabase/config.js";
import { businessCoverPhoto } from "/services/business-photos.js";
import { DASHBOARD_SECTIONS, createRouteParser, dashboardPath, dashboardSectionFromPath as dashboardSectionForPath, isAuthPath, parseMarketplaceRoute } from "/services/routes.mjs";
import { createSessionStore } from "/services/session.mjs";
import { planCatalogBackfill, buildAiProducts, AI_CATALOG_SOURCE } from "/services/aiCatalog.mjs?v=2";
import { createRouter, ROUTE_STATUS } from "/services/router.mjs";
import { events, EVENTS } from "/services/events.mjs";
import { logger } from "/services/log.mjs";
import { createCatalogueClient, mergeListings } from "/services/catalogue.mjs";
import { validateListing, buildProductDraft, validateDraft, shopProductSummary, buildInquiryPayload, businessImpactScorecard } from "/services/marketplace.mjs?v=2";
import { createPipelineEngine, createCorePipelines } from "/services/pipelines.mjs";
import { createBoundary, recoveryMarkup } from "/services/boundary.mjs";
import { checkHealth } from "/services/health.mjs";

const firebaseConfig = {
  apiKey: "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk",
  authDomain: "swiftfind-cacc3.firebaseapp.com",
  projectId: "swiftfind-cacc3",
  storageBucket: "swiftfind-cacc3.firebasestorage.app",
  messagingSenderId: "602060955597",
  appId: "1:602060955597:web:24067008ea00d7b78c6e84"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const authPersistenceReady = setPersistence(auth, browserLocalPersistence);
const ADMIN_EMAIL = "swiftfindhq@gmail.com";
// Firebase Auth surfaces messages like "Firebase: Error (auth/invalid-credential)."
// Users get these instead; unknown codes fall back to a generic line so a raw
// message never reaches the screen.
const AUTH_ERROR_MESSAGES = Object.freeze({
  "auth/invalid-credential": "Incorrect email or password. Please try again or use Forgot Password.",
  "auth/invalid-login-credentials": "Incorrect email or password. Please try again or use Forgot Password.",
  "auth/wrong-password": "Incorrect email or password. Please try again or use Forgot Password.",
  "auth/user-not-found": "No account found with this email.",
  "auth/email-already-in-use": "This email is already registered. Please log in.",
  "auth/too-many-requests": "Too many failed attempts. Please try again shortly.",
  "auth/weak-password": "Use at least 6 characters for your password.",
  "auth/invalid-email": "That email address does not look right. Check it and try again.",
  "auth/missing-email": "Enter your email address first.",
  "auth/missing-password": "Enter your password.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "auth/user-disabled": "This account has been disabled. Contact support.",
  "auth/operation-not-allowed": "Email sign-in is turned off right now. Contact support.",
  "auth/requires-recent-login": "Please log in again to continue."
});

// v9+ errors carry error.code; older shapes only embed "(auth/x)" in the message.
function authErrorCode(error) {
  const code = String(error?.code || "");
  if (code) return code.startsWith("auth/") ? code : `auth/${code}`;
  const match = /\(([a-z][a-z-]*\/[a-z0-9-]+)\)/i.exec(String(error?.message || ""));
  return match ? match[1].toLowerCase() : "";
}

function authErrorMessage(error, fallback = "Something went wrong. Please try again.") {
  const code = authErrorCode(error);
  if (!AUTH_ERROR_MESSAGES[code]) console.warn("Unhandled auth error:", code || error);
  return AUTH_ERROR_MESSAGES[code] || fallback;
}
const PRODUCT_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
const PRODUCT_CONDITIONS = ["Brand New", "UK Used", "Refurbished", "Repair Service"];

function injectTopSafetyTicker() {
  // index.html ships the ticker in its own markup so its height is part of the
  // first paint. This stays as the fallback for a shell that does not carry it;
  // it must never run on a page that already has the element, or the banner is
  // inserted after paint and pushes the header down.
  if (document.getElementById("swift-top-ticker")) return;

  const style = document.createElement("style");
  style.textContent = `
    @keyframes swiftMarquee {
      0% { transform: translateX(0%); }
      100% { transform: translateX(-50%); }
    }
    #swift-top-ticker {
      background: #0f172a;
      color: #f8fafc;
      font-size: 12px;
      font-weight: 600;
      padding: 8px 0;
      overflow: hidden;
      white-space: nowrap;
      border-bottom: 1px solid #1e293b;
      position: relative;
      z-index: 9999;
      font-family: system-ui, -apple-system, sans-serif;
    }
    #swift-top-ticker .ticker-track {
      display: inline-block;
      white-space: nowrap;
      animation: swiftMarquee 28s linear infinite;
    }
    #swift-top-ticker:hover .ticker-track {
      animation-play-state: paused;
    }
    #swift-top-ticker .ticker-item {
      display: inline-block;
      padding-right: 48px;
    }
    #swift-top-ticker .badge-warn {
      background: #f59e0b;
      color: #0f172a;
      font-weight: 800;
      padding: 2px 7px;
      border-radius: 4px;
      margin-right: 8px;
      font-size: 10px;
      text-transform: uppercase;
    }
  `;
  document.head.appendChild(style);

  const msg = '<span class="badge-warn">Buyer Safety Notice</span> Buy products through SwiftFind escrow so your money is held until you confirm the goods. Never send a bank transfer to a vendor outside the app, and inspect the item against the dispatch photos before you release funds.';

  const ticker = document.createElement("div");
  ticker.id = "swift-top-ticker";
  ticker.innerHTML = '<div class="ticker-track"><span class="ticker-item">' + msg + '</span><span class="ticker-item">' + msg + '</span></div>';

  document.body.insertBefore(ticker, document.body.firstChild);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", injectTopSafetyTicker);
} else {
  injectTopSafetyTicker();
}

window.showToast = function (title, message = "", type = "success") {
  const existing = document.getElementById("swift-toast");
  if (existing) existing.remove();

  const isError = type === "error";
  const isInfo = type === "info";
  const borderColor = isError ? "#dc2626" : isInfo ? "#0ea5e9" : "#059669";
  const icon = isError ? "⚠️" : isInfo ? "ℹ️" : "✅";

  const toast = document.createElement("div");
  toast.id = "swift-toast";
  toast.style.cssText = "position:fixed; top:46px; left:16px; right:16px; max-width:420px; margin:0 auto; background:#ffffff; color:#0f172a; border-left:5px solid " + borderColor + "; border-radius:14px; padding:16px 18px; box-shadow:0 15px 35px rgba(0,0,0,0.22); z-index:99999; font-family:system-ui,-apple-system,sans-serif;";

  const msgHtml = message ? '<span style="display:block; font-size:13px; color:#475569; line-height:1.45;">' + message + '</span>' : "";
  toast.innerHTML = '<div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px;"><div style="display:flex; gap:10px; align-items:flex-start;"><span style="font-size:20px; line-height:1.2;">' + icon + '</span><div><strong style="display:block; font-size:15px; font-weight:800; color:#0f172a; margin-bottom:3px;">' + title + '</strong>' + msgHtml + '</div></div><button onclick="this.closest(\'#swift-toast\').remove()" style="background:none; border:none; font-size:18px; color:#94a3b8; cursor:pointer; padding:0; line-height:1;">✕</button></div>';

  document.body.appendChild(toast);
  setTimeout(() => {
    if (toast.parentNode) toast.remove();
  }, 5000);
};

const CATEGORIES = [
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

// Short SEO aliases for `/[category]/[city]` routes. The stored category names
// stay unchanged so existing records and filters keep working.
const CATEGORY_ROUTE_ALIASES = Object.freeze({
  "fashion-designers": "Fashion Designer & Tailor",
  "fashion-designer": "Fashion Designer & Tailor",
  "auto-parts": "Auto Spare Parts & Accessories",
  "auto-mechanics": "Auto Mechanic & Rewire",
  "phones": "Phone & Laptop Repairs",
  "phone-repairs": "Phone & Laptop Repairs",
  "electronics": "Electronics & Gadgets",
  "restaurants": "Restaurants & Food",
  "food": "Restaurants & Food",
  "salons": "Hair Salon & Barbing",
  "hair-salons": "Hair Salon & Barbing",
  "builders": "Building Materials & Plumbing",
  "plumbers": "Building Materials & Plumbing",
  "generators": "Generator Repair & Servicing",
  "solar": "Solar & Inverter Sales",
  "logistics": "Logistics, Dispatch & Haulage",
  "printing": "Printing Press & Branding",
  "banks": "Banks & Financial Services",
  "hotels": "Hotels & Guest Houses",
  "hospitals": "Hospitals & Clinics",
  "markets": "Markets & Trading",
  "pharmacies": "Pharmacy & Patent Medicine",
  "supermarkets": "Supermarket & Provisions",
  "photographers": "Photography & Videography"
});

// The sign-in card opens in sign-in mode; + List Business switches to sign-up.
let isSignupMode = false;
// Single source of truth for "who is signed in". The provider writes it, the
// views read it. `currentUser` is a mirror kept for the ~200 render call sites;
// it is assigned in exactly one place below, from the session subscription.
const session = createSessionStore({ events, logger: logger.child("session") });
session.hydrate();
let currentUser = null;
session.subscribe(({ user }) => {
  const next = user || null;
  const changed = currentUser?.uid !== next?.uid;
  currentUser = next;
  // Anything that painted a signed-out state while the provider was still
  // answering has to paint again now — including the answer "nobody is signed
  // in". This is the fix for "/post-product shows the sign-in card under a
  // Welcome Back toast": the page reads the session, and the session tells it
  // when the answer arrives.
  if (isPostProductViewOpen()) renderPostProductPage();
  if (changed) refreshInventoryGate().catch(() => {});
  // A claim link stays on screen while the provider answers; only its button copy
  // changes ("Sign in to claim" → "Claim this shop now").
  if (pendingClaimToken && document.getElementById("claim-shop-name")) renderClaimTokenScreen();
});
setSupabaseAuthTokenProvider(() => session.user()?.getIdToken?.() || "");
let firebaseBusinesses = [];
// Mirror of the current server page, declared up here because the header's
// location picker is populated during init, before the paging block runs.
let directoryLocationRows = [];
// The footer flag row is painted during init, before this file reaches the
// footer block, so the priority list has to be declared up here.
const FOOTER_FLAG_PRIORITY = ["NG", "GH", "KE", "CI", "UG", "TZ", "ZA", "CM", "RW", "EG", "DZ", "AO", "CD", "BJ", "SN", "ET", "MA"];
// Flags are painted with gradients: flag emoji are missing on Windows and on
// many Linux builds, where the badge would otherwise show empty boxes.
const FOOTER_FLAG_ART = {
  NG: "90deg, #008751 0 33.4%, #ffffff 33.4% 66.6%, #008751 66.6% 100%",
  GH: "180deg, #ce1126 0 33.4%, #fcd116 33.4% 66.6%, #006b3f 66.6% 100%",
  KE: "180deg, #000000 0 30%, #ffffff 30% 36%, #bb0000 36% 66%, #ffffff 66% 72%, #006600 72% 100%",
  CI: "90deg, #f77f00 0 33.4%, #ffffff 33.4% 66.6%, #009e60 66.6% 100%",
  UG: "180deg, #000000 0 20%, #fcdc04 20% 40%, #d90000 40% 60%, #000000 60% 80%, #fcdc04 80% 100%",
  TZ: "135deg, #1eb53a 0 33%, #fcd116 33% 40%, #000000 40% 60%, #fcd116 60% 67%, #00a3dd 67% 100%",
  ZA: "135deg, #007a4d 0 30%, #ffffff 30% 34%, #de3831 34% 46%, #002395 46% 54%, #de3831 54% 66%, #ffffff 66% 70%, #007a4d 70% 100%",
  CM: "90deg, #007a5e 0 33.4%, #ce1126 33.4% 66.6%, #fcd116 66.6% 100%",
  RW: "180deg, #00a1de 0 50%, #fad201 50% 75%, #20603d 75% 100%",
  EG: "180deg, #ce1126 0 33.4%, #ffffff 33.4% 66.6%, #000000 66.6% 100%",
  DZ: "90deg, #006233 0 50%, #ffffff 50% 100%",
  AO: "180deg, #ce1126 0 50%, #000000 50% 100%",
  CD: "135deg, #007fff 0 55%, #f7d618 55% 70%, #ce1021 70% 100%",
  BJ: "90deg, #008751 0 40%, #fcd116 40% 70%, #e8112d 70% 100%",
  SN: "90deg, #00853f 0 33.4%, #fdef42 33.4% 66.6%, #e31b23 66.6% 100%",
  ET: "180deg, #078930 0 33.4%, #fcdd09 33.4% 66.6%, #da121a 66.6% 100%",
  MA: "135deg, #c1272d 0 60%, #006233 60% 100%",
  TN: "135deg, #e70013 0 60%, #ffffff 60% 100%",
  ZM: "180deg, #198a00 0 55%, #ef7d00 55% 72%, #de2010 72% 100%",
  ZW: "180deg, #006400 0 30%, #ffd200 30% 40%, #d40000 40% 60%, #000000 60% 70%, #006400 70% 100%",
  MZ: "135deg, #007168 0 40%, #ffffff 40% 44%, #000000 44% 50%, #ffffff 50% 54%, #d21034 54% 100%"
};

let uploadedPhotoBase64 = "";
let uploadedLogoBase64 = "";
const DIRECTORY_PAGE_SIZE = 24;
let lastVisibleBusinessDoc = null;
let lastLegacyBusinessDoc = null;
let hasMoreBusinesses = false;
let hasMoreOrderedBusinesses = false;
let hasMoreLegacyBusinesses = false;
let isLoadingMoreBusinesses = false;
let orderedPagesLoaded = 0;
let legacyFallbackLoaded = false;
let additionalBusinesses = [];
const DIRECTORY_CACHE_MAX_AGE_MS = 15 * 60 * 1000;
const SW_ASSET_VERSION = "55";
const DIRECTORY_CACHE_TTL_MS = 15 * 60 * 1000;
const DIRECTORY_RENDER_PAGE_SIZE = 48;
const STATIC_FEED_URL = "/data/listings.json";
const DIRECTORY_REVALIDATE_LIMIT = 6;
const revalidatedListingIds = new Set();
let staticDirectoryFeed = [];
let staticFeedPromise = null;
let directorySyncStarted = false;
let directorySyncInFlight = null;
let visibleDirectoryLimit = DIRECTORY_RENDER_PAGE_SIZE;
let lastFilteredBusinessCount = 0;
let lastDirectoryFilterKey = "";
let sharedBusiness = null;
let highlightedShopId = new URLSearchParams(window.location.search).get("biz")
  || new URLSearchParams(window.location.search).get("id")
  || new URLSearchParams(window.location.search).get("shop")
  || new URLSearchParams(window.location.search).get("business")
  || "";
let dashboardListingId = "";
let latestOwnerListing = null;
let ownerBusinessClaimed = false;
let adminOutreachBusinesses = [];
let adminOutreachLoaded = false;
let adminOutreachLoading = false;
let adminOutreachTab = "uncontacted";
let adminBusinesses = [];
let adminBusinessesUnsubscribe = null;
let adminListingReportsUnsubscribe = null;
let adminVendorNotificationsUnsubscribe = null;
let adminListingReports = [];
let adminVendorNotifications = [];
let adminPlatformOverview = {};
let adminPlatformTotals = null;
let adminPlatformTotalsFetchedAt = 0;
let adminPlatformTotalsInFlight = false;
let adminBuyerRequestStats = { total: 0, leads: 0 };
let adminControlCenterListenersAttached = false;
let adminExpiryCountdownTimer = null;
let topVerifiedExpiryTimer = null;
let ownerListingUnsubscribe = null;
let adminPlatformOverviewUnsubscribe = null;
let adminBuyerRequestsUnsubscribe = null;
const DIRECTORY_CITIES = ["Lagos", "Abuja", "Onitsha", "Nnewi", "Awka", "Enugu"];
const TOP_VERIFIED_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
// Set before auth so a visitor who signs in mid-claim lands back on the listing
// they picked; readPendingClaim()/clearPendingClaim() are the only readers.
const CLAIM_REQUEST_KEY = "swiftfind_pending_claim";
const CLAIM_ROLES = Object.freeze([
  { id: "owner", label: "Owner" },
  { id: "manager", label: "Manager" },
  { id: "staff", label: "Staff" },
  { id: "family", label: "Family member" },
  { id: "representative", label: "Authorised representative" }
]);
let claimInviteAutoOpened = false;
let currentClaim = null;
let currentDirectoryRoute = { country: "", city: "", state: "", category: "", businessSlug: "", businessId: "", reviewSlug: "", productSlug: "", productCity: "", postProduct: false };
// Declared with the other route state because updateDirectoryMetadata() reads
// the feed while the route is parsed, long before Module 7 is evaluated.
let feedProducts = [];
let focusedProductId = "";
let buyerRequestCategory = "";
let reviewBusinessId = "";
let routeBusinessLookupKey = "";
const inquirySessionKeys = new Map();
const countedInquiryBusinesses = new Set();
// Products are read per shop for the card strip and the storefront price list.
// The cache is keyed by business id so a second paint never re-queries.
const shopProductsCache = new Map();
const shopProductsPending = new Set();
let shopProductsBatch = null;
// The rows currently on screen. The renderer builds them in its own scope, so the
// shelf painter and the buy door read this mirror instead of a local variable.
let renderedDirectoryBusinesses = [];
const SHOP_PRODUCTS_PER_CARD = 3;
const countedQuoteInquiries = new Set();
// A ?claim=<token> link owns the screen until the visitor claims the shop.
let pendingClaimToken = "";
let pendingClaimBusiness = null;
let businessImpactLastShopId = "";
const reviewSessionKeys = new Map();
const trackedProfileViews = new Set();

// Bookmarks for the Saved tab. A saved shop is only an id in localStorage, so a
// pruned or suspended listing simply drops out of the saved list.
const SAVED_SHOPS_KEY = "swiftfind_saved_shops_v1";
let verifiedShopsOnly = false;
let savedShopsOnly = false;
let directorySort = "";
let activeBottomTab = "home";

// The last exact business head count, so the directory heading can paint
// "(1,552)" on the first frame instead of waiting for the network round trip.
const PLATFORM_TOTALS_KEY = "swiftfind_platform_totals_v1";
let directoryTotalCount = null;
let directoryCountInFlight = false;

const BUYER_REQUEST_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const BUYER_REQUEST_MAX_VENDORS = 5;
const BUYER_REQUEST_THROTTLE_KEY = "swiftfind_buyer_request_throttle";
const WHATSAPP_REPORTER_KEY = "swiftfind_whatsapp_reporter";
// "I need an iPhone 13 screen" should score the shop that sells screens, so the
// router ignores filler words and matches on what is left.
const BUYER_REQUEST_STOPWORDS = new Set([
  "the", "and", "for", "with", "need", "needs", "needed", "want", "wanted", "looking",
  "urgent", "urgently", "today", "tomorrow", "now", "please", "kindly", "some", "any",
  "buy", "get", "find", "near", "nearby", "around", "price", "prices", "cost", "how",
  "much", "can", "you", "your", "our", "have", "has", "does", "who", "what", "where",
  "when", "that", "this", "these", "those", "there", "here", "about", "from", "into",
  "out", "off", "per", "via", "very", "just", "also", "still", "good", "best", "cheap"
]);
const REFERRALS_PER_REWARD = 15;
// Plans. Listing, claiming and the Tier 1 badge stay free forever; "Top Verified"
// is the paid priority tier: first in search, first in the urgent-broadcast
// router, and unlimited broadcast leads instead of three a month.
const PLAN_TIERS = Object.freeze({ FREE: "free", TOP_VERIFIED: "top_verified", ENTERPRISE: "enterprise" });
const FREE_MONTHLY_LEAD_CREDITS = 3;
const PAID_PLAN_LEAD_CREDITS = 50;
const PLAN_PRICING = Object.freeze({
  top_verified: Object.freeze({ label: "★ Top Verified", monthly: 5000, annual: 50000 }),
  enterprise: Object.freeze({ label: "Enterprise", monthly: 25000, annual: 250000 })
});
// The paid plan is sold on Paystack's own hosted subscription page, so there is
// no card form in the app and nothing to switch on here: the CTA opens that
// page. Listing, claiming and the Verified badge stay free.
const PAYSTACK_SUBSCRIPTION_LINK = "https://paystack.shop/pay/uk-kek6qc1";
const ENGAGEMENT_TYPES = ["profile_view", "whatsapp_click", "call_click"];
// Trust card layout, in canvas pixels. The pending stamp is tilted, so it needs
// a 136px footprint: centre it in the gap between the status pill and the first
// ledger row instead of letting it cross the Status / Verified since lines.
const TRUST_CARD_PILL_BOTTOM_Y = 706 + 118;
const TRUST_CARD_PENDING_STAMP_HEIGHT = 136;
const TRUST_CARD_PENDING_LEDGER_START_Y = 1010;
const TRUST_CARD_PENDING_STAMP_CENTER_Y =
  Math.round((TRUST_CARD_PILL_BOTTOM_Y + (TRUST_CARD_PENDING_LEDGER_START_Y - 30)) / 2);
const TRUST_CARD_LEDGER_START_Y = 900;
const TRUST_CARD_LEDGER_ROW_HEIGHT = 36;

const VERIFICATION_TYPES = Object.freeze({ CAC: "cac", INFORMAL: "informal" });

function isValidCacNumber(value) {
  return typeof value === "string" && /^(RC|BN|IT)\s*-?\s*\d{4,12}$/i.test(value.trim());
}

function normalizeCacNumber(value) {
  const match = String(value || "").trim().match(/^(RC|BN|IT)\s*-?\s*(\d{4,12})$/i);
  return match ? `${match[1].toUpperCase()} ${match[2]}` : "";
}

function verificationTypeOf(business) {
  const stored = String(business?.verification_type || business?.verificationType || "").toLowerCase();
  if (stored === VERIFICATION_TYPES.INFORMAL || stored === "no_cac" || stored === "unregistered") return VERIFICATION_TYPES.INFORMAL;
  if (stored === VERIFICATION_TYPES.CAC || stored === "registered") return VERIFICATION_TYPES.CAC;
  return isValidCacNumber(business?.cac) ? VERIFICATION_TYPES.CAC : VERIFICATION_TYPES.INFORMAL;
}

function verificationTypeOptionLabel(type) {
  return type === VERIFICATION_TYPES.INFORMAL ? "Option B · Shop Verified" : "Option A · CAC Verified";
}

function verificationTypeBadgeLabel(business) {
  return verificationTypeOf(business) === VERIFICATION_TYPES.CAC ? "CAC Verified" : "Shop Verified";
}

// Brand emblems carry the colour, so neighbouring cards never share a tone.
const EMBLEM_TONES = [
  { from: "#c2410c", to: "#9a3412" },
  { from: "#047857", to: "#065f46" },
  { from: "#4338ca", to: "#3730a3" },
  { from: "#0f766e", to: "#115e59" },
  { from: "#b45309", to: "#92400e" },
  { from: "#7e22ce", to: "#6b21a8" },
  { from: "#be123c", to: "#9f1239" },
  { from: "#1d4ed8", to: "#1e3a8a" },
  { from: "#4d7c0f", to: "#3f6212" },
  { from: "#0e7490", to: "#155e75" }
];

const CATEGORY_EMBLEM_ICONS = {
  "Restaurants & Food": "utensils",
  "Catering & Event Planning": "utensils",
  "Supermarket & Provisions": "basket",
  "Pharmacy & Patent Medicine": "cross",
  "Auto Mechanic & Rewire": "wrench",
  "Auto Spare Parts & Accessories": "cog",
  "Electricals & Solar Installation": "bolt",
  "Generator Repair & Servicing": "bolt",
  "Solar & Inverter Sales": "sun",
  "Building Materials & Plumbing": "droplet",
  "Borehole Drilling & Water Treatment": "droplet",
  "Phone & Laptop Repairs": "device",
  "Electronics & Gadgets": "chip",
  "Fashion Designer & Tailor": "needle",
  "Hair Salon & Barbing": "scissors",
  "Welding & Metal Fabrication": "flame",
  "Carpentry & Furniture Making": "hammer",
  "Aluminum & Glass Works": "frame",
  "POP & Interior Decoration": "roller",
  "Tiles & Marble Installation": "grid",
  "Logistics, Dispatch & Haulage": "truck",
  "AC & Refrigerator Technician": "snowflake",
  "Printing Press & Branding": "printer",
  "POS & Mobile Money Agent": "cash",
  "Agro-Allied & Poultry": "leaf",
  "Real Estate & Property Agent": "home",
  "Graphic Design & Web Development": "code",
  "Photography & Videography": "camera",
  "Makeup Artist & Gele": "brush",
  "Shoe Making & Leather Works": "shoe",
  "Laundry & Dry Cleaning": "shirt",
  "Car Wash & Detailing": "car",
  "Vulcanizer & Tire Alignment": "tire",
  "Security & CCTV Installation": "shield",
  "Banks & Financial Services": "cash",
  "Hotels & Guest Houses": "home",
  "Hospitals & Clinics": "cross",
  "Markets & Trading": "basket"
};

// Imported listings carry looser category strings than the dashboard dropdown.
const EMBLEM_ICON_RULES = [
  [/pharmac|patent|chemist|clinic|health|medical|hospital|dental/i, "cross"],
  [/bank|financ|microfinance|insurance/i, "cash"],
  [/hotel|lodge|guest ?house|suites|resort/i, "home"],
  [/market|traders|plaza|shopping complex/i, "basket"],
  [/restaurant|food|buka|eatery|kitchen|cater/i, "utensils"],
  [/supermarket|provision|grocery|market|store/i, "basket"],
  [/mechanic|auto\s*repair|panel\s*beat/i, "wrench"],
  [/spare\s*part|accessor/i, "cog"],
  [/vulcan|tyre|tire/i, "tire"],
  [/car\s*wash|detailing/i, "car"],
  [/solar|inverter/i, "sun"],
  [/electrical|generator|electric/i, "bolt"],
  [/plumb|borehole|water|pipe/i, "droplet"],
  [/phone|laptop|device|repair/i, "device"],
  [/electronic|gadget/i, "chip"],
  [/tailor|fashion|sew/i, "needle"],
  [/hair|salon|barb|groom/i, "scissors"],
  [/weld|metal|fabricat/i, "flame"],
  [/carpent|furniture|wood/i, "hammer"],
  [/alumin|glass/i, "frame"],
  [/interior|paint|pop\b|decor/i, "roller"],
  [/tile|marble/i, "grid"],
  [/logistic|dispatch|haul|transport/i, "truck"],
  [/refrigerat|air\s*condition|ac\b|cool/i, "snowflake"],
  [/print|branding/i, "printer"],
  [/pos\b|mobile\s*money|agent\s*bank/i, "cash"],
  [/agro|poultry|farm/i, "leaf"],
  [/real\s*estate|property|propert/i, "home"],
  [/web|design|graphic|software/i, "code"],
  [/photo|video|camera/i, "camera"],
  [/makeup|make-up|gele|beauty/i, "brush"],
  [/shoe|leather|bag/i, "shoe"],
  [/laundry|dry\s*clean|wash\s*and\s*iron/i, "shirt"],
  [/security|cctv|camera\s*install/i, "shield"]
];

const EMBLEM_SIZES = {
  sm: { box: "h-9 w-9 rounded-xl", icon: "h-3.5 w-3.5", text: "text-[9px]" },
  md: { box: "h-11 w-11 rounded-2xl", icon: "h-4 w-4", text: "text-[10px]" },
  lg: { box: "h-16 w-16 rounded-[1.25rem]", icon: "h-6 w-6", text: "text-sm" }
};

// Curated strip above the directory. Each chip maps to one or more stored
// categories so a shopper's first tap is a shelf, not a 34-item dropdown.
const CATEGORY_STRIP = [
  { id: "", label: "All", icon: "storefront", categories: [] },
  { id: "supermarkets", label: "Supermarkets", icon: "basket", categories: ["Supermarket & Provisions"] },
  { id: "restaurants", label: "Restaurants", icon: "utensils", categories: ["Restaurants & Food", "Catering & Event Planning"] },
  { id: "auto", label: "Auto & Parts", icon: "wrench", categories: ["Auto Spare Parts & Accessories", "Auto Mechanic & Rewire", "Vulcanizer & Tire Alignment", "Car Wash & Detailing"] },
  { id: "pharmacy", label: "Pharmacy", icon: "cross", categories: ["Pharmacy & Patent Medicine"] },
  { id: "electronics", label: "Electronics", icon: "chip", categories: ["Electronics & Gadgets", "Phone & Laptop Repairs"] },
  { id: "real-estate", label: "Real Estate", icon: "home", categories: ["Real Estate & Property Agent"] },
  { id: "fashion", label: "Fashion", icon: "needle", categories: ["Fashion Designer & Tailor", "Shoe Making & Leather Works"] },
  { id: "beauty", label: "Beauty", icon: "scissors", categories: ["Hair Salon & Barbing", "Makeup Artist & Gele"] },
  {
    id: "services",
    label: "Services",
    icon: "cog",
    categories: [
      "Electricals & Solar Installation", "Generator Repair & Servicing",
      "Building Materials & Plumbing", "Borehole Drilling & Water Treatment",
      "Welding & Metal Fabrication", "Carpentry & Furniture Making",
      "Aluminum & Glass Works", "POP & Interior Decoration",
      "Tiles & Marble Installation", "AC & Refrigerator Technician",
      "Solar & Inverter Sales", "Security & CCTV Installation",
      "Printing Press & Branding", "Graphic Design & Web Development",
      "Photography & Videography", "Laundry & Dry Cleaning",
      "Logistics, Dispatch & Haulage", "POS & Mobile Money Agent"
    ]
  },
  {
    id: "essentials",
    label: "Essentials",
    icon: "cash",
    categories: [
      "Banks & Financial Services", "Hospitals & Clinics",
      "Hotels & Guest Houses", "Markets & Trading"
    ]
  },
  { id: "agro", label: "Agro", icon: "leaf", categories: ["Agro-Allied & Poultry"] }
];

const CATEGORY_GROUP_PREFIX = "group:";

// A shelf ("group:services") is a filter, not a category name: headings and
// banners must print the shelf label instead of the raw value.
function categoryLabelFor(value) {
  const group = categoryGroupFor(value);
  return group ? group.label : String(value || "");
}

function categoryGroupFor(value) {
  const raw = String(value || "");
  if (!raw.startsWith(CATEGORY_GROUP_PREFIX)) return null;
  return CATEGORY_STRIP.find(group => group.id && group.id === raw.slice(CATEGORY_GROUP_PREFIX.length)) || null;
}

function matchesCategorySelection(business, value) {
  const raw = String(value || "");
  if (!raw) return true;
  const group = categoryGroupFor(raw);
  if (group) return group.categories.includes(business?.category);
  return business?.category === raw;
}

// The four-column home grid. A tile either filters the directory (a shelf or a
// single stored category) or runs an action such as listing a shop.
const HOME_CATEGORY_TILES = [
  { id: "list-shop", label: "List Shop", icon: "storefront", tone: "indigo", action: "list" },
  { id: "trending", label: "Trending", icon: "flame", tone: "orange", action: "trending" },
  { id: "vehicles-parts", label: "Vehicles & Parts", icon: "car", tone: "indigo", value: `${CATEGORY_GROUP_PREFIX}auto` },
  { id: "phones-tablets", label: "Phones & Tablets", icon: "device", tone: "orange", value: "Electronics & Gadgets" },
  { id: "electronics", label: "Electronics", icon: "chip", tone: "indigo", value: `${CATEGORY_GROUP_PREFIX}electronics` },
  { id: "fashion", label: "Fashion", icon: "shirt", tone: "orange", value: `${CATEGORY_GROUP_PREFIX}fashion` },
  { id: "services", label: "Services", icon: "cog", tone: "indigo", value: `${CATEGORY_GROUP_PREFIX}services` },
  { id: "supermarkets", label: "Supermarkets", icon: "basket", tone: "orange", value: `${CATEGORY_GROUP_PREFIX}supermarkets` }
];

function renderCategoryStrip() {
  const grid = document.getElementById("category-grid");
  if (!grid) return;
  const active = document.getElementById("filter-category")?.value || "";
  grid.innerHTML = HOME_CATEGORY_TILES.map(tile => {
    const selected = tile.value ? tile.value === active : tile.action === "trending" && directorySort === "trending";
    return `<button type="button" role="tab" aria-selected="${selected ? "true" : "false"}" data-cat-tile="${escapeHtml(tile.id)}" onclick="selectHomeCategory(this.dataset.catTile)" class="sf-cat-tile">
      <span class="sf-cat-icon sf-cat-icon--${tile.tone}" aria-hidden="true"><svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><use href="#emblem-${tile.icon}"></use></svg></span>
      <span class="sf-cat-label">${escapeHtml(tile.label)}</span>
    </button>`;
  }).join("");
}

window.selectHomeCategory = (tileId) => {
  const tile = HOME_CATEGORY_TILES.find(item => item.id === tileId);
  if (!tile) return;
  if (tile.action === "list") {
    window.startAddBusinessFlow();
    return;
  }
  if (tile.action === "trending") {
    // Trending is a sort, not a filter: it ranks the whole city by rating.
    directorySort = directorySort === "trending" ? "" : "trending";
    window.renderLiveDirectory?.();
    renderCategoryStrip();
    return;
  }
  window.selectCategoryChip(tile.value);
};

// Saved shops live in localStorage so the Saved tab works before sign-in.
function savedShopIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SAVED_SHOPS_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []);
  } catch (error) {
    return new Set();
  }
}

function isShopSaved(businessId) {
  return Boolean(businessId) && savedShopIds().has(String(businessId));
}

window.toggleSavedShop = (businessId) => {
  if (!businessId) return;
  const ids = savedShopIds();
  const wasSaved = ids.has(String(businessId));
  if (wasSaved) ids.delete(String(businessId));
  else ids.add(String(businessId));
  try {
    localStorage.setItem(SAVED_SHOPS_KEY, JSON.stringify([...ids]));
  } catch (error) {
    console.warn("Could not store the saved shop:", error);
  }
  window.showToast?.(
    wasSaved ? "Removed from Saved" : "Saved",
    wasSaved ? "This shop is no longer in your Saved tab." : "Find it again in the Saved tab.",
    "success"
  );
  document.querySelectorAll(`[data-save-business="${String(businessId).replace(/[^a-zA-Z0-9_-]/g, "")}"]`).forEach(button => {
    button.textContent = wasSaved ? "Save this shop" : "Saved · tap to remove";
  });
  if (savedShopsOnly) window.renderLiveDirectory?.();
};

// A shelf is not a stored category, so the select needs its own option before
// assigning, otherwise the browser silently resets the value to "".
function ensureCategoryFilterOption(value) {
  const categorySelect = document.getElementById("filter-category");
  if (!categorySelect || !value) return;
  if (Array.from(categorySelect.options).some(option => option.value === value)) return;
  const group = categoryGroupFor(value);
  const option = document.createElement("option");
  option.value = value;
  option.textContent = group ? `${group.label} (shelf)` : value;
  categorySelect.appendChild(option);
}

window.selectCategoryChip = (value) => {
  const categorySelect = document.getElementById("filter-category");
  if (!categorySelect) return;
  if (categorySelect.value === value) return;
  ensureCategoryFilterOption(value);
  categorySelect.value = value;
  directorySort = "";
  savedShopsOnly = false;
  window.handleDirectoryFilterChange();
  renderCategoryStrip();
};

window.toggleVerifiedShopsFilter = () => {
  verifiedShopsOnly = !verifiedShopsOnly;
  savedShopsOnly = false;
  window.showView?.("home");
  window.switchMarketplaceView?.("directory");
  window.renderLiveDirectory?.();
  window.syncMarketplaceChrome?.();
  document.getElementById("directory-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

// Bottom tabs: Home resets the filters, Saved reads the local bookmarks, Sell
// opens the free listing flow, Messages opens the WhatsApp broadcast and
// Profile opens the owner dashboard.
// Home and Saved are national views: leaving a city page must drop the route
// from the address bar and re-read the first page, not just re-filter the rows
// the city page already loaded.
function resetDirectoryToHomeRoute() {
  sfRouter.navigate("/", { replace: true, reason: "home" });
  window.refreshDirectoryFromServer?.({ reset: true })
    .then(() => window.renderLiveDirectory?.())
    .catch(error => console.warn("Could not reload the directory:", error));
}

window.handleBottomNav = (tab) => {
  markBottomTab(tab);
  if (tab === "home") {
    verifiedShopsOnly = false;
    savedShopsOnly = false;
    directorySort = "";
    const searchInput = document.getElementById("search-input");
    if (searchInput) searchInput.value = "";
    const categorySelect = document.getElementById("filter-category");
    if (categorySelect) categorySelect.value = "";
    window.showView?.("home");
    window.switchMarketplaceView?.("directory");
    resetDirectoryToHomeRoute();
    renderCategoryStrip();
    window.syncMarketplaceChrome?.();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (tab === "saved") {
    savedShopsOnly = true;
    verifiedShopsOnly = false;
    directorySort = "";
    const searchInput = document.getElementById("search-input");
    if (searchInput) searchInput.value = "";
    const categorySelect = document.getElementById("filter-category");
    if (categorySelect) categorySelect.value = "";
    window.showView?.("home");
    window.switchMarketplaceView?.("directory");
    resetDirectoryToHomeRoute();
    window.syncMarketplaceChrome?.();
    document.getElementById("directory-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  if (tab === "sell") {
    window.startPostProductFlow();
    return;
  }
  if (tab === "messages") {
    window.goToMessages?.();
    return;
  }
  if (tab === "profile") {
    window.goToDashboard?.();
  }
};

function markBottomTab(tab) {
  activeBottomTab = ["home", "saved", "sell", "messages", "profile"].includes(tab) ? tab : "home";
  document.querySelectorAll(".sf-bottom-nav [id^='bottom-tab-']").forEach(button => {
    button.setAttribute("aria-selected", button.id === `bottom-tab-${activeBottomTab}` ? "true" : "false");
  });
}

// Keeps the filter pills, the bottom tabs and the section heading in step with
// whatever view is on screen.
window.syncMarketplaceChrome = () => {
  const onPostProduct = !document.getElementById("view-post-product")?.classList.contains("hidden");
  const onFeed = !onPostProduct && !document.getElementById("view-feed")?.classList.contains("hidden");
  const directoryTab = document.getElementById("nav-tab-directory");
  const feedTab = document.getElementById("nav-tab-feed");
  if (directoryTab) directoryTab.setAttribute("aria-selected", onFeed ? "false" : "true");
  if (feedTab) feedTab.setAttribute("aria-selected", onFeed ? "true" : "false");
  document.getElementById("pill-verified")?.setAttribute("aria-selected", verifiedShopsOnly ? "true" : "false");
  if (onPostProduct) markBottomTab("sell");
  else if (onFeed) markBottomTab("messages");
  else if (activeBottomTab === "messages" || activeBottomTab === "sell") markBottomTab("home");
};

function businessInitials(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map(word => word[0]).join("");
  return /[a-z0-9]/i.test(letters) ? letters.toUpperCase() : "?";
}

function stableHash(value) {
  let hash = 0;
  for (const character of String(value || "")) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  return hash;
}

// Same shop always lands on the same emblem, and a category spreads its shops
// across the palette instead of stacking one colour in the grid.
function emblemIconName(category) {
  const label = String(category || "").trim();
  if (CATEGORY_EMBLEM_ICONS[label]) return CATEGORY_EMBLEM_ICONS[label];
  const rule = EMBLEM_ICON_RULES.find(([pattern]) => pattern.test(label));
  return rule ? rule[1] : "storefront";
}

function businessEmblemTone(business) {
  const category = String(business?.category || "");
  const name = String(business?.name || "");
  return EMBLEM_TONES[(stableHash(category) + stableHash(name)) % EMBLEM_TONES.length];
}

// Owners may upload (data URL) or paste a logo. Anything but https or a real
// image payload would land in an `img src`, so it is dropped.
function businessLogoSrc(business) {
  const raw = String(business?.logo || business?.logoUrl || "").trim();
  if (!raw || raw.length > 400000) return "";
  if (/^https:\/\/[^\s"'<>()]+$/i.test(raw)) return raw;
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  return "";
}

function renderBusinessEmblem(business, options = {}) {
  const size = EMBLEM_SIZES[options.size] || EMBLEM_SIZES.md;
  const name = String(business?.name || "");
  const className = options.className ? ` ${options.className}` : "";
  const logo = businessLogoSrc(business);
  const tone = businessEmblemTone(business);
  const icon = emblemIconName(business?.category);
  if (options.variant === "badge") {
    return `<span class="sf-emblem-badge${className}" style="color:${tone.from}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><use href="#emblem-${icon}"></use></svg><span>${escapeHtml(businessInitials(name))}</span></span>`;
  }
  if (logo) {
    return `<span class="relative flex ${size.box} shrink-0 overflow-hidden bg-white ring-1 ring-slate-200${className}" aria-hidden="true"><img src="${escapeHtml(logo)}" alt="" class="h-full w-full object-cover" loading="lazy" decoding="async" /></span>`;
  }
  return `<span class="relative flex ${size.box} shrink-0 flex-col items-center justify-center gap-0.5 overflow-hidden text-white shadow-sm${className}" style="background-image:linear-gradient(145deg, ${tone.from}, ${tone.to})" aria-hidden="true"><svg class="${size.icon}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><use href="#emblem-${icon}"></use></svg><span class="${size.text} font-extrabold uppercase leading-none tracking-wide">${escapeHtml(businessInitials(name))}</span></span>`;
}

// --- Automatic brand banner ------------------------------------------------
// Every shop needs a shareable face even when the owner never uploaded one, so
// the banner is derived from the record itself: category decides the palette
// and the watermark icons, name and market decide the type.
const BANNER_FAMILIES = {
  tech: { from: "#1E3A8A", to: "#2563EB", icons: ["phone", "chip", "gear"] },
  auto: { from: "#1E293B", to: "#B45309", icons: ["car", "gear", "wrench"] },
  food: { from: "#065F46", to: "#059669", icons: ["store", "utensils", "basket"] },
  fashion: { from: "#312E81", to: "#BE185D", icons: ["bag", "tag", "store"] },
  service: { from: "#0F172A", to: "#15803D", icons: ["shield", "pin"] }
};

const BANNER_FAMILY_RULES = [
  ["tech", /phone|laptop|computer|tablet|gadget|electronic|ict|solar|inverter|repair|cctv|printing|photograph/i],
  ["auto", /auto|vehicle|car\b|cars\b|motor|spare|mechanic|tyre|tire|panel beat|haulage|logistic/i],
  ["food", /restaurant|food|cater|supermarket|provision|agro|agric|poultry|bakery|drinks|laundry|pharmac|hospital|market/i],
  ["fashion", /fashion|tailor|beaut|salon|barb|spa|cosmetic|shoe|leather|cloth|boutique|jewel|interior|decor/i]
];

// Icons are inlined (never the sprite) so the banner renders on its own inside
// a card, a storefront hero or a downloaded canvas.
const BANNER_ICON_PATHS = {
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  chip: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M4 9h3M4 15h3M17 9h3M17 15h3M9 4v3M15 4v3M9 17v3M15 17v3"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.1 5.1l2.1 2.1M16.8 16.8l2.1 2.1M18.9 5.1l-2.1 2.1M7.2 16.8l-2.1 2.1"/>',
  car: '<path d="M3 13l2-5h14l2 5v4h-3M6 17H3v-4"/><circle cx="7.5" cy="17" r="1.6"/><circle cx="16.5" cy="17" r="1.6"/>',
  wrench: '<path d="M14.5 6.5a3.5 3.5 0 104.9 4.9l-8.9 8.9-2.8-2.8 8.9-8.9"/>',
  store: '<path d="M4 9h16v11H4z"/><path d="M3 9l2-4h14l2 4"/>',
  utensils: '<path d="M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10"/><path d="M16 3c2 1 3 3 3 6s-1 4-3 4v8"/>',
  basket: '<path d="M4 10h16l-2 10H6z"/><path d="M8 10l4-6 4 6"/>',
  bag: '<path d="M6 8h12l1 12H5z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
  tag: '<path d="M4 12l8-8 8 8-8 8z"/><circle cx="12" cy="12" r="1.5"/>',
  shield: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/>',
  pin: '<path d="M12 22s7-6.3 7-11a7 7 0 10-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="11" r="2.5"/>'
};

function bannerFamily(business) {
  const haystack = [business?.category, business?.industry, business?.name].filter(Boolean).join(" ");
  const rule = BANNER_FAMILY_RULES.find(([, pattern]) => pattern.test(haystack));
  return rule ? rule[0] : "service";
}

function bannerPalette(business) {
  return BANNER_FAMILIES[bannerFamily(business)];
}

// An owner's own photo always wins over the generated banner. Only a real
// https or image payload is accepted, because it lands in an `img src`.
function bannerPhotoUrl(business) {
  const raw = String(business?.banner_url || business?.bannerUrl || business?.shop_photo_url || business?.shopPhotoUrl || business?.coverUrl || "").trim();
  if (!raw || raw.length > 400000) return "";
  if (/^https:\/\/[^\s"'<>()]+$/i.test(raw)) return raw;
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  return "";
}

function bannerHeadline(business) {
  return String(business?.name || "Verified business").trim().toUpperCase();
}

function bannerSubtitle(business) {
  const category = String(business?.category || "Verified business").trim();
  const market = String(business?.market || business?.hub || "").trim();
  const city = businessCityLabel(business || {}) || businessStateLabel(business || {});
  const place = [market, city].filter(Boolean).filter((value, index, all) => all.indexOf(value) === index).join(", ");
  return [category, place || businessCountryLabel(business || {}) || "Nigeria"].filter(Boolean).join(" • ");
}

function bannerWatermarkSvg(business, className) {
  const icons = bannerPalette(business).icons;
  const shapes = icons.map((icon, index) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="${className}" style="opacity:${0.3 - index * 0.07}" aria-hidden="true" focusable="false">${BANNER_ICON_PATHS[icon]}</svg>`).join("");
  return `<span class="sf-banner-icons" aria-hidden="true">${shapes}</span>`;
}

// renderBusinessBanner(business) is the single source of truth for every
// public shop face: directory cards, /business/:slug, /vendor/:id and the
// downloadable PNG all read the same palette, subtitle and pill.
function renderBusinessBanner(business, options = {}) {
  const variant = options.variant === "profile" ? "profile" : "card";
  const name = bannerHeadline(business);
  const subtitle = bannerSubtitle(business);
  const palette = bannerPalette(business);
  const photo = bannerPhotoUrl(business);
  const pill = `<span class="sf-banner-pill">🛡️ Protected by Swift Find Escrow</span>`;
  if (photo) {
    return `<div class="sf-banner sf-banner--${variant} sf-banner--photo" data-banner-family="${bannerFamily(business)}" data-banner-source="upload">
      <img src="${escapeHtml(photo)}" alt="${escapeHtml(String(business?.name || "Business"))} banner" loading="lazy" decoding="async" class="h-full w-full object-cover" />
      <div class="sf-banner-veil" aria-hidden="true"></div>
      <div class="sf-banner-copy">
        <strong class="sf-banner-name">${escapeHtml(name)}</strong>
        <span class="sf-banner-subtitle">${escapeHtml(subtitle)}</span>
        ${pill}
      </div>
    </div>`;
  }
  // No owner photo: the shop still gets a real picture of its own category, not
  // a gradient. The palette stays underneath as the paint while the photo
  // decodes, and the crop is picked from the shop id so neighbours differ.
  const cover = businessCoverPhoto(business);
  return `<div class="sf-banner sf-banner--${variant} sf-banner--photo" data-banner-family="${bannerFamily(business)}" data-banner-source="category" data-banner-family-key="${cover.family}" style="background-image:linear-gradient(115deg, ${palette.from}, ${palette.to})">
    <img class="sf-banner-photo" src="${escapeHtml(cover.src)}" alt="${escapeHtml(`${String(business?.category || "Business")} in ${String(business?.city || business?.hub || "Nigeria")}`)}" style="object-position:${escapeHtml(cover.position)}" loading="lazy" decoding="async" width="1200" height="600" />
    <div class="sf-banner-veil" aria-hidden="true"></div>
    <div class="sf-banner-copy">
      <strong class="sf-banner-name">${escapeHtml(name)}</strong>
      <span class="sf-banner-subtitle">${escapeHtml(subtitle)}</span>
      ${pill}
    </div>
  </div>`;
}

window.renderBusinessBanner = renderBusinessBanner;

function hasValidWhatsApp(business) {
  return isValidNigerianMobile(String(business?.whatsapp || "").replace(/\D/g, ""));
}

function hasPhysicalAddress(business) {
  const address = String(business?.address || "").trim();
  return address.length >= 10 && Boolean(businessCityLabel(business));
}

function hasActiveSocialHandle(business) {
  return [business?.instagramUrl, business?.facebookUrl, business?.websiteUrl].some(isValidHttpsUrl);
}

// The two verification paths. Option A (CAC) proves the business is registered;
// Option B (informal) proves the shop exists and is reachable instead.
function verificationRequirements(business, type = verificationTypeOf(business)) {
  const requirements = [
    { ok: hasValidWhatsApp(business), label: "Valid +234 WhatsApp number", field: "biz-whatsapp" },
    { ok: hasLiveShopProof(business), label: "Live shop photo or shop-front video", field: "biz-shop-video-url" }
  ];
  if (type === VERIFICATION_TYPES.CAC) {
    requirements.push({ ok: isValidCacNumber(business?.cac), label: "CAC RC / BN / IT number", field: "biz-cac" });
  } else {
    requirements.push(
      { ok: hasPhysicalAddress(business), label: "Physical shop address or landmark", field: "biz-address" },
      { ok: hasActiveSocialHandle(business), label: "Active Instagram, Facebook or website handle", field: "biz-instagram-url" }
    );
  }
  return requirements;
}

function missingVerificationRequirements(business, type) {
  return verificationRequirements(business, type).filter(requirement => !requirement.ok);
}

function isBadgeVerificationEligible(business, type) {
  return Boolean(business) && missingVerificationRequirements(business, type).length === 0;
}

function isValidHttpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    return new URL(value.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

function hasLiveShopProof(business) {
  const photo = [business?.photoUrl, business?.photo]
    .find((value) => typeof value === "string" &&
      (/^https:\/\//i.test(value.trim()) || /^data:image\//i.test(value.trim())));
  return Boolean(photo) || isValidHttpsUrl(business?.shopVideoUrl);
}

function isTierOneVerificationEligible(business) {
  return isBadgeVerificationEligible(business);
}

function businessVerificationLevel(business) {
  if (!business) return "standard";
  const storedLevel = business.verification_level || business.verificationLevel || "";
  if (storedLevel === "tier_2" || business.tier2Verified === true || business.physicalVerified === true) {
    return "tier_2";
  }
  const tierOneActive = business.tier1Verified === true || storedLevel === "tier_1" ||
    business.verified === true || isTopVerifiedActive(business);
  if (!tierOneActive) return "standard";
  // An informal shop verified through Option B never has a CAC number, so the
  // CAC-only eligibility check cannot decide its level.
  if (verificationTypeOf(business) === VERIFICATION_TYPES.INFORMAL && isTopVerifiedActive(business)) return "tier_1";
  return isTierOneVerificationEligible(business) ? "tier_1" : "standard";
}

function verificationLevelLabel(level) {
  return {
    standard: "Standard Free",
    tier_1: "Tier 1 · Digital Verified",
    tier_2: "Tier 2 · Physical Shop Inspected"
  }[level] || "Standard Free";
}

function renderVerificationBreakdown(business) {
  const level = businessVerificationLevel(business);
  const rows = [
    { key: "standard", title: "Standard Free", detail: "Published and contactable with basic shop details." },
    { key: "tier_1", title: "Tier 1 · Digital Verified", detail: "CAC RC/BN/IT number or an informal-shop check (photo, address, social handle) plus a live shop photo or video on file." },
    { key: "tier_2", title: "Tier 2 · Physical Shop Inspected", detail: "A SwiftFind inspector visited this physical shop." }
  ];
  const reasons = [];
  if (verificationTypeOf(business) === VERIFICATION_TYPES.CAC && isValidCacNumber(business.cac)) reasons.push("CAC checked");
  if (verificationTypeOf(business) === VERIFICATION_TYPES.INFORMAL && hasPhysicalAddress(business)) reasons.push("shop address on file");
  if (verificationTypeOf(business) === VERIFICATION_TYPES.INFORMAL && hasActiveSocialHandle(business)) reasons.push("social handle verified");
  if (hasLiveShopProof(business)) reasons.push("live shop proof on file");
  if (level === "tier_2") reasons.push("physical inspection complete");
  if (Number(business.reviewCount) > 0) {
    reasons.push(`${Number(business.ratingAverage).toFixed(1)}★ from ${Number(business.reviewCount)} review${Number(business.reviewCount) === 1 ? "" : "s"}`);
  }
  return `
    <div class="mx-4 mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div class="flex items-center justify-between gap-2">
        <p class="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Verification Level</p>
        <span class="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">${verificationLevelLabel(level)}</span>
      </div>
      <ul class="mt-2 space-y-1.5">
        ${rows.map(row => `
          <li class="flex items-start gap-2 text-[11px] ${row.key === level ? "font-semibold text-slate-900" : "text-slate-500"}">
            <span>${row.key === level ? "✅" : "○"}</span>
            <span>
              <span class="block">${row.title}</span>
              <span class="block text-[10px] font-normal text-slate-500">${row.detail}</span>
            </span>
          </li>
        `).join("")}
      </ul>
      ${reasons.length ? `<p class="mt-2 text-[10px] font-semibold text-emerald-700">Trusted because: ${escapeHtml(reasons.join(" · "))}</p>` : ""}
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Public trust ledger: status state, verified-since date, badge countdown
// count and live badge expiry. These signals are rendered on every search card
// and profile so buyers can judge a vendor before they transfer money.
// ---------------------------------------------------------------------------

const TRUST_STATES = Object.freeze({
  ACTIVE_VERIFIED: "active_verified",
  UNVERIFIED: "unverified",
  SUSPENDED: "suspended"
});

const SUSPENDED_MARKERS = ["suspended", "flagged", "locked"];

function ledgerMillis(value) {
  if (value == null) return NaN;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    // The directory cache stores listings as JSON, where a Timestamp arrives as
    // { seconds, nanoseconds } instead of a Timestamp instance.
    const seconds = Number(value.seconds ?? value._seconds);
    if (!Number.isFinite(seconds)) return NaN;
    const nanos = Number(value.nanoseconds ?? value._nanoseconds ?? 0);
    return seconds * 1000 + (Number.isFinite(nanos) ? Math.floor(nanos / 1e6) : 0);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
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

function businessTrustState(business) {
  if (!business) return TRUST_STATES.UNVERIFIED;
  if (business.account_locked === true || business.suspended === true) return TRUST_STATES.SUSPENDED;
  const markers = [business.trust_status, business.listing_status, business.flag_status]
    .map(value => String(value || "").toLowerCase());
  if (markers.some(marker => SUSPENDED_MARKERS.includes(marker))) return TRUST_STATES.SUSPENDED;
  const level = businessVerificationLevel({ ...business, verified: isTopVerifiedActive(business) });
  if (isTopVerifiedActive(business) || level === "tier_1" || level === "tier_2") {
    return TRUST_STATES.ACTIVE_VERIFIED;
  }
  return business.trust_status === "verified" ? TRUST_STATES.ACTIVE_VERIFIED : TRUST_STATES.UNVERIFIED;
}

function businessTrustLedger(business, now = Date.now()) {
  const state = businessTrustState(business);
  const verifiedKeys = ["verifiedSince", "verified_since", "verifiedAt", "tier1VerifiedAt", "tier1Verified_at"];
  const verifiedSinceMs = firstLedgerMillis(
    business,
    state === TRUST_STATES.ACTIVE_VERIFIED ? [...verifiedKeys, "createdAt"] : verifiedKeys
  );
  const badgeExpiryMs = firstLedgerMillis(business, [
    "verifiedUntil", "verifiedExpiresAt", "badgeExpiresAt", "badge_expires_at"
  ]);
  const badgeActive = Number.isFinite(badgeExpiryMs) && badgeExpiryMs > now;
  const badgeDaysLeft = badgeActive ? Math.ceil((badgeExpiryMs - now) / 86400000) : 0;
  return { state, verifiedSinceMs, badgeExpiryMs, badgeActive, badgeDaysLeft };
}

function trustStateMeta(state) {
  if (state === TRUST_STATES.ACTIVE_VERIFIED) {
    return { label: "Active Verified", icon: "✅", tone: "border-emerald-200 bg-emerald-50 text-emerald-800" };
  }
  if (state === TRUST_STATES.SUSPENDED) {
    return { label: "Suspended / Flagged · Do Not Pay", icon: "⛔", tone: "border-red-300 bg-red-50 text-red-800" };
  }
  return { label: "Unverified · Proceed with Caution", icon: "⚠️", tone: "border-amber-300 bg-amber-50 text-amber-900" };
}

function trustStateShortLabel(state) {
  if (state === TRUST_STATES.ACTIVE_VERIFIED) return "Verified";
  if (state === TRUST_STATES.SUSPENDED) return "Suspended";
  return "Unverified";
}

function ledgerMonthLabel(millis) {
  if (!Number.isFinite(millis) || millis <= 0) return "";
  return new Date(millis).toLocaleDateString("en-NG", { month: "short", year: "numeric" });
}

function badgeCountdownLabel(business, now = Date.now()) {
  const ledger = businessTrustLedger(business, now);
  if (!ledger.badgeActive) return { text: "No active badge", tone: "text-slate-500" };
  const days = ledger.badgeDaysLeft;
  if (days <= 3) return { text: `Badge expires in ${days}d`, tone: "text-amber-700" };
  return { text: `Badge active · ${days}d left`, tone: "text-emerald-700" };
}

function renderTrustLedger(business, { compact = false } = {}) {
  const ledger = businessTrustLedger(business);
  const meta = trustStateMeta(ledger.state);
  const verifiedSince = ledgerMonthLabel(ledger.verifiedSinceMs);
  const badge = badgeCountdownLabel(business);
  if (compact) {
    // Card-width ledger: the status and, while a badge is live, the countdown.
    // Verified-since and the full breakdown live on the profile card.
    const detail = ledger.badgeActive ? badge.text : "";
    return `<p class="flex items-center gap-1 text-[10px] font-bold"><span class="shrink-0 rounded-full border px-1.5 py-0.5 ${meta.tone}" title="${escapeHtml(meta.label)}">${meta.icon} ${escapeHtml(trustStateShortLabel(ledger.state))}</span>${detail ? `<span class="truncate text-slate-500">${escapeHtml(detail)}</span>` : ""}</p>`;
  }
  const rows = [
    { label: "Status", value: `${meta.icon} ${meta.label}` },
    { label: "Verified since", value: verifiedSince || "Not verified yet" },
    { label: "Badge expiry", value: ledger.badgeActive ? `${badge.text} (${new Date(ledger.badgeExpiryMs).toLocaleDateString("en-NG")})` : "No active badge" }
  ];
  return `
    <div class="mx-4 mb-3 rounded-xl border ${meta.tone} p-3">
      <div class="flex items-center justify-between gap-2">
        <p class="text-[11px] font-extrabold uppercase tracking-wide">Public trust ledger</p>
        <span class="rounded-full bg-white/70 px-2 py-0.5 text-[10px] font-extrabold">${escapeHtml(meta.label)}</span>
      </div>
      <dl class="mt-2 space-y-1 text-[11px]">
        ${rows.map(row => `<div class="flex items-start justify-between gap-3"><dt class="font-semibold opacity-80">${escapeHtml(row.label)}</dt><dd class="text-right font-bold">${escapeHtml(row.value)}</dd></div>`).join("")}
      </dl>
      ${ledger.state === TRUST_STATES.SUSPENDED
        ? '<p class="mt-2 rounded-lg bg-white/80 px-2 py-1.5 text-[10px] font-bold text-red-800">This shop was suspended or flagged after buyer reports. Inspect carefully before dealing.</p>'
        : ledger.state === TRUST_STATES.UNVERIFIED
          ? '<p class="mt-2 rounded-lg bg-white/80 px-2 py-1.5 text-[10px] font-bold text-amber-900">Not yet verified by SwiftFind. Inspect the item and shop in person first.</p>'
          : ""}
    </div>
  `;
}

const PUBLIC_LINK_FIELDS = Object.freeze([
  { key: "websiteUrl", label: "Website", icon: "🌐" },
  { key: "instagramUrl", label: "Instagram", icon: "📸" },
  { key: "facebookUrl", label: "Facebook", icon: "📘" }
]);

function publicLinkTargets(business) {
  return PUBLIC_LINK_FIELDS
    .map(field => ({ ...field, url: String(business?.[field.key] || "").trim() }))
    .filter(field => isValidHttpsUrl(field.url));
}

function renderPublicLinks(business) {
  const links = publicLinkTargets(business);
  if (!links.length) return "";
  return `<div class="mt-2 flex flex-wrap gap-1.5 text-[10px] font-bold">
    ${links.map(link => `<a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-blue-800 hover:bg-blue-100">${link.icon} ${escapeHtml(link.label)}</a>`).join("")}
  </div>`;
}

function businessVerificationUrl(business, vendorId = "", referralId = "") {
  const id = vendorId || business?.id || business?.ownerUid || "";
  // `ref` credits the shop that referred this one, so it must never repeat the
  // business id: scanning your own card would otherwise refer yourself.
  const referrer = String(referralId || business?.referredBy || "").trim();
  const params = new URLSearchParams();
  if (referrer && referrer !== id) params.set("ref", referrer);
  const query = params.toString();
  return `${businessProfileUrl(business, true)}${query ? `?${query}` : ""}`;
}

function businessClaimUrl(business) {
  // A shop the automated outreach has already contacted carries a claim token, so
  // the invite it receives claims it in one tap. Every other shop gets the
  // ordinary free claim form on its own profile page.
  const token = String(business?.claimToken || business?.claim_token || "").trim();
  if (/^[A-Za-z0-9_-]{6,64}$/.test(token)) {
    const claimUrl = new URL("https://swiftfindhq.com.ng/");
    claimUrl.searchParams.set("claim", token);
    return claimUrl.toString();
  }
  const url = new URL(businessVerificationUrl(business));
  url.searchParams.set("claim", "1");
  return url.toString();
}

function buildWhatsAppTrustPitch(business, url = businessVerificationUrl(business)) {
  const ledger = businessTrustLedger(business);
  const meta = trustStateMeta(ledger.state);
  const since = ledgerMonthLabel(ledger.verifiedSinceMs);
  return [
    `✅ Verified on SwiftFind HQ`,
    `${business?.name || "My business"} — ${business?.category || "Local business"}, ${businessCityLabel(business || {})}`,
    `${meta.icon} ${meta.label}${since ? ` · verified since ${since}` : ""}`,
    ``,
    `Verify my Trust Card before you deal: ${url}`,
    ``,
    `#SwiftFindHQ #VerifiedVendor`
  ].join("\n");
}

async function copyTextToClipboard(text, successTitle, successMessage) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successTitle, successMessage);
    return true;
  } catch (error) {
    showToast("Could Not Copy", error.message, "error");
    return false;
  }
}

window.copyWhatsAppTrustPitch = async () => {
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  try {
    const snapshot = await getDoc(await resolveOwnerBusinessRef());
    if (!snapshot.exists()) {
      showToast("Publish Your Listing First", "The WhatsApp bio and invoice link appear once your shop is live.", "error");
      return;
    }
    const business = { id: snapshot.id, ...snapshot.data() };
    const url = businessVerificationUrl(business, snapshot.id);
    const pitch = buildWhatsAppTrustPitch(business, url);
    if (!await copyTextToClipboard(pitch, "WhatsApp Bio Copied", "Paste it into your WhatsApp Business bio, product captions or invoices.")) return;
    const shareButton = document.getElementById("share-live-shop");
    if (shareButton) {
      shareButton.href = `https://wa.me/?text=${encodeURIComponent(pitch)}`;
      shareButton.classList.remove("hidden");
    }
  } catch (error) {
    showToast("Could Not Build Bio", error.message, "error");
  }
};

function getEngagementSessionKey(businessId) {
  const storageKey = `swiftfind_inquiry_${businessId}_key`;
  let key = inquirySessionKeys.get(businessId) || "";
  try {
    key ||= sessionStorage.getItem(storageKey) || "";
    if (!key) {
      key = crypto.randomUUID();
      sessionStorage.setItem(storageKey, key);
    }
  } catch (err) {
    key ||= crypto.randomUUID();
  }
  inquirySessionKeys.set(businessId, key);
  return key;
}

function safeRecordId(value) {
  return String(value ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").slice(-200);
}

async function hashedRecordId(value) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch (err) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `fnv${hash.toString(16).padStart(8, "0")}`;
  }
}

function normalizeBuyerPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.startsWith("0") ? `234${digits.slice(1)}` : digits;
}

function leadExpiryMillis(business) {
  const expiry = business?.verifiedUntil ?? business?.verifiedExpiresAt ?? business?.badgeExpiresAt ?? business?.badge_expires_at;
  if (expiry === undefined || expiry === null) return NaN;
  if (typeof expiry.toMillis === "function") return expiry.toMillis();
  if (typeof expiry.toDate === "function") return expiry.toDate().getTime();
  if (expiry instanceof Date) return expiry.getTime();
  if (typeof expiry === "string") {
    const parsed = Date.parse(expiry);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return Number(expiry);
}

// City labels arrive as "Nnewi", "nnewi", "Nnewi, Anambra" and "Nnewi North".
// A directory route must treat all of those as the same place.
function cityNameMatches(candidate, wanted) {
  const wantedKey = normalizeLeadKey(wanted);
  if (!wantedKey) return true;
  const candidateKey = normalizeLeadKey(candidate);
  if (!candidateKey) return false;
  if (candidateKey === wantedKey) return true;
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const contains = (haystack, needle) => new RegExp(`(^|\\s)${escape(needle)}(\\s|$)`).test(haystack);
  return contains(candidateKey, wantedKey) || contains(wantedKey, candidateKey);
}

function normalizeLeadKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isLeadEligibleVendor(business, now = Date.now()) {
  if (!business || business.published === false) return false;
  const flagged = business.top_verified === true || business.isTopVerified === true;
  if (!flagged) return false;
  const expiry = leadExpiryMillis(business);
  if (Number.isFinite(expiry)) {
    if (expiry <= now) return false;
  } else if (business.top_verified !== true) {
    return false;
  }
  // The broadcast is delivered on WhatsApp, so a phone-only (landline) listing
  // is skipped instead of being queued with a number that cannot receive it.
  return listingHasWhatsApp(business);
}


function buildBuyerLeadMessage({ city, requestDetails, buyerPhone }) {
  const cleanCity = String(city || "").trim();
  const details = String(requestDetails || "").trim();
  const phone = String(buyerPhone || "").replace(/\D/g, "");
  return `New Verified Buyer Lead in ${cleanCity}: '${details}' — Message buyer directly on WhatsApp: https://wa.me/${phone}`;
}

function buyerRequestKeywordTerms(text) {
  const seen = new Set();
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(term => term.length >= 3 && !BUYER_REQUEST_STOPWORDS.has(term))
    .filter(term => (seen.has(term) ? false : seen.add(term)));
}

function buyerRequestKeywordScore(business, terms) {
  if (!terms.length) return 0;
  const tags = Array.isArray(business?.tags) ? business.tags.join(" ") : business?.tags;
  const haystack = [business?.name, business?.category, business?.description, business?.address, tags]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (!haystack) return 0;
  return terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0);
}

// Top Verified shops answer first, then the rest of the city that can actually
// take a WhatsApp message. The buyer always ends up with shops they can tap.
function rankBuyerRequestVendors({ keywordRows = [], cityRows = [], city, category = "", requestDetails = "", limit = BUYER_REQUEST_MAX_VENDORS, now = Date.now() } = {}) {
  const terms = buyerRequestKeywordTerms(requestDetails);
  const categoryKey = normalizeLeadKey(category);
  const cityKey = normalizeLeadKey(city);
  if (!cityKey) return [];
  const max = Math.max(0, Math.min(BUYER_REQUEST_MAX_VENDORS, Number(limit) || BUYER_REQUEST_MAX_VENDORS));
  const candidates = [];
  const seen = new Set();
  [...keywordRows, ...cityRows].forEach(business => {
    const id = String(business?.id || "");
    if (!id || seen.has(id) || business?.published === false) return;
    if (!cityNameMatches(businessCityLabel(business), city)) return;
    seen.add(id);
    candidates.push(business);
  });
  const keywordHits = new Map(candidates.map(business => [business.id, buyerRequestKeywordScore(business, terms)]));
  const categoryHit = business => !categoryKey || matchesCategorySelection(business, category);
  const tiers = [
    business => isLeadEligibleVendor(business, now) && keywordHits.get(business.id) > 0,
    business => isLeadEligibleVendor(business, now),
    business => listingHasWhatsApp(business) && keywordHits.get(business.id) > 0,
    business => listingHasWhatsApp(business)
  ];
  const picked = [];
  const used = new Set();
  for (const matches of tiers) {
    if (picked.length >= max) break;
    candidates
      .filter(business => !used.has(business.id) && matches(business))
      .sort((a, b) =>
        Number(categoryHit(b)) - Number(categoryHit(a)) ||
        keywordHits.get(b.id) - keywordHits.get(a.id) ||
        Number(b.ratingAverage ?? b.rating ?? 0) - Number(a.ratingAverage ?? a.rating ?? 0) ||
        String(a.name || "").localeCompare(String(b.name || "")))
      .forEach(business => {
        if (picked.length >= max || used.has(business.id)) return;
        used.add(business.id);
        picked.push(business);
      });
  }
  return picked;
}

async function matchBuyerRequestVendors({ city, category = "", requestDetails = "" } = {}) {
  const need = String(requestDetails || "").trim();
  const loadRows = async options => {
    try {
      const page = await fetchBusinessPage({ city, pageSize: 100, ...options });
      return page.rows || [];
    } catch (error) {
      console.warn("Could not load WhatsApp shops for the buyer request:", error);
      return [];
    }
  };
  // A keyword pass can surface a matching shop that sits beyond the first page
  // of the city, so it runs alongside the plain city page.
  const keywordNeed = buyerRequestKeywordTerms(need).slice(0, 3).join(" ");
  const [keywordRows, cityRows] = await Promise.all([
    keywordNeed ? loadRows({ keyword: keywordNeed }) : Promise.resolve([]),
    loadRows({})
  ]);
  return rankBuyerRequestVendors({ keywordRows, cityRows, city, category, requestDetails: need });
}

function buyerRequestWhatsAppUrl(business, requestDetails) {
  const phone = listingWhatsAppNumber(business);
  if (!phone) return "";
  const name = String(business?.name || "there").trim();
  const need = String(requestDetails || "").trim();
  return `https://wa.me/${phone}?text=${encodeURIComponent(`Hi ${name}, I found you on Swift Find HQ. I'm looking for: ${need}`)}`;
}

function renderBuyerRequestMatches({ vendors = [], city = "", requestDetails = "" } = {}) {
  const box = document.getElementById("buyer-request-matches");
  if (!box) return;
  if (!vendors.length) {
    box.innerHTML = "";
    box.classList.add("hidden");
    return;
  }
  const verified = business => businessVerificationLevel(business) !== "standard";
  box.innerHTML = `
    <p class="px-0.5 pb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">${vendors.length} shop${vendors.length === 1 ? "" : "s"} ready in ${escapeHtml(city)}</p>
    <ul class="space-y-2">
      ${vendors.map(business => {
        const href = buyerRequestWhatsAppUrl(business, requestDetails);
        const badge = verified(business)
          ? '<span class="rounded-full bg-[#109B5A] px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-white">Top Verified</span>'
          : '<span class="rounded-full bg-slate-200 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-slate-600">${listingHasWhatsApp(business) ? "WhatsApp" : "Phone"}</span>';
        const meta = [business.category, business.city || city].filter(Boolean).join(" · ");
        return `<li class="rounded-xl border border-slate-200 bg-white p-2.5">
          <div class="flex items-start justify-between gap-2">
            <p class="min-w-0 text-[13px] font-extrabold leading-tight text-slate-900">${escapeHtml(business.name || "Shop")}</p>
            ${badge}
          </div>
          ${meta ? `<p class="mt-0.5 text-[11px] font-semibold text-slate-500">${escapeHtml(meta)}</p>` : ""}
          ${listingContactActionHtml(business, "compact", { whatsappHref: href })}
        </li>`;
      }).join("")}
    </ul>`;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function monthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function postEngagement(businessId, type, sessionKey) {
  if (!businessId || String(businessId).startsWith("static:") ||
    !ENGAGEMENT_TYPES.includes(type) || !sessionKey) return false;
  const businessRef = doc(db, "businesses", businessId);
  const eventRef = doc(db, "business_engagement_events", safeRecordId(`engagement_${businessId}_${type}_${sessionKey}`));
  const inquiryRef = doc(db, "buyer_inquiry_events", safeRecordId(`inquiry_${businessId}_${sessionKey}`));
  const isProfileView = type === "profile_view";
  const hasInquiry = type === "whatsapp_click" || type === "call_click";
  try {
    await runTransaction(db, async transaction => {
      const businessSnap = await transaction.get(businessRef);
      const eventSnap = await transaction.get(eventRef);
      const inquirySnap = hasInquiry ? await transaction.get(inquiryRef) : null;
      if (!businessSnap.exists()) throw new Error("Business not found.");
      if (eventSnap.exists()) return;
      const business = businessSnap.data();
      const updates = {};
      if (isProfileView) {
        updates.profile_views = Number(business.profile_views ?? 0) + 1;
        updates.last_profile_view_at = serverTimestamp();
      } else {
        updates.lead_clicks = Number(business.lead_clicks ?? 0) + 1;
        updates.last_lead_click_at = serverTimestamp();
        if (type === "whatsapp_click") updates.whatsapp_clicks = Number(business.whatsapp_clicks ?? 0) + 1;
        if (type === "call_click") updates.call_clicks = Number(business.call_clicks ?? 0) + 1;
        if (hasInquiry && !inquirySnap.exists()) {
          updates.buyer_inquiries = Number(business.buyer_inquiries ?? 0) + 1;
          updates.buyer_inquiries_month = monthKey();
          updates.inquiry_month_key = monthKey();
          updates.last_inquiry_at = serverTimestamp();
          transaction.set(inquiryRef, { businessId, type: "contact", createdAt: serverTimestamp() });
        }
      }
      transaction.set(eventRef, { businessId, type, createdAt: serverTimestamp() });
      transaction.set(businessRef, updates, { merge: true });
    });
    return true;
  } catch (error) {
    console.warn("Could not record business engagement:", error?.message || error);
    return false;
  }
}

function trackProfileView(businessId) {
  if (!businessId || trackedProfileViews.has(businessId)) return;
  const storageKey = `swiftfind_profile_view_${businessId}`;
  try {
    if (sessionStorage.getItem(storageKey)) {
      trackedProfileViews.add(businessId);
      return;
    }
    sessionStorage.setItem(storageKey, "1");
  } catch (err) {
    console.warn("Could not save the profile view marker:", err);
  }
  trackedProfileViews.add(businessId);
  postEngagement(businessId, "profile_view", getEngagementSessionKey(businessId));
  const cached = firebaseBusinesses.find(b => b.id === businessId);
  if (cached) {
    const views = Number(cached.profile_views ?? cached.profileViews ?? 0) + 1;
    cached.profile_views = views;
    cached.profileViews = views;
  }
}

// Every WhatsApp/Call tap leaves a lead row with the buyer's query, so the
// dashboard can show what buyers actually asked for and a vendor can quote the
// ref printed in the pre-filled message.
function recordLeadEvent(businessId, leadType, { buyerQuery = "", source = "directory" } = {}) {
  if (!businessId || String(businessId).startsWith("static:") ||
    !ENGAGEMENT_TYPES.includes(leadType)) return;
  const business = findDirectoryBusiness(businessId) || {};
  insertLeadEvent({
    businessId,
    leadType,
    buyerQuery: String(buyerQuery || "").slice(0, 500),
    city: businessCityLabel(business),
    category: String(business.category || ""),
    source,
    trackingRef: leadTrackingRef(business),
    createdAt: new Date().toISOString()
  }).catch(error => console.warn("Could not record the lead event:", error?.message || error));
}

function currentBuyerQuery() {
  const input = document.getElementById("search-input");
  const value = String(input?.value || "").trim();
  if (value) return value;
  return String(currentDirectoryRoute.category || currentDirectoryRoute.city || "").trim();
}

function trackContactClick(businessId, type) {
  if (!businessId || !["whatsapp_click", "call_click"].includes(type)) return;
  postEngagement(businessId, type, getEngagementSessionKey(businessId));
  recordLeadEvent(businessId, type, { buyerQuery: currentBuyerQuery(), source: "directory_card" });
  const cached = firebaseBusinesses.find(b => b.id === businessId);
  if (cached) {
    cached.lead_clicks = Number(cached.lead_clicks ?? cached.leadClicks ?? 0) + 1;
    cached.leadClicks = cached.lead_clicks;
    const counterKey = type === "whatsapp_click" ? "whatsapp_clicks" : "call_clicks";
    const camelKey = type === "whatsapp_click" ? "whatsappClicks" : "callClicks";
    const nextClicks = Number(cached[counterKey] ?? cached[camelKey] ?? 0) + 1;
    cached[counterKey] = nextClicks;
    cached[camelKey] = nextClicks;
    const inquiries = Number(cached.buyer_inquiries ?? cached.buyerInquiries ?? 0) + 1;
    cached.buyer_inquiries = inquiries;
    cached.buyerInquiries = inquiries;
  }
}

function isAuthorizedAdmin(user) {
  return user?.email === ADMIN_EMAIL;
}

function showAdminListenerError(title, error) {
  if (error?.code === "permission-denied") return;
  showToast(title, error.message, "error");
}

const referralCode = new URLSearchParams(window.location.search).get("ref");
if (referralCode && /^[A-Za-z0-9_-]{1,128}$/.test(referralCode)) {
  localStorage.setItem("swiftfind_referrer", referralCode);
  localStorage.setItem("swiftfind_referrer_at", String(Date.now()));
}

function directorySlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function businessSlugFor(business) {
  return String(business?.slug || "").trim() || directorySlug(business?.name) || "profile";
}

function businessProfilePath(business) {
  return `/business/${businessSlugFor(business)}`;
}

function businessProfileUrl(business, absolute = false) {
  const path = businessProfilePath(business);
  return absolute ? `https://swiftfindhq.com.ng${path}` : path;
}

function isBusinessClaimed(business) {
  return business?.is_claimed === true || business?.isClaimed === true ||
    business?.claimed === true || Boolean(business?.ownerUid);
}

function businessCategoryCityPath(category, city) {
  return `/${directorySlug(category)}/${directorySlug(city)}`;
}

// Keep legacy `?id=` links working while making `/business/[slug]` the URL that
// is shared, indexed and stored in the browser history.
function canonicalizeBusinessRoute(business) {
  if (!business) return;
  const desired = businessProfilePath(business);
  const params = new URLSearchParams(window.location.search);
  ["biz", "id", "shop", "business", "route"].forEach(key => params.delete(key));
  const query = params.toString();
  const target = `${desired}${query ? `?${query}` : ""}`;
  if (window.location.pathname !== desired || window.location.search !== (query ? `?${query}` : "")) {
    try {
      window.history.replaceState(null, "", target);
    } catch (error) {
      console.warn("Could not clean the business profile URL:", error);
    }
  }
  currentDirectoryRoute.businessSlug = businessSlugFor(business);
  currentDirectoryRoute.businessId = business.id || "";
  currentDirectoryRoute.legacyBusinessId = false;
}

function businessCountryLabel(business) {
  return countryName(business?.country || business?.addressCountry || "Nigeria");
}

function businessCountryCode(business) {
  return countryIso2(business?.country || business?.addressCountry || "Nigeria") || "NG";
}

function matchAfricaCountry(slug) {
  const needle = String(slug || "").toLowerCase();
  const country = AFRICA_COUNTRIES.find((entry) => directorySlug(entry.name) === needle);
  return country ? country.name : "";
}

function matchDirectoryCategory(slug) {
  const needle = String(slug || "").toLowerCase();
  if (needle.startsWith("group-")) {
    const group = CATEGORY_STRIP.find(entry => entry.id && `group-${entry.id}` === needle);
    return group ? `${CATEGORY_GROUP_PREFIX}${group.id}` : "";
  }
  return CATEGORY_ROUTE_ALIASES[needle] ||
    CATEGORIES.find(category => directorySlug(category) === needle) || "";
}

// GitHub Pages serves 404.html for deep links, which bounces here as ?route=/deep/path.
function restoreSpaFallbackPath() {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("route");
  if (!requested) return;
  const target = requested.startsWith("/") && !requested.startsWith("//") ? requested : "/";
  params.delete("route");
  const remaining = params.toString();
  const restored = `${target}${remaining ? `${target.includes("?") ? "&" : "?"}${remaining}` : ""}`;
  try {
    window.history.replaceState(null, "", restored);
  } catch (error) {
    console.warn("Could not restore the deep link:", error);
  }
}

// Deep links arrive two ways: GitHub Pages answers a clean path with 404.html,
// which hands it back as ?route=, and people type or paste mixed case. Both
// settle here on the canonical path before the route is parsed. /shop/<slug> was
// the pre-2025 profile URL and keeps working as an alias for /business/<slug>.
function normalizeDirectoryPath() {
  const { pathname, search, hash } = window.location;
  const segments = pathname.split("/").filter(Boolean);
  let next = pathname;
  if (segments[0]?.toLowerCase() === "shop") {
    const slug = (segments[1] || "").toLowerCase();
    const params = new URLSearchParams(search);
    const hasId = Boolean(params.get("id") || params.get("biz") || params.get("shop") || params.get("business"));
    next = slug ? `/business/${slug}` : hasId ? "/business" : "/";
  } else if (!parseMarketplaceRoute(segments) && pathname !== pathname.toLowerCase()) {
    next = pathname.toLowerCase();
  }
  if (next === pathname) return;
  try {
    window.history.replaceState(null, "", `${next}${search}${hash}`);
  } catch (error) {
    console.warn("Could not settle the deep link:", error);
  }
}

async function lookupDirectoryBusinessBySlug(slug) {
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!cleanSlug) return null;
  const local = [...firebaseBusinesses, ...staticDirectoryFeed]
    .find(item => businessSlugFor(item) === cleanSlug && listingPhone(item));
  if (local) return local;
  const indexed = await getDocs(query(collection(db, "businesses"), where("slug", "==", cleanSlug), limit(2)));
  if (indexed.size === 1) {
    const business = { id: indexed.docs[0].id, ...indexed.docs[0].data() };
    return listingPhone(business) ? business : null;
  }
  return null;
}

// The route table itself lives in services/routes.mjs; owner.js only supplies
// the live catalogue it needs (cities, categories, countries, states).
const routeParser = createRouteParser({
  categoryAliases: CATEGORY_ROUTE_ALIASES,
  matchCategory: (slug) => matchDirectoryCategory(slug),
  matchCountry: (slug) => matchAfricaCountry(slug),
  knownCities: () => knownCityNames(),
  findState: (value) => findState(value),
  stateForCity: (city) => stateForCity(city),
  countryForCity: (city) => cityCountryLabel(city)
});

function parseDirectoryRoute() {
  return routeParser.parseRoute(window.location.pathname, window.location.search);
}

function ensureHubOption(city) {
  const hubSelect = document.getElementById("filter-hub");
  if (!hubSelect || !city) return;
  if (!Array.from(hubSelect.options).some(option => option.value === city)) {
    const option = document.createElement("option");
    option.value = city;
    option.textContent = city;
    hubSelect.appendChild(option);
  }
}

function populateHubOptions() {
  const hubSelect = document.getElementById("filter-hub");
  if (!hubSelect) return;
  const current = hubSelect.value;
  hubSelect.innerHTML = '<option value="">All Cities / LGAs</option>';
  knownCityNames().forEach((city) => {
    const option = document.createElement("option");
    option.value = city;
    option.textContent = city;
    hubSelect.appendChild(option);
  });
  if (current) hubSelect.value = current;
}

function populateCountryOptions() {
  const countrySelect = document.getElementById("filter-country");
  if (!countrySelect) return;
  const current = countrySelect.value;
  const countries = new Set(AFRICA_COUNTRIES.map(country => country.name));
  firebaseBusinesses.forEach(business => countries.add(businessCountryLabel(business)));
  countrySelect.innerHTML = '<option value="">Nigeria &amp; Africa · verified local businesses</option>';
  Array.from(countries).sort((a, b) => a.localeCompare(b)).forEach((country) => {
    const option = document.createElement("option");
    option.value = country;
    option.textContent = country;
    countrySelect.appendChild(option);
  });
  if (current && countries.has(current)) countrySelect.value = current;
  populateLocationOptions();
}

function populateCityOptions(country, selected = "") {
  const hubSelect = document.getElementById("filter-hub");
  if (!hubSelect) return new Set();
  const cities = new Set();
  firebaseBusinesses
    .filter(business => !country || businessCountryLabel(business) === country)
    .forEach((business) => {
      const city = businessCityLabel(business);
      if (city) cities.add(city);
    });
  hubSelect.innerHTML = '<option value="">All Cities / LGAs</option>';
  Array.from(cities).sort((a, b) => a.localeCompare(b)).forEach((city) => {
    const option = document.createElement("option");
    option.value = city;
    option.textContent = city;
    hubSelect.appendChild(option);
  });
  if (selected && cities.has(selected)) hubSelect.value = selected;
  hubSelect.classList.toggle("hidden", !country || cities.size === 0);
  populateLocationOptions();
  return cities;
}

// One "All Nigeria" picker: countries first, then the cities that actually
// hold listings, so the header never offers an empty shelf.
function locationOptionUniverse() {
  const countries = new Set();
  const cities = new Set();
  [...firebaseBusinesses, ...directoryLocationRows].forEach((business) => {
    const country = businessCountryLabel(business);
    const city = businessCityLabel(business);
    if (country) countries.add(country);
    if (city) cities.add(city);
  });
  return {
    countries: Array.from(countries).sort((a, b) => a.localeCompare(b)),
    cities: Array.from(cities).sort((a, b) => a.localeCompare(b))
  };
}

let locationOptionsSignature = "";

function populateLocationOptions(force = false) {
  const select = document.getElementById("filter-location");
  if (!select) return;
  const { countries, cities } = locationOptionUniverse();
  const signature = `${countries.join("|")}#${cities.join("|")}`;
  if (!force && signature === locationOptionsSignature) return;
  locationOptionsSignature = signature;
  const current = select.value;
  const option = (value, label) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  select.innerHTML = [
    option("", "All Nigeria"),
    countries.length ? `<optgroup label="Countries">${countries.map(country => option(`country:${country}`, country)).join("")}</optgroup>` : "",
    cities.length ? `<optgroup label="Cities">${cities.map(city => option(`city:${city}`, city)).join("")}</optgroup>` : ""
  ].join("");
  if (current && Array.from(select.options).some(entry => entry.value === current)) {
    select.value = current;
  } else {
    select.value = "";
  }
  // The rebuild resets the pill, so a deep link such as /onitsha has to be
  // re-applied once the options exist.
  window.syncLocationFilterFromRoute?.();
}

window.syncLocationFilterFromRoute = () => {
  const select = document.getElementById("filter-location");
  if (!select) return;
  const city = currentDirectoryRoute.city || "";
  const country = currentDirectoryRoute.country || "";
  const desired = city ? `city:${city}` : country ? `country:${country}` : "";
  if (!desired) {
    select.value = "";
    return;
  }
  // A deep link can name a city the loaded page never mentions, so the option
  // may not exist yet; add it instead of falling back to All Nigeria.
  if (!Array.from(select.options).some(entry => entry.value === desired)) {
    const option = document.createElement("option");
    option.value = desired;
    option.textContent = city || country;
    const countries = Array.from(select.querySelectorAll('option[value^="country:"]'));
    if (countries.length) countries[countries.length - 1].after(option);
    else select.appendChild(option);
  }
  select.value = desired;
};

// The header location picker drives the public directory and, for an admin, the
// claim-invite queue: choosing Nigeria (or Nnewi) must narrow both at once.
function mirrorLocationIntoOutreachQueue(kind, label) {
  if (!isAuthorizedAdmin(currentUser)) return;
  if (kind === "country" && label) {
    window.setAdminOutreachFilter("country", label);
  } else if (kind === "city" && label) {
    window.setAdminOutreachFilter("city", label);
  }
}

window.handleLocationFilterChange = (value) => {
  const countrySelect = document.getElementById("filter-country");
  const hubSelect = document.getElementById("filter-hub");
  const [kind, ...rest] = String(value || "").split(":");
  const label = rest.join(":");
  if (countrySelect) countrySelect.value = "";
  if (kind === "country" && label) {
    if (countrySelect) countrySelect.value = label;
    if (hubSelect) hubSelect.value = "";
  } else if (kind === "city" && label) {
    ensureHubOption(label);
    if (hubSelect) hubSelect.value = label;
    const match = [...firebaseBusinesses, ...directoryLocationRows]
      .find(business => businessCityLabel(business) === label);
    if (match && countrySelect) countrySelect.value = businessCountryLabel(match);
  } else if (hubSelect) {
    hubSelect.value = "";
  }
  mirrorLocationIntoOutreachQueue(kind, label);
  window.handleDirectoryFilterChange?.();
};

window.handleDirectorySearchSubmit = () => {
  window.handleDirectorySearchInput?.();
  document.getElementById("category-grid")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  document.getElementById("directory-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

window.loadStatesWorldwide = () => {
  window.loadCitiesWorldwide();
};

window.loadCitiesWorldwide = () => {
  const country = document.getElementById("filter-country")?.value || "";
  const stateSelect = document.getElementById("filter-state");
  if (stateSelect) stateSelect.classList.add("hidden");
  populateCityOptions(country);
  window.handleDirectoryFilterChange?.();
};

function applyDirectoryRoute(route) {
  currentDirectoryRoute = route;
  const countrySelect = document.getElementById("filter-country");
  const stateSelect = document.getElementById("filter-state");
  const hubSelect = document.getElementById("filter-hub");
  const categorySelect = document.getElementById("filter-category");
  if (countrySelect) {
    const routeCountry = route.country || (isKnownCity(route.city) ? "Nigeria" : "");
    if (routeCountry && !Array.from(countrySelect.options).some(option => option.value === routeCountry)) {
      const option = document.createElement("option");
      option.value = routeCountry;
      option.textContent = routeCountry;
      countrySelect.appendChild(option);
    }
    countrySelect.value = routeCountry;
  }
  if (stateSelect) stateSelect.classList.add("hidden");
  if (hubSelect) {
    ensureHubOption(route.city);
    hubSelect.value = route.city;
    hubSelect.classList.toggle("hidden", !route.city && !route.state && !route.country);
  }
  if (categorySelect) {
    ensureCategoryFilterOption(route.category);
    categorySelect.value = route.category;
  }
  renderCategoryStrip();
  window.syncLocationFilterFromRoute?.();
  window.syncFooterCountryFlags?.();
  highlightedShopId = route.businessId || "";
  updateBuyerRequestBanner();
}

function routePathFromFilters() {
  const country = document.getElementById("filter-country")?.value || "";
  const city = document.getElementById("filter-hub")?.value || "";
  const category = document.getElementById("filter-category")?.value || "";
  const state = currentDirectoryRoute.state || "";
  const countrySlug = country ? directorySlug(country) : "";
  const citySlug = city ? directorySlug(city) : "";
  const categorySlug = category ? directorySlug(category) : "";
  if (countrySlug) {
    if (citySlug && categorySlug) return `/country/${countrySlug}/${citySlug}/${categorySlug}`;
    if (citySlug) return `/country/${countrySlug}/${citySlug}`;
    if (categorySlug) return `/country/${countrySlug}/category/${categorySlug}`;
    return `/country/${countrySlug}`;
  }
  if (citySlug && categorySlug) return `/${citySlug}/${categorySlug}`;
  if (citySlug) return `/${citySlug}`;
  if (state && categorySlug) return `/state/${directorySlug(state)}/${categorySlug}`;
  if (state) return `/state/${directorySlug(state)}`;
  if (categorySlug) return `/category/${categorySlug}`;
  return "/";
}

function buyerRequestContext() {
  return {
    city: currentDirectoryRoute.city || document.getElementById("filter-hub")?.value || "",
    category: currentDirectoryRoute.category || document.getElementById("filter-category")?.value || ""
  };
}

function updateBuyerRequestBanner() {
  const banner = document.getElementById("buyer-request-banner");
  if (!banner) return;
  const { city, category } = buyerRequestContext();
  const categoryLabel = categoryLabelFor(category);
  const isShopRoute = Boolean(currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug);
  const isAccountRoute = window.location.pathname === "/admin" || window.location.pathname.startsWith("/dashboard");
  const visible = Boolean(city || category) && !isShopRoute && !isAccountRoute;
  banner.classList.toggle("hidden", !visible);
  if (!visible) return;
  const title = document.getElementById("buyer-request-banner-title");
  const copy = document.getElementById("buyer-request-banner-copy");
  if (title) {
    title.textContent = city && category
      ? `Broadcast to Top Verified ${categoryLabel} shops in ${city}`
      : city
        ? `Broadcast to Top Verified shops in ${city}`
        : `Broadcast to Top Verified shops in the ${categoryLabel} category`;
  }
  if (copy) {
    copy.textContent = city && category
      ? `Send one quick request to up to 5 active ★ Top Verified ${categoryLabel} shops in ${city}. They reply directly on WhatsApp.`
      : city
        ? `Send one quick request to up to 5 active ★ Top Verified shops in ${city}. They reply directly on WhatsApp.`
        : `Select your city and send one quick request to up to 5 active ★ Top Verified shops in that category.`;
  }
}

function ensureBuyerRequestCities() {
  const select = document.getElementById("buyer-request-city");
  if (!select || select.dataset.populated === "true") return;
  DIRECTORY_CITIES.forEach((city) => {
    const option = document.createElement("option");
    option.value = city;
    option.textContent = city;
    select.appendChild(option);
  });
  select.dataset.populated = "true";
}

function updateBuyerRequestCityLabel() {
  const city = document.getElementById("buyer-request-city")?.value || "";
  const label = document.getElementById("buyer-request-city-label");
  if (label) label.textContent = city || "your city";
}

window.openBuyerRequestModal = () => {
  const modal = document.getElementById("buyer-request-modal");
  if (!modal) return;
  ensureBuyerRequestCities();
  const { city, category } = buyerRequestContext();
  buyerRequestCategory = category;
  const citySelect = document.getElementById("buyer-request-city");
  if (citySelect) citySelect.value = city || "";
  updateBuyerRequestCityLabel();
  const context = document.getElementById("buyer-request-context");
  if (context) {
    context.textContent = category ? `Category: ${categoryLabelFor(category)}` : "No category selected — we will match any Top Verified shop in your city.";
    context.classList.toggle("hidden", false);
  }
  const phone = document.getElementById("buyer-request-phone");
  if (phone && !phone.value) phone.value = localStorage.getItem("swiftfind_buyer_phone") || "";
  const feedback = document.getElementById("buyer-request-feedback");
  if (feedback) feedback.classList.add("hidden");
  const matches = document.getElementById("buyer-request-matches");
  if (matches) {
    matches.innerHTML = "";
    matches.classList.add("hidden");
  }
  modal.classList.remove("hidden");
  document.getElementById("buyer-request-need")?.focus();
};

window.closeBuyerRequestModal = () => {
  document.getElementById("buyer-request-modal")?.classList.add("hidden");
};

window.submitBuyerRequest = async (event) => {
  event.preventDefault();
  const need = document.getElementById("buyer-request-need");
  const citySelect = document.getElementById("buyer-request-city");
  const phoneInput = document.getElementById("buyer-request-phone");
  const button = document.getElementById("buyer-request-submit");
  const feedback = document.getElementById("buyer-request-feedback");
  const requestDetails = need?.value.trim() || "";
  const city = citySelect?.value || "";
  const buyerPhone = phoneInput?.value.trim() || "";
  const setFeedback = (message, tone) => {
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `rounded-lg px-3 py-2 text-center text-xs font-semibold ${
      tone === "success"
        ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
        : tone === "warning"
          ? "bg-amber-50 border border-amber-200 text-amber-800"
          : "bg-red-50 border border-red-200 text-red-700"
    }`;
    feedback.classList.remove("hidden");
  };
  if (requestDetails.length < 5) {
    setFeedback("Describe what you need in a few words.", "error");
    need?.focus();
    return;
  }
  if (!city) {
    setFeedback("Select your city so we can match the right shops.", "error");
    citySelect?.focus();
    return;
  }
  if (buyerPhone.replace(/\D/g, "").length < 10) {
    setFeedback("Enter a valid WhatsApp number with your country code.", "error");
    phoneInput?.focus();
    return;
  }
  if (button) button.disabled = true;
  const normalizedPhone = normalizeBuyerPhone(buyerPhone);
  if (!/^\d{10,15}$/.test(normalizedPhone)) {
    setFeedback("Enter a valid WhatsApp number with your country code.", "error");
    phoneInput?.focus();
    if (button) button.disabled = false;
    return;
  }

  // Match before the throttle is consulted: a stale throttle entry used to
  // replace the results with a "please wait" message, so a first-time buyer saw
  // an empty router. The shops go on screen either way.
  const category = buyerRequestCategory || "";
  const categoryHint = category ? ` · ${categoryLabelFor(category)}` : "";
  setFeedback(`Finding WhatsApp shops in ${city}...`, "warning");
  let vendors = [];
  try {
    vendors = await matchBuyerRequestVendors({ city, category, requestDetails });
  } catch (error) {
    console.warn("Could not match buyer request vendors:", error);
  }
  renderBuyerRequestMatches({ vendors, city, requestDetails });
  if (!vendors.length) {
    setFeedback(`No WhatsApp shop in ${city}${categoryHint} is listed yet. Try a nearby city.`, "warning");
    if (button) button.disabled = false;
    return;
  }

  const bucket = Math.floor(Date.now() / BUYER_REQUEST_DEDUPE_WINDOW_MS);
  const fingerprintKey = `${BUYER_REQUEST_THROTTLE_KEY}_${bucket}_${normalizedPhone}`;
  let throttled = false;
  let duplicate = false;
  try {
    const lastRequestAt = Number(localStorage.getItem(BUYER_REQUEST_THROTTLE_KEY) || 0);
    throttled = Boolean(lastRequestAt) && Date.now() - lastRequestAt < BUYER_REQUEST_DEDUPE_WINDOW_MS;
    duplicate = Boolean(localStorage.getItem(fingerprintKey));
  } catch (err) {
    console.warn("Could not read the buyer request throttle:", err);
  }
  const shopWord = vendors.length === 1 ? "shop" : "shops";
  if (throttled || duplicate) {
    setFeedback(`You already broadcast in the last 10 minutes, so no new alert was queued. The ${vendors.length} ${shopWord} below are ready to chat now.`, "warning");
    if (button) button.disabled = false;
    return;
  }

  setFeedback("Sending your request to the matched shops...", "warning");
  try {
    const requestId = await hashedRecordId([
      "buyer_request",
      normalizedPhone,
      city.toLowerCase(),
      category.toLowerCase(),
      requestDetails.toLowerCase(),
      bucket
    ].join(":"));
    const message = buildBuyerLeadMessage({ city, requestDetails, buyerPhone: normalizedPhone });
    const requestPayload = {
      requestDetails,
      city,
      category,
      buyerWhatsapp: normalizedPhone,
      sourcePath: window.location.pathname.slice(0, 200),
      status: "routed",
      matchedVendors: vendors.length,
      vendorIds: vendors.map(vendor => vendor.id),
      alertsSent: 0,
      alertsQueued: vendors.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    // A broadcast alert costs the shop one credit. Paid plans carry enough that
    // it never bites; a free shop that is out of credits still shows in the
    // buyer's results, but the alert is skipped and the gap is recorded as a
    // missed lead — that record is the upsell.
    const credits = await Promise.all(vendors.map(vendor =>
      consumeLeadCredit(vendor.id, { city, category, buyerQuery: requestDetails })
        .catch(error => {
          console.warn("Could not spend a lead credit:", error?.message || error);
          return { charged: true, balance: null };
        })
    ));
    const alerted = vendors.filter((vendor, index) => credits[index]?.charged !== false);
    const skipped = vendors.filter((vendor, index) => credits[index]?.charged === false);
    requestPayload.alertsQueued = alerted.length;
    requestPayload.creditsCharged = alerted.length;
    requestPayload.skippedForCredits = skipped.length;

    const batch = writeBatch(db);
    batch.set(doc(db, "buyer_requests", requestId), requestPayload);
    alerted.forEach(vendor => {
      const notificationId = safeRecordId(`buyer_lead_${requestId}_${vendor.id}`);
      batch.set(doc(db, "vendor_notifications", notificationId), {
        businessId: vendor.id,
        businessName: vendor.name || "",
        phone: normalizeBuyerPhone(listingWhatsAppNumber(vendor) || vendor.phone || ""),
        type: "buyer_lead",
        channel: "whatsapp",
        status: "queued",
        message,
        requestId,
        buyerCity: city,
        buyerCategory: category,
        buyerWhatsapp: normalizedPhone,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
    skipped.forEach(vendor => {
      logMissedLead(vendor.id, { city, category, buyerQuery: requestDetails })
        .catch(error => console.warn("Could not record the missed lead:", error?.message || error));
    });
    try {
      localStorage.setItem("swiftfind_buyer_phone", buyerPhone);
      localStorage.setItem(BUYER_REQUEST_THROTTLE_KEY, String(Date.now()));
      localStorage.setItem(fingerprintKey, String(Date.now()));
    } catch (err) {
      console.warn("Could not save the buyer request throttle:", err);
    }
    const verifiedCount = alerted.filter(vendor => isLeadEligibleVendor(vendor)).length;
    const sentWord = alerted.length === 1 ? "shop" : "shops";
    setFeedback(`Sent to ${alerted.length} WhatsApp ${sentWord} in ${city}${verifiedCount ? ` (${verifiedCount} ★ Top Verified)` : ""}. Tap Chat on WhatsApp below.`, "success");
  } catch (error) {
    console.warn("Could not queue the buyer request:", error);
    setFeedback("We could not alert the shops automatically, but the WhatsApp links below still work.", "warning");
  } finally {
    if (button) button.disabled = false;
  }
};

function cachedDirectoryTotal() {
  try {
    const cached = JSON.parse(localStorage.getItem(PLATFORM_TOTALS_KEY) || "null");
    const total = Number(cached?.total);
    return Number.isFinite(total) && total > 0 ? total : null;
  } catch {
    return null;
  }
}

function rememberDirectoryTotal(total) {
  const value = Number(total);
  if (!Number.isFinite(value) || value <= 0) return;
  try {
    localStorage.setItem(PLATFORM_TOTALS_KEY, JSON.stringify({ total: value, at: Date.now() }));
  } catch {
    // A full or blocked localStorage only costs the next first paint.
  }
}

// A count of zero here means "not known yet", never "no businesses": the
// directory ships with 1,552 listings, so a zero would be a lie on the heading.
function renderDirectoryCount(total = directoryTotalCount) {
  const element = document.getElementById("directory-count");
  const value = Number(total);
  if (!element) return;
  if (!Number.isFinite(value) || value <= 0) {
    element.textContent = "";
    element.classList.add("hidden");
    return;
  }
  element.textContent = `(${value.toLocaleString("en-NG")})`;
  element.title = `${value.toLocaleString("en-NG")} active listings on SwiftFind HQ`;
  element.classList.remove("hidden");
}

// First paint order: the static feed (already committed with the page), then the
// cached exact count, then the live PostgREST head count.
function paintKnownDirectoryTotal() {
  const staticCount = Array.isArray(staticDirectoryFeed) ? staticDirectoryFeed.length : 0;
  directoryTotalCount = staticCount || cachedDirectoryTotal() || directoryTotalCount;
  renderDirectoryCount();
}

async function refreshDirectoryCount({ force = false } = {}) {
  paintKnownDirectoryTotal();
  if (directoryCountInFlight) return;
  directoryCountInFlight = true;
  try {
    const total = await countBusinesses();
    if (Number.isFinite(Number(total)) && Number(total) > 0) {
      directoryTotalCount = Number(total);
      rememberDirectoryTotal(total);
      renderDirectoryCount();
    }
  } catch (error) {
    console.warn("Could not refresh the directory count:", error?.message || error);
  } finally {
    directoryCountInFlight = false;
  }
}

const PLATFORM_TITLE = "SwiftFind HQ | Verified Business Directory, Shops & Services in Africa";
const POST_PRODUCT_TITLE = "Post a Product Free | SwiftFind HQ";

function updateDirectoryMetadata(listedBusinesses = []) {
  // A marketplace, auth, dashboard or post product page owns the tab title and
  // the meta description while it is on screen; the directory must not overwrite
  // them, or a late refresh retitles the page the buyer is reading.
  // The router is the authority on which page is current: only a directory
  // route may retitle the tab, so a late listing refresh cannot rename the
  // sign-in gate or the dashboard.
  const routeKind = window.sfRouter?.current?.()?.kind;
  if (routeKind && routeKind !== "directory") return;
  if (window.marketplaceActive?.() === true || currentDirectoryRoute.mkt ||
    !document.getElementById("view-auth")?.classList.contains("hidden") ||
    !document.getElementById("view-dashboard")?.classList.contains("hidden") ||
    !document.getElementById("view-post-product")?.classList.contains("hidden")) return;
  const { country, city, category, businessSlug, businessId, reviewSlug, state } = currentDirectoryRoute;
  const countryLabel = country || "";
  const cityLabel = city || "";
  const categoryLabel = categoryLabelFor(category);
  const stateLabel = state || (cityLabel ? stateForCity(cityLabel) : "");
  const placeLabel = cityLabel || stateLabel || countryLabel;
  const titleSuffix = stateLabel && cityLabel && stateLabel !== cityLabel ? `, ${stateLabel}` : "";
  const cityHeading = `${cityLabel}, ${countryLabel || "Nigeria"}`;
  let title = PLATFORM_TITLE;
  let heading = "Businesses & Services";
  if (businessSlug || reviewSlug) {
    const slug = businessSlug || reviewSlug;
    const business = slug.replace(/-/g, " ");
    title = `${business.replace(/\b\w/g, char => char.toUpperCase())} | SwiftFind HQ`;
    heading = reviewSlug
      ? `Review ${business.replace(/\b\w/g, char => char.toUpperCase())}`
      : `Business Profile: ${business.replace(/\b\w/g, char => char.toUpperCase())}`;
  } else if (cityLabel && categoryLabel) {
    title = `${categoryLabel} in ${cityHeading} | SwiftFind HQ`;
    heading = `${categoryLabel} in ${cityHeading}`;
  } else if (cityLabel) {
    title = `Businesses & Services in ${cityHeading} | SwiftFind HQ`;
    heading = `Businesses & Services in ${cityHeading}`;
  } else if (countryLabel && categoryLabel) {
    title = `${categoryLabel} in ${countryLabel} | SwiftFind HQ`;
    heading = `${categoryLabel} in ${countryLabel}`;
  } else if (countryLabel) {
    title = `Businesses & Services in ${countryLabel} | SwiftFind HQ`;
    heading = `Businesses & Services in ${countryLabel}`;
  } else if (placeLabel && categoryLabel) {
    title = `${categoryLabel} in ${placeLabel}${titleSuffix} | SwiftFind HQ`;
    heading = `${categoryLabel} in ${placeLabel}${titleSuffix}`;
  } else if (placeLabel) {
    title = `Businesses & Services in ${placeLabel}${titleSuffix} | SwiftFind HQ`;
    heading = `Businesses & Services in ${placeLabel}${titleSuffix}`;
  } else if (categoryLabel) {
    title = `${categoryLabel} Across Africa | SwiftFind HQ`;
    heading = `${categoryLabel} Businesses & Services`;
  }

  if (currentDirectoryRoute.postProduct) {
    title = POST_PRODUCT_TITLE;
    heading = "Post a product";
  }
  if (currentDirectoryRoute.productSlug) {
    const focused = feedProducts.find(item => productPageSlug(item) === currentDirectoryRoute.productSlug);
    const itemLabel = focused?.title || currentDirectoryRoute.productSlug.replace(/-/g, " ").replace(/\b\w/g, char => char.toUpperCase());
    const itemPlace = focused?.business_city || currentDirectoryRoute.productCity.replace(/-/g, " ");
    title = `${itemLabel}${itemPlace ? ` in ${itemPlace}` : ""} | SwiftFind HQ`;
    heading = `${itemLabel}${itemPlace ? ` · ${itemPlace}` : ""}`;
  }
  const profileBusiness = businessSlug || reviewSlug
    ? listedBusinesses.find(item => (businessId && item.id === businessId) || businessSlugFor(item) === (businessSlug || reviewSlug) || directorySlug(item.name) === (businessSlug || reviewSlug))
    : null;
  if (profileBusiness && businessSlug) {
    const location = businessMarketLabel(profileBusiness);
    const rating = Number(profileBusiness.reviewCount) > 0
      ? ` · ${Number(profileBusiness.ratingAverage).toFixed(1)}★ from ${Number(profileBusiness.reviewCount)} review${Number(profileBusiness.reviewCount) === 1 ? "" : "s"}`
      : "";
    title = `${profileBusiness.name} in ${location}${rating} | SwiftFind HQ`;
    heading = `Business Profile: ${profileBusiness.name}`;
  } else if (profileBusiness && reviewSlug) {
    title = `Review ${profileBusiness.name} · ${Number(profileBusiness.ratingAverage || 0).toFixed(1)}★ | SwiftFind HQ`;
    heading = `Review ${profileBusiness.name}`;
  }
  const description = (businessSlug || reviewSlug) && profileBusiness
    ? `Explore ${profileBusiness.name} in ${businessMarketLabel(profileBusiness)} on SwiftFind HQ. ${Number(profileBusiness.reviewCount) > 0 ? `${Number(profileBusiness.ratingAverage).toFixed(1)}★ from ${Number(profileBusiness.reviewCount)} reviews. ` : ""}View shop details and contact the business directly on WhatsApp.`
    : businessSlug || reviewSlug
      ? `View this business profile on SwiftFind HQ and contact the shop directly.`
      : countryLabel
        ? `Find verified ${categoryLabel ? categoryLabel.toLowerCase() : "shops, artisans and services"} in ${[cityLabel || stateLabel, countryLabel].filter(Boolean).join(", ")}. Chat with local businesses directly on WhatsApp across Africa.`
        : placeLabel
          ? `Find verified ${categoryLabel ? categoryLabel.toLowerCase() : "shops, artisans and services"} in ${placeLabel}${titleSuffix}. Chat with local businesses directly on WhatsApp — SwiftFind HQ, Africa.`
          : `Discover verified ${categoryLabel ? categoryLabel.toLowerCase() : "businesses and services"} across Africa on SwiftFind HQ. Compare local shops and contact businesses directly.`;
  document.title = title;
  const headingElement = document.getElementById("directory-heading");
  if (headingElement) {
    headingElement.textContent = savedShopsOnly
      ? "Saved Shops"
      : heading;
  }
  // A filtered view counts itself; the unfiltered directory shows the platform
  // total, which is the number the marketing pages promise.
  const filteredView = Boolean(country || city || category || state || businessSlug || reviewSlug || savedShopsOnly);
  renderDirectoryCount(filteredView ? listedBusinesses.length : directoryTotalCount);
  const descriptionMeta = document.querySelector('meta[name="description"]');
  if (descriptionMeta) descriptionMeta.content = description;
  const socialTitle = document.querySelector('meta[property="og:title"]');
  if (socialTitle) socialTitle.content = title;
  const socialDescription = document.querySelector('meta[property="og:description"]');
  if (socialDescription) socialDescription.content = description;
  const socialUrl = document.querySelector('meta[property="og:url"]');
  const canonicalPath = profileBusiness && businessSlug
    ? businessProfilePath(profileBusiness)
    : reviewSlug && profileBusiness
      ? `/review/${businessSlugFor(profileBusiness)}`
      : window.location.pathname;
  const canonicalUrl = `https://swiftfindhq.com.ng${canonicalPath}`;
  if (socialUrl) socialUrl.content = canonicalUrl;
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = canonicalUrl;
  const socialImage = document.querySelector('meta[property="og:image"]');
  if (socialImage) socialImage.content = /^https?:\/\//i.test(String(profileBusiness?.photo || ""))
    ? profileBusiness.photo
    : "https://swiftfindhq.com.ng/share.jpg";
  const socialType = document.querySelector('meta[property="og:type"]');
  if (socialType) socialType.content = businessSlug ? "business.business" : "website";
  const twitterTitle = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitle) twitterTitle.content = title;
  const twitterDescription = document.querySelector('meta[name="twitter:description"]');
  if (twitterDescription) twitterDescription.content = description;

  let structuredData = document.getElementById("directory-local-businesses");
  if (!structuredData) {
    structuredData = document.createElement("script");
    structuredData.id = "directory-local-businesses";
    structuredData.type = "application/ld+json";
    document.head.appendChild(structuredData);
  }
  const businessForSchema = businessSlug || reviewSlug ? profileBusiness : null;
  const localBusinesses = (businessForSchema ? [businessForSchema] : listedBusinesses)
    .filter(business => business.name)
    .map(business => {
      const businessUrl = businessProfileUrl(business, true);
      const city = businessCityLabel(business);
      const level = businessVerificationLevel(business);
      const phone = formatWhatsApp(business.whatsapp || business.phone);
      const sameAs = publicLinkTargets(business).map(link => link.url);
      const schema = {
        "@type": "LocalBusiness",
        "@id": businessUrl,
        name: business.name,
        description: business.description || "",
        url: businessUrl,
        telephone: phone ? `+${phone}` : undefined,
        image: [business.photo, business.photoUrl].find(image => /^https?:\/\//i.test(String(image || ""))),
        category: business.category || undefined,
        priceRange: "₦₦",
        address: {
          "@type": "PostalAddress",
          streetAddress: business.address || undefined,
          addressLocality: city || undefined,
          addressRegion: businessStateLabel(business) || undefined,
          addressCountry: businessCountryCode(business)
        },
        openingHours: business.hours || undefined,
        sameAs: sameAs.length ? sameAs : undefined
      };
      const ratingCount = Number(business.reviewCount);
      const ratingValue = Number(business.ratingAverage);
      if (ratingCount > 0 && ratingValue >= 1 && ratingValue <= 5) {
        schema.aggregateRating = {
          "@type": "AggregateRating",
          ratingValue: Number(ratingValue.toFixed(1)),
          reviewCount: ratingCount,
          bestRating: 5,
          worstRating: 1
        };
      }
      if (businessForSchema) {
        schema.additionalProperty = [
          {
            "@type": "PropertyValue",
            name: "Category",
            value: business.category || ""
          },
          {
            "@type": "PropertyValue",
            name: "City",
            value: city
          },
          {
            "@type": "PropertyValue",
            name: "Country",
            value: businessCountryLabel(business)
          },
          {
            "@type": "PropertyValue",
            name: "Phone",
            value: business.phone || business.whatsapp || ""
          },
          {
            "@type": "PropertyValue",
            name: "Top Verified badge",
            value: business.verified ? "Active" : "Inactive"
          },
          {
            "@type": "PropertyValue",
            name: "Verification level",
            value: verificationLevelLabel(level)
          },
          {
            "@type": "PropertyValue",
            name: "Average user rating",
            value: Number(business.reviewCount) > 0 ? Number(business.ratingAverage).toFixed(1) : "No reviews yet"
          }
        ];
      }
      return schema;
    });
  const listId = `https://swiftfindhq.com.ng${window.location.pathname}#businesses`;
  const itemList = {
    "@type": "ItemList",
    "@id": listId,
    name: placeLabel
      ? `Verified ${categoryLabel || "businesses"} in ${placeLabel}${titleSuffix}`
      : "Verified businesses on Swift Find",
    numberOfItems: localBusinesses.length,
    itemListElement: localBusinesses.slice(0, 20).map((schema, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: schema
    }))
  };
  const collectionPage = {
    "@type": "CollectionPage",
    "@id": `https://swiftfindhq.com.ng${window.location.pathname}`,
    name: title,
    description,
    about: placeLabel
      ? {
          "@type": cityLabel ? "City" : "AdministrativeArea",
          name: placeLabel,
          containedInPlace: cityLabel && countryLabel
            ? { "@type": "Country", name: countryLabel }
            : stateLabel
              ? { "@type": "AdministrativeArea", name: `${stateLabel}${countryLabel && countryLabel !== "Nigeria" ? `, ${countryLabel}` : " State, Nigeria"}` }
              : countryLabel
                ? { "@type": "Country", name: countryLabel }
                : undefined
        }
      : undefined,
    mainEntity: { "@id": listId }
  };
  structuredData.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [collectionPage, itemList, ...localBusinesses]
  });
}

// The directory renderers re-show the home view whenever they run, which would
// also yank a buyer out of the products feed (or a /product/... deep link) when
// a late directory refresh lands. The feed keeps home hidden while it is open.
function setDirectoryHomeVisibility(hidden) {
  // The directory keeps loading after a deep link has already chosen a page, so
  // every other view is checked before home is allowed back on screen.
  const otherViewOpen = ["feed", "post-product", "auth", "dashboard", "review", "claim"].some(view =>
    document.getElementById("view-" + view)?.classList.contains("hidden") === false);
  const marketplaceOpen = window.marketplaceActive?.() === true;
  document.getElementById("view-home")?.classList.toggle("hidden", Boolean(hidden) || otherViewOpen || marketplaceOpen);
}

// The dashboard is a page, so the URL follows the click and a reload keeps it.
// Each section is its own URL as well, so the long stacked page became five
// addresses a vendor can bookmark and link to. The section list and the
// path ⇄ section mapping live in services/routes.mjs.
const DASHBOARD_SECTION_TITLES = {
  "overview": "My dashboard | SwiftFind HQ",
  "edit-shop": "Edit business profile | SwiftFind HQ",
  "products": "Manage products | SwiftFind HQ",
  "wallet": "Escrow wallet and withdrawal | SwiftFind HQ",
  "verify": "Verification badge | SwiftFind HQ",
  "plans": "Plans and lead credits | SwiftFind HQ"
};

function dashboardSectionFromPath(path = window.location.pathname) {
  return dashboardSectionForPath(path);
}

// --- The router -------------------------------------------------------------
// One controller decides where the visitor is and paints it. Boot, Back/forward,
// link clicks, the dashboard buttons, sign-in and sign-out all call into it, so
// there is a single guard decision and a single history write per navigation.
//
// Every window render helper (showView, openAuth, applyDashboardSection,
// renderLiveDirectory …) is assigned further down this module, so the boot
// dispatch runs before any of them exist. `shellReady` marks the line: below it a
// render is parked, above it a render paints. It is declared here, above the
// boot call, because a `let` read before its declaration is a TDZ error that
// would kill module evaluation.
let shellReady = false;

const sfRouter = createRouter({
  parse: (pathname, search) => routeParser.parseRoute(pathname, search),
  classify: ({ path, route }) => routeParser.classifyRoute({ path, route }),
  prepare: () => {
    restoreSpaFallbackPath();
    normalizeDirectoryPath();
  },
  session,
  logger: logger.child("router"),
  events
});
window.sfRouter = sfRouter;

// A protected page waits for the provider instead of guessing "signed out" and
// bouncing. Nothing is swapped while the guard is undecided: the chip says what
// is happening and the GATE render paints the sign-in card once the provider has
// answered, so a signed-in reload never flashes the form over its own page.
function renderSessionPending() {
  document.getElementById("sf-session-pending")?.classList.remove("hidden");
}

function clearSessionPending() {
  document.getElementById("sf-session-pending")?.classList.add("hidden");
}

function renderDashboardRoute({ status, gen }) {
  window.closeMarketplaceViews?.();
  if (status === ROUTE_STATUS.GATE) {
    // The URL keeps the section the visitor asked for, so signing in returns
    // them to that panel instead of a generic page.
    window.showView?.("auth");
    window.openAuth?.(false);
  } else if (currentUser) {
    window.showView?.("dashboard");
    window.applyDashboardSection?.(dashboardSectionFromPath());
    loadUserDashboard();
    window.refreshVendorWallet?.();
  } else {
    // Resolved, signed out, and the guard has not run yet (first paint).
    window.showView?.("auth");
    window.openAuth?.(false);
  }
  document.title = DASHBOARD_SECTION_TITLES[dashboardSectionFromPath()] || "My dashboard | SwiftFind HQ";
  return gen;
}

function renderAuthRoute({ path }) {
  window.closeMarketplaceViews?.();
  window.showView?.("auth");
  window.openAuth?.(isAuthPath(path) && path.toLowerCase().includes("register"));
  document.title = path.toLowerCase().includes("register")
    ? "Create your free SwiftFind account"
    : "Log in | SwiftFind HQ";
}

function renderMarketplaceRoute({ route }) {
  // A marketplace page replaces the directory grid, so the directory views are
  // settled first; renderMarketplaceRoute() decides what is painted.
  currentDirectoryRoute = { ...route };
  ["home", "feed", "dashboard", "post-product", "review", "auth"].forEach(view =>
    document.getElementById("view-" + view)?.classList.add("hidden"));
  updateDirectoryMetadata();
  // marketplace.js is a second module, so the first paint of a deep link may
  // land before it exists. The route is parked for it to pick up on boot.
  window.sfPendingMarketplaceRoute = route.mkt;
  window.renderMarketplaceRoute?.(route.mkt);
}

function renderDirectoryRoute({ route, gen }) {
  window.closeMarketplaceViews?.();
  // Back out of the auth gate must not leave the sign-in card painted over the
  // directory: /login and /register are their own route.
  document.getElementById("view-auth")?.classList.add("hidden");
  populateHubOptions();
  populateCountryOptions();
  applyDirectoryRoute(route);
  renderCategoryStrip();
  populateLocationOptions();
  renderFooterCountryFlags();
  const isReviewRoute = Boolean(currentDirectoryRoute.reviewSlug);
  // Settle the dedicated page before the home visibility is decided, otherwise
  // a Back press out of /post-product leaves the form on screen under "/".
  if (currentDirectoryRoute.postProduct) {
    // showView keeps one page on screen; the class toggle is the module-load
    // fallback for the pass that runs before window.showView exists.
    if (window.showView) window.showView?.("post-product");
    else document.getElementById("view-post-product")?.classList.remove("hidden");
    document.title = POST_PRODUCT_TITLE;
  } else {
    document.getElementById("view-post-product")?.classList.add("hidden");
  }
  setDirectoryHomeVisibility(isReviewRoute);
  document.getElementById("view-review")?.classList.toggle("hidden", !isReviewRoute);
  updateDirectoryMetadata();
  if (currentDirectoryRoute.postProduct) {
    window.setTimeout(() => {
      if (sfRouter.isCurrent(gen)) renderPostProductPage();
    }, 0);
  }
  if (currentDirectoryRoute.productSlug) {
    window.setTimeout(() => {
      if (sfRouter.isCurrent(gen)) openProductRoute();
    }, 0);
  }
  if (new URLSearchParams(window.location.search).get("request") === "1" &&
    (currentDirectoryRoute.city || currentDirectoryRoute.category)) {
    window.setTimeout(() => {
      if (sfRouter.isCurrent(gen)) window.openBuyerRequestModal();
    }, 350);
  }
  window.mountHomeListings?.();
  window.renderLiveDirectory?.();
  window.syncDirectoryRoutePage?.();
}

// A render that throws must not take the router down with it: the boundary logs
// the failure and, on a repeat, paints a recovery card the visitor can retry.
const renderBoundary = createBoundary({
  logger: logger.child("render"),
  events,
  notify: (scope, info) => paintRouteRecovery(info)
});

function paintRouteRecovery(info = {}) {
  const host = document.getElementById("view-home") || document.querySelector("main") || document.body;
  if (!host) return;
  let node = document.getElementById("sf-route-recovery");
  if (!node) {
    node = document.createElement("div");
    node.id = "sf-route-recovery";
    host.prepend(node);
  }
  node.innerHTML = recoveryMarkup({ detail: "We could not finish loading this page. Your account and listings are safe." });
  node.querySelector("[data-sf-recovery-retry]")?.addEventListener("click", () => {
    node.remove();
    renderBoundary.clear("route");
    sfRouter.refresh({ reason: "recovery-retry" });
  }, { once: true });
  logger.warn("render.recovery_shown", { message: info.message || "" });
}

// The single render entry point. Everything the old boot function did inline is
// now one branch per route kind, driven by the router's decision.
function renderResolvedRoute(state) {
  const outcome = renderBoundary.guard("route", () => renderRouteForState(state));
  if (!outcome.ok && outcome.degraded) paintRouteRecovery(outcome.error);
}

function renderRouteForState(state) {
  // The first dispatch runs while this module is still being evaluated, so
  // window.showView, window.openAuth and window.applyDashboardSection are not
  // assigned yet. Painting then either paints nothing (the /login deep link
  // opened the homepage) or paints a page the shell then has to replace. The pass
  // is parked here and refreshRouterWhenShellIsReady() paints it exactly once.
  if (!shellReady) return;
  const { kind, status, route, gen } = state;
  if (status === ROUTE_STATUS.PENDING) {
    renderSessionPending();
    return;
  }
  clearSessionPending();
  if (status === ROUTE_STATUS.FALLBACK) {
    renderDirectoryRoute({ route, gen });
    return;
  }
  if (kind === "dashboard") {
    renderDashboardRoute({ status, gen });
    return;
  }
  if (kind === "auth") {
    renderAuthRoute({ path: state.path });
    return;
  }
  if (kind === "marketplace") {
    renderMarketplaceRoute({ route, gen });
    return;
  }
  renderDirectoryRoute({ route, gen });
}

window.handleDirectoryFilterChange = async () => {
  const nextPath = routePathFromFilters();
  sfRouter.navigate(nextPath, { reason: "filter" });
  await window.refreshDirectoryFromServer?.({ reset: true });
  window.renderLiveDirectory?.();
};

document.addEventListener("click", event => {
  const link = event.target.closest('a[href^="/"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (link.target && link.target !== "_self") return;
  if (link.hasAttribute("download")) return;
  const targetUrl = new URL(link.href, window.location.origin);
  // The router owns the route table, so any same-origin page link is handled
  // here; assets (".js", ".json", ".xml" …) keep their normal navigation.
  if (!sfRouter.isAppPath(targetUrl.pathname)) return;
  event.preventDefault();
  sfRouter.navigate(`${targetUrl.pathname}${targetUrl.search}`, { reason: "link" });
});

[document.getElementById("biz-category"), document.getElementById("filter-category")].forEach(sel => {
  if (!sel) return;
  CATEGORIES.forEach(cat => {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    sel.appendChild(opt);
  });
});
document.getElementById("biz-cac")?.addEventListener("input", (event) => {
  const value = event.currentTarget.value.trim();
  event.currentTarget.setCustomValidity(!value || /^(RC|BN)\s*-?\s*\d{4,12}$/i.test(value)
    ? ""
    : "Enter a CAC registration number in RC or BN format, such as BN 3490123.");
});
sfRouter.start({ render: renderResolvedRoute });

// `window.sfHealth()` is the diagnostic a support session or a smoke test runs:
// router state, auth readiness and Supabase reachability in one report.
window.sfHealth = (options = {}) => checkHealth({
  router: sfRouter,
  session,
  events,
  logger,
  auth: () => Promise.resolve(auth.currentUser ? "signed-in" : "signed-out"),
  supabase: () => fetchBusinessPage({ pageSize: 1 }),
  ...options
});
(function () {
  const CACHE_KEY = "swiftfind_dir_cache_v1";

  // 1. Automatically lazy-load shop photos as soon as the directory injects them
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === 1) {
          const imgs = node.tagName === "IMG" ? [node] : node.querySelectorAll("img");
          imgs.forEach((img) => {
            if (!img.hasAttribute("loading")) {
              img.setAttribute("loading", "lazy");
              img.setAttribute("decoding", "async");
            }
          });
        }
      })
    });
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

      // 2. Helper functions to save & instantly load cached listings (without crashing 5MB quota)
    const removeLargeBase64 = (value) => {
      if (Array.isArray(value)) return value.map(removeLargeBase64);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
        const isBase64Image = typeof child === "string" && (
          /^data:[^;,]+;base64,/i.test(child) ||
          (/(photo|image)/i.test(key) && /^[A-Za-z0-9+/]+=*$/.test(child))
        );
        if (isBase64Image && child.length > 50000) {
          return [];
        }
        return [[key, removeLargeBase64(child)]];
      }));
    };

    window.saveSwiftFindCache = function (listingsArray) {
      const cacheValue = { time: Date.now(), data: listingsArray };
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(cacheValue));
      } catch (error) {
        console.warn("Directory cache exceeded storage; retrying without base64 photos:", error);
        const reducedCache = { time: Date.now(), data: removeLargeBase64(listingsArray) };
        try {
          localStorage.removeItem(CACHE_KEY);
          localStorage.setItem(CACHE_KEY, JSON.stringify(reducedCache));
        } catch (retryError) {
          console.warn("Directory cache could not be saved:", retryError);
        }
      }
    };

    window.getSwiftFindCache = function () {
      const snapshot = window.getSwiftFindCacheSnapshot();
      return snapshot ? snapshot.data : null;
    };

    window.getSwiftFindCacheSnapshot = function () {
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.data)) return null;
        return { data: removeLargeBase64(parsed.data), savedAt: Number(parsed.time) || NaN };
      } catch (e) {
        return null;
      }
    };
  })();

  function isQuotaExhaustedError(error) {
    const code = String(error?.code || "");
    const message = String(error?.message || error || "");
    return code.includes("resource-exhausted") || /\b429\b|quota exceeded/i.test(message);
  }

  function mergeDirectoryListings(existing, incoming) {
    return mergeListings(existing, incoming);
  }

  function applyStaticDirectoryFeed({ persist = true } = {}) {
    if (!staticDirectoryFeed.length) return false;
    firebaseBusinesses = mergeDirectoryListings(firebaseBusinesses, staticDirectoryFeed);
    hasMoreBusinesses = true;
    if (persist) window.saveSwiftFindCache?.(firebaseBusinesses);
    triggerDirectoryRender();
    return true;
  }

  function loadStaticDirectoryFeed({ persist = true, merge = false } = {}) {
    if (staticFeedPromise) {
      return merge
        ? staticFeedPromise.then(() => applyStaticDirectoryFeed({ persist }))
        : staticFeedPromise;
    }
    staticFeedPromise = fetch(STATIC_FEED_URL, { cache: "no-cache" })
      .then((response) => response.ok ? response.json() : null)
      .then((payload) => {
        const list = Array.isArray(payload) ? payload : payload?.listings;
        if (!Array.isArray(list)) return [];
        staticDirectoryFeed = list.map((item) => ({
          ...item,
          id: item.id || `static:${businessSlugFor(item)}`,
          hub: item.hub || item.city || "",
          city: item.city || item.hub || "",
          whatsapp: item.whatsapp || item.phone || "",
          phone: item.phone || item.whatsapp || "",
          description: item.description || "",
          static: item.static === true || String(item.id || "").startsWith("static:")
        })).filter((item) => Boolean(item.name));
        if (staticDirectoryFeed.length) {
          firebaseBusinesses = mergeDirectoryListings(firebaseBusinesses, staticDirectoryFeed);
          if (persist) window.saveSwiftFindCache?.(firebaseBusinesses);
          if (merge) applyStaticDirectoryFeed({ persist });
        }
        return staticDirectoryFeed;
      })
      .catch((error) => {
        console.warn("Static directory feed could not be loaded:", error);
        return [];
      });
    return staticFeedPromise;
  }

  function triggerDirectoryRender() {
    populateCountryOptions();
    if (currentDirectoryRoute.country) {
      populateCityOptions(currentDirectoryRoute.country, currentDirectoryRoute.city);
    }
    if (typeof window.renderLiveDirectory === "function") {
      window.renderLiveDirectory();
    } else if (document.readyState === "loading") {
      window.addEventListener("DOMContentLoaded", () => {
        if (typeof window.renderLiveDirectory === "function") window.renderLiveDirectory();
      }, { once: true });
    } else {
      requestAnimationFrame(() => {
        if (typeof window.renderLiveDirectory === "function") window.renderLiveDirectory();
      });
    }
  }

  let directoryOffset = 0;
  let directoryTotal = 0;
  let directoryServerFiltersKey = "";
  let directoryServerOffline = false;
  let directoryServerMode = false;
  let serverDirectoryRows = [];
  let directorySearchTimer = null;

  function currentDirectoryServerFilters() {
    const category = currentDirectoryRoute.category || "";
    const group = categoryGroupFor(category);
    return {
      search: String(document.getElementById("search-input")?.value || "").trim(),
      country: currentDirectoryRoute.country || "",
      state: currentDirectoryRoute.city ? "" : (currentDirectoryRoute.state || ""),
      city: currentDirectoryRoute.city || "",
      category: group ? "" : category,
      categories: group ? group.categories : []
    };
  }

  // One client for the whole page: the TTL cache makes a repeat visit to
  // /onitsha instant and the in-flight map collapses a double-tap on a filter
  // into a single request.
  const catalogueClient = createCatalogueClient({
    fetchPage: (filters) => fetchBusinessPage(filters),
    logger: logger.child("catalogue")
  });
  window.sfCatalogue = catalogueClient;

  async function refreshDirectoryFromServer({ reset = false, render = true, fresh = false } = {}) {
    const filters = currentDirectoryServerFilters();
    const key = JSON.stringify(filters);
    if (!reset && key !== directoryServerFiltersKey) reset = true;
    if (reset) {
      directoryOffset = 0;
      directoryTotal = 0;
      visibleDirectoryLimit = DIRECTORY_RENDER_PAGE_SIZE;
      directoryServerFiltersKey = key;
    }
    try {
      const page = await catalogueClient.page({
        ...filters,
        offset: directoryOffset,
        pageSize: DIRECTORY_PAGE_SIZE
      }, { fresh });
      directoryTotal = page.total;
      directoryOffset += page.rows.length;
      directoryServerOffline = false;
      directoryServerMode = true;
      serverDirectoryRows = reset
        ? page.rows
        : mergeDirectoryListings(serverDirectoryRows, page.rows);
      directoryLocationRows = serverDirectoryRows;
      hasMoreOrderedBusinesses = directoryOffset < directoryTotal;
      hasMoreLegacyBusinesses = false;
      hasMoreBusinesses = hasMoreOrderedBusinesses || lastFilteredBusinessCount > visibleDirectoryLimit;
      populateLocationOptions();
      if (render) triggerDirectoryRender();
      events.emit(EVENTS.DIRECTORY_LOADED, { path: currentDirectoryRoute.city || currentDirectoryRoute.category || "/", rows: page.rows.length, cached: page.cached === true });
      return page;
    } catch (error) {
      directoryServerOffline = true;
      directoryServerMode = false;
      logger.warn("catalogue.page_failed", { message: error?.message || String(error) });
      events.emit(EVENTS.DIRECTORY_FAILED, { message: error?.message || String(error) });
      if (reset) {
        serverDirectoryRows = [];
        directoryLocationRows = [];
      }
      if (!applyStaticDirectoryFeed({ persist: true })) {
        await loadStaticDirectoryFeed({ persist: true, merge: true }).catch(() => []);
      }
      return { rows: [], total: 0 };
    }
  }

  window.refreshDirectoryFromServer = refreshDirectoryFromServer;

  // A city opened from a link or the footer must show that city's page, not a
  // filter of the home rows. This runs after the route is applied, and the
  // catalogue warm usually has the page cached, so it paints without a second
  // network call. The boot pass already fetched with the route's filters, so
  // equal keys skip.
  let directoryRouteSyncPending = false;
  window.syncDirectoryRoutePage = () => {
    if (!directorySyncStarted || directoryRouteSyncPending) return;
    const run = () => {
      if (JSON.stringify(currentDirectoryServerFilters()) === directoryServerFiltersKey) return;
      directoryRouteSyncPending = true;
      refreshDirectoryFromServer({ reset: true })
        .catch((error) => {
          logger.warn("directory.route_refresh_failed", { message: error?.message || String(error) });
        })
        .finally(() => { directoryRouteSyncPending = false; });
    };
    // The boot pass may still be reading the first page with the previous
    // filters; wait for it, then ask for the route's own page.
    if (directorySyncInFlight) {
      directorySyncInFlight.then(run, run);
      return;
    }
    run();
  };

  // Background workflows. They only touch caches and the audit log, so a failed
  // job can never block the action that published the event.
  const pipelineEngine = createPipelineEngine({ events, logger: logger.child("pipeline") });
  createCorePipelines({
    engine: pipelineEngine,
    logger,
    audit: (event, data) => logger.info(`audit.${event}`, data),
    refreshFeed: () => {
      catalogueClient.invalidate();
      feedLoaded = false;
    },
    syncSearchIndex: () => loadProductSearchIndex().catch(error => logger.warn("pipeline.search_index_failed", { message: error?.message || String(error) })),
    refreshWallet: () => window.refreshVendorWallet?.({ reason: "pipeline" }),
    // Warm the page the route will ask for, so the next filter change to this
    // city paints from the cache. It only fills the cache; nothing renders.
    catalogue: async ({ path }) => {
      const filters = currentDirectoryServerFilters();
      await catalogueClient.page({ ...filters, offset: 0, pageSize: DIRECTORY_PAGE_SIZE });
      logger.debug("catalogue.warmed", { path });
    },
    // Sign-in is the moment a shop's shelf can be filled. The catalogue is keyed
    // to the shop, so this writes only what is missing and is a no-op after.
    generateCatalogue: async ({ uid }) => {
      const user = session.user();
      if (!user || (uid && user.uid !== uid)) return { created: 0, removed: 0 };
      const shop = await ownerPostProductShop(user);
      if (!shop || !isBusinessClaimed(shop)) return { created: 0, removed: 0 };
      await refreshMyInventory();
      const plan = planCatalogBackfill({ business: shop, products: myInventory });
      if (!plan.changed) return { created: 0, removed: 0 };
      return writeCatalogPlan(shop, plan);
    }
  });
  window.sfPipelines = pipelineEngine;
  window.handleDirectorySearchInput = () => {
    window.renderLiveDirectory?.();
    clearTimeout(directorySearchTimer);
    directorySearchTimer = setTimeout(() => {
      refreshDirectoryFromServer({ reset: true }).catch(err => console.warn("Search failed:", err));
      // The top search bar is the admin's fastest way to find one shop to
      // invite, so the same term narrows the claim-invite queue.
      const needle = document.getElementById("search-input")?.value || "";
      if (isAuthorizedAdmin(currentUser) && needle !== adminOutreachSearch) {
        window.setAdminOutreachSearch(needle);
      }
    }, 300);
  };

  const cacheSnapshot = window.getSwiftFindCacheSnapshot();
  if (cacheSnapshot && cacheSnapshot.data.length > 0) {
    firebaseBusinesses = cacheSnapshot.data;
    triggerDirectoryRender();
  }

  const syncDirectoryFirstPage = () => {
    if (directorySyncInFlight) return directorySyncInFlight;
    if (directorySyncStarted) return Promise.resolve(false);
    directorySyncStarted = true;
    directorySyncInFlight = refreshDirectoryFromServer({ reset: true })
      .then(() => true)
      .catch((error) => {
        directorySyncStarted = false;
        console.warn("Directory refresh failed:", error);
        return false;
      })
      .finally(() => {
        directorySyncInFlight = null;
      });
    return directorySyncInFlight;
  };

  window.syncDirectoryFirstPage = syncDirectoryFirstPage;
  const startDirectorySync = () => {
    const urlParams = new URLSearchParams(window.location.search);
    const sharedBusinessId = urlParams.get("biz") || urlParams.get("id") || urlParams.get("shop") || urlParams.get("business");
    highlightedShopId = sharedBusinessId || "";
    if (sharedBusinessId) {
      // A share link arrives before the directory cache is warm, so resolve it
      // against Supabase and only then decide the link is dead.
      resolveListingBusiness(sharedBusinessId).then((shared) => {
        if (shared) {
          sharedBusiness = shared;
          highlightedShopId = shared.id || sharedBusinessId;
          triggerDirectoryRender();
          return;
        }
        if (cleanStaleListingUrl()) triggerDirectoryRender();
      }).catch((err) => console.warn("Shared listing could not be loaded:", err));
    }

    paintKnownDirectoryTotal();
    loadStaticDirectoryFeed({ persist: true, merge: false })
      .then(() => paintKnownDirectoryTotal())
      .catch(err => console.warn("Static directory feed could not be loaded:", err));
    refreshDirectoryCount();
    syncDirectoryFirstPage();
  };

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", startDirectorySync, { once: true });
  } else {
    startDirectorySync();
  }

window.loadMoreListings = async () => {
  if (isLoadingMoreBusinesses) return;
  if (visibleDirectoryLimit < lastFilteredBusinessCount) {
    visibleDirectoryLimit += DIRECTORY_RENDER_PAGE_SIZE;
    triggerDirectoryRender();
    return;
  }
  if (!hasMoreBusinesses) return;
  isLoadingMoreBusinesses = true;
  const button = document.getElementById("load-more-btn");
  if (button) {
    button.disabled = true;
    button.textContent = "Loading...";
  }
  try {
    if (directoryServerOffline) {
      visibleDirectoryLimit += DIRECTORY_RENDER_PAGE_SIZE;
      hasMoreBusinesses = lastFilteredBusinessCount > visibleDirectoryLimit;
      triggerDirectoryRender();
      return;
    }
    const filters = currentDirectoryServerFilters();
    const filtersChanged = JSON.stringify(filters) !== directoryServerFiltersKey;
    await refreshDirectoryFromServer({ reset: filtersChanged, render: false });
    visibleDirectoryLimit += DIRECTORY_RENDER_PAGE_SIZE;
    hasMoreBusinesses = directoryOffset < directoryTotal || lastFilteredBusinessCount > visibleDirectoryLimit;
    triggerDirectoryRender();
  } catch (err) {
    showToast("Could Not Load Listings", err.message, "error");
  } finally {
    isLoadingMoreBusinesses = false;
    if (button) {
      button.disabled = false;
      button.textContent = "Load More";
    }
  }
};
// --- Sign-in ---------------------------------------------------------------
// The session store decides who is signed in; the router decides where they
// land. This listener only wires the provider into both and refreshes the
// chrome. It never paints a page itself, so there is no second writer to fight
// the router — the cause of the old Home → Dashboard → Home → Product loop.
function initializeFirebaseAuth() {
  authPersistenceReady.then(() => {
    onAuthStateChanged(auth, (user) => {
      if (currentUser?.uid !== user?.uid && ownerListingUnsubscribe) {
        ownerListingUnsubscribe();
        ownerListingUnsubscribe = null;
      }
      const wasSignedIn = session.isSignedIn();
      session.setUser(user, { reason: "provider" });

      if (user) {
        if (!wasSignedIn) {
          // Exactly one landing per sign-in, and it goes through the router.
          sfRouter.landAfterSignIn();
          flushPendingClaimRequest()
            .catch(err => logger.warn("claim.flush_failed", { message: err?.message || String(err) }));
        } else {
          sfRouter.refresh({ reason: "session-refresh" });
        }
        expireOwnTopVerifiedBadge()
          .catch(err => logger.warn("badge.expiry_check_failed", { message: err?.message || String(err) }));
      } else if (wasSignedIn) {
        // A sign-out keeps the visitor on a public page; a protected URL falls
        // back to the gate through the guard, not through a redirect chain.
        sfRouter.refresh({ reason: "signed-out" });
      }

      const nav = document.getElementById("nav-actions");
      if (isAuthorizedAdmin(user)) {
        startAdminControlCenter();
      } else {
        stopAdminControlCenter();
      }
      if (!nav) return;
      // The top bar stays a brand on the left and one outlined pill on the
      // right; listing a shop lives in the Sell tab of the bottom navigation.
      const dashboardButton = (action) => `<button type="button" onclick="${action}" class="shrink-0 whitespace-nowrap rounded-full border border-slate-500/80 px-3 py-1.5 text-[11px] font-extrabold text-slate-100 transition hover:border-slate-400 hover:bg-white/10 sm:px-4 sm:py-2 sm:text-xs">My Dashboard</button>`;
      if (user) {
        nav.innerHTML = dashboardButton("goToDashboard()");
        if (window.renderAdminFollowUpPanel) window.renderAdminFollowUpPanel();
      } else {
        nav.innerHTML = dashboardButton("openAuth(false)");
      }
    });
  }).catch((err) => {
    logger.error("auth.persistence_failed", { message: err?.message || String(err) });
    // The app stays usable signed-out instead of hanging on a pending guard.
    session.forceResolve(null, "persistence-error");
    showToast("Sign-In Setup Error", authErrorMessage(err, "Could not prepare sign-in. Reload the page and try again."), "error");
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeFirebaseAuth, { once: true });
} else {
  initializeFirebaseAuth();
}

window.showView = (v) => {
  window.closeMarketplaceViews?.();
  // A claim link owns the screen until the visitor claims the shop or navigates
  // away, so a late directory or session repaint can never hide the invite.
  if (pendingClaimToken && v !== "claim" && v !== "auth" && v !== "dashboard") v = "claim";
  ["home", "auth", "dashboard", "feed", "post-product", "claim"].forEach(id => {
    const el = document.getElementById("view-" + id);
    if (el) el.classList.add("hidden");
  });
  const target = document.getElementById("view-" + v);
  if (target) target.classList.remove("hidden");
  document.body.classList.toggle("sf-focus-page", ["auth", "dashboard", "post-product", "claim"].includes(v));
  const directoryTab = document.getElementById("nav-tab-directory");
  const feedTab = document.getElementById("nav-tab-feed");
  if (directoryTab && feedTab) {
    const onFeed = v === "feed";
    directoryTab.setAttribute("aria-selected", onFeed ? "false" : "true");
    feedTab.setAttribute("aria-selected", onFeed ? "true" : "false");
  }
  if (v === "feed") {
    attachProductFeedHandlers();
    loadProductsFeed();
  }
  if (v === "dashboard" && currentUser) {
    loadUserDashboard();
    window.refreshVendorWallet?.();
    window.applyDashboardSection?.(dashboardSectionFromPath());
  }
  markBottomTab(v === "dashboard" ? "profile" : v === "feed" ? "messages" : v === "post-product" ? "sell" : "home");
  window.syncMarketplaceChrome?.();
};

window.openGuideManual = (tab = "about") => {
  window.switchGuideTab(tab);
  document.getElementById("guide-manual-modal")?.classList.remove("hidden");
};

window.closeGuideManual = () => {
  document.getElementById("guide-manual-modal")?.classList.add("hidden");
};

window.switchGuideTab = (tab) => {
  const active = ["about", "buyers", "sellers", "trust"].includes(tab) ? tab : "about";
  document.querySelectorAll("[data-guide-panel]").forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.guidePanel !== active);
  });
  document.querySelectorAll("[data-guide-tab]").forEach((button) => {
    const isActive = button.dataset.guideTab === active;
    button.className = `guide-tab shrink-0 rounded-lg px-3 py-2 text-xs font-extrabold ${
      isActive ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
    }`;
    button.setAttribute("aria-selected", isActive ? "true" : "false");
  });
};

window.startAddBusinessFlow = () => currentUser ? window.goToDashboard() : window.openAuth(true, "dashboard");

// Panels keep their own `hidden` state (a claim panel only appears while a shop
// is being claimed), so the section router toggles a separate class.
window.applyDashboardSection = (section = dashboardSectionFromPath()) => {
  const active = DASHBOARD_SECTIONS.includes(section) ? section : "overview";
  document.querySelectorAll("#view-dashboard [data-dash]").forEach(panel => {
    panel.classList.toggle("sf-dash-off", panel.dataset.dash !== active);
  });
  const overview = document.getElementById("dashboard-overview");
  if (overview) overview.classList.toggle("sf-dash-off", active !== "overview");
  document.querySelectorAll("[data-dash-nav]").forEach(link => {
    const isActive = link.dataset.dashNav === active;
    link.classList.toggle("bg-emerald-600", isActive);
    link.classList.toggle("text-white", isActive);
    link.classList.toggle("border-emerald-600", isActive);
    link.classList.toggle("text-slate-700", !isActive);
    if (isActive) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.title = DASHBOARD_SECTION_TITLES[active] || DASHBOARD_SECTION_TITLES.overview;
  if (active === "products") refreshInventoryGate().catch(() => {});
  return active;
};

window.goToDashboard = (section = "overview") => {
  // One navigation: the router pushes the URL (or re-renders it in place) and
  // the guard decides between the dashboard and the sign-in gate.
  sfRouter.navigate(dashboardPath(section), { reason: "dashboard" });
};

window.handleDashboardDeepLink = () => {
  const path = window.location.pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "/dashboard" || /^\/dashboard\/[a-z-]+$/.test(path)) window.goToDashboard(dashboardSectionFromPath(path));
};

window.goToMessages = () => {
  try {
    window.history.pushState({}, "", "/messages");
  } catch (error) {
    window.location.assign("/messages");
    return;
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
};

// Drops the /post-product path when the visitor walks back into the directory,
// the feed or a product deep link so the URL never lies about the screen.
function leavePostProductRoute() {
  if (!currentDirectoryRoute.postProduct) return;
  currentDirectoryRoute = { ...currentDirectoryRoute, postProduct: false };
  document.title = PLATFORM_TITLE;
  if (window.location.pathname !== "/post-product") return;
  try {
    window.history.replaceState(null, "", "/");
  } catch (error) {
    console.warn("Could not leave the post product route:", error);
  }
}

// The "+ Post Product" CTA opens the dedicated page. Signed-out visitors are
// sent through sign-in first and land back on the page; nothing fails silently.
window.goToPostProduct = () => {
  sfRouter.navigate("/post-product", { reason: "post-product" });
  window.scrollTo({ top: 0, behavior: "smooth" });
};

window.startPostProductFlow = () => {
  window.goToPostProduct();
  if (currentUser) return;
  showToast("Sign in to post", "Posting is free. Sign in and the post product page opens right after.", "info");
  window.openAuth(false, "post-product");
};

window.openProductsFeed = () => {
  leavePostProductRoute();
  window.switchMarketplaceView("feed");
};

window.toggleFooterExplore = () => {
  const panel = document.getElementById("footer-explore-panel");
  const toggle = document.getElementById("footer-explore-toggle");
  const chevron = document.getElementById("footer-explore-chevron");
  if (!panel || !toggle) return;
  const open = panel.classList.toggle("hidden") === false;
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (chevron) chevron.style.transform = open ? "rotate(180deg)" : "";
};

function footerFlagCountries() {
  const byCode = new Map(AFRICA_COUNTRIES.map(country => [country.iso2, country]));
  const priority = FOOTER_FLAG_PRIORITY.map(code => byCode.get(code)).filter(Boolean);
  return [...priority, ...AFRICA_COUNTRIES.filter(country => !FOOTER_FLAG_PRIORITY.includes(country.iso2))];
}

function flagGradient(iso2) {
  const code = String(iso2 || "").toUpperCase();
  if (FOOTER_FLAG_ART[code]) return `linear-gradient(${FOOTER_FLAG_ART[code]})`;
  const hue = stableHash(code) % 360;
  return `linear-gradient(135deg, hsl(${hue} 58% 42%), hsl(${(hue + 38) % 360} 60% 30%))`;
}

function renderFooterCountryFlags() {
  const row = document.getElementById("footer-country-flags");
  if (!row || row.dataset.rendered === "true") return;
  row.dataset.rendered = "true";
  row.innerHTML = footerFlagCountries().map(country => `
    <button type="button" class="sf-flag-badge" data-country-flag="${escapeHtml(country.name)}" onclick="filterDirectoryByCountry(this.dataset.countryFlag)" aria-pressed="false" aria-label="Show businesses in ${escapeHtml(country.name)}" title="${escapeHtml(country.name)}" style="--flag-bg: ${flagGradient(country.iso2)}">
      <span class="sf-flag-art" aria-hidden="true"></span>
      <span class="sf-flag-code">${escapeHtml(country.iso2)}</span>
    </button>`).join("");
  window.syncFooterCountryFlags?.();
}

window.syncFooterCountryFlags = () => {
  const row = document.getElementById("footer-country-flags");
  if (!row) return;
  const active = (currentDirectoryRoute.country || "").toLowerCase();
  row.querySelectorAll("[data-country-flag]").forEach(badge => {
    badge.setAttribute("aria-pressed", active && badge.dataset.countryFlag.toLowerCase() === active ? "true" : "false");
  });
};

window.filterDirectoryByCountry = (name) => {
  const country = String(name || "").trim();
  if (!country) return;
  window.showView?.("home");
  window.switchMarketplaceView?.("directory");
  const stateSelect = document.getElementById("filter-state");
  const hubSelect = document.getElementById("filter-hub");
  const countrySelect = document.getElementById("filter-country");
  if (stateSelect) stateSelect.value = "";
  if (hubSelect) hubSelect.value = "";
  if (countrySelect) countrySelect.value = country;
  window.handleDirectoryFilterChange?.();
  document.getElementById("directory-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

window.startClaimListingFromFooter = () => {
  window.showView?.("home");
  window.switchMarketplaceView?.("directory");
  const input = document.getElementById("search-input");
  input?.scrollIntoView({ behavior: "smooth", block: "center" });
  input?.focus();
  window.showToast?.("Claim your listing free", "Search your business name, open the card and tap Claim this listing.", "success");
};

function intentToReturn(intent) {
  const value = String(intent || "").trim();
  if (value === "post-product") return { kind: "post-product", path: "/post-product" };
  if (value === "dashboard") return { kind: "dashboard", path: dashboardPath(dashboardSectionFromPath()) };
  if (value === "home") return { kind: "home", path: "/" };
  if (value.startsWith("/")) return { kind: "stay", path: value };
  return sfRouter.intentFromCurrentScreen();
}

// Opens the sign-in card. `intent` names an explicit destination ("dashboard",
// "post-product"); without one the page under the form is remembered, so a
// finished sign-in returns the visitor to where they were.
window.openAuth = (signup = true, intent = null) => {
  isSignupMode = signup;
  session.rememberReturn(intent ? intentToReturn(intent) : sfRouter.intentFromCurrentScreen());
  const title = document.getElementById("auth-title");
  const submitBtn = document.getElementById("auth-submit-btn");
  const toggleText = document.getElementById("auth-toggle-text");
  const toggleBtn = document.getElementById("auth-toggle-btn");
  const resetButton = document.getElementById("forgot-password-btn");
  const resetFeedback = document.getElementById("password-reset-feedback");

  const subtitle = document.getElementById("auth-subtitle");
  if (title) title.textContent = signup ? "Create your Swift Find HQ account" : "Sign in to Swift Find HQ";
  if (subtitle) {
    subtitle.textContent = signup
      ? "Save your login so you can claim your shop, edit details and add products."
      : "Claim your shop, edit details and add products from one free account.";
  }
  if (submitBtn) submitBtn.textContent = signup ? "Create Free Account" : "Log In";
  if (toggleText) toggleText.textContent = signup ? "Already have an account?" : "Don't have an account?";
  if (toggleBtn) toggleBtn.textContent = signup ? "Log In" : "Sign Up";
  if (resetButton) resetButton.classList.toggle("hidden", signup);
  if (resetFeedback) resetFeedback.classList.add("hidden");

  document.title = signup ? "Create your free SwiftFind account" : "Log in | SwiftFind HQ";
  window.showView("auth");
};

window.sendPasswordReset = async () => {
  const emailInput = document.getElementById("auth-email");
  const feedback = document.getElementById("password-reset-feedback");
  const email = emailInput?.value.trim();
  if (!email || !emailInput.checkValidity()) {
    emailInput?.reportValidity();
    return;
  }
  if (!feedback) return;
  feedback.textContent = "Sending reset link...";
  feedback.className = "text-xs font-semibold rounded-lg px-3 py-2 text-center bg-blue-50 border border-blue-200 text-blue-700";
  try {
    await authPersistenceReady;
    await sendPasswordResetEmail(auth, email);
    feedback.textContent = "Reset link sent! Check your inbox or spam folder.";
    feedback.className = "text-xs font-semibold rounded-lg px-3 py-2 text-center bg-emerald-50 border border-emerald-200 text-emerald-800";
  } catch (err) {
    feedback.textContent = authErrorMessage(err, "Could not send a reset link. Check the email and try again.");
    feedback.className = "text-xs font-semibold rounded-lg px-3 py-2 text-center bg-red-50 border border-red-200 text-red-700";
  }
  feedback.classList.remove("hidden");
};


window.toggleAuthMode = () => window.openAuth(!isSignupMode);

window.handleEmailAuth = async (e) => {
  e.preventDefault();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;
  const signingUp = isSignupMode;
  const submitButton = document.getElementById("auth-submit-btn");
  const originalButtonText = submitButton?.textContent || "";
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = signingUp ? "Creating account..." : "Signing in...";
  }
  try {
    await authPersistenceReady;
    if (signingUp) {
      await createUserWithEmailAndPassword(auth, email, pass);
      showToast("Account Created!", "Welcome to SwiftFind HQ. Your free shop is being set up — add photos and your WhatsApp number to go live.");
      // A new account owns a shop from the first second: the product form and
      // the inventory panel unlock without asking for a second click.
      ensureDefaultShop({ auto: true })
        .then(() => Promise.all([renderPostProductPage(), refreshInventoryGate()]))
        .catch(() => {});
    } else {
      await signInWithEmailAndPassword(auth, email, pass);
      showToast("Welcome Back!", "You are logged into your business dashboard.");
    }
    // onAuthStateChanged owns the landing. If the provider has not answered yet
    // (a slow listener must never strand the visitor on the form), wait for the
    // session to resolve: the same single landing then runs, exactly once.
    if (!session.isResolved()) {
      session.waitUntilResolved().then(() => {
        if (session.isSignedIn()) sfRouter.landAfterSignIn();
      });
    }
  } catch (err) {
    showToast(
      signingUp ? "Could Not Create Account" : "Could Not Log In",
      authErrorMessage(err, signingUp
        ? "Could not create your account. Please try again."
        : "Could not log you in. Please try again."),
      "error"
    );
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalButtonText;
    }
  }
};

window.logoutUser = async () => {
  await authPersistenceReady;
  await signOut(auth);
  session.clearReturn();
  session.markSignedOut("logout");
  showToast("Logged Out", "You have been signed out safely.");
  sfRouter.navigate("/", { replace: true, reason: "logout" });
};

function setDashboardMetric(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(Number(value) || 0);
}

function applyBadgeFieldLocks(business) {
  const locked = Boolean(business) && isTopVerifiedActive(business) && !isAuthorizedAdmin(currentUser);
  [document.getElementById("biz-name"), document.getElementById("biz-cac")].forEach((input) => {
    if (!input) return;
    input.readOnly = locked;
    input.classList.toggle("bg-slate-100", locked);
    input.classList.toggle("cursor-not-allowed", locked);
    input.title = locked ? "Locked while your verified badge is active. Contact support to change it." : "";
  });
  document.getElementById("badge-lock-note")?.classList.toggle("hidden", !locked);
}

function renderOwnerVerificationLevel(listing) {
  const level = businessVerificationLevel({ ...listing, verified: isTopVerifiedActive(listing) });
  const eligible = isTierOneVerificationEligible(listing);
  const states = {
    standard: "Active",
    tier_1: level === "tier_1" ? "Active" : eligible ? "Requirements met" : "Locked",
    tier_2: level === "tier_2" ? "Active" : "Not inspected"
  };
  ["standard", "tier_1", "tier_2"].forEach((key) => {
    const element = document.getElementById(`owner-tier-${key.replace("_", "-")}-status`);
    if (!element) return;
    element.textContent = states[key];
    const active = key === level;
    element.className = `ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${
      active ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"
    }`;
  });
  const reason = document.getElementById("owner-verification-reason");
  if (reason) {
    const missing = missingVerificationRequirements(listing).map(item => item.label);
    reason.textContent = level === "tier_2"
      ? "Your shop passed the in-person SwiftFind inspection."
      : level === "tier_1"
        ? (verificationTypeOf(listing) === VERIFICATION_TYPES.CAC
          ? "Your CAC number and live shop proof are on file — CAC Verified."
          : "Your shop photo, address and social handle are on file — Shop Verified.")
        : missing.length
          ? `${verificationTypeOptionLabel(verificationTypeOf(listing))} needs: ${missing.join(" and ")}.`
          : "Your proof is complete — activate the badge to go live.";
  }
}

// The plan strip in the dashboard: what the shop is on, how many broadcast
// leads are left this month, and the one upgrade that removes the cap.
function renderOwnerPlanCard(listing) {
  const tier = businessPlanTier(listing);
  const credits = businessLeadCredits(listing);
  const badge = document.getElementById("owner-plan-badge");
  if (badge) {
    badge.textContent = planLabelFor(tier);
    badge.className = `rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
      tier === PLAN_TIERS.FREE ? "bg-slate-900 text-white" : "bg-amber-500 text-slate-900"
    }`;
  }
  const summary = document.getElementById("owner-plan-summary");
  if (summary) {
    summary.textContent = tier === PLAN_TIERS.FREE
      ? `Free plan · ${credits ?? FREE_MONTHLY_LEAD_CREDITS} of ${FREE_MONTHLY_LEAD_CREDITS} urgent broadcast leads left this month.`
      : `${planLabelFor(tier)} · unlimited urgent buyer broadcasts${credits === null ? "" : ` (${credits} credits)`}.`;
  }
  const renewal = document.getElementById("owner-plan-renewal");
  if (renewal) {
    const label = planRenewalLabel(listing);
    renewal.textContent = tier === PLAN_TIERS.FREE
      ? "Your listing, claiming and Tier 1 verification stay free."
      : label ? `Plan ${label}. Renewing keeps your priority placement.` : "";
  }
  const missed = document.getElementById("owner-plan-missed");
  const missedCount = Number(listing?.missedLeadsCount ?? listing?.missed_leads_count ?? 0);
  if (missed) {
    missed.classList.toggle("hidden", !missedCount);
    if (missedCount) {
      missed.textContent = `${missedCount} buyer${missedCount === 1 ? "" : "s"} asked in your city while your broadcast credits were empty. Upgrade or top up to receive them next time.`;
    }
  }
  const price = document.getElementById("owner-plan-price");
  if (price) price.textContent = `₦${PLAN_PRICING.top_verified.monthly.toLocaleString("en-NG")}/month`;
  const upgrade = document.getElementById("owner-plan-upgrade");
  if (upgrade) {
    const paid = tier !== PLAN_TIERS.FREE;
    upgrade.textContent = paid ? "Renew ★ Top Verified" : "Upgrade to ★ Top Verified";
    upgrade.classList.toggle("hidden", paid && !planRenewalLabel(listing));
  }
}

window.startPlanUpgrade = async () => {
  const price = `₦${PLAN_PRICING.top_verified.monthly.toLocaleString("en-NG")}/month`;
  // The hosted page takes the money; only the webhook can grant the plan. Never
  // send a vendor to pay before the server can act on the payment.
  const ready = await window.paymentProviderReady?.();
  if (!ready) {
    showToast("★ Top Verified", "Plan upgrades are being switched on. Nothing was charged — please try again shortly.");
    return;
  }
  showToast("★ Top Verified", `Opening Paystack — ${price}. Your free listing and Tier 1 badge never change.`);
  const opened = window.open(PAYSTACK_SUBSCRIPTION_LINK, "_blank", "noopener,noreferrer");
  if (!opened) window.location.assign(PAYSTACK_SUBSCRIPTION_LINK);
};

// The dashboard overview is a shop card, two balances and four doors. The
// balances come from the escrow wallet; this fills the shop identity.
function renderDashboardOverview(listing) {
  const nameEl = document.getElementById("dashboard-shop-name");
  const statusEl = document.getElementById("dashboard-shop-status");
  const linkEl = document.getElementById("dashboard-shop-link");
  if (!nameEl || !statusEl) return;
  if (!listing) {
    nameEl.textContent = "No shop claimed yet";
    statusEl.textContent = "Claim a listing or create your shop — free, with no card and no payment.";
    if (linkEl) {
      linkEl.textContent = "Claim or create a shop";
      linkEl.setAttribute("href", "/dashboard/edit-shop");
    }
    return;
  }
  nameEl.textContent = listing.name || "Your shop";
  const badge = isVerifiedBusiness(listing) || businessTrustState(listing) === TRUST_STATES.ACTIVE_VERIFIED;
  const place = businessCityLabel(listing) || listing.hub || listing.city || "Nigeria";
  statusEl.textContent = `${badge ? "Verified" : "Unverified"} · ${listing.category || "Business"} · ${place}`;
  if (linkEl) {
    const slug = String(listing.slug || listing.id || "").trim();
    linkEl.textContent = "View my live shop";
    linkEl.setAttribute("href", slug ? `/business/${encodeURIComponent(slug)}` : "/business");
  }
  const shopId = String(listing.id || dashboardListingId || "").trim();
  if (shopId && shopId !== businessImpactLastShopId) {
    businessImpactLastShopId = shopId;
    void loadBusinessImpact(shopId);
  }
}

async function loadUserDashboard() {
  document.getElementById("dashboard-user-email").textContent = "Logged in as: " + currentUser.email;
  const ownerRef = await resolveOwnerBusinessRef();
  const snap = await getDoc(ownerRef);
  if (ownerListingUnsubscribe) ownerListingUnsubscribe();
  ownerListingUnsubscribe = onSnapshot(ownerRef, (listingSnap) => {
    if (!listingSnap.exists()) return;
    const listing = listingSnap.data();
    ownerBusinessClaimed = isBusinessClaimed(listing);
    const referralCountEl = document.getElementById("owner-referral-count");
    const referralPanel = document.getElementById("referral-reward-panel");
    const claimButton = document.getElementById("claim-referral-reward");
    const referrals = Number(listing.verifiedReferrals ?? listing.referralCount ?? 0);
    const claimableReferrals = Number(listing.claimableReferrals ?? Math.max(0, referrals - Number(listing.referralRewardsClaimed || 0) * 15));
    const canClaimReward = claimableReferrals >= 15;
    setDashboardMetric("owner-profile-views-count", listing.profile_views ?? listing.profileViews);
    setDashboardMetric("owner-inquiries-count", listing.buyer_inquiries ?? listing.buyerInquiries ?? listing.inquiriesCount);
    setDashboardMetric("owner-whatsapp-clicks-count", listing.whatsapp_clicks ?? listing.whatsappClicks);
    setDashboardMetric("owner-call-clicks-count", listing.call_clicks ?? listing.callClicks);
    renderOwnerVerificationLevel(listing);
    renderOwnerPlanCard(listing);
    renderDashboardOverview(listing);
    const ledgerPanel = document.getElementById("owner-trust-ledger");
    if (ledgerPanel) ledgerPanel.innerHTML = renderTrustLedger(listing);
    if (referralCountEl) referralCountEl.textContent = String(referrals);
    const claimableEl = document.getElementById("owner-referral-claimable");
    if (claimableEl) claimableEl.textContent = String(claimableReferrals);
    referralPanel?.classList.remove("hidden");
    claimButton?.classList.toggle("hidden", !canClaimReward);
    const status = document.getElementById("verification-status-label");
    if (status) status.textContent = ownerBadgeStatusLabel(listing);
    applyBadgeFieldLocks(listing);
  }, (err) => console.warn("Could not refresh owner dashboard metrics:", err));
  const claimRequestRaw = localStorage.getItem("swiftfind_claim_request");
  let claimRequest = null;
  if (claimRequestRaw) {
    try {
      claimRequest = JSON.parse(claimRequestRaw);
    } catch (err) {
      console.warn("Could not read the pending business claim:", err);
      localStorage.removeItem("swiftfind_claim_request");
    }
  }
  dashboardListingId = snap.exists() ? currentUser.uid : "";
  const initialListing = snap.exists() ? snap.data() : null;
  ownerBusinessClaimed = isBusinessClaimed(initialListing);
  renderDashboardOverview(initialListing);
  refreshInventoryGate({ shop: initialListing }).catch(() => {});
  setDashboardMetric("owner-profile-views-count", initialListing?.profile_views ?? initialListing?.profileViews);
  setDashboardMetric("owner-inquiries-count", initialListing?.buyer_inquiries ?? initialListing?.buyerInquiries ?? initialListing?.inquiriesCount);
  setDashboardMetric("owner-whatsapp-clicks-count", initialListing?.whatsapp_clicks ?? initialListing?.whatsappClicks);
  setDashboardMetric("owner-call-clicks-count", initialListing?.call_clicks ?? initialListing?.callClicks);
  if (initialListing) {
    renderOwnerVerificationLevel(initialListing);
    renderOwnerPlanCard(initialListing);
  }
  const verificationLinkButton = document.getElementById("copy-verification-link");
  if (verificationLinkButton) verificationLinkButton.classList.toggle("hidden", !dashboardListingId);

  if (snap.exists()) {
    const b = snap.data();
    const referralCountEl = document.getElementById("owner-referral-count");
    const referralPanel = document.getElementById("referral-reward-panel");
    const claimButton = document.getElementById("claim-referral-reward");
    const referrals = Number(b.verifiedReferrals ?? b.referralCount ?? 0);
    const claimableReferrals = Number(b.claimableReferrals ?? Math.max(0, referrals - Number(b.referralRewardsClaimed || 0) * 15));
    if (referralCountEl) referralCountEl.textContent = String(referrals);
    const claimableEl = document.getElementById("owner-referral-claimable");
    if (claimableEl) claimableEl.textContent = String(claimableReferrals);
    referralPanel?.classList.remove("hidden");
    claimButton?.classList.toggle("hidden", claimableReferrals < 15);
    document.getElementById("biz-name").value = claimRequest?.name || b.name || "";
    document.getElementById("biz-category").value = claimRequest?.category || b.category || "";
    document.getElementById("biz-hub").value = claimRequest?.hub || b.hub || "Nnewi";
    document.getElementById("biz-address").value = b.address || "";
    document.getElementById("biz-whatsapp").value = b.whatsapp || "";
    document.getElementById("biz-phone").value = b.phone || "";
    document.getElementById("biz-hours").value = b.hours || "";
    document.getElementById("biz-desc").value = b.description || "";
    document.getElementById("biz-cac").value = b.cac || "";
    const storedVerificationType = verificationTypeOf(b);
    document.querySelectorAll('input[name="verification-type"]').forEach((input) => {
      input.checked = input.value === storedVerificationType;
    });
    applyVerificationTypeUi();
    document.getElementById("biz-shop-video-url").value = b.shopVideoUrl || "";
    [["biz-website-url", "websiteUrl"], ["biz-instagram-url", "instagramUrl"], ["biz-facebook-url", "facebookUrl"]]
      .forEach(([elementId, field]) => {
        const input = document.getElementById(elementId);
        if (input) input.value = b[field] || "";
      });
    uploadedLogoBase64 = businessLogoSrc(b);
    const logoUrlInput = document.getElementById("biz-logo-url");
    if (logoUrlInput) logoUrlInput.value = /^https:\/\//i.test(uploadedLogoBase64) ? uploadedLogoBase64 : "";
    refreshBrandEmblemPreview();
    if (b.photo) {
      uploadedPhotoBase64 = b.photo;
      const img = document.getElementById("photo-preview");
      img.src = b.photo;
      img.classList.remove("hidden");
    }
    document.getElementById("verification-status-label").textContent = ownerBadgeStatusLabel(b);
    applyBadgeFieldLocks(b);
  } else if (claimRequest) {
    document.getElementById("biz-name").value = claimRequest.name || "";
    document.getElementById("biz-category").value = claimRequest.category || "";
    document.getElementById("biz-hub").value = claimRequest.hub || "Nnewi";
    document.getElementById("referral-reward-panel")?.classList.add("hidden");
    showToast("Claim Your Business", "Complete the profile details to publish your claimed shop.");
  } else {
    document.getElementById("referral-reward-panel")?.classList.add("hidden");
  }
  setupClaimVerification(claimRequest);
  latestOwnerListing = initialListing ? { id: currentUser.uid, ...initialListing } : null;
  attachClaimPreviewListeners();
  if (initialListing) updateClaimTrustPreview({ reveal: true });
  loadKycState();
}

window.copyVerificationLink = async () => {
  if (!dashboardListingId) {
    showToast("Publish Your Listing First", "Your verification link will be available after your shop is published.", "error");
    return;
  }
  const verificationUrl = new URL(window.location.href);
  verificationUrl.search = "";
  verificationUrl.hash = "";
  verificationUrl.searchParams.set("shop", dashboardListingId);
  try {
    await navigator.clipboard.writeText(verificationUrl.toString());
    showToast("Verification Link Copied", "Share this link to help buyers verify your SwiftFind listing.");
  } catch (err) {
    showToast("Could Not Copy Link", err.message, "error");
  }
};

function roundedRectPath(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function wrapCanvasLines(context, text, maxWidth, maxLines = 3) {
  const lines = [];
  let line = "";
  String(text || "").split(/\s+/).filter(Boolean).forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  });
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1]}…`;
  }
  return lines;
}

function drawQrToCanvas(context, text, x, y, size) {
  if (typeof window.qrcode !== "function") {
    throw new Error("The QR generator did not load. Check your connection and try again.");
  }
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const quietZone = 4;
  const cell = Math.max(1, Math.floor(size / (count + quietZone * 2)));
  const qrSize = cell * count;
  const offsetX = x + Math.floor((size - qrSize) / 2);
  const offsetY = y + Math.floor((size - qrSize) / 2);
  context.fillStyle = "#ffffff";
  context.fillRect(x, y, size, size);
  context.fillStyle = "#0B132B";
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!qr.isDark(row, column)) continue;
      context.fillRect(offsetX + column * cell, offsetY + row * cell, cell, cell);
    }
  }
}

function instagramHandleLabel(url) {
  const clean = String(url || "").trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean.startsWith("http") ? clean : `https://${clean}`);
    const handle = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
    return handle ? `@${handle}` : "";
  } catch (error) {
    return clean.startsWith("@") ? clean : "";
  }
}

function trustCardHandleLine(business) {
  const parts = [];
  const whatsapp = String(business?.whatsapp || business?.phone || "").replace(/\D/g, "");
  if (whatsapp) parts.push(`WhatsApp +${whatsapp}`);
  const instagram = instagramHandleLabel(business?.instagramUrl || "");
  if (instagram) parts.push(`Instagram ${instagram}`);
  return parts.join("  ·  ");
}

function drawPendingVerificationStamp(context, centerY) {
  context.save();
  context.translate(540, centerY);
  context.rotate(-0.06);
  context.fillStyle = "rgba(9, 14, 26, 0.9)";
  roundedRectPath(context, -460, -40, 920, 80, 14);
  context.fill();
  context.strokeStyle = "#fbbf24";
  context.lineWidth = 5;
  context.setLineDash([18, 10]);
  roundedRectPath(context, -460, -40, 920, 80, 14);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = "#fbbf24";
  context.textAlign = "center";
  context.font = "900 42px Arial";
  context.fillText("PENDING VERIFICATION\u26A0\uFE0F", 0, 14, 840);
  context.restore();
}

function paintTrustCard(business, profileUrl, options = {}) {
  const pending = options.pending === true;
  const ledger = businessTrustLedger(business);
  const meta = trustStateMeta(ledger.state);
  const name = String(business?.name || "Verified Business");
  const active = isTopVerifiedActive(business);
  const level = businessVerificationLevel({ ...business, verified: active || business?.verified === true });
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not create the trust card.");

  const background = context.createLinearGradient(0, 0, 1080, 1920);
  background.addColorStop(0, "#070d1c");
  background.addColorStop(0.55, "#0b132b");
  background.addColorStop(1, "#0f3d2e");
  context.fillStyle = background;
  context.fillRect(0, 0, 1080, 1920);
  context.strokeStyle = ledger.state === TRUST_STATES.SUSPENDED ? "#f87171" : "#f4b400";
  context.lineWidth = 22;
  roundedRectPath(context, 34, 34, 1012, 1852, 34);
  context.stroke();

  context.textAlign = "center";
  context.fillStyle = "#fbbf24";
  context.font = "800 36px Arial";
  context.fillText("SWIFTFIND HQ · TRUST CARD", 540, 128);
  context.fillStyle = "#94a3b8";
  context.font = "600 22px Arial";
  context.fillText("VERIFIED BUSINESS DIRECTORY", 540, 170);
  context.strokeStyle = "rgba(251, 191, 36, 0.45)";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(260, 206);
  context.lineTo(820, 206);
  context.stroke();

  context.fillStyle = "#ffffff";
  context.font = "800 76px Arial";
  const nameLines = wrapCanvasLines(context, name, 860, 3);
  nameLines.forEach((line, index) => context.fillText(line, 540, 300 + index * 88, 860));

  context.fillStyle = "#e2e8f0";
  context.font = "500 34px Arial";
  const location = `${business?.hub || business?.city || "Worldwide"} · ${business?.category || "Local Business"}`;
  const locationLines = wrapCanvasLines(context, location, 900, 2);
  locationLines.forEach((line, index) => context.fillText(line, 540, 540 + index * 42, 900));

  const handleLine = trustCardHandleLine(business);
  const handleLines = handleLine ? wrapCanvasLines(context, handleLine, 900, 2) : [];
  context.fillStyle = "#94a3b8";
  context.font = "600 27px Arial";
  handleLines.forEach((line, index) => context.fillText(line, 540, 630 + index * 34, 900));

  const pillY = 706;
  if (active && !pending) {
    const gold = context.createLinearGradient(160, pillY, 920, pillY + 118);
    gold.addColorStop(0, "#fbbf24");
    gold.addColorStop(1, "#d97706");
    context.fillStyle = gold;
    roundedRectPath(context, 150, pillY, 780, 118, 59);
    context.fill();
    context.fillStyle = "#0B132B";
    context.font = "900 44px Arial";
    context.fillText("★ GOLD TOP VERIFIED", 540, pillY + 58, 720);
    context.font = "900 27px Arial";
    context.fillText(verificationTypeBadgeLabel(business).toUpperCase(), 540, pillY + 96, 700);
  } else {
    context.fillStyle = "#111c33";
    roundedRectPath(context, 150, pillY, 780, 118, 59);
    context.fill();
    context.strokeStyle = pending || ledger.state === TRUST_STATES.SUSPENDED ? "#fbbf24" : "#f4b400";
    if (ledger.state === TRUST_STATES.SUSPENDED) context.strokeStyle = "#f87171";
    context.lineWidth = 4;
    roundedRectPath(context, 150, pillY, 780, 118, 59);
    context.stroke();
    context.fillStyle = pending ? "#fbbf24" : (ledger.state === TRUST_STATES.SUSPENDED ? "#fca5a5" : "#fbbf24");
    const tierText = pending ? "PENDING VERIFICATION \u26A0\uFE0F" : meta.label.toUpperCase();
    context.font = tierText.length > 24 ? "800 30px Arial" : "800 42px Arial";
    context.fillText(tierText, 540, pillY + 74, 700);
  }

  if (pending) drawPendingVerificationStamp(context, TRUST_CARD_PENDING_STAMP_CENTER_Y);

  const sinceLabel = ledgerMonthLabel(ledger.verifiedSinceMs);
  const ledgerRows = [
    `Status: ${pending ? "Pending Verification ⚠️" : meta.label}`,
    `Verified since: ${sinceLabel || "not verified yet"}`,
    ledger.badgeActive ? `Badge expiry: ${ledger.badgeDaysLeft} day(s) left` : "Badge expiry: no active badge",
    `Verification: ${verificationLevelLabel(level)} · ${verificationTypeBadgeLabel(business)}`
  ];
  const ledgerStart = pending ? TRUST_CARD_PENDING_LEDGER_START_Y : TRUST_CARD_LEDGER_START_Y;
  context.textAlign = "left";
  context.fillStyle = "#cbd5e1";
  context.font = "600 27px Arial";
  ledgerRows.forEach((row, index) => context.fillText(row, 170, ledgerStart + index * TRUST_CARD_LEDGER_ROW_HEIGHT, 740));

  const qrBoxY = pending ? 1180 : 1110;
  context.textAlign = "center";
  context.fillStyle = "#ffffff";
  roundedRectPath(context, 260, qrBoxY, 560, 560, 44);
  context.fill();
  try {
    drawQrToCanvas(context, profileUrl, 300, qrBoxY + 30, 480);
  } catch (error) {
    // A blocked QR library must not cost the vendor their whole card.
    console.warn("QR code unavailable for this trust card:", error);
    context.fillStyle = "#0B132B";
    context.textAlign = "center";
    context.font = "800 30px Arial";
    context.fillText("Type the link below", 540, qrBoxY + 260, 460);
    context.font = "600 24px Arial";
    context.fillText("to verify this shop", 540, qrBoxY + 300, 460);
    context.textAlign = "center";
  }

  context.fillStyle = "#ffffff";
  context.font = "800 36px Arial";
  context.fillText("Scan to verify this business", 540, qrBoxY + 620, 860);
  context.fillStyle = "#cbd5e1";
  context.font = "500 22px Arial";
  context.fillText(profileUrl, 540, qrBoxY + 658, 930);
  context.fillStyle = "#fbbf24";
  context.font = "800 24px Arial";
  context.fillText("Verified free by admin review", 540, qrBoxY + 700, 900);

  return canvas;
}

function downloadTrustCard(canvas, business) {
  const download = document.createElement("a");
  download.download = `${directorySlug(business?.name) || "business"}-swiftfind-trust-card.png`;
  download.href = canvas.toDataURL("image/png");
  download.click();
}

window.downloadVerifiedStatusCard = async () => {
  if (!currentUser || !dashboardListingId) {
    showToast("Publish Your Listing First", "The trust card is available after your business profile is live.", "error");
    return;
  }
  try {
    const snapshot = await getDoc(await resolveOwnerBusinessRef());
    if (!snapshot.exists()) throw new Error("Your published business profile could not be found.");
    const business = { id: snapshot.id, ...snapshot.data() };
    downloadTrustCard(paintTrustCard(business, businessVerificationUrl(business, snapshot.id)), business);
    showToast("Trust Card Downloaded", "Share it on WhatsApp status, invoices or product captions.");
  } catch (error) {
    showToast("Could Not Create Trust Card", error.message, "error");
  }
};

// The downloadable banner is the same design as the on-page one, painted at
// 1200x630 so it drops straight into a WhatsApp status or a product caption.
const SHOP_BANNER_WIDTH = 1200;
const SHOP_BANNER_HEIGHT = 630;

function paintShopBanner(business) {
  const canvas = document.createElement("canvas");
  canvas.width = SHOP_BANNER_WIDTH;
  canvas.height = SHOP_BANNER_HEIGHT;
  const ctx = canvas.getContext("2d");
  const palette = bannerPalette(business);
  const gradient = ctx.createLinearGradient(0, 0, SHOP_BANNER_WIDTH, SHOP_BANNER_HEIGHT);
  gradient.addColorStop(0, palette.from);
  gradient.addColorStop(1, palette.to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SHOP_BANNER_WIDTH, SHOP_BANNER_HEIGHT);

  // Watermark icons, right aligned and faded, matching the categories on the page.
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const icons = palette.icons;
  icons.forEach((icon, index) => {
    const size = 190 - index * 34;
    ctx.globalAlpha = 0.32 - index * 0.07;
    const x = SHOP_BANNER_WIDTH - 150 - index * 150;
    const y = SHOP_BANNER_HEIGHT - 150 - index * 20;
    drawBannerIcon(ctx, icon, x - size / 2, y - size / 2, size);
  });
  ctx.restore();

  const name = bannerHeadline(business);
  let fontSize = 74;
  ctx.textBaseline = "alphabetic";
  do {
    ctx.font = `900 ${fontSize}px Inter, system-ui, sans-serif`;
    fontSize -= 4;
  } while (ctx.measureText(name).width > SHOP_BANNER_WIDTH - 140 && fontSize > 34);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(name, 70, SHOP_BANNER_HEIGHT - 190);

  ctx.font = "700 30px Inter, system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText(bannerSubtitle(business), 70, SHOP_BANNER_HEIGHT - 130);

  ctx.font = "800 22px Inter, system-ui, sans-serif";
  const pillText = "🛡️ PROTECTED BY SWIFT FIND ESCROW";
  const pillWidth = ctx.measureText(pillText).width + 44;
  ctx.fillStyle = "rgba(255,255,255,0.18)";
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 2;
  const pillTop = SHOP_BANNER_HEIGHT - 96;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(70, pillTop, pillWidth, 46, 23);
  else ctx.rect(70, pillTop, pillWidth, 46);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(pillText, 92, pillTop + 31);
  return canvas;
}

// One tiny path renderer keeps the canvas watermark identical to the markup.
function drawBannerIcon(ctx, icon, x, y, size) {
  const scale = size / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  if (icon === "phone") {
    ctx.roundRect ? ctx.roundRect(7, 2, 10, 20, 2) : ctx.rect(7, 2, 10, 20);
  } else if (icon === "chip") {
    ctx.rect(7, 7, 10, 10);
    [[4, 9, 7, 9], [4, 15, 7, 15], [17, 9, 20, 9], [17, 15, 20, 15], [9, 4, 9, 7], [15, 4, 15, 7], [9, 17, 9, 20], [15, 17, 15, 20]].forEach(([x1, y1, x2, y2]) => {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    });
  } else if (icon === "gear") {
    ctx.arc(12, 12, 3.4, 0, Math.PI * 2);
    ctx.moveTo(12, 2.5);
    ctx.lineTo(12, 7);
    ctx.moveTo(12, 17);
    ctx.lineTo(12, 21.5);
    ctx.moveTo(2.5, 12);
    ctx.lineTo(7, 12);
    ctx.moveTo(17, 12);
    ctx.lineTo(21.5, 12);
  } else if (icon === "car") {
    ctx.moveTo(3, 13);
    ctx.lineTo(5, 8);
    ctx.lineTo(19, 8);
    ctx.lineTo(21, 13);
    ctx.lineTo(21, 17);
    ctx.lineTo(18, 17);
    ctx.moveTo(6, 17);
    ctx.lineTo(3, 17);
    ctx.lineTo(3, 13);
    ctx.moveTo(9.1, 17);
    ctx.arc(7.5, 17, 1.6, 0, Math.PI * 2);
    ctx.moveTo(18.1, 17);
    ctx.arc(16.5, 17, 1.6, 0, Math.PI * 2);
  } else if (icon === "wrench") {
    ctx.moveTo(14.5, 6.5);
    ctx.arc(17, 9, 3.5, 0, Math.PI * 2);
    ctx.moveTo(14.5, 11.4);
    ctx.lineTo(5.6, 20.3);
    ctx.lineTo(2.8, 17.5);
    ctx.lineTo(11.7, 8.6);
  } else if (icon === "store") {
    ctx.rect(4, 9, 16, 11);
    ctx.moveTo(3, 9);
    ctx.lineTo(5, 5);
    ctx.lineTo(19, 5);
    ctx.lineTo(21, 9);
  } else if (icon === "utensils") {
    ctx.moveTo(7, 3);
    ctx.lineTo(7, 21);
    ctx.moveTo(5, 3);
    ctx.lineTo(5, 8);
    ctx.arc(7, 8, 2, Math.PI, 0, true);
    ctx.moveTo(16, 3);
    ctx.quadraticCurveTo(19, 6, 19, 9);
    ctx.quadraticCurveTo(19, 12, 16, 12);
    ctx.lineTo(16, 21);
  } else if (icon === "basket") {
    ctx.moveTo(4, 10);
    ctx.lineTo(20, 10);
    ctx.lineTo(18, 20);
    ctx.lineTo(6, 20);
    ctx.closePath();
    ctx.moveTo(8, 10);
    ctx.lineTo(12, 4);
    ctx.lineTo(16, 10);
  } else if (icon === "bag") {
    ctx.moveTo(6, 8);
    ctx.lineTo(18, 8);
    ctx.lineTo(19, 20);
    ctx.lineTo(5, 20);
    ctx.closePath();
    ctx.moveTo(9, 8);
    ctx.lineTo(9, 6);
    ctx.arc(12, 6, 3, Math.PI, 0, true);
    ctx.lineTo(15, 8);
  } else if (icon === "tag") {
    ctx.moveTo(4, 12);
    ctx.lineTo(12, 4);
    ctx.lineTo(20, 12);
    ctx.lineTo(12, 20);
    ctx.closePath();
    ctx.moveTo(13.5, 12);
    ctx.arc(12, 12, 1.5, 0, Math.PI * 2);
  } else if (icon === "shield") {
    ctx.moveTo(12, 3);
    ctx.lineTo(19, 6);
    ctx.lineTo(19, 12);
    ctx.quadraticCurveTo(19, 18, 12, 21);
    ctx.quadraticCurveTo(5, 18, 5, 12);
    ctx.lineTo(5, 6);
    ctx.closePath();
  } else {
    ctx.moveTo(12, 22);
    ctx.quadraticCurveTo(19, 15.7, 19, 11);
    ctx.arc(12, 11, 7, 0, Math.PI * 2);
    ctx.moveTo(14.5, 11);
    ctx.arc(12, 11, 2.5, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

window.downloadShopBanner = async () => {
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  try {
    const snapshot = await getDoc(await resolveOwnerBusinessRef());
    if (!snapshot.exists()) throw new Error("Save your business profile first, then download the banner.");
    const business = { id: snapshot.id, ...snapshot.data() };
    const canvas = paintShopBanner(business);
    const download = document.createElement("a");
    download.download = `${directorySlug(business.name) || "shop"}-swiftfind-banner.png`;
    download.href = canvas.toDataURL("image/png");
    download.click();
    showToast("Shop Banner Downloaded", "1200×630 PNG — ready for WhatsApp status, flyers or product captions.");
  } catch (error) {
    showToast("Could Not Create Banner", error.message, "error");
  }
};

window.downloadBusinessTrustCard = async (businessId) => {
  try {
    let business = findDirectoryBusiness(businessId);
    if (!business && businessId) {
      const snapshot = await getDoc(doc(db, "businesses", String(businessId)));
      if (snapshot.exists()) business = { id: snapshot.id, ...snapshot.data() };
    }
    if (!business) throw new Error("This shop is still loading. Refresh and try again.");
    downloadTrustCard(paintTrustCard(business, businessVerificationUrl(business, business.id)), business);
    showToast("Trust Card Downloaded", "This trust card carries the live verification link.");
  } catch (error) {
    showToast("Could Not Create Trust Card", error.message, "error");
  }
};

window.copyBusinessWhatsAppPitch = async (businessId) => {
  try {
    const business = findDirectoryBusiness(businessId);
    if (!business) throw new Error("This shop is still loading. Refresh and try again.");
    await copyTextToClipboard(
      buildWhatsAppTrustPitch(business, businessVerificationUrl(business, business.id)),
      "WhatsApp Bio Copied",
      "Share the vendor's verified Trust Card link on WhatsApp."
    );
  } catch (error) {
    showToast("Could Not Build Bio", error.message, "error");
  }
};

window.incrementBusinessInquiry = async (businessId) => {
  if (!businessId) return;
  const storageKey = `swiftfind_inquiry_${businessId}`;
  if (countedInquiryBusinesses.has(businessId)) return;
  let sessionKey = inquirySessionKeys.get(businessId) || "";
  try {
    if (sessionStorage.getItem(`${storageKey}_counted`)) {
      countedInquiryBusinesses.add(businessId);
      return;
    }
    sessionKey ||= sessionStorage.getItem(`${storageKey}_key`) || "";
    if (!sessionKey) {
      sessionKey = crypto.randomUUID();
      sessionStorage.setItem(`${storageKey}_key`, sessionKey);
    }
  } catch (err) {
    console.warn("Could not access the inquiry session marker:", err);
    sessionKey ||= crypto.randomUUID();
  }
  inquirySessionKeys.set(businessId, sessionKey);
  countedInquiryBusinesses.add(businessId);
  try {
    sessionStorage.setItem(`${storageKey}_counted`, "counted");
  } catch (err) {
    console.warn("Could not save the inquiry session marker:", err);
  }
  await setDoc(doc(db, "buyer_inquiry_events", safeRecordId(`inquiry_${businessId}_${sessionKey}`)), {
    businessId,
    type: "contact",
    createdAt: serverTimestamp()
  }).catch(error => console.warn("Could not record buyer inquiry:", error.message));
};

const LOGO_MAX_FILE_BYTES = 2 * 1024 * 1024;
const LOGO_SIZE_PX = 256;

function setLogoNote(message) {
  const note = document.getElementById("biz-logo-note");
  if (note) note.textContent = message;
}

window.refreshBrandEmblemPreview = () => {
  const host = document.getElementById("biz-logo-preview");
  if (!host) return;
  const name = document.getElementById("biz-name")?.value.trim() || "";
  const category = document.getElementById("biz-category")?.value || "";
  host.innerHTML = renderBusinessEmblem(
    { name: name || "Your Business", category, logo: uploadedLogoBase64 },
    { size: "lg" }
  );
};

// Logos render at 44px on a card and 64px on the profile, so a square 256px
// crop keeps them sharp without bloating the row.
window.handleLogoUpload = (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
    event.target.value = "";
    setLogoNote("Use a PNG, JPG or WebP image.");
    return;
  }
  if (file.size > LOGO_MAX_FILE_BYTES) {
    event.target.value = "";
    setLogoNote("That file is over 2 MB. Please pick a smaller image.");
    return;
  }
  const reader = new FileReader();
  reader.onload = (loadEvent) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = LOGO_SIZE_PX;
      const context = canvas.getContext("2d");
      const scale = Math.max(LOGO_SIZE_PX / image.width, LOGO_SIZE_PX / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.drawImage(image, (LOGO_SIZE_PX - width) / 2, (LOGO_SIZE_PX - height) / 2, width, height);
      uploadedLogoBase64 = canvas.toDataURL("image/webp", 0.85);
      const urlInput = document.getElementById("biz-logo-url");
      if (urlInput) urlInput.value = "";
      setLogoNote("Logo ready. Save your profile to publish it on your card.");
      refreshBrandEmblemPreview();
    };
    image.onerror = () => setLogoNote("That image could not be read. Try a different file.");
    image.src = loadEvent.target.result;
  };
  reader.readAsDataURL(file);
};

window.handleLogoUrlChange = (input) => {
  const value = String(input?.value || "").trim();
  if (!value) return;
  const safe = businessLogoSrc({ logo: value });
  if (!safe) {
    input.value = "";
    setLogoNote("Use an https:// image link or upload a file.");
    return;
  }
  uploadedLogoBase64 = safe;
  const fileInput = document.getElementById("biz-logo");
  if (fileInput) fileInput.value = "";
  setLogoNote("Logo link saved. Save your profile to publish it on your card.");
  refreshBrandEmblemPreview();
};

window.clearBusinessLogo = () => {
  uploadedLogoBase64 = "";
  const fileInput = document.getElementById("biz-logo");
  const urlInput = document.getElementById("biz-logo-url");
  if (fileInput) fileInput.value = "";
  if (urlInput) urlInput.value = "";
  setLogoNote("Removed. Your card will show your generated brand emblem.");
  refreshBrandEmblemPreview();
};

window.handlePhotoPreview = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const maxWidth = 420;
      const scale = Math.min(1, maxWidth / image.width);
      canvas.width = image.width * scale;
      canvas.height = image.height * scale;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      uploadedPhotoBase64 = canvas.toDataURL("image/jpeg", 0.7);
      const img = document.getElementById("photo-preview");
      img.src = uploadedPhotoBase64;
      img.classList.remove("hidden");
    };
    image.src = evt.target.result;
  };
  reader.readAsDataURL(file);
};

window.handlePhotoUpload = window.handlePhotoPreview;

function businessContactVariants(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 10) return [];
  const local = digits.startsWith("234") ? `0${digits.slice(3)}` : digits;
  return [...new Set([digits, local, local.startsWith("0") ? `234${local.slice(1)}` : local])]
    .filter(variant => variant.length >= 10);
}

async function findDuplicateBusinessContact(businessId, contacts) {
  const variants = [...new Set(contacts.flatMap(businessContactVariants))];
  if (!variants.length) return "";
  const checks = variants.flatMap(variant => ["whatsapp", "phone"].map(field =>
    getDocs(query(collection(db, "businesses"), where(field, "==", variant), limit(5))).catch(() => null)
  ));
  const snapshots = await Promise.all(checks);
  for (const snapshot of snapshots.filter(Boolean)) {
    for (const item of snapshot.docs) {
      if (item.id === businessId) continue;
      const data = item.data();
      const otherVariants = [data.whatsapp, data.phone].flatMap(businessContactVariants);
      if (otherVariants.some(contact => variants.includes(contact))) return item.id;
    }
  }
  return "";
}

async function claimBusinessContacts(businessId, contacts) {
  const claimIds = [...new Set(contacts.map(normalizeBuyerPhone).filter(contact => /^\d{10,15}$/.test(contact)))];
  await Promise.all(claimIds.map(claimId => setDoc(doc(db, "business_contact_claims", claimId), {
    businessId,
    ownerUid: businessId,
    updatedAt: serverTimestamp()
  }, { merge: true }).catch(error => {
    console.warn("Could not reserve the business contact:", claimId, error.message);
  })));
}

async function releaseBusinessContacts(businessId, business) {
  const claimIds = [...new Set([business?.whatsapp, business?.phone]
    .map(normalizeBuyerPhone)
    .filter(contact => /^\d{10,15}$/.test(contact)))];
  await Promise.all(claimIds.map(claimId => deleteDoc(doc(db, "business_contact_claims", claimId)).catch(() => {})));
}

async function creditReferral(businessId, referrerCode, referrerSeenAt) {
  if (!referrerCode || !/^[A-Za-z0-9_-]{1,128}$/.test(referrerCode) || referrerCode === businessId) return false;
  if (!Number.isFinite(referrerSeenAt)) return false;
  const accountCreatedAt = currentUser?.metadata?.creationTime ? new Date(currentUser.metadata.creationTime).getTime() : NaN;
  if (!Number.isFinite(accountCreatedAt)) return false;
  if (accountCreatedAt < referrerSeenAt - 5 * 60 * 1000 || accountCreatedAt - referrerSeenAt > 30 * 24 * 60 * 60 * 1000) return false;
  const businessRef = doc(db, "businesses", businessId);
  const referrerRef = doc(db, "businesses", referrerCode);
  return runTransaction(db, async (transaction) => {
    const [ownSnap, referrerSnap] = await Promise.all([transaction.get(businessRef), transaction.get(referrerRef)]);
    if (!ownSnap.exists() || !referrerSnap.exists()) return false;
    if (ownSnap.data().ownerUid !== businessId || ownSnap.data().referralCreditGiven === true) return false;
    if (referrerSnap.data().ownerUid !== referrerCode) return false;
    const referrals = Number(referrerSnap.data().verifiedReferrals ?? referrerSnap.data().referralCount ?? 0);
    const claimable = Number(referrerSnap.data().claimableReferrals ??
      Math.max(0, referrals - Number(referrerSnap.data().referralRewardsClaimed || 0) * REFERRALS_PER_REWARD));
    transaction.update(referrerRef, {
      referralCount: referrals + 1,
      verifiedReferrals: referrals + 1,
      claimableReferrals: claimable + 1
    });
    transaction.update(businessRef, {
      referredBy: referrerCode,
      referralCreditGiven: true,
      referralCreditedAt: serverTimestamp()
    });
    return true;
  });
}

async function releaseReferralCredit(business) {
  if (business?.referralCreditGiven !== true || typeof business.referredBy !== "string") return;
  const referrerRef = doc(db, "businesses", business.referredBy);
  await runTransaction(db, async (transaction) => {
    const referrerSnap = await transaction.get(referrerRef);
    if (!referrerSnap.exists()) return;
    const referrals = Number(referrerSnap.data().verifiedReferrals ?? referrerSnap.data().referralCount ?? 0);
    const claimable = Number(referrerSnap.data().claimableReferrals ??
      Math.max(0, referrals - Number(referrerSnap.data().referralRewardsClaimed || 0) * REFERRALS_PER_REWARD));
    if (referrals < 1 || claimable < 1) return;
    transaction.update(referrerRef, {
      referralCount: referrals - 1,
      verifiedReferrals: referrals - 1,
      claimableReferrals: claimable - 1
    });
  }).catch(error => console.warn("Could not release the referral credit:", error.message));
}

function readSelectedVerificationType() {
  const checked = document.querySelector('input[name="verification-type"]:checked');
  return checked?.value === VERIFICATION_TYPES.INFORMAL ? VERIFICATION_TYPES.INFORMAL : VERIFICATION_TYPES.CAC;
}

function applyVerificationTypeUi() {
  const type = readSelectedVerificationType();
  const cacBlock = document.getElementById("biz-cac-block");
  cacBlock?.classList.toggle("hidden", type === VERIFICATION_TYPES.INFORMAL);
  const summary = document.getElementById("verification-type-summary");
  if (summary) {
    summary.textContent = type === VERIFICATION_TYPES.INFORMAL
      ? "Selected: Option B · Shop Verified — no CAC number needed."
      : "Selected: Option A · CAC Verified — add your CAC RC / BN / IT number.";
  }
  syncVerificationTypeRadios();
  updateClaimTrustPreview({ reveal: false });
}

function syncVerificationTypeRadios() {
  const type = readSelectedVerificationType();
  document.querySelectorAll('input[name="verification-type"]').forEach((input) => {
    input.checked = input.value === type;
  });
}

window.handleVerificationTypeChange = () => applyVerificationTypeUi();

function readBusinessFormValues() {
  return {
    name: document.getElementById("biz-name").value.trim(),
    category: document.getElementById("biz-category").value,
    hub: document.getElementById("biz-hub").value,
    address: document.getElementById("biz-address").value.trim(),
    whatsapp: document.getElementById("biz-whatsapp").value.replace(/\D/g, ""),
    phone: document.getElementById("biz-phone").value.trim(),
    hours: document.getElementById("biz-hours").value.trim(),
    description: document.getElementById("biz-desc").value.trim(),
    cac: document.getElementById("biz-cac").value.trim(),
    verification_type: readSelectedVerificationType(),
    shopVideoUrl: document.getElementById("biz-shop-video-url").value.trim(),
    websiteUrl: document.getElementById("biz-website-url")?.value.trim() || "",
    instagramUrl: document.getElementById("biz-instagram-url")?.value.trim() || "",
    facebookUrl: document.getElementById("biz-facebook-url")?.value.trim() || "",
    photo: uploadedPhotoBase64,
    logo: uploadedLogoBase64
  };
}

function validateBusinessFormValues(values) {
  if (!values.name) throw new Error("Add your business name before saving.");
  if (values.cac && !isValidCacNumber(values.cac)) {
    throw new Error("Enter a valid CAC RC, BN or IT registration number.");
  }
  if (isValidCacNumber(values.cac)) values.cac = normalizeCacNumber(values.cac);
  // Owners can publish a landline. It moves to `phone` so the card shows
  // "Call Business" instead of a WhatsApp button that cannot work.
  const normalizedWhatsapp = sanitizeInternationalPhone(values.whatsapp);
  const normalizedPhone = sanitizeInternationalPhone(values.phone);
  const whatsappNumber = numberSupportsWhatsApp(normalizedWhatsapp)
    ? normalizedWhatsapp
    : numberSupportsWhatsApp(normalizedPhone) ? normalizedPhone : "";
  const phoneNumber = normalizedPhone || normalizedWhatsapp;
  values.whatsapp = whatsappNumber;
  values.whatsappNumber = whatsappNumber;
  values.hasWhatsApp = Boolean(whatsappNumber);
  if (phoneNumber) values.phone = phoneNumber;
  if (values.shopVideoUrl) {
    let parsedVideoUrl;
    try {
      parsedVideoUrl = new URL(values.shopVideoUrl);
    } catch {
      throw new Error("Enter a valid shop photo/video link.");
    }
    if (parsedVideoUrl.protocol !== "https:") throw new Error("Shop photo/video links must use HTTPS.");
  }
  for (const field of ["websiteUrl", "instagramUrl", "facebookUrl"]) {
    if (values[field] && !isValidHttpsUrl(values[field])) {
      throw new Error(`${field.replace(/Url$/, "")} link must be a valid HTTPS URL.`);
    }
  }
}

async function findVerifiedBusinessUsingCac(cac, ownId) {
  const normalized = normalizeCacNumber(cac);
  if (!normalized) return null;
  const digits = normalized.split(" ")[1];
  const variants = [...new Set([normalized, normalized.replace(" ", "-"), normalized.replace(" ", ""), digits])];
  for (const variant of variants) {
    const snapshot = await getDocs(query(
      collection(db, "businesses"),
      where("cac", "==", variant),
      limit(10)
    ));
    for (const docSnapshot of snapshot.docs) {
      if (docSnapshot.id === ownId) continue;
      const data = docSnapshot.data();
      if (normalizeCacNumber(data.cac) === normalized && isTopVerifiedActive(data)) {
        return { id: docSnapshot.id, ...data };
      }
    }
  }
  return null;
}

async function assertCacNumberAvailable(cac, ownId) {
  if (!normalizeCacNumber(cac)) return;
  const match = await findVerifiedBusinessUsingCac(cac, ownId);
  if (match) {
    throw new Error(`CAC ${normalizeCacNumber(cac)} is already verified for "${match.name || "another shop"}". Use your own registration, or choose Option B · Shop Verified.`);
  }
}

// Publishing is free and deliberately separate from verification: the admin review
// runs only from the completed Trust Card preview.
async function saveOwnerBusinessProfile() {
  if (!currentUser) throw new Error("Sign in first to save your profile.");
  const values = readBusinessFormValues();
  validateBusinessFormValues(values);
  const docRef = currentUser.email === "swiftfindhq@gmail.com"
    ? doc(collection(db, "businesses"))
    : await resolveOwnerBusinessRef();
  const existingSnap = await getDoc(docRef);
  const existingData = existingSnap.exists() ? existingSnap.data() : {};
  if (normalizeCacNumber(values.cac)) values.cac = normalizeCacNumber(values.cac);
  if (isTopVerifiedActive(existingData) && !isAuthorizedAdmin(currentUser)) {
    // The badge locks identity fields for its whole lifetime; firestore.rules
    // rejects these edits too, so keep the stored values rather than failing.
    values.name = String(existingData.name || values.name);
    values.cac = String(existingData.cac || "");
    values.verification_type = verificationTypeOf(existingData);
  }
  if (values.verification_type === VERIFICATION_TYPES.CAC && values.cac) {
    await assertCacNumberAvailable(values.cac, docRef.id);
  }
  if (docRef.id === currentUser.uid) {
    const duplicateId = await findDuplicateBusinessContact(docRef.id, [values.whatsapp, values.phone]);
    if (duplicateId) {
      throw new Error("These contact details are already used by another published business.");
    }
  }
  // Saving is publishing: there is no hidden approval gate between a vendor
  // finishing the form and buyers finding the shop in the directory.
  await setDoc(docRef, {
    ownerUid: currentUser.uid,
    ...values,
    slug: directorySlug(values.name),
    ownerEmail: currentUser.email || "",
    published: true,
    publishedAt: existingData.publishedAt || Date.now(),
    createdAt: existingData.createdAt || Date.now()
  }, { merge: true });
  let profileIssue = "";
  const referrerCode = localStorage.getItem("swiftfind_referrer") || "";
  const referrerSeenAt = Number(localStorage.getItem("swiftfind_referrer_at"));
  if (docRef.id === currentUser.uid) {
    try {
      await claimBusinessContacts(docRef.id, [values.whatsapp, values.phone]);
      const credited = await creditReferral(
        docRef.id,
        referrerCode && /^[A-Za-z0-9_-]{1,128}$/.test(referrerCode) ? referrerCode : "",
        referrerSeenAt
      );
      if (credited) console.info("Referral credited for this business.");
    } catch (err) {
      profileIssue = err.message || "Your business was published, but the contact check is pending.";
      console.warn("Could not verify published business contacts or credit referral:", err);
    }
  }
  if (referrerCode) {
    localStorage.removeItem("swiftfind_referrer");
    localStorage.removeItem("swiftfind_referrer_at");
  }
  localStorage.removeItem("swiftfind_dir_cache_v1");
  localStorage.removeItem("swiftfind_claim_request");
  dashboardListingId = docRef.id;
  latestOwnerListing = { id: docRef.id, ...(existingData || {}), ...values, ownerUid: currentUser.uid };
  setDashboardMetric("owner-inquiries-count", existingData.buyer_inquiries ?? existingData.buyerInquiries ?? existingData.inquiriesCount);
  return { docRef, values, existingData, profileIssue };
}

window.saveAndPublishBusiness = async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const btn = document.getElementById("save-biz-btn");
  btn.disabled = true;
  btn.textContent = "Publishing...";
  try {
    const { docRef, values, profileIssue } = await saveOwnerBusinessProfile();
    const tierOneReady = isValidCacNumber(values.cac) && hasLiveShopProof({ photo: values.photo, shopVideoUrl: values.shopVideoUrl });
    document.getElementById("copy-verification-link")?.classList.remove("hidden");
    const shopUrl = `https://swiftfindhq.com.ng/?biz=${encodeURIComponent(docRef.id)}`;
    const shareMessage = `Shop with confidence! View ${values.name}'s verified business profile & direct contact on SwiftFind HQ: ${shopUrl}`;
    const shareButton = document.getElementById("share-live-shop");
    if (shareButton) {
      shareButton.href = `https://wa.me/?text=${encodeURIComponent(shareMessage)}`;
      shareButton.classList.remove("hidden");
    }
    updateClaimTrustPreview();
    showToast(
      profileIssue ? "Business Published; Contact Check Pending" : "Business Published & Live!",
      profileIssue || `${values.name} is now visible in the SwiftFind HQ directory. ${
        tierOneReady
          ? "Tier 1 · Digital Verified requirements are complete."
          : "Add a CAC RC/BN number and a live shop photo or shop-front video to unlock Tier 1 · Digital Verified."
      }`,
      profileIssue ? "error" : "success"
    );
    // Repaint the directory from Supabase, then hand the vendor their live page
    // so "Save & Publish" ends on the shop a buyer sees.
    window.renderLiveDirectory?.();
    await window.refreshDirectoryFromServer?.({ reset: true }).catch(() => {});
    openPublishedShop({ id: docRef.id, slug: directorySlug(values.name), name: values.name });
  } catch (err) {
    showToast("Could Not Publish Business", err.message, "error");
  }
  btn.disabled = false;
  btn.textContent = "Save & Publish Business";
};

// After a save the vendor belongs on their new public page, not back on the
// form, so the claim/category route they came from never traps them.
function openPublishedShop({ id, slug, name }) {
  const handle = String(slug || "").trim() || String(id || "").trim();
  if (!handle) return false;
  const target = `/business/${encodeURIComponent(handle)}`;
  if (window.sfNavigate) window.sfNavigate(target);
  else window.location.assign(target);
  return true;
}

// --- Free ownership and free verification ---------------------------------

const CLAIM_PREVIEW_FIELD_IDS = [
  "biz-name", "biz-category", "biz-hub", "biz-whatsapp", "biz-phone",
  "biz-instagram-url", "biz-website-url", "biz-cac", "biz-shop-video-url"
];

function claimPreviewBusiness() {
  const values = readBusinessFormValues();
  const saved = latestOwnerListing || {};
  return {
    ...saved,
    id: dashboardListingId || currentClaim?.businessId || currentUser?.uid || "",
    ownerUid: currentUser?.uid || saved.ownerUid || "",
    name: values.name || currentClaim?.name || saved.name || "",
    category: values.category || currentClaim?.category || saved.category || "",
    hub: values.hub || currentClaim?.hub || saved.hub || "",
    whatsapp: values.whatsapp || saved.whatsapp || "",
    phone: values.phone || saved.phone || "",
    instagramUrl: values.instagramUrl || saved.instagramUrl || "",
    websiteUrl: values.websiteUrl || saved.websiteUrl || "",
    facebookUrl: values.facebookUrl || saved.facebookUrl || "",
    cac: values.cac || saved.cac || "",
    address: values.address || saved.address || "",
    verification_type: isTopVerifiedActive(saved) && !isAuthorizedAdmin(currentUser)
      ? verificationTypeOf(saved)
      : values.verification_type,
    shopVideoUrl: values.shopVideoUrl || saved.shopVideoUrl || "",
    photo: values.photo || saved.photo || ""
  };
}

function updateClaimTrustPreview({ reveal = true } = {}) {
  const panel = document.getElementById("claim-trust-preview");
  const canvas = document.getElementById("claim-trust-preview-canvas");
  if (!panel || !canvas) return;
  const business = claimPreviewBusiness();
  if (!business.name) {
    panel.classList.add("hidden");
    return;
  }
  const url = businessVerificationUrl(business, business.id);
  const pending = businessTrustState(business) === TRUST_STATES.UNVERIFIED;
  let card;
  try {
    card = paintTrustCard(business, url, { pending });
  } catch (error) {
    console.warn("Could not paint the claim trust card preview:", error);
    return;
  }
  canvas.width = card.width;
  canvas.height = card.height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(card, 0, 0);

  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };
  const instagram = instagramHandleLabel(business.instagramUrl);
  setText("claim-preview-name", business.name);
  setText("claim-preview-whatsapp", business.whatsapp ? `+${business.whatsapp}` : "Not added yet");
  setText("claim-preview-instagram", instagram || "Not added yet");
  setText("claim-preview-link", url);
  setText("claim-preview-status", pending ? "Pending Verification ⚠️" : trustStateMeta(businessTrustState(business)).label);
  renderClaimVerificationState(business);
  if (reveal) panel.classList.remove("hidden");
}

function renderClaimVerificationState(business) {
  const type = verificationTypeOf(business);
  const requirements = verificationRequirements(business, type);
  const missing = requirements.filter(requirement => !requirement.ok);
  const list = document.getElementById("claim-verify-requirements");
  if (list) {
    list.innerHTML = requirements.map(requirement =>
      `<li class="${requirement.ok ? "text-emerald-700" : "text-amber-800"}">${requirement.ok ? "✅" : "○"} ${escapeHtml(requirement.label)}</li>`
    ).join("") +
      `<li class="mt-1 border-t border-slate-100 pt-1 text-slate-600">Path: ${escapeHtml(verificationTypeOptionLabel(type))}${missing.length ? ` · ${missing.length} item(s) to add` : " · all requirements met"}</li>` +
      `<li class="text-emerald-700">✅ Free · Admin review required · No payment</li>`;
  }
  const verificationRow = document.getElementById("claim-preview-verification");
  if (verificationRow) {
    verificationRow.textContent = `${verificationTypeOptionLabel(type)}${missing.length ? " · pending details" : " · ready for free admin review"}`;
  }
}

window.renderClaimTrustPreview = () => updateClaimTrustPreview({ reveal: true });


let claimPreviewTimer = 0;
function scheduleClaimTrustPreview() {
  if (!currentUser) return;
  window.clearTimeout(claimPreviewTimer);
  claimPreviewTimer = window.setTimeout(() => updateClaimTrustPreview({ reveal: false }), 320);
}

function attachClaimPreviewListeners() {
  CLAIM_PREVIEW_FIELD_IDS.forEach((id) => {
    const input = document.getElementById(id);
    if (!input || input.dataset.claimPreviewBound === "true") return;
    input.addEventListener("input", scheduleClaimTrustPreview);
    input.addEventListener("change", scheduleClaimTrustPreview);
    input.dataset.claimPreviewBound = "true";
  });
}

window.downloadClaimTrustCard = () => {
  const business = claimPreviewBusiness();
  if (!business.name) {
    showToast("Add Your Details First", "Type your business name to build the Trust Card.", "error");
    return;
  }
  const url = businessVerificationUrl(business, business.id);
  const pending = businessTrustState(business) === TRUST_STATES.UNVERIFIED;
  downloadTrustCard(paintTrustCard(business, url, { pending }), business);
  if (pending) {
    showToast("Trust Card Downloaded", "It carries the Pending Verification stamp until you activate the badge.", "success");
  }
};

window.saveFreeClaimAndPreview = async () => {
  if (!currentUser) {
    window.openAuth(true);
    return;
  }
  setInlineFeedback("claim-verify-feedback", "Saving your profile free…", "success");
  try {
    const { docRef, values } = await saveOwnerBusinessProfile();
    let claimNote = "";
    if (currentClaim?.businessId && currentClaim.businessId !== docRef.id) {
      try {
        const form = readClaimRequestForm();
        await submitClaimRequest({
          ...currentClaim,
          claimantName: form.claimantName || values.name,
          claimantRole: form.claimantRole,
          claimantPhone: values.whatsapp || form.claimantPhone,
          cacDocumentUrl: form.cacDocumentUrl,
          message: form.message
        });
        clearPendingClaim();
        claimNote = " Your ownership claim is queued for admin review.";
      } catch (error) {
        claimNote = ` Claim note: ${error.message}`;
      }
    }
    setInlineFeedback("claim-verify-feedback", `Profile saved for free.${claimNote} Your Trust Card is ready below.`, "success");
    updateClaimTrustPreview();
    document.getElementById("claim-trust-preview")?.scrollIntoView({ behavior: "smooth", block: "start" });
    showToast(
      "Saved Free · Trust Card Ready",
      `${values.name} is live with a Pending Verification stamp. Submit a claim for free admin review — there is no payment step.${claimNote}`,
      "success"
    );
    window.renderLiveDirectory();
  } catch (error) {
    setInlineFeedback("claim-verify-feedback", error.message || "Could not save your profile.");
  }
};

window.deleteMyBusiness = async () => {
  if (!currentUser) return;
  const confirmed = confirm("Are you sure you want to permanently delete your business listing? This cannot be undone.");
  if (!confirmed) return;

  try {
    const businessRef = doc(db, "businesses", currentUser.uid);
    const snapshot = await getDoc(businessRef);
    if (!snapshot.exists()) throw new Error("This business listing is no longer available.");
    const business = snapshot.data();
    if (business.ownerUid !== currentUser.uid) {
      throw new Error("You can only delete your own business profile.");
    }
    await releaseReferralCredit(business);
    await releaseBusinessContacts(currentUser.uid, business);
    await deleteDoc(businessRef);
    localStorage.removeItem("swiftfind_dir_cache_v1");
    alert("Your business listing has been deleted.");
    window.location.reload();
  } catch (err) {
    console.error("Error deleting listing:", err);
    alert("Could not delete listing: " + err.message);
  }
};
window.addEventListener("DOMContentLoaded", () => {
  const saveBtn = document.getElementById("save-biz-btn");
  if (saveBtn && !document.getElementById("delete-biz-btn")) {
    const delBtn = document.createElement("button");
    delBtn.id = "delete-biz-btn";
    delBtn.type = "button";
    delBtn.textContent = "Delete My Listing";
    delBtn.className = "w-full mt-2 py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm transition";
    delBtn.onclick = window.deleteMyBusiness;
    saveBtn.parentNode.insertBefore(delBtn, saveBtn.nextSibling);
  }
});
const NIGERIAN_MOBILE_PREFIXES = ["23470", "23480", "23481", "23490", "23491"];

function isValidNigerianMobile(value) {
  const candidate = String(value || "");
  return /^\d{13}$/.test(candidate)
    && NIGERIAN_MOBILE_PREFIXES.some(prefix => candidate.startsWith(prefix));
}

function sanitizeNigerianPhone(rawPhone) {
  const candidates = String(rawPhone || "").split(/[;/,]/);
  for (const candidate of candidates) {
    let digits = candidate.replace(/[\s+\-()]/g, "");
    if (!/^\d+$/.test(digits)) continue;
    if (digits.startsWith("2340")) {
      digits = `234${digits.slice(4)}`;
    } else if (digits.startsWith("0")) {
      digits = `234${digits.slice(1)}`;
    }
    if (isValidNigerianMobile(digits)) return digits;
  }
  return "";
}

// Directory listings span Africa, so a card may carry any E.164 number. Local
// Nigerian 11-digit input is still upgraded to 234 before the length check.
function sanitizeInternationalPhone(rawPhone) {
  const candidates = String(rawPhone || "").split(/[;/,]/);
  for (const candidate of candidates) {
    let digits = candidate.replace(/[\s+\-().]/g, "");
    if (!/^\d+$/.test(digits)) continue;
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.startsWith("2340") && digits.length >= 14) {
      digits = `234${digits.slice(4)}`;
    } else if (/^0\d{8,10}$/.test(digits)) {
      // 0803... mobile or 01-456-7890 landline: both drop the trunk zero.
      digits = `234${digits.slice(1)}`;
    }
    if (/^[1-9]\d{7,14}$/.test(digits)) return digits;
  }
  return "";
}

// Only a mobile number for the number's own country can receive WhatsApp.
// scripts/whatsapp-number.mjs holds the country table and
// public.number_supports_whatsapp() mirrors it in Postgres.
function numberSupportsWhatsApp(number) {
  return Boolean(whatsAppMobileNumber(number));
}

function formatWhatsApp(num) {
  return sanitizeInternationalPhone(num);
}

function listingPhone(business) {
  return sanitizeInternationalPhone(business?.phone || business?.whatsapp || business?.whatsappNumber || "");
}

// The importer records `hasWhatsApp`/`whatsappNumber`; older rows only have
// `whatsapp`. An explicit false, a not-working report or a landline/toll-free
// number all fall back to "Call Business". A foreign mobile chats only after
// its owner saved the number (hasWhatsApp: true), because the importer only
// validates Nigerian mobiles.
function listingWhatsAppNumber(business) {
  if (business?.hasWhatsApp === false) return "";
  if (whatsAppStatusBlocksChat(business?.whatsappStatus)) return "";
  for (const candidate of [business?.whatsappNumber, business?.whatsapp, business?.phone]) {
    const number = sanitizeInternationalPhone(candidate || "");
    if (!number || !numberSupportsWhatsApp(number)) continue;
    if (business?.hasWhatsApp === true) return number;
    if (number.startsWith("234")) return number;
  }
  return "";
}

function listingHasWhatsApp(business) {
  return Boolean(listingWhatsAppNumber(business));
}

function listingWhatsAppUrl(business) {
  const phone = listingWhatsAppNumber(business);
  if (!phone) return "";
  const message = `Hi ${business.name}, I found your shop on Swift Find and would like to make an inquiry. (ref ${leadTrackingRef(business)})`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function listingTelUrl(business) {
  const phone = listingPhone(business) || callablePhoneNumber(business?.phone || business?.whatsapp || business?.whatsappNumber || "");
  return phone ? `tel:+${phone}` : "";
}

// One contact action per surface, so a card can never show a chat button for a
// number that cannot chat: WhatsApp when the listing really can, otherwise the
// royal blue call action, and a quiet note when the shop has no number at all.
function listingContactActionHtml(business, variant = "card", { whatsappHref: presetHref = "" } = {}) {
  const whatsappHref = presetHref || listingWhatsAppUrl(business);
  const telHref = listingTelUrl(business);
  const name = escapeHtml(business?.name || "this shop");
  const compact = variant === "compact";
  const whatsappClass = compact
    ? "mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#109B5A] text-[12px] font-extrabold text-white"
    : "sf-card-cta sf-card-cta--whatsapp";
  const callClass = compact
    ? "mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#2855A1] text-[12px] font-extrabold text-white"
    : "sf-card-cta sf-card-cta--call";
  if (whatsappHref) {
    return `<a href="${escapeHtml(whatsappHref)}" target="_blank" rel="noopener noreferrer" data-listing-channel="whatsapp" data-business-id="${escapeHtml(business?.id || "")}" data-engagement-type="whatsapp_click" class="${whatsappClass}" aria-label="Chat with ${name} on WhatsApp"><svg class="h-4 w-4 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-whatsapp"></use></svg>Chat on WhatsApp</a>`;
  }
  if (telHref) {
    return `<a href="${escapeHtml(telHref)}" data-listing-channel="call" data-business-id="${escapeHtml(business?.id || "")}" data-engagement-type="call_click" class="${callClass}" aria-label="Call ${name}"><svg class="h-4 w-4 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-phone"></use></svg>Call Business</a>`;
  }
  return `<span class="${compact ? "mt-2 flex h-10 w-full items-center justify-center rounded-lg bg-slate-100 text-[12px] font-extrabold text-slate-500" : "sf-card-cta sf-card-cta--missing"}" aria-disabled="true">No contact number yet</span>`;
}

// The two actions every shop card carries: talk first, pay only through
// escrow. Neither hands out the seller's private number, so a buyer cannot be
// talked into an off-platform transfer before the money is protected.
function escrowCardActions(business) {
  const id = String(business?.id || "");
  const slug = String(business?.slug || "");
  const ref = id || slug;
  if (!ref) {
    return `<span class="sf-card-cta sf-card-cta--missing" aria-disabled="true">Not available yet</span>`;
  }
  const name = escapeHtml(business?.name || "this seller");
  return `<div class="sf-escrow-actions">
    <button type="button" class="sf-card-cta sf-card-cta--chat" data-chat-business="${escapeHtml(ref)}" aria-label="Chat with ${name}">💬 Chat with Seller</button>
    <button type="button" class="sf-card-cta sf-card-cta--escrow" data-escrow-business="${escapeHtml(ref)}" aria-label="Buy from ${name} with escrow">🛡️ Buy with Escrow</button>
  </div>`;
}

// Chat needs a signed-in buyer and a real thread, so the click is handled once
// for every card instead of putting a handler on each button.
window.chatWithBusiness = async (businessRef) => {
  if (!businessRef) return;
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  try {
    const { chatId } = await window.escrowCall?.("startBusinessChat", { businessId: businessRef }) || {};
    if (chatId) {
      window.sfNavigate ? window.sfNavigate(`/messages/${chatId}`) : (window.location.href = `/messages/${chatId}`);
      return;
    }
    window.location.href = "/messages";
  } catch (error) {
    const message = error.message || "Try again in a moment.";
    // An imported shop nobody has claimed cannot answer an in-app thread yet,
    // so send the buyer to the detail sheet where the direct contact lives.
    if (/has not signed in to answer|no longer listed|is your own shop/i.test(message)) {
      showToast("This shop has not joined the chat yet", "Use the detail sheet to reach the vendor directly.", "info");
      window.openShopDetailModal?.(businessRef);
      return;
    }
    showToast("Could not open the chat", message, "error");
  }
};

// Products are keyed by the business id, so the escrow storefront is
// /vendor/<businessId>; the seller's own listings and checkout live there.
window.buyFromBusiness = (businessRef) => {
  const business = renderedDirectoryBusinesses.find(item => String(item.id) === String(businessRef) || String(item.slug) === String(businessRef));
  const target = business?.id || businessRef;
  const href = `/vendor/${encodeURIComponent(target)}`;
  if (window.sfNavigate) window.sfNavigate(href);
  else window.location.href = href;
};

// --- Shop shelves ----------------------------------------------------------
// A business card carries three of the shop's own items, the price the shelf
// starts at, and a "View Shop (N Items)" door. The storefront carries the whole
// price list. Both read the same cache, filled by one query per visible page.

function shopProductsFor(businessId) {
  return shopProductsCache.get(String(businessId || "")) || [];
}

async function loadShopProducts(businessIds = []) {
  const wanted = (Array.isArray(businessIds) ? businessIds : [])
    .map(id => String(id || ""))
    .filter(id => id && !shopProductsCache.has(id));
  if (!wanted.length) return;
  // A second caller that arrives mid-flight waits for the batch instead of
  // reading an empty cache and painting "no products yet".
  if (shopProductsBatch) {
    await shopProductsBatch.catch(() => {});
    const stillMissing = wanted.filter(id => !shopProductsCache.has(id) && !shopProductsPending.has(id));
    if (!stillMissing.length) return;
  }
  const pending = wanted.filter(id => !shopProductsPending.has(id));
  if (!pending.length) return;
  pending.forEach(id => shopProductsPending.add(id));
  const run = (async () => {
    try {
      const products = await fetchProductsForBusinesses(pending, { limit: Math.min(400, pending.length * 8) });
      pending.forEach(id => shopProductsCache.set(id, []));
      products.forEach(product => {
        const id = String(product.business_id || "");
        const rows = shopProductsCache.get(id);
        if (!rows) return;
        rows.push(product);
      });
    } catch (error) {
      // A failed read leaves the shelf empty for this paint and retries on the
      // next one instead of caching a wrong "no products" answer.
      pending.forEach(id => shopProductsCache.delete(id));
      logger.warn("shop.products_failed", { message: String(error?.message || error) });
    } finally {
      pending.forEach(id => shopProductsPending.delete(id));
      paintCardProductStrips();
    }
  })();
  shopProductsBatch = run;
  try {
    await run;
  } finally {
    if (shopProductsBatch === run) shopProductsBatch = null;
  }
}

function shopProductItemHtml(product) {
  const photo = productPhotoSource(product);
  const name = String(product.title || product.name || "Item");
  return `<a href="/product/${encodeURIComponent(String(product.id || ""))}" class="w-[78px] shrink-0 rounded-lg border border-slate-200 bg-white p-1 transition hover:border-emerald-400">
    <img src="${escapeHtml(photo.src)}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" class="h-14 w-full rounded object-cover" />
    <span class="mt-1 block truncate text-[9px] font-bold text-slate-800">${escapeHtml(name)}</span>
    <span class="block text-[10px] font-extrabold text-emerald-700">${formatNaira(product.price)}</span>
  </a>`;
}

function cardProductStripHtml(business, products) {
  const summary = shopProductSummary(products);
  if (!summary.count) return "";
  return `<div class="rounded-xl border border-slate-200 bg-[#F8FAFC] p-2">
    <div class="flex items-center justify-between gap-2">
      <p class="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Featured products / services</p>
      <p class="shrink-0 text-[10px] font-extrabold text-emerald-700">${escapeHtml(summary.fromLabel)}</p>
    </div>
    <div class="mt-1.5 flex gap-1.5 overflow-x-auto pb-1">${summary.strip.slice(0, SHOP_PRODUCTS_PER_CARD).map(shopProductItemHtml).join("")}</div>
    <a href="${escapeHtml(businessProfilePath(business))}" data-card-shop-link="${escapeHtml(business?.id || "")}" class="mt-1.5 flex h-9 w-full items-center justify-center rounded-lg bg-[#0B132B] text-[11px] font-extrabold text-white">${escapeHtml(summary.viewLabel)}</a>
  </div>`;
}

function paintCardProductStrips() {
  document.querySelectorAll("[data-card-products]").forEach(box => {
    const id = box.getAttribute("data-card-products") || "";
    const business = renderedDirectoryBusinesses.find(item => String(item.id) === String(id));
    if (!business) return;
    const html = cardProductStripHtml(business, shopProductsFor(id));
    if (box.dataset.painted === html) return;
    box.dataset.painted = html;
    box.innerHTML = html;
  });
}

// One row per buyer action, so the vendor's dashboard can price the value the
// directory brought them: views, tracked quote requests and closed deals.
async function recordVendorInquiry({ business, product = null, kind = "quote", status = "new", message = "" } = {}) {
  if (!business?.id) return { ok: false, reason: "missing_business" };
  const dedupeKey = `${business.id}:${product?.id || ""}:${kind}`;
  if (status === "new" && countedQuoteInquiries.has(dedupeKey)) return { ok: true, deduped: true };
  let payload;
  try {
    payload = buildInquiryPayload({
      listingId: business.id,
      productId: product?.id || "",
      businessId: business.id,
      buyerId: currentUser?.uid || "",
      kind,
      status,
      message
    });
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  try {
    await insertInquiryEvent(payload);
    if (status === "new") countedQuoteInquiries.add(dedupeKey);
    return { ok: true };
  } catch (error) {
    logger.warn("inquiry.write_failed", { message: String(error?.message || error) });
    return { ok: false, reason: error.message };
  }
}

// "Request Quote / Message Shop" stays inside SwiftFind: the inquiry is logged
// against the listing and the product, then the in-app thread opens. A guest is
// sent to sign in first, exactly like every other in-app action.
window.requestShopQuote = async (businessRef, productId = "") => {
  const business = findDirectoryBusiness(businessRef)
    || (pendingClaimBusiness && String(pendingClaimBusiness.id) === String(businessRef) ? pendingClaimBusiness : null);
  if (!business?.id) {
    showToast("Shop still loading", "Refresh the page and try again.", "info");
    return;
  }
  const product = productId
    ? shopProductsFor(business.id).find(item => String(item.id) === String(productId)) || null
    : null;
  void recordVendorInquiry({ business, product, kind: product ? "product" : "quote" });
  if (!currentUser) {
    showToast("Sign in to message the shop", "Create a free account, then the shop answers you inside the app.", "info");
    window.openAuth(false);
    return;
  }
  await window.chatWithBusiness(business.id);
};

// --- One-click claim -------------------------------------------------------
// The outreach message carries /?claim=<token>. The token reached the shop's own
// WhatsApp number or email, so opening it proves control of that number: the
// visitor signs in, the database moves ownership, and the dashboard opens. No card
// is involved and the badge is never part of it.

function claimTokenFromUrl() {
  const token = new URLSearchParams(window.location.search).get("claim") || "";
  // "?claim=1" is the older seed invite and opens the ordinary form instead.
  if (token === "1" || token === "true") return "";
  return /^[A-Za-z0-9_-]{6,64}$/.test(token) ? token : "";
}

function renderClaimTokenScreen({ loading = false } = {}) {
  const nameEl = document.getElementById("claim-shop-name");
  const metaEl = document.getElementById("claim-shop-meta");
  const statusEl = document.getElementById("claim-shop-status");
  const button = document.getElementById("claim-token-button");
  const signIn = document.getElementById("claim-token-signin");
  if (!nameEl) return;
  if (loading) {
    nameEl.textContent = "Checking this claim link…";
    if (metaEl) metaEl.textContent = "";
    if (statusEl) statusEl.textContent = "";
    if (button) button.classList.add("hidden");
    if (signIn) signIn.classList.add("hidden");
    return;
  }
  if (!pendingClaimBusiness) {
    nameEl.textContent = "This claim link is no longer valid";
    if (metaEl) metaEl.textContent = "Ask us for a fresh link and we will send one to the shop's WhatsApp number.";
    if (statusEl) statusEl.textContent = "";
    if (button) button.classList.add("hidden");
    if (signIn) signIn.classList.add("hidden");
    return;
  }
  const business = pendingClaimBusiness;
  nameEl.textContent = business.name || "Your business";
  if (metaEl) {
    metaEl.textContent = [business.category, businessCityLabel(business) || business.hub || business.city]
      .filter(Boolean).join(" · ") || "Nigerian business";
  }
  if (statusEl) {
    statusEl.textContent = isBusinessClaimed(business)
      ? "This listing is already claimed. Sign in with the owner account to manage it."
      : "Claiming is free. Your shop keeps its listing, its buyers and its reviews.";
  }
  if (button) {
    button.classList.remove("hidden");
    button.textContent = currentUser ? "Claim this shop now" : "Sign in to claim";
  }
  if (signIn) signIn.classList.toggle("hidden", Boolean(currentUser));
}

async function maybeOpenClaimToken() {
  const token = claimTokenFromUrl();
  if (!token) return false;
  const isNew = token !== pendingClaimToken;
  pendingClaimToken = token;
  window.showView("claim");
  if (isNew) {
    renderClaimTokenScreen({ loading: true });
    try {
      const found = await getDocs(query(collection(db, "businesses"), where("claim_token", "==", token), limit(1)));
      pendingClaimBusiness = found.size ? { id: found.docs[0].id, ...found.docs[0].data() } : null;
    } catch (error) {
      logger.warn("claim.token_lookup_failed", { message: String(error?.message || error) });
      pendingClaimBusiness = null;
    }
  }
  renderClaimTokenScreen();
  return true;
}

window.claimBusinessFromToken = async () => {
  if (!pendingClaimToken) return;
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const button = document.getElementById("claim-token-button");
  const label = button ? button.textContent : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Claiming…";
  }
  try {
    const result = await claimBusinessWithToken(pendingClaimToken, {
      uid: currentUser.uid,
      email: currentUser.email || "",
      name: currentUser.displayName || ""
    });
    if (!result?.claimed) {
      throw new Error(result?.reason === "already_claimed"
        ? "This listing already belongs to another account."
        : "This claim link is no longer valid.");
    }
    const claimedName = result.name || pendingClaimBusiness?.name || "your shop";
    pendingClaimToken = "";
    pendingClaimBusiness = null;
    clearPendingClaim();
    showToast("Shop claimed", `${claimedName} is now yours. Your dashboard is open.`, "success");
    window.location.assign("/dashboard");
  } catch (error) {
    showToast("Could not claim this shop", error.message, "error");
    if (button) {
      button.disabled = false;
      button.textContent = label || "Claim this shop now";
    }
  }
};

window.dismissClaimToken = () => {
  pendingClaimToken = "";
  pendingClaimBusiness = null;
  const url = new URL(window.location.href);
  url.searchParams.delete("claim");
  try {
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch (error) {
    console.warn("Could not clear the claim link:", error);
  }
  window.showView("home");
};

function listingMapsUrl(business) {
  // The address usually already carries the city and state, so only append the
  // parts that are missing instead of repeating "Onitsha, Anambra" twice.
  const address = String(business?.address || "").trim();
  const haystack = address.toLowerCase();
  const parts = [business?.name || "", address];
  for (const label of [businessCityLabel(business || {}), businessStateLabel(business || {}), businessCountryLabel(business || {})]) {
    if (label && !haystack.includes(label.toLowerCase())) parts.push(label);
  }
  const query = parts.filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function openExternalUrl(url) {
  if (!url) return;
  window.open(url, "_blank", "noopener");
}

function businessPlanTier(business) {
  const tier = String(business?.planTier || business?.plan_tier || PLAN_TIERS.FREE).toLowerCase();
  return Object.values(PLAN_TIERS).includes(tier) ? tier : PLAN_TIERS.FREE;
}

function planLabelFor(tier) {
  if (tier === PLAN_TIERS.TOP_VERIFIED) return PLAN_PRICING.top_verified.label;
  if (tier === PLAN_TIERS.ENTERPRISE) return PLAN_PRICING.enterprise.label;
  return "Free";
}

function businessLeadCredits(business) {
  const value = business?.leadCreditsBalance ?? business?.lead_credits_balance;
  const credits = Number(value);
  return Number.isFinite(credits) ? Math.max(0, Math.trunc(credits)) : null;
}

// The short code a buyer's pre-filled WhatsApp message carries, so a vendor can
// match an incoming chat to the lead row the directory logged.
function leadTrackingRef(business) {
  const seed = String(business?.id || business?.slug || business?.name || "shop");
  return `SF-${stableHash(seed).toString(36).toUpperCase().slice(0, 5).padStart(5, "0")}`;
}

function planRenewalLabel(business, now = Date.now()) {
  const expiry = ledgerMillis(
    business?.subscriptionExpiresAtMs ?? business?.subscription_expires_at ?? business?.verifiedUntil
  );
  if (!Number.isFinite(expiry)) return "";
  if (expiry <= now) return "lapsed";
  const days = Math.ceil((expiry - now) / (24 * 60 * 60 * 1000));
  return days <= 1 ? "renews in under a day" : `renews in ${days} days`;
}

function isTopVerifiedActive(business, now = Date.now()) {
  if (business?.is_verified === true || business?.isVerified === true) {
    const adminExpiry = firstLedgerMillis(business, ["verifiedUntil", "verifiedExpiresAt", "badgeExpiresAt", "badge_expires_at"]);
    return !Number.isFinite(adminExpiry) || adminExpiry > now;
  }
  if (business?.isTopVerified !== true && business?.top_verified !== true) return false;
  const expiry = business.verifiedUntil ?? business.verifiedExpiresAt ?? business.badgeExpiresAt ?? business.badge_expires_at;
  if (expiry === undefined || expiry === null) return false;
  return ledgerMillis(expiry) > now;
}

function isVerifiedBusiness(business, now = Date.now()) {
  return isTopVerifiedActive(business, now);
}

function badgeExpiryLabel(business) {
  const expiry = firstLedgerMillis(business, ["verifiedUntil", "verifiedExpiresAt", "badgeExpiresAt", "badge_expires_at"]);
  if (!Number.isFinite(expiry)) return "the end of the review period";
  return new Date(expiry).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
}

function businessCityLabel(business) {
  return business?.hub || business?.city || "";
}

function businessStateLabel(business) {
  return business?.state || stateForCity(businessCityLabel(business)) || "";
}

function businessMarketLabel(business) {
  const city = businessCityLabel(business);
  const state = businessStateLabel(business);
  const country = businessCountryLabel(business);
  const base = city
    ? state && state !== city ? `${city}, ${state}` : city
    : state || country || "Nigeria";
  if (country && country !== "Nigeria" && !base.toLowerCase().includes(country.toLowerCase())) {
    return `${base}, ${country}`;
  }
  return base;
}

function isKnownCity(name) {
  const needle = String(name || "").trim().toLowerCase();
  if (!needle) return false;
  if (DIRECTORY_CITIES.some((city) => city.toLowerCase() === needle)) return true;
  return NIGERIA_CITIES.some((city) => city.name.toLowerCase() === needle);
}

function knownCityNames() {
  const names = new Set([
    ...DIRECTORY_CITIES,
    ...NIGERIA_CITIES.map((city) => city.name),
    ...firebaseBusinesses.map((business) => businessCityLabel(business)).filter(Boolean)
  ]);
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function cityCountryLabel(city) {
  const needle = directorySlug(city);
  if (!needle) return "";
  const match = firebaseBusinesses.find(business => directorySlug(businessCityLabel(business)) === needle);
  return match ? businessCountryLabel(match) : "Nigeria";
}

function ownerBadgeStatusLabel(business) {
  if (isVerifiedBusiness(business)) return "Verified · Admin Approved";
  return "Standard Free Listing";
}

function downgradedBadgeFields(business, expiryMillis) {
  const verificationLevel = business?.tier2Verified === true || business?.physicalVerified === true ? "tier_2" : "standard";
  return {
    isTopVerified: false,
    top_verified: false,
    verified: false,
    verifiedBadge: false,
    tier1Verified: false,
    verifiedTier: "listed",
    verification_level: verificationLevel,
    verificationLevel,
    badge_expires_at: Number.isFinite(expiryMillis) ? Timestamp.fromMillis(expiryMillis) : null,
    topVerifiedExpiredAt: serverTimestamp(),
    trust_status: "unverified"
  };
}

async function expireOwnTopVerifiedBadge() {
  if (!currentUser) return;
  const businessRef = await resolveOwnerBusinessRef();
  const snapshot = await getDoc(businessRef);
  if (!snapshot.exists()) return;
  const business = snapshot.data();
  const expiry = leadExpiryMillis(business);
  if (business.isTopVerified !== true || !Number.isFinite(expiry) || expiry > Date.now()) return;
  await updateDoc(businessRef, downgradedBadgeFields(business, expiry));
  await reloadDirectoryListing(businessRef);
  window.renderLiveDirectory();
  updateClaimTrustPreview({ reveal: false });
}

function scheduleTopVerifiedExpiryRefresh(businesses) {
  if (topVerifiedExpiryTimer) clearTimeout(topVerifiedExpiryTimer);
  const now = Date.now();
  const nextExpiry = businesses
    .filter(b => b.isTopVerified === true && (b.verifiedUntil ?? b.verifiedExpiresAt ?? b.badgeExpiresAt ?? b.badge_expires_at) != null)
    .map(b => ledgerMillis(b.verifiedUntil ?? b.verifiedExpiresAt ?? b.badgeExpiresAt ?? b.badge_expires_at))
    .filter(expiry => Number.isFinite(expiry) && expiry > now)
    .sort((a, b) => a - b)[0];
  if (!nextExpiry) return;
  topVerifiedExpiryTimer = setTimeout(() => {
    window.renderLiveDirectory();
  }, Math.min(nextExpiry - now + 1, 2147483647));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function timestampMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value && typeof value.toDate === "function") return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function notificationTypeLabel(type) {
  return {
    renewal_reminder: "Renewal reminder · 3 days",
    badge_expired: "Badge expired notice",
    proof_of_demand_upsell: "Proof-of-demand upsell",
    buyer_lead: "Verified buyer lead"
  }[type] || "Vendor notification";
}

async function markBusinessPhysicalVerified(request) {
  const phone = formatWhatsApp(request.phone || "");
  const business = adminBusinesses.find(b => phone &&
    [b.whatsapp, b.phone].some(value => formatWhatsApp(value) === phone)) ||
    adminBusinesses.find(b => String(b.name || "").toLowerCase() === String(request.businessName || "").toLowerCase());
  if (!business) return;
  await updateDoc(doc(db, "businesses", business.id), {
    tier2Verified: true,
    physicalVerified: true,
    physicalInspectionCompletedAt: serverTimestamp(),
    verification_level: "tier_2",
    verificationLevel: "tier_2"
  });
}

function renderAdminListingReports() {
  const container = document.getElementById("admin-listing-reports");
  if (!container) return;
  const openReports = adminListingReports.filter(report => !["reviewed", "dismissed"].includes(report.status));
  const closedReports = adminListingReports.filter(report => ["reviewed", "dismissed"].includes(report.status)).slice(0, 10);
  const ordered = [...openReports, ...closedReports];
  container.innerHTML = ordered.length
    ? ordered.map(report => {
        const business = adminBusinesses.find(b => b.id === report.businessId);
        const createdAt = timestampMillis(report.createdAt);
        const createdLabel = Number.isFinite(createdAt) ? new Date(createdAt).toLocaleString() : "Date unavailable";
        const status = report.status || "new";
        const isNew = status === "new";
        return `
          <article class="rounded-xl border ${isNew ? "border-red-200 bg-red-50" : "border-slate-200"} p-3">
            <p class="text-xs font-bold text-slate-900">${escapeHtml(business?.name || report.businessId || "Unknown business")} · ${escapeHtml(report.reason || "Report")}</p>
            ${report.note ? `<p class="mt-1 text-[11px] text-slate-700">${escapeHtml(report.note)}</p>` : ""}
            <p class="mt-1 text-[11px] text-slate-500">${escapeHtml(createdLabel)} · status: ${escapeHtml(status)}</p>
            <div class="mt-2 flex flex-wrap gap-2">
              ${business?.id ? `<a href="${escapeHtml(businessProfilePath(business))}" class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">View listing</a>` : ""}
              ${isNew
                ? `<button type="button" data-admin-report-action="reviewed" data-admin-report-id="${escapeHtml(report.id)}" class="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">Mark Reviewed</button>
                   <button type="button" data-admin-report-action="dismissed" data-admin-report-id="${escapeHtml(report.id)}" class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">Dismiss</button>`
                : ""}
            </div>
          </article>
        `;
      }).join("")
    : `<p class="py-2 text-xs text-slate-500">No suspicious listing reports yet.</p>`;
}

function renderAdminNotificationQueue() {
  const container = document.getElementById("admin-notification-queue");
  if (!container) return;
  const queued = adminVendorNotifications.filter(notification => (notification.status || "queued") === "queued");
  const handled = adminVendorNotifications.filter(notification => (notification.status || "queued") !== "queued").slice(0, 10);
  const ordered = [...queued, ...handled];
  container.innerHTML = ordered.length
    ? ordered.map(notification => {
        const phone = formatWhatsApp(notification.phone || "");
        const status = notification.status || "queued";
        return `
          <article class="rounded-xl border ${status === "queued" ? "border-amber-200 bg-amber-50" : "border-slate-200"} p-3">
            <p class="text-xs font-bold text-slate-900">${escapeHtml(notificationTypeLabel(notification.type))} · ${escapeHtml(notification.businessName || notification.businessId || "")}</p>
            <p class="mt-1 whitespace-pre-line text-[11px] text-slate-600">${escapeHtml(notification.message || "")}</p>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              ${phone
                ? `<a href="https://wa.me/${phone}?text=${encodeURIComponent(notification.message || "")}" target="_blank" rel="noopener" class="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Send on WhatsApp</a>`
                : `<span class="text-[11px] font-semibold text-red-600">No WhatsApp number</span>`}
              ${status === "queued"
                ? `<button type="button" data-admin-notification-action="sent" data-admin-notification-id="${escapeHtml(notification.id)}" class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">Mark Sent</button>`
                : ""}
              <span class="text-[10px] font-bold uppercase text-slate-500">${escapeHtml(status)}</span>
            </div>
          </article>
        `;
      }).join("")
    : `<p class="py-2 text-xs text-slate-500">No queued vendor reminders.</p>`;
}

const ADMIN_TOTALS_TTL_MS = 60 * 1000;

// The overview counts live in Postgres, not in the loaded page. Head counts are
// exact for all 1,443+ listings and are refreshed at most once a minute while the
// admin centre is open; the loaded slice only covers the newest rows.
async function loadAdminPlatformTotals({ force = false } = {}) {
  if (adminPlatformTotalsInFlight) return;
  if (!force && adminPlatformTotals && Date.now() - adminPlatformTotalsFetchedAt < ADMIN_TOTALS_TTL_MS) return;
  adminPlatformTotalsInFlight = true;
  try {
    adminPlatformTotals = await fetchPlatformTotals();
    adminPlatformTotalsFetchedAt = Date.now();
    renderAdminOverview();
  } catch (error) {
    console.warn("Could not load database totals:", error);
  } finally {
    adminPlatformTotalsInFlight = false;
  }
}

function renderAdminOverview() {
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  };
  const totals = adminPlatformTotals;
  // Before the head counts land, show what the page already knows (the loaded
  // slice or the cached/static total) rather than a misleading zero.
  const knownTotal = adminBusinesses.length || directoryTotalCount || cachedDirectoryTotal() || 0;
  const totalListings = totals ? totals.total : knownTotal;
  const claimedShops = totals ? totals.claimed : adminBusinesses.filter(business => Boolean(
    business.ownerUid || business.contactVerified === true || business.claimed === true || business.claimStatus === "claimed"
  )).length;
  const activeVerified = totals ? totals.verified : adminBusinesses.filter(business => isVerifiedBusiness(business)).length;
  const pendingOutreach = totals ? totals.pendingOutreach : adminBusinesses.filter(business => !business.contactedAt).length;
  const buyerRequests = Math.max(
    Number(adminPlatformOverview.total_buyer_requests || 0),
    adminBuyerRequestStats.total,
    Number(totals?.buyerRequests || 0)
  );
  const buyerLeads = Math.max(
    Number(adminPlatformOverview.total_buyer_leads_routed || 0),
    adminBuyerRequestStats.leads,
    Number(totals?.buyerLeads || 0)
  );
  setText("admin-stat-total-listings", totalListings.toLocaleString("en-NG"));
  setText("admin-stat-claimed-shops", claimedShops.toLocaleString("en-NG"));
  setText("admin-stat-active-verified", activeVerified.toLocaleString("en-NG"));
  setText("admin-stat-pending-outreach", pendingOutreach.toLocaleString("en-NG"));
  setText("admin-stat-buyer-leads", buyerLeads.toLocaleString("en-NG"));
  setText("admin-stat-buyer-requests", buyerRequests.toLocaleString("en-NG"));
  renderAdminFunnel();
  if (!totals) loadAdminPlatformTotals();
}

// Free -> Verified -> Leads -> Paid -> MRR. The numbers come from
// platform_funnel_metrics() so they cover all 1,500+ rows, not the loaded page.
let adminFunnelMetrics = null;
let adminFunnelFetchedAt = 0;
let adminFunnelInFlight = false;

async function loadAdminFunnelMetrics({ force = false } = {}) {
  if (adminFunnelInFlight) return;
  if (!force && adminFunnelMetrics && Date.now() - adminFunnelFetchedAt < ADMIN_TOTALS_TTL_MS) return;
  adminFunnelInFlight = true;
  try {
    adminFunnelMetrics = await fetchFunnelMetrics();
    adminFunnelFetchedAt = Date.now();
    renderAdminFunnel();
  } catch (error) {
    console.warn("Could not load the conversion funnel:", error);
  } finally {
    adminFunnelInFlight = false;
  }
}

function renderAdminFunnel() {
  const metrics = adminFunnelMetrics;
  if (!metrics) {
    loadAdminFunnelMetrics();
    return;
  }
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  };
  const count = key => Number(metrics[key] || 0);
  setText("admin-funnel-signups", count("claimed_shops").toLocaleString("en-NG"));
  setText("admin-funnel-verified", count("tier1_verified").toLocaleString("en-NG"));
  setText("admin-funnel-leads", count("leads_30d").toLocaleString("en-NG"));
  setText("admin-funnel-missed", count("missed_leads_30d").toLocaleString("en-NG"));
  setText("admin-funnel-paid", count("paid_top_verified").toLocaleString("en-NG"));
  setText("admin-funnel-top", count("top_verified").toLocaleString("en-NG"));
  setText("admin-funnel-mrr", `₦${count("mrr_ngn").toLocaleString("en-NG")}`);
}

function renderAdminControlCenter() {
  renderAdminOverview();
  renderAdminListingReports();
  renderAdminNotificationQueue();

  const businessesContainer = document.getElementById("admin-businesses");
  if (!businessesContainer) return;
  const search = (document.getElementById("admin-business-search")?.value || "").trim().toLowerCase();
  const matches = adminBusinesses
    .filter(business => [business.name, business.hub, business.city, business.category]
      .some(value => String(value || "").toLowerCase().includes(search)))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  businessesContainer.innerHTML = matches.length
    ? matches.map(business => {
        const active = isVerifiedBusiness(business);
        const expiry = timestampMillis(business.verifiedUntil ?? business.verifiedExpiresAt ?? business.badgeExpiresAt ?? business.badge_expires_at);
        const remainingLabel = (millis) => {
          if (!Number.isFinite(millis)) return "No active expiry";
          const remaining = Math.max(0, millis - Date.now());
          const days = Math.floor(remaining / 86400000);
          const hours = Math.floor((remaining % 86400000) / 3600000);
          return `${days}d ${hours}h remaining`;
        };
        const expiryLabel = remainingLabel(expiry);
        const views = Number(business.profile_views ?? business.profileViews ?? 0);
        const inquiries = Number(business.buyer_inquiries ?? business.buyerInquiries ?? 0);
        const level = businessVerificationLevel({ ...business, verified: active });
        return `
          <article class="rounded-xl border border-slate-200 p-3">
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <p class="text-xs font-bold text-slate-900">${escapeHtml(business.name || "Unnamed business")}</p>
                <p class="mt-1 text-[11px] text-slate-500">${escapeHtml(business.hub || business.city || "Location unavailable")} · ${escapeHtml(business.category || "Category unavailable")}</p>
                <p class="mt-1 text-[11px] font-semibold text-slate-600">&#128065; ${views} profile views · &#128172; ${inquiries} buyer inquiries · ${escapeHtml(verificationLevelLabel(level))}</p>
                <p class="mt-1 text-[11px] font-semibold ${active ? "text-emerald-700" : "text-slate-500"}">${active ? "✔ Admin Verified" : "Not verified"} · ${escapeHtml(expiryLabel)}</p>
                <p class="mt-1 text-[11px] font-semibold text-slate-500">${Number(business.referralCount || 0)} referrals</p>
              </div>
              <div class="flex shrink-0 flex-wrap gap-2">
                <button type="button" data-admin-badge-action="${active ? "revoke" : "activate"}" data-admin-business-id="${escapeHtml(business.id)}" class="rounded-lg ${active ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"} px-3 py-2 text-xs font-bold text-white">${active ? "Remove Verification" : "Verify Free (Admin)"}</button>
              </div>
            </div>
          </article>
        `;
      }).join("")
    : `<p class="py-2 text-xs text-slate-500">${search ? "No businesses match this search." : "No registered businesses found."}</p>`;
}

// /admin owns this panel now, so marketplace.js mounts it by name.
window.mountAdminControlCenter = () => startAdminControlCenter();

function startAdminControlCenter() {
  if (!isAuthorizedAdmin(currentUser)) return;
  const panel = document.getElementById("admin-control-center");
  panel?.classList.remove("hidden");
  loadAdminPlatformTotals();
  if (panel && !adminControlCenterListenersAttached) {
    panel.addEventListener("input", event => {
      if (event.target.id === "admin-business-search") renderAdminControlCenter();
    });
    panel.addEventListener("click", async event => {
      const reportAction = event.target.closest("[data-admin-report-action]");
      if (reportAction) {
        const status = reportAction.dataset.adminReportAction;
        if (!["reviewed", "dismissed"].includes(status)) return;
        reportAction.disabled = true;
        try {
          await updateDoc(doc(db, "listing_reports", reportAction.dataset.adminReportId), {
            status,
            reviewedAt: serverTimestamp()
          });
        } catch (err) {
          showToast("Could Not Update Report", err.message, "error");
          reportAction.disabled = false;
        }
        return;
      }

      const notificationAction = event.target.closest("[data-admin-notification-action]");
      if (notificationAction) {
        notificationAction.disabled = true;
        try {
          await updateDoc(doc(db, "vendor_notifications", notificationAction.dataset.adminNotificationId), {
            status: "sent",
            sentAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        } catch (err) {
          showToast("Could Not Update Reminder", err.message, "error");
          notificationAction.disabled = false;
        }
        return;
      }

      const badgeButton = event.target.closest("[data-admin-badge-action]");
      if (!badgeButton) return;
      const businessId = badgeButton.dataset.adminBusinessId;
      const action = badgeButton.dataset.adminBadgeAction;
      if (!businessId || !["activate", "revoke"].includes(action)) return;
      const targetBusiness = adminBusinesses.find(business => business.id === businessId);
      if (action === "activate" && !isBadgeVerificationEligible(targetBusiness)) {
        // Admins may verify anyway; the proof gap is recorded in the toast so it
        // is visible, never a silent approval gate.
        const missing = missingVerificationRequirements(targetBusiness);
        showToast(
          "Verified Without Full Proof",
          `${targetBusiness?.name || "This shop"} is missing ${missing.map(item => item.label.toLowerCase()).join(", ")} (${verificationTypeOptionLabel(verificationTypeOf(targetBusiness))}). Collect it before the next renewal.`
        );
      }
      badgeButton.disabled = true;
      try {
        const now = Date.now();
        const tier2Active = targetBusiness?.tier2Verified === true || targetBusiness?.physicalVerified === true;
        if (action === "activate") {
          await adminGrantVerifiedBadge(businessId);
        } else {
          await updateDoc(doc(db, "businesses", businessId), {
            is_verified: false,
            isVerified: false,
            isTopVerified: false,
            verified: false,
            verifiedBadge: false,
            verifiedUntil: Timestamp.fromMillis(now),
            verifiedExpiresAt: Timestamp.fromMillis(now),
            badgeExpiresAt: Timestamp.fromMillis(now),
            badge_expires_at: Timestamp.fromMillis(now),
            tier1Verified: false,
            verification_level: tier2Active ? "tier_2" : "standard",
            verificationLevel: tier2Active ? "tier_2" : "standard",
            verificationSource: "admin_revoked",
            trust_status: "unverified",
            updatedAt: serverTimestamp()
          });
          await reloadDirectoryListing(doc(db, "businesses", businessId));
        }
        showToast(action === "activate" ? "Verified Free (Admin)" : "Badge Revoked", action === "activate"
          ? "The free verified badge is active for 30 days."
          : "The business badge has been revoked.");
      } catch (err) {
        showToast("Could Not Update Business Badge", err.message, "error");
        badgeButton.disabled = false;
      }
    });
    adminControlCenterListenersAttached = true;
  }

  if (!adminBusinessesUnsubscribe) {
    adminBusinessesUnsubscribe = onSnapshot(
      query(collection(db, "businesses"), orderBy("createdAt", "desc"), limit(300)),
      snapshot => {
        adminBusinesses = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        renderAdminControlCenter();
      },
      err => showAdminListenerError("Could Not Load Registered Businesses", err)
    );
  }
  if (!adminListingReportsUnsubscribe) {
    adminListingReportsUnsubscribe = onSnapshot(
      query(collection(db, "listing_reports"), orderBy("createdAt", "desc"), limit(50)),
      snapshot => {
        adminListingReports = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        renderAdminControlCenter();
      },
      err => showAdminListenerError("Could Not Load Listing Reports", err)
    );
  }
  if (!adminVendorNotificationsUnsubscribe) {
    adminVendorNotificationsUnsubscribe = onSnapshot(
      query(collection(db, "vendor_notifications"), orderBy("createdAt", "desc"), limit(50)),
      snapshot => {
        adminVendorNotifications = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        renderAdminControlCenter();
      },
      err => showAdminListenerError("Could Not Load Vendor Reminders", err)
    );
  }
  if (!adminBuyerRequestsUnsubscribe) {
    adminBuyerRequestsUnsubscribe = onSnapshot(
      query(collection(db, "buyer_requests"), orderBy("createdAt", "desc"), limit(500)),
      snapshot => {
        adminBuyerRequestStats = {
          total: snapshot.size,
          leads: snapshot.docs.reduce((sum, item) => sum + Number(item.data().matchedVendors || 0), 0)
        };
        renderAdminOverview();
      },
      err => showAdminListenerError("Could Not Load Buyer Requests", err)
    );
  }
  if (!adminPlatformOverviewUnsubscribe) {
    adminPlatformOverviewUnsubscribe = onSnapshot(
      doc(db, "platform_metrics", "overview"),
      snapshot => {
        adminPlatformOverview = snapshot.exists() ? snapshot.data() : {};
        renderAdminOverview();
      },
      err => showAdminListenerError("Could Not Load Platform Metrics", err)
    );
  }
  if (!adminExpiryCountdownTimer) {
    adminExpiryCountdownTimer = setInterval(renderAdminControlCenter, 60 * 1000);
  }
  if (!adminOutreachLoaded && !adminOutreachLoading) window.refreshAdminOutreachQueue();
  window.renderAdminClaimRequests();
}

function stopAdminControlCenter() {
  adminBusinessesUnsubscribe?.();
  adminListingReportsUnsubscribe?.();
  adminVendorNotificationsUnsubscribe?.();
  adminPlatformOverviewUnsubscribe?.();
  adminBuyerRequestsUnsubscribe?.();
  adminBusinessesUnsubscribe = null;
  adminListingReportsUnsubscribe = null;
  adminVendorNotificationsUnsubscribe = null;
  adminPlatformOverviewUnsubscribe = null;
  adminBuyerRequestsUnsubscribe = null;
  adminBuyerRequestStats = { total: 0, leads: 0 };
  adminBusinesses = [];
  adminListingReports = [];
  adminVendorNotifications = [];
  adminPlatformOverview = {};
  if (adminExpiryCountdownTimer) clearInterval(adminExpiryCountdownTimer);
  adminExpiryCountdownTimer = null;
  document.getElementById("admin-control-center")?.classList.add("hidden");
}

// The cache is a first paint, not the truth. An entry is re-read from Firestore
// when it was written before the badge fields existed (no trust_status), when it
// never recorded updatedAt, or when it claims a badge from a cache older than
// DIRECTORY_CACHE_MAX_AGE_MS.
function cachedListingNeedsRefresh(item, cacheSavedAt) {
  if (!item?.id || revalidatedListingIds.has(item.id)) return false;
  if (!item.trust_status) return true;
  if (!Number.isFinite(ledgerMillis(item.updatedAt))) return true;
  const claimsBadge = item.isTopVerified === true || item.top_verified === true ||
    item.verified === true || item.verifiedBadge === true || item.tier1Verified === true ||
    ["tier_1", "tier_2"].includes(String(item.verification_level || item.verificationLevel || ""));
  if (!claimsBadge) return false;
  return !Number.isFinite(cacheSavedAt) || Date.now() - cacheSavedAt > DIRECTORY_CACHE_MAX_AGE_MS;
}

async function revalidateCachedListings(listings, cacheSavedAt) {
  const candidates = (listings || [])
    .filter(item => cachedListingNeedsRefresh(item, cacheSavedAt))
    .slice(0, DIRECTORY_REVALIDATE_LIMIT);
  if (!candidates.length) return 0;
  candidates.forEach(item => revalidatedListingIds.add(item.id));
  const snapshots = await Promise.all(candidates.map(item =>
    getDoc(doc(db, "businesses", item.id)).catch(() => null)
  ));
  let changed = 0;
  snapshots.forEach((snapshot, index) => {
    if (!snapshot?.exists?.()) return;
    const businessId = candidates[index].id;
    if (syncDirectoryListing(businessId, { id: businessId, ...snapshot.data() }, { render: false })) changed += 1;
  });
  if (changed) {
    window.saveSwiftFindCache?.(firebaseBusinesses);
    window.renderLiveDirectory();
  }
  return changed;
}

// A badge write must flip the public card straight away. The directory only
// subscribes to the first page ordered by isTopVerified, so a listing outside
// that page would otherwise keep its stale cached copy until a full reload.
function syncDirectoryListing(businessId, data, { render = true } = {}) {
  if (!businessId || !data) return false;
  let touched = false;
  const merge = list => list.map(item => {
    if ((item?.id ?? item?.docId) !== businessId) return item;
    touched = true;
    return { ...item, ...data, id: businessId };
  });
  firebaseBusinesses = merge(firebaseBusinesses);
  additionalBusinesses = merge(additionalBusinesses);
  // A card rendered from the offline feed still has to flip without a reload.
  staticDirectoryFeed = merge(staticDirectoryFeed);
  if (sharedBusiness?.id === businessId) {
    sharedBusiness = { ...sharedBusiness, ...data, id: businessId };
    touched = true;
  }
  // Never rewrite the cache for a listing that is not loaded yet: an empty write
  // would wipe the listings the next page load renders from.
  if (!touched) return false;
  if (render) {
    window.saveSwiftFindCache?.(firebaseBusinesses);
    window.renderLiveDirectory();
  }
  return true;
}

async function reloadDirectoryListing(businessRef) {
  try {
    const fresh = await getDoc(businessRef);
    if (fresh.exists()) syncDirectoryListing(businessRef.id, { id: businessRef.id, ...fresh.data() });
  } catch (error) {
    console.warn("Could not refresh the directory listing after the badge change:", error);
  }
}

window.reloadDirectoryListingById = async (businessId) => {
  if (!businessId) return false;
  revalidatedListingIds.add(businessId);
  try {
    const fresh = await getDoc(doc(db, "businesses", businessId));
    if (!fresh.exists()) return false;
    return syncDirectoryListing(businessId, { id: businessId, ...fresh.data() });
  } catch (error) {
    console.warn("Could not refresh listing", businessId, error);
    return false;
  }
};

window.renderLiveDirectory = () => {
  const q = (document.getElementById("search-input")?.value || "").toLowerCase();
  const hub = document.getElementById("filter-hub")?.value || "";
  const cat = document.getElementById("filter-category")?.value || "";
  const profileSourceActive = Boolean(currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug || currentDirectoryRoute.businessId);
  const directorySource = profileSourceActive
    ? mergeDirectoryListings(firebaseBusinesses, serverDirectoryRows)
    : (directoryServerMode ? serverDirectoryRows : firebaseBusinesses);
  const allBusinesses = [
    ...directorySource,
    ...(sharedBusiness && !directorySource.some(b => b.id === sharedBusiness.id) ? [sharedBusiness] : [])
  ]
    .map(b => ({
      ...b,
      hub: b.hub || b.city || "",
      description: b.description || b.desc || "",
      photo: b.photo || b.photoUrl || b.image || "",
      whatsapp: b.whatsapp || b.phone || "",
      verified: isVerifiedBusiness(b)
    }));
  // The directory is a contact list, not a map index: a row without a usable
  // number has no WhatsApp or Call action, so it never reaches the grid.
  const directoryBusinesses = allBusinesses.filter(b => Boolean(b.id) && Boolean(b.name) && Boolean(listingPhone(b)));
  renderedDirectoryBusinesses = directoryBusinesses;
  scheduleTopVerifiedExpiryRefresh(directoryBusinesses);
  
  const profileBusiness = (currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug || currentDirectoryRoute.businessId)
    ? directoryBusinesses.find(b =>
        (currentDirectoryRoute.businessId && b.id === currentDirectoryRoute.businessId) ||
        businessSlugFor(b) === (currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug) ||
        directorySlug(b.name) === (currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug)
      )
    : null;
  if (profileBusiness && currentDirectoryRoute.businessSlug) canonicalizeBusinessRoute(profileBusiness);
  const routeSlug = currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug;
  if (routeSlug && !profileBusiness && routeBusinessLookupKey !== routeSlug) {
    routeBusinessLookupKey = routeSlug;
    lookupDirectoryBusinessBySlug(routeSlug).then((business) => {
      if (currentDirectoryRoute.businessSlug !== routeSlug && currentDirectoryRoute.reviewSlug !== routeSlug) return;
      if (business) {
        sharedBusiness = business;
        currentDirectoryRoute.businessId = business.id;
        window.renderLiveDirectory();
      } else if (currentDirectoryRoute.reviewSlug === routeSlug) {
        const title = document.getElementById("review-business-title");
        const summary = document.getElementById("review-business-summary");
        if (title) title.textContent = "Business listing not found";
        if (summary) summary.textContent = "This review link is no longer available.";
      } else if (cleanStaleListingUrl()) {
        // A pruned shop slug should fall back to the directory silently.
        window.renderLiveDirectory();
      }
    }).catch(error => {
      console.warn("Could not load the business profile for this route:", error);
    });
  }
  // A city route already implies its state, and legacy rows can carry the hub
  // in `state`, so filtering a city page by the derived state hides most of it.
  const routeState = currentDirectoryRoute.city ? "" : (currentDirectoryRoute.state || "");
  const routeCountry = currentDirectoryRoute.country || "";
  const savedIds = savedShopIds();
  const filtered = directoryBusinesses
    .filter(b =>
      currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug || currentDirectoryRoute.businessId
        ? b === profileBusiness
        : (!q || `${b.name} ${b.category} ${b.description} ${b.address} ${(productSearchIndex.get(b.id) || []).join(" ")}`.toLowerCase().includes(q)) &&
          (!routeCountry || businessCountryLabel(b).toLowerCase() === routeCountry.toLowerCase()) &&
          (!hub || cityNameMatches(businessCityLabel(b), hub) || cityNameMatches(b.city, hub) || cityNameMatches(b.hub, hub)) &&
          (!routeState || businessStateLabel(b) === routeState) &&
          (!cat || matchesCategorySelection(b, cat)) &&
          (!verifiedShopsOnly || isVerifiedBusiness(b)) &&
          (!savedShopsOnly || savedIds.has(b.id))
    )
    .sort((a, b) => directorySort === "trending"
      ? (Number(b.ratingAverage || 0) - Number(a.ratingAverage || 0)) ||
        (Number(b.reviewCount || 0) - Number(a.reviewCount || 0)) ||
        String(a.name || "").localeCompare(String(b.name || ""))
      : Number(isVerifiedBusiness(b)) - Number(isVerifiedBusiness(a)));
  const filterKey = [q, hub, cat, routeState, routeCountry, routeSlug || "", verifiedShopsOnly, savedShopsOnly, directorySort].join("|");
  if (filterKey !== lastDirectoryFilterKey) {
    lastDirectoryFilterKey = filterKey;
    visibleDirectoryLimit = DIRECTORY_RENDER_PAGE_SIZE;
  }
  lastFilteredBusinessCount = filtered.length;
  const visibleBusinesses = filtered.slice(0, visibleDirectoryLimit);
  updateDirectoryMetadata(filtered);
  if (currentDirectoryRoute.businessSlug && profileBusiness?.id) {
    trackProfileView(profileBusiness.id);
    if (!claimInviteAutoOpened && new URLSearchParams(window.location.search).get("claim") === "1") {
      claimInviteAutoOpened = true;
      window.setTimeout(() => window.startBusinessClaim(
        profileBusiness.id,
        profileBusiness.name,
        businessCityLabel(profileBusiness),
        profileBusiness.category
      ), 300);
    }
  }

  const grid = document.getElementById("directory-grid");
  if (!grid) return;
  setDirectoryHomeVisibility(Boolean(currentDirectoryRoute.reviewSlug));
  document.getElementById("view-review")?.classList.toggle("hidden", !currentDirectoryRoute.reviewSlug);
  if (currentDirectoryRoute.reviewSlug) renderReviewRoute(profileBusiness);
  if (!grid.dataset.inquiryHandlersAttached) {
    grid.addEventListener("click", (event) => {
      const channelButton = event.target.closest("[data-listing-channel]");
      if (channelButton) {
        event.preventDefault();
        window.handleListingChannel(channelButton.dataset.businessId, channelButton.dataset.listingChannel);
        return;
      }
      const supportButton = event.target.closest("[data-support-business-id]");
      if (supportButton) {
        event.preventDefault();
        window.openSupportModal(
          supportButton.dataset.supportBusinessId,
          supportButton.dataset.supportBusinessName,
          supportButton.dataset.supportBusinessAddress
        );
        return;
      }
      const chatButton = event.target.closest("[data-chat-business]");
      if (chatButton) {
        event.preventDefault();
        window.chatWithBusiness(chatButton.dataset.chatBusiness);
        return;
      }
      const escrowButton = event.target.closest("[data-escrow-business]");
      if (escrowButton) {
        event.preventDefault();
        window.buyFromBusiness(escrowButton.dataset.escrowBusiness);
        return;
      }
      const detailButton = event.target.closest("[data-shop-detail]");
      if (detailButton) {
        event.preventDefault();
        window.openShopDetailModal(detailButton.dataset.shopDetail);
        return;
      }
      const claimLink = event.target.closest("[data-claim-business]");
      if (claimLink) {
        event.preventDefault();
        window.startBusinessClaim(
          claimLink.dataset.businessId,
          claimLink.dataset.businessName,
          claimLink.dataset.businessHub,
          claimLink.dataset.businessCategory
        );
        return;
      }
      const reportButton = event.target.closest("[data-report-business-id]");
      if (reportButton) {
        event.preventDefault();
        window.reportBusinessListing(reportButton.dataset.reportBusinessId, reportButton.dataset.reportDefaultReason || "");
        return;
      }
      const quoteButton = event.target.closest("[data-request-quote]");
      if (quoteButton) {
        event.preventDefault();
        window.requestShopQuote(quoteButton.dataset.requestQuote, quoteButton.dataset.productId || "");
        return;
      }
      const contactLink = event.target.closest("[data-inquiry-id]");
      if (contactLink) {
        trackContactClick(
          contactLink.dataset.inquiryId,
          contactLink.dataset.engagementType === "call_click" ? "call_click" : "whatsapp_click"
        );
      }
    });
    grid.dataset.inquiryHandlersAttached = "true";
  }
  // Saved and Verified are client-side views over the loaded page, so there is
  // never another server page to fetch for them.
  const canLoadMore = !savedShopsOnly && !verifiedShopsOnly &&
    (hasMoreBusinesses || filtered.length > visibleBusinesses.length);
  const loadMoreButton = document.getElementById("load-more-btn");
  if (loadMoreButton) loadMoreButton.classList.toggle("hidden", !canLoadMore);

  if (!filtered.length) {
    document.getElementById("load-more-btn")?.classList.add("hidden");
    const scope = [currentDirectoryRoute.city, currentDirectoryRoute.country].filter(Boolean).join(", ");
    const title = savedShopsOnly
      ? "No saved shops yet"
      : verifiedShopsOnly
        ? "No verified shops match this filter yet"
        : scope
          ? `No businesses in ${escapeHtml(scope)} yet`
          : "No businesses match your filter yet";
    const copy = savedShopsOnly
      ? "Open any shop card and tap Save this shop to keep it here."
      : "Know a local business here? List it free and it appears in the directory right away.";
    grid.innerHTML = `<div class="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
      <p class="text-sm font-extrabold text-[#0A1128]">${title}</p>
      <p class="mx-0 mt-1 text-xs text-slate-500">${copy}</p>
      ${savedShopsOnly ? "" : `<button type="button" onclick="startAddBusinessFlow()" class="sf-card-pill mx-auto mt-3 bg-[#059669] px-4 text-white">Add a Business Free</button>`}
    </div>`;
    return;
  }

  grid.innerHTML = visibleBusinesses.map(b => {
    const isProfileRoute = Boolean(currentDirectoryRoute.businessSlug) && b === profileBusiness;
    const trustState = businessTrustState(b);
    // One verified flag for the whole card: the stored `verified` field can lag
    // behind an admin grant, while the ledger state is what buyers trust.
    const cardVerified = isVerifiedBusiness(b) || trustState === TRUST_STATES.ACTIVE_VERIFIED;
    const cityLabel = businessCityLabel(b) || businessCountryLabel(b) || "Nigeria";
    const addressLabel = String(b.address || "").trim();
    // Imported shops often carry only the city as "address"; do not print it twice.
    const showAddress = Boolean(addressLabel) && addressLabel.toLowerCase() !== cityLabel.toLowerCase();
    const summary = String(b.description || "").trim();
    const shopVideo = /^https:\/\//i.test(String(b.shopVideoUrl || "")) ? String(b.shopVideoUrl) : "";
    const ratingAverage = Number(b.ratingAverage || 0);
    const reviewCount = Number(b.reviewCount || 0);
    const canClaim = b.id && (!b.ownerUid || b.ownerUid !== currentUser?.uid);
    const detailButton = b.id
      ? `<button type="button" class="sf-card-open" data-shop-detail="${escapeHtml(b.id)}" aria-label="Open details for ${escapeHtml(b.name)}">`
      : `<div class="sf-card-open">`;
    const detailClose = b.id ? "</button>" : "</div>";
    // Verified only: a shop without a live badge shows no pill at all, and the
    // detail sheet carries the caution state instead.
    // A live badge names the tier a buyer is looking at: Tier 1 is the free
    // admin-reviewed level every verified directory shop carries.
    const tierOneBadge = cardVerified && (
      businessVerificationLevel(b) === "tier1" || b.isTopVerified === true
      || b.tier1Verified === true || b.verification_level === "tier1"
    );
    const verifiedLabel = tierOneBadge ? "Tier 1 Verified" : "Verified";
    const verifiedPill = cardVerified
      ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-1 text-[11px] font-extrabold text-[#15803D]" title="${escapeHtml(verificationTypeBadgeLabel(b))}"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-verified"></use></svg>${verifiedLabel}</span>`
      : "";
    // Buyers only see a rating once a real review exists.
    const ratingRow = reviewCount > 0
      ? `<p class="mt-1.5 flex items-center gap-1 text-[14px] text-[#334155]"><svg class="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" focusable="false"><use href="#icon-star"></use></svg><span class="font-extrabold">${ratingAverage.toFixed(1)}</span><span class="font-semibold text-[#64748B]">(${reviewCount} review${reviewCount === 1 ? "" : "s"})</span></p>`
      : "";
    // Buyers stay inside escrow: chat opens the in-platform thread and the
    // money button opens checkout. A shop's public number lives in its detail
    // sheet, never on the card.
    const contactAction = escrowCardActions(b);
    // The profile route is the shop's own page, so it keeps its live detail,
    // trust ledger and free claim link. Directory cards stay clean and open the
    // detail sheet for everything secondary.
    const profileExtras = isProfileRoute ? `
        <div class="mt-3 flex items-start gap-1.5 text-sm leading-relaxed text-slate-600">
          <svg class="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" focusable="false"><use href="#icon-pin"></use></svg>
          <p class="min-w-0 flex-1">
            <span class="font-bold text-slate-800">${escapeHtml(cityLabel)}</span>
            ${showAddress ? `<a href="${escapeHtml(listingMapsUrl(b))}" target="_blank" rel="noopener noreferrer" class="line-clamp-2 underline decoration-dotted hover:text-emerald-800">${escapeHtml(addressLabel)}</a>` : ""}
          </p>
        </div>
        ${b.hours ? `<p class="mt-1 flex items-center gap-1.5 text-[13px] text-slate-500"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-clock"></use></svg>${escapeHtml(b.hours)}</p>` : ""}
        ${shopVideo ? `<a href="${escapeHtml(shopVideo)}" target="_blank" rel="noopener noreferrer" class="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-700 hover:underline"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-play"></use></svg>View live shop photo/video</a>` : ""}
        ${renderPublicLinks(b)}
        ${renderTrustLedger(b)}${renderVerificationBreakdown(b)}<div id="profile-products" class="mt-2 rounded-xl border border-slate-100 bg-slate-50 p-3"><p class="text-[11px] text-slate-500">Loading products…</p></div>
        ${cardVerified && canClaim
          ? `<button type="button" data-claim-business="true" data-business-id="${escapeHtml(b.id)}" data-business-name="${escapeHtml(b.name)}" data-business-hub="${escapeHtml(businessCityLabel(b))}" data-business-category="${escapeHtml(b.category)}" class="mt-2 w-full rounded-xl border-2 border-emerald-300 bg-emerald-50 py-3 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100">Claim &amp; Verify This Business · Free</button>`
          : ""}` : "";
    return `
    <article id="${b.id ? `listing-${String(b.id).replace(/[^a-zA-Z0-9_-]/g, "-")}` : ""}" class="sf-listing-card group flex flex-col overflow-hidden rounded-xl border border-[#E2E8F0] bg-white p-0 ${b.id === highlightedShopId ? "ring-4 ring-emerald-500 scroll-mt-24" : ""} ${isProfileRoute ? "col-span-full" : ""}">
      ${detailButton}
        ${renderBusinessBanner(b, { variant: isProfileRoute ? "profile" : "card" })}
        <div class="px-[18px] pt-3">
        <div class="flex items-start justify-between gap-2">
          <h3 class="min-w-0 text-[18px] font-bold leading-snug text-[#0F172A]">${escapeHtml(b.name)}</h3>
          ${verifiedPill}
        </div>
        <p class="mt-1 text-[14px] font-semibold text-[#64748B]">${escapeHtml(b.category)} • ${escapeHtml(cityLabel)}</p>
        ${summary ? `<p class="mt-2 line-clamp-2 text-[14px] leading-relaxed text-[#334155]">${escapeHtml(summary)}</p>` : ""}
        ${ratingRow}
        </div>
      ${detailClose}
      ${isProfileRoute ? "" : `<div class="px-[14px] pt-2" data-card-products="${escapeHtml(b.id || "")}"></div>`}
      ${profileExtras}
      <div class="mt-auto pt-3 px-[14px] pb-[14px]">
        ${contactAction}
      </div>
    </article>
  `;
  }).join("");
  paintCardProductStrips();
  // The price list lives inside the profile card, so it can only paint after
  // the card markup is in the document.
  if (profileBusiness && (currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug)) {
    void loadProfileProducts(profileBusiness);
  }
  void loadShopProducts(visibleBusinesses.map(b => b.id).filter(Boolean));
  if (highlightedShopId) {
    const targetCard = document.getElementById(`listing-${highlightedShopId.replace(/[^a-zA-Z0-9_-]/g, "-")}`);
    if (targetCard) {
      targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
      highlightedShopId = "";
    }
  }
};

function renderReviewRoute(business) {
  const title = document.getElementById("review-business-title");
  const summary = document.getElementById("review-business-summary");
  const contact = document.getElementById("review-business-contact");
  const feedback = document.getElementById("review-feedback");
  if (!title || !summary) return;
  reviewBusinessId = business?.id || currentDirectoryRoute.businessId || "";
  title.textContent = business?.name || "Business review";
  summary.textContent = business
    ? `${Number(business.ratingAverage || 0).toFixed(Number(business.reviewCount) ? 1 : 0)} ★ · ${Number(business.reviewCount || 0)} review${Number(business.reviewCount || 0) === 1 ? "" : "s"}`
    : "Loading business details…";
  if (contact && business) {
    const phone = listingPhone(business);
    contact.innerHTML = phone
      ? `
      <a data-inquiry-id="${escapeHtml(business.id)}" data-engagement-type="whatsapp_click" href="${escapeHtml(listingWhatsAppUrl(business))}" target="_blank" rel="noopener noreferrer" class="rounded-xl bg-emerald-600 px-3 py-2.5 text-center text-xs font-bold text-white">WhatsApp</a>
      <a data-inquiry-id="${escapeHtml(business.id)}" data-engagement-type="call_click" href="${escapeHtml(listingTelUrl(business))}" class="rounded-xl bg-slate-100 px-3 py-2.5 text-center text-xs font-bold text-slate-800">Call Direct</a>
    `
      : "";
  } else if (contact) {
    contact.innerHTML = "";
  }
  if (feedback) feedback.classList.add("hidden");
  if (!business && reviewBusinessId) {
    getDoc(doc(db, "businesses", reviewBusinessId)).then(snapshot => {
      if (snapshot.exists()) {
        const loaded = { id: snapshot.id, ...snapshot.data() };
        sharedBusiness = loaded;
        renderReviewRoute(loaded);
        window.renderLiveDirectory();
      } else {
        title.textContent = "Business listing not found";
        summary.textContent = "This review link is no longer available.";
      }
    }).catch(error => {
      title.textContent = "Could not load this business";
      summary.textContent = error.message || "Please try again later.";
    });
  }
}

document.getElementById("review-business-contact")?.addEventListener("click", (event) => {
  const contactLink = event.target.closest("[data-inquiry-id]");
  if (contactLink) {
    trackContactClick(
      contactLink.dataset.inquiryId,
      contactLink.dataset.engagementType === "call_click" ? "call_click" : "whatsapp_click"
    );
  }
});

window.submitBusinessReview = async (event) => {
  event.preventDefault();
  const feedback = document.getElementById("review-feedback");
  const button = document.getElementById("review-submit");
  if (!reviewBusinessId) {
    if (feedback) {
      feedback.textContent = "This business could not be identified.";
      feedback.className = "mt-3 text-xs font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
    return;
  }
  const rating = Number(document.getElementById("review-rating")?.value);
  const comment = document.getElementById("review-comment")?.value.trim() || "";
  const storageKey = `swiftfind_review_${reviewBusinessId}`;
  let reviewerKey = reviewSessionKeys.get(reviewBusinessId) || "";
  let inquirySessionKey = inquirySessionKeys.get(reviewBusinessId) || "";
  try {
    inquirySessionKey ||= sessionStorage.getItem(`swiftfind_inquiry_${reviewBusinessId}_key`) || "";
  } catch {
    inquirySessionKey = "";
  }
  if (!inquirySessionKey) {
    if (feedback) {
      feedback.textContent = "Contact this business from the same browser session before submitting a review.";
      feedback.className = "mt-3 text-xs font-semibold text-amber-700";
      feedback.classList.remove("hidden");
    }
    return;
  }
  try {
    reviewerKey ||= sessionStorage.getItem(storageKey) || "";
    if (!reviewerKey) {
      reviewerKey = crypto.randomUUID();
      sessionStorage.setItem(storageKey, reviewerKey);
    }
  } catch {
    reviewerKey ||= crypto.randomUUID();
  }
  reviewSessionKeys.set(reviewBusinessId, reviewerKey);
  if (button) {
    button.disabled = true;
    button.textContent = "Submitting…";
  }
  try {
    const inquiryEventId = safeRecordId(`inquiry_${reviewBusinessId}_${inquirySessionKey}`);
    const reviewId = await hashedRecordId(`${reviewBusinessId}:${reviewerKey}`);
    const reviewRef = doc(db, "business_reviews", reviewId);
    const businessRef = doc(db, "businesses", reviewBusinessId);
    const result = await runTransaction(db, async (transaction) => {
      const [businessSnap, reviewSnap] = await Promise.all([
        transaction.get(businessRef),
        transaction.get(reviewRef)
      ]);
      if (!businessSnap.exists()) throw new Error("This business listing is no longer available.");
      if (reviewSnap.exists()) return { submitted: false, alreadySubmitted: true };
      const business = businessSnap.data();
      const reviewCount = Number(business.reviewCount || 0);
      const ratingAverage = Number(business.ratingAverage || 0);
      const nextReviewCount = reviewCount + 1;
      const nextRatingAverage = Math.round(((ratingAverage * reviewCount + rating) / nextReviewCount) * 100) / 100;
      transaction.set(reviewRef, {
        businessId: reviewBusinessId,
        rating,
        comment,
        inquiryEventId,
        createdAt: serverTimestamp()
      });
      transaction.update(businessRef, {
        ratingAverage: nextRatingAverage,
        reviewCount: nextReviewCount
      });
      return { submitted: true, ratingAverage: nextRatingAverage, reviewCount: nextReviewCount };
    });
    if (feedback) {
      feedback.textContent = result.alreadySubmitted
        ? "A review has already been submitted from this browser session."
        : "Thanks! Your review has been added.";
      feedback.className = "mt-3 text-xs font-semibold text-emerald-700";
      feedback.classList.remove("hidden");
    }
    const cachedBusiness = firebaseBusinesses.find(item => item.id === reviewBusinessId);
    if (cachedBusiness && result.submitted) {
      cachedBusiness.ratingAverage = result.ratingAverage;
      cachedBusiness.reviewCount = result.reviewCount;
      window.saveSwiftFindCache(firebaseBusinesses);
      renderReviewRoute(cachedBusiness);
    }
  } catch (error) {
    if (feedback) {
      feedback.textContent = error.message || "Could not submit the review.";
      feedback.className = "mt-3 text-xs font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Submit review";
    }
  }
};

window.reportBusinessListing = async (businessId, defaultReason = "") => {
  const reasons = ["Incorrect details", "Business closed", "Suspicious listing", "Other"];
  let reason = reasons.includes(defaultReason) ? defaultReason : "";
  if (!reason) {
    const choice = prompt("Report this listing. Enter 1 for incorrect details, 2 for closed, 3 for suspicious, or 4 for other.");
    if (!choice) return;
    reason = reasons[Number(choice) - 1];
  }
  if (!reason) {
    showToast("Choose a valid reason", "Enter a number from 1 to 4.", "error");
    return;
  }
  const note = prompt("Optional details (up to 500 characters):") || "";
  const storageKey = `swiftfind_report_${businessId}`;
  let reportKey;
  let alreadySubmitted = false;
  try {
    reportKey = sessionStorage.getItem(storageKey);
    if (!reportKey) {
      reportKey = crypto.randomUUID();
      sessionStorage.setItem(storageKey, reportKey);
    } else {
      alreadySubmitted = Boolean(sessionStorage.getItem(`${storageKey}_sent`));
    }
  } catch {
    reportKey = crypto.randomUUID();
  }
  if (alreadySubmitted) {
    showToast("Already Reported", "This listing was already reported from this browser session.");
    return;
  }
  try {
    const reportId = await hashedRecordId(`report:${businessId}:${reportKey}`);
    await setDoc(doc(db, "listing_reports", reportId), {
      businessId,
      reason,
      note: note.slice(0, 500),
      status: "new",
      createdAt: serverTimestamp()
    });
    try {
      sessionStorage.setItem(`${storageKey}_sent`, "1");
    } catch (err) {
      console.warn("Could not save the report session marker:", err);
    }
    showToast("Report Received", "Thank you for helping us keep the directory accurate.");
  } catch (error) {
    showToast("Could Not Report Listing", error.message, "error");
  }
};

async function loadOwnListing() {
  if (!currentUser) return null;
  try {
    const snapshot = await getDoc(await resolveOwnerBusinessRef());
    return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
  } catch (error) {
    console.warn("Could not load the owner listing:", error);
    return null;
  }
}

async function ensureBadgeEligibility(business, type = verificationTypeOf(business)) {
  const missing = missingVerificationRequirements(business, type);
  if (missing.length) {
    showToast(
      "Verification Requirements Missing",
      `${verificationTypeOptionLabel(type)} needs your ${missing.map(item => item.label.toLowerCase()).join(", ")}. Your free profile stays live.`,
      "error"
    );
    document.getElementById(missing[0].field)?.focus();
    window.showView("dashboard");
    return false;
  }
  if (type === VERIFICATION_TYPES.CAC) {
    try {
      await assertCacNumberAvailable(business.cac, business.id || dashboardListingId);
    } catch (error) {
      showToast("CAC Number Already Verified", error.message, "error");
      document.getElementById("biz-cac")?.focus();
      return false;
    }
  }
  return true;
}

async function ensureTierOneEligibility() {
  const business = await loadOwnListing();
  if (!business) {
    showToast("Publish Your Business First", "Publish your shop profile before activating the verified badge.", "error");
    return false;
  }
  return ensureBadgeEligibility(business);
}

async function adminGrantVerifiedBadge(target) {
  if (!isAuthorizedAdmin(currentUser)) throw new Error("Admin access only.");
  const businessRef = typeof target === "string"
    ? doc(db, "businesses", target)
    : target && typeof target.get === "function"
      ? target
      : await resolveOwnerBusinessRef();
  const snapshot = await getDoc(businessRef);
  if (!snapshot.exists()) {
    throw new Error(`No business document at businesses/${businessRef.id}. Claim the listing card in the directory, or verify from the control center, so the badge lands on the document buyers see.`);
  }
  const business = snapshot.data();
  const now = Date.now();
  const type = verificationTypeOf(business);
  const expiresAt = Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS);
  const tier2 = business.verification_level === "tier_2" || business.tier2Verified === true || business.physicalVerified === true;
  await updateDoc(businessRef, {
    is_verified: true,
    isVerified: true,
    isTopVerified: true,
    top_verified: true,
    verified: true,
    verifiedBadge: true,
    tier1Verified: true,
    verifiedTier: "top_verified",
    verifiedSince: business.verifiedSince || business.verifiedAt || Timestamp.fromMillis(now),
    verifiedAt: Timestamp.fromMillis(now),
    verifiedUntil: expiresAt,
    verifiedExpiresAt: expiresAt,
    badgeExpiresAt: expiresAt,
    badge_expires_at: expiresAt,
    verification_level: tier2 ? "tier_2" : "tier_1",
    verificationLevel: tier2 ? "tier_2" : "tier_1",
    verification_type: type,
    cacVerified: type === VERIFICATION_TYPES.CAC,
    verificationSource: "admin_grant",
    verifiedGrantedBy: currentUser.email || currentUser.uid,
    trust_status: "verified",
    updatedAt: serverTimestamp()
  });
  await reloadDirectoryListing(businessRef);
  return { businessRef, business, type, expiresAt };
}

window.createSwiftRefLink = async () => {
  if (!currentUser) {
    showToast("Log In to Get Your Link", "Sign in and publish your business profile before sharing a referral link.", "error");
    window.openAuth(false);
    return;
  }
  try {
    const business = await getDoc(doc(db, "businesses", currentUser.uid));
    if (!business.exists()) {
      showToast("Publish Your Business First", "Your referral link is available after your business profile is live.", "error");
      return;
    }
    const referralUrl = new URL("/", window.location.origin);
    referralUrl.searchParams.set("ref", currentUser.uid);
    document.getElementById("generatedRefUrl").value = referralUrl.toString();
    document.getElementById("refLinkResult").classList.remove("hidden");
  } catch (err) {
    showToast("Could Not Create Referral Link", err.message, "error");
  }
};

window.copySwiftRefLink = async () => {
  const linkInput = document.getElementById("generatedRefUrl");
  try {
    await navigator.clipboard.writeText(linkInput.value);
    document.getElementById("refCopySuccess")?.classList.remove("hidden");
  } catch (err) {
    showToast("Could Not Copy Referral Link", err.message, "error");
  }
};

window.claimReferralReward = async () => {
  if (!currentUser) {
    showToast("Log In to Claim", "Sign in before claiming your referral reward.", "error");
    return;
  }
  const button = document.getElementById("claim-referral-reward");
  if (button) {
    button.disabled = true;
    button.textContent = "Activating reward...";
  }
  try {
    const businessRef = doc(db, "businesses", currentUser.uid);
    const snapshot = await getDoc(businessRef);
    if (!snapshot.exists()) throw new Error("Publish your business profile before claiming a referral reward.");
    const business = snapshot.data();
    const referrals = Number(business.verifiedReferrals ?? business.referralCount ?? 0);
    const rewardsClaimed = Number(business.referralRewardsClaimed || 0);
    const claimableReferrals = Number(business.claimableReferrals ??
      Math.max(0, referrals - rewardsClaimed * REFERRALS_PER_REWARD));
    if (claimableReferrals < REFERRALS_PER_REWARD) {
      throw new Error(`You need ${REFERRALS_PER_REWARD} verified referrals to request priority verification.`);
    }
    if (!isValidCacNumber(business.cac) || !hasLiveShopProof(business)) {
      throw new Error("Add a CAC RC/BN number and a live shop photo or shop-front video URL before requesting priority verification.");
    }
    await updateDoc(businessRef, {
      referralRewardsClaimed: rewardsClaimed + 1,
      claimableReferrals: claimableReferrals - REFERRALS_PER_REWARD,
      verificationPriority: true,
      verificationPriorityRequestedAt: serverTimestamp()
    });
    showToast("Priority Verification Requested", "An admin will review your free verified badge request. Referrals never buy a badge.");
    await loadUserDashboard();
  } catch (err) {
    showToast("Could Not Request Priority Review", err.message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Request Free Priority Verification";
    }
  }
};

window.getThreeDayPendingVendors = function () {
  const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  return firebaseBusinesses.filter(b => {
    const joinedAt = timestampMillis(b.createdAt);
    const isThreeDaysOld = joinedAt > 0 && (now - joinedAt) >= THREE_DAYS_MS;
    const isOwnedListing = Boolean(b.ownerUid) && b.source !== "osm";
    return isOwnedListing && !b.verified && isThreeDaysOld && !b.followUpSent;
  });
};

window.sendThreeDayWhatsApp = async function (bizId, bizName, phone) {
    const cleanPhone = formatWhatsApp(phone);
  const msg = encodeURIComponent(
    `Hello ${bizName}! Your business has been live on SwiftFind Nigeria (swiftfindhq.com.ng) for 3 days now and local buyers can find you for free.\n\n` +
    `Claim your listing free and request admin verification whenever you're ready. The Verified badge is always free at swiftfindhq.com.ng.\n\n` +
    `No pressure at all—wishing your business great sales!`
  );

  await updateDoc(doc(db, "businesses", bizId), { followUpSent: true });
  window.open(`https://wa.me/${cleanPhone}?text=${msg}`, "_blank");
};

window.sendThreeDayGmail = async function (bizId, bizName, ownerEmail) {
  const subject = encodeURIComponent(`Your ${bizName} listing on SwiftFind Nigeria`);
  const body = encodeURIComponent(
    `Hello ${bizName},\n\n` +
    `Your business has been live on SwiftFind Nigeria (swiftfindhq.com.ng) for 3 days now, and buyers can already reach you for free.\n\n` +
    `Claim your listing free and request admin verification whenever you're ready. The Verified badge is always free at swiftfindhq.com.ng.\n\n` +
    `Best regards,\nSwiftFind Support`
  );

  await updateDoc(doc(db, "businesses", bizId), { followUpSent: true });
  window.location.href = `mailto:${ownerEmail}?subject=${subject}&body=${body}`;
};

// ---------------------------------------------------------------------------
// WhatsApp outreach & follow-up pipeline (zero links, high-status tone)
// ---------------------------------------------------------------------------

const OUTREACH_TABS = [
  { id: "uncontacted", label: "Ready to Outreach", statuses: ["uncontacted", "pending"] },
  { id: "contacted", label: "Contacted", statuses: ["contacted", "followed_up"] },
  { id: "claimed", label: "Claimed", statuses: ["claimed"] }
];
// One page is rendered at a time; the rest arrive from Supabase as the admin
// keeps loading, so no alphabetical or row-count cutoff can hide Nigeria.
const OUTREACH_PAGE_SIZE = 25;
const OUTREACH_FETCH_SIZE = 100;

const OUTREACH_OPENERS = [
  (b) => `Good day ${b.name}. I'm from SwiftFind HQ, the free Africa-wide directory buyers use to find shops like yours in ${b.market}.\n\nYour ${b.category.toLowerCase()} listing is already live. Claim it free to add your own WhatsApp, Instagram and shop details so buyers reach you directly. Verification is free and reviewed by an admin.\n\nNo card is needed to claim.`,
  (b) => `Hello ${b.name}, this is SwiftFind HQ. We list ${b.category.toLowerCase()} businesses in ${b.market} for buyers who search before they buy.\n\nYour shop is already on the directory. Claim it free so the profile carries your own contact details and you can request the free Verified badge.\n\nNo payment is ever required.`,
  (b) => `${b.name}, good afternoon. SwiftFind HQ here. Buyers searching for ${b.category.toLowerCase()} in ${b.market} can find your shop on our free directory.\n\nClaim the listing free to update your details and ask an admin to verify the business. The badge is free and based on authenticity, never payment.`,
  (b) => `Good morning ${b.name}. I run listings at SwiftFind HQ, a free Africa-wide business directory. Your shop came up while we were mapping ${b.category.toLowerCase()} shops in ${b.market}.\n\nClaiming is free and takes one click. You can add your WhatsApp, Instagram and shop details, then request free admin verification.`,
  (b) => `Hello ${b.name}, SwiftFind HQ here. Your ${b.category.toLowerCase()} listing in ${b.market} is live on our free directory.\n\nClaim it free to control the profile and request the Verified badge. Verification is admin-reviewed and costs nothing.`,
  (b) => `${b.name}, good day. This is SwiftFind HQ — the free directory that helps buyers find ${b.category.toLowerCase()} shops in ${b.market}.\n\nYour listing is already live. Claim it free to add your direct contact details and request free verification.`,
  (b) => `Good afternoon ${b.name}. I'm writing from SwiftFind HQ about ${b.category.toLowerCase()} listings in ${b.market}.\n\nYour shop is listed free. Claim it to update your profile and ask an admin to verify the business at no cost.`,
  (b) => `Hello ${b.name}, SwiftFind HQ here. We help buyers in ${b.market} discover local shops like yours.\n\nClaim your free listing to add your WhatsApp and social handles, then request free admin verification.`
];

const OUTREACH_FOLLOWUPS = {
  curious: [
    (b) => `Thanks for asking, ${b.name}. SwiftFind HQ is a free Africa-wide directory: buyers search their city and category, see the shops listed, and message them directly on WhatsApp.\n\nClaiming your ${b.category.toLowerCase()} listing in ${b.market} is free. Verification is also free and reviewed by an admin.`,
    (b) => `Appreciate the question, ${b.name}. We put ${b.category.toLowerCase()} shops in front of buyers who are already searching in ${b.market}.\n\nYour listing is already live. Claim it free to add your contact details and request free verification.`,
    (b) => `Good question, ${b.name}. The directory is free to join and free to claim. The Verified badge is granted by an admin after checking the business, never bought.\n\nYou can claim your ${b.category.toLowerCase()} listing in ${b.market} at no cost.`,
    (b) => `Happy to explain, ${b.name}. Buyers land on SwiftFind HQ, choose ${b.city} and ${b.category.toLowerCase()}, and message a shop straight from the page.\n\nClaiming and verification are both free.`
  ],
  skeptic: [
    (b) => `Fair point, ${b.name} — and no, I won't send links. Search "Swift Find" on Google and open the ${b.city} page yourself.\n\nYour ${b.category.toLowerCase()} listing is there. Claiming is free and so is admin verification.`,
    (b) => `Understood, ${b.name}. No links from me. Search "Swift Find" on Google and choose ${b.city} to see the directory.\n\nIf the listing looks right, you can claim it free and request free verification.`,
    (b) => `That's a healthy instinct, ${b.name}. Verify us independently: search "Swift Find" on Google and look at the ${b.city} listings.\n\nClaiming and the Verified badge cost nothing.`,
    (b) => `Completely reasonable, ${b.name}. Search "Swift Find" on Google and open ${b.city} — the ${b.category.toLowerCase()} section shows what a buyer sees.\n\nYou can claim your own listing free at any time.`
  ],
  not_interested: [
    (b) => `Noted, ${b.name} — thank you for the straight answer. Your free listing stays live in ${b.market}.\n\nIf you change your mind, claim it whenever you like. No payment is involved.`,
    (b) => `Understood, ${b.name}. I won't take more of your time. Your ${b.category.toLowerCase()} listing remains on the free directory.`,
    (b) => `Appreciated, ${b.name}. Consider it closed on my side. The listing and the Verified badge remain free whenever you want them.`,
    (b) => `Fair enough, ${b.name}. I'll step back. If you change your mind, search "Swift Find" on Google and claim your ${b.city} listing free.`
  ]
};

const OUTREACH_INTENTS = [
  { id: "curious", label: "Curious / What's that?" },
  { id: "skeptic", label: "Link Skeptic / No links" },
  { id: "not_interested", label: "Not Interested / Takeaway" }
];

let adminOutreachRows = [];
// Nigeria is the default so the queue no longer drowns in the alphabetical
// Algeria/Angola/Benin block; "All countries" is one tap away.
let adminOutreachFilters = { country: "Nigeria", state: "", city: "", category: "" };
let adminOutreachTotal = 0;
let adminOutreachVisible = OUTREACH_PAGE_SIZE;
let adminOutreachFetchLimit = OUTREACH_FETCH_SIZE;
let adminOutreachSearch = "";
let adminOutreachPaging = false;

function outreachContext(business) {
  const city = businessCityLabel(business) || "your city";
  const state = businessStateLabel(business);
  const country = businessCountryLabel(business);
  const market = state && state !== city ? `${city}, ${state}` : city;
  const marketLabel = country && country !== "Nigeria" && !market.toLowerCase().includes(country.toLowerCase())
    ? `${market}, ${country}`
    : market;
  return {
    name: String(business.name || "there").trim(),
    category: business.category || "local business",
    city,
    country,
    market: marketLabel
  };
}

function stripLinks(text) {
  return String(text || "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/www\.\S+/gi, "")
    .replace(/\bwa\.me\S*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function buildOutreachMessage(kind, business, intent = "") {
  const context = outreachContext(business);
  let template;
  let variantIndex;
  let pool;
  if (kind === "follow_up") {
    pool = OUTREACH_FOLLOWUPS[intent] || OUTREACH_FOLLOWUPS.curious;
    variantIndex = Math.floor(Math.random() * pool.length);
    template = pool[variantIndex];
  } else {
    pool = OUTREACH_OPENERS;
    variantIndex = Math.floor(Math.random() * pool.length);
    template = pool[variantIndex];
  }
  return {
    message: stripLinks(template(context)),
    variant: variantIndex + 1,
    totalVariants: pool.length
  };
}

function buildClaimInviteMessage(business) {
  const context = outreachContext(business);
  const link = businessClaimUrl(business);
  return `Hello ${context.name}, this is SwiftFind HQ — the free Africa-wide directory buyers use to find shops like yours in ${context.market}.\n\nYour ${context.category} listing is already live. Claim it free to add your own WhatsApp, Instagram and shop details so buyers reach you directly. No card is needed to claim.\n\nClaim & verify here: ${link}`;
}

function outreachTabStatus() {
  return (OUTREACH_TABS.find(tab => tab.id === adminOutreachTab) || OUTREACH_TABS[0]).statuses;
}

window.setAdminOutreachTab = function (tab) {
  adminOutreachTab = OUTREACH_TABS.some(item => item.id === tab) ? tab : "uncontacted";
  adminOutreachLoaded = false;
  window.renderAdminFollowUpPanel();
  window.refreshAdminOutreachQueue();
};

window.setAdminOutreachFilter = function (field, value) {
  if (!["country", "state", "city", "category"].includes(field)) return;
  const previousCountry = adminOutreachFilters.country;
  adminOutreachFilters[field] = value || "";
  if (field === "country") {
    adminOutreachFilters.state = "";
    adminOutreachFilters.city = "";
  }
  if (field === "state") adminOutreachFilters.city = "";
  // Country is the server-side window, so a change restarts the load. State and
  // city only narrow the rows already fetched, and the footer counts those.
  if (field === "country" && adminOutreachFilters.country !== previousCountry) {
    window.renderAdminFollowUpPanel();
    window.refreshAdminOutreachQueue();
    return;
  }
  adminOutreachVisible = OUTREACH_PAGE_SIZE;
  window.renderAdminFollowUpPanel();
};

window.setAdminOutreachSearch = function (value) {
  adminOutreachSearch = String(value || "");
  adminOutreachVisible = OUTREACH_PAGE_SIZE;
  window.renderAdminFollowUpPanel();
};

function outreachQueueQuery(status) {
  const constraints = [where("outreachStatus", "==", status)];
  if (adminOutreachFilters.country) constraints.push(where("country", "==", adminOutreachFilters.country));
  constraints.push(orderBy("createdAt", "desc"), limit(adminOutreachFetchLimit));
  return query(collection(db, "businesses"), ...constraints);
}

// Replaces the loaded window (never appends), so a bigger limit cannot double
// count a row when two listings share a created_at timestamp.
async function loadAdminOutreachQueue() {
  const statuses = outreachTabStatus();
  const snapshots = await Promise.all(statuses.map(status => getDocs(outreachQueueQuery(status))));
  const byId = new Map();
  snapshots.forEach(snapshot => snapshot.docs.forEach(item => {
    const data = item.data();
    byId.set(item.id, { id: item.id, ...data, outreachStage: normalizeOutreachStatus(data.outreachStatus) });
  }));
  adminOutreachRows = Array.from(byId.values()).sort((a, b) =>
    timestampMillis(b.createdAt) - timestampMillis(a.createdAt)
  );
  adminOutreachBusinesses = adminOutreachRows;
}

window.loadMoreAdminOutreach = async function () {
  adminOutreachVisible += OUTREACH_PAGE_SIZE;
  window.renderAdminFollowUpPanel();
  if (adminOutreachPaging) return;
  if (adminOutreachVisible > adminOutreachRows.length && adminOutreachRows.length < adminOutreachTotal) {
    adminOutreachPaging = true;
    adminOutreachFetchLimit += OUTREACH_FETCH_SIZE;
    try {
      await loadAdminOutreachQueue();
    } catch (err) {
      showToast("Could Not Load More Outreach", err.message, "error");
    } finally {
      adminOutreachPaging = false;
      window.renderAdminFollowUpPanel();
    }
  }
};

function normalizeOutreachStatus(value) {
  if (value === "pending" || !value) return "uncontacted";
  if (value === "followed_up") return "contacted";
  return value;
}

window.refreshAdminOutreachQueue = async function () {
  if (!isAuthorizedAdmin(currentUser) || adminOutreachLoading) return;
  adminOutreachLoading = true;
  adminOutreachLoaded = false;
  adminOutreachFetchLimit = OUTREACH_FETCH_SIZE;
  adminOutreachVisible = OUTREACH_PAGE_SIZE;
  window.renderAdminFollowUpPanel();
  try {
    const [total] = await Promise.all([
      countBusinesses({ statuses: outreachTabStatus(), country: adminOutreachFilters.country }),
      loadAdminOutreachQueue()
    ]);
    adminOutreachTotal = total;
  } catch (err) {
    showToast("Could Not Load Outreach Queue", err.message, "error");
    adminOutreachRows = [];
  } finally {
    adminOutreachLoading = false;
    adminOutreachLoaded = true;
    window.renderAdminFollowUpPanel();
  }
};

function outreachPhone(business) {
  return listingWhatsAppNumber(business);
}

function openWhatsAppWithMessage(phone, message) {
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
}

window.openOutreachWhatsApp = async function (bizId) {
  const business = adminOutreachRows.find(item => item.id === bizId);
  if (!business) return;
  const phone = outreachPhone(business);
  if (!phone) {
    showToast("Missing WhatsApp Number", `${business.name || "This business"} has no valid contact number.`, "error");
    return;
  }
  const { message, variant, totalVariants } = buildOutreachMessage("first", business);
  openWhatsAppWithMessage(phone, message);
  try {
    await updateDoc(doc(db, "businesses", bizId), {
      outreachStatus: "contacted",
      contactedAt: serverTimestamp(),
      outreachChannel: "whatsapp",
      outreachVariant: variant,
      outreachVariantsAvailable: totalVariants,
      outreachMessage: message
    });
    business.outreachStatus = "contacted";
    business.contactedAt = new Date();
    adminOutreachLoaded = false;
    window.refreshAdminOutreachQueue();
  } catch (err) {
    showToast("Could Not Save Contact Status", err.message, "error");
  }
};

window.copyClaimInvite = async function (bizId) {
  const business = adminOutreachRows.find(item => item.id === bizId);
  if (!business) return;
  const message = buildClaimInviteMessage(business);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(message);
    } else {
      const area = document.createElement("textarea");
      area.value = message;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    showToast("WhatsApp Invite Copied", `Paste it into a chat with ${business.name || "this business"}. The clean claim link is included.`);
  } catch (error) {
    showToast("Could Not Copy Invite", error.message || "Copy the message manually from the profile link.", "error");
  }
};

window.sendClaimInvite = async function (bizId) {
  const business = adminOutreachRows.find(item => item.id === bizId);
  if (!business) return;
  const phone = outreachPhone(business);
  if (!phone) {
    showToast("Missing WhatsApp Number", `${business.name || "This business"} has no valid contact number.`, "error");
    return;
  }
  const message = buildClaimInviteMessage(business);
  openWhatsAppWithMessage(phone, message);
  try {
    await updateDoc(doc(db, "businesses", bizId), {
      outreachStatus: "contacted",
      contactedAt: serverTimestamp(),
      outreachChannel: "whatsapp",
      outreachIntent: "claim_invite",
      outreachMessage: message,
      claimInviteSentAt: serverTimestamp()
    });
    business.outreachStatus = "contacted";
    business.contactedAt = new Date();
    adminOutreachLoaded = false;
    window.refreshAdminOutreachQueue();
    showToast("Claim Invite Opened", `WhatsApp is open for ${business.name || "this business"}. Status moved to contacted.`);
  } catch (err) {
    showToast("Could Not Save Claim Invite", err.message, "error");
  }
};

window.sendOutreachFollowUp = async function (bizId, intent = "curious") {
  const business = adminOutreachRows.find(item => item.id === bizId);
  if (!business) return;
  const phone = outreachPhone(business);
  if (!phone) {
    showToast("Missing WhatsApp Number", `${business.name || "This business"} has no valid contact number.`, "error");
    return;
  }
  const safeIntent = OUTREACH_INTENTS.some(item => item.id === intent) ? intent : "curious";
  const { message, variant, totalVariants } = buildOutreachMessage("follow_up", business, safeIntent);
  openWhatsAppWithMessage(phone, message);
  try {
    await updateDoc(doc(db, "businesses", bizId), {
      outreachStatus: "followed_up",
      outreachIntent: safeIntent,
      outreachVariant: variant,
      outreachVariantsAvailable: totalVariants,
      outreachMessage: message,
      followedUpAt: serverTimestamp(),
      outreachChannel: "whatsapp"
    });
    business.outreachStatus = "followed_up";
    business.followedUpAt = new Date();
    adminOutreachLoaded = false;
    window.refreshAdminOutreachQueue();
  } catch (err) {
    showToast("Could Not Save Follow-Up Status", err.message, "error");
  }
};

function outreachFilterOptions() {
  const countries = new Set(AFRICA_COUNTRIES.map(country => country.name));
  const states = new Set(NIGERIA_STATES.map(state => state.name));
  const cities = new Set(knownCityNames());
  const categories = new Set(CATEGORIES);
  adminOutreachRows.forEach((business) => {
    const country = businessCountryLabel(business);
    const state = businessStateLabel(business);
    const city = businessCityLabel(business);
    const category = business.category || "";
    if (country) countries.add(country);
    if (state) states.add(state);
    if (city) cities.add(city);
    if (category) categories.add(category);
  });
  return {
    countries: Array.from(countries).sort((a, b) => a.localeCompare(b)),
    states: Array.from(states).sort((a, b) => a.localeCompare(b)),
    cities: Array.from(cities).sort((a, b) => a.localeCompare(b)),
    categories: Array.from(categories).sort((a, b) => a.localeCompare(b))
  };
}

function outreachTimestampLabel(value) {
  const millis = timestampMillis(value);
  if (!millis) return "";
  return new Date(millis).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

// The admin cards read exact database totals, not the loaded page slice.
async function loadOutreachCounts() {
  const counts = await fetchOutreachCounts();
  const paint = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = String(value);
  };
  paint("outreach-count-unclaimed", counts.unclaimed);
  paint("outreach-count-invited", counts.invited);
  paint("outreach-count-claimed", counts.claimed);
  paint("outreach-count-opted-out", counts.optedOut);
  return counts;
}

// The automated WhatsApp/email invite run. Without a provider secret the function
// answers "not configured", so the admin gets the reason instead of a silent no-op
// and the 1-Tap fallback stays the manual path.
window.runAutomatedOutreach = async () => {
  if (!isAuthorizedAdmin(currentUser)) return;
  const status = document.getElementById("outreach-batch-status");
  const say = (message) => { if (status) status.textContent = message; };
  say("Contacting the outreach service…");
  try {
    const token = await currentUser.getIdToken().catch(() => "");
    const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/notify-listed-businesses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "x-firebase-token": token
      },
      body: JSON.stringify({ action: "batch", limit: 10, country: adminOutreachFilters.country || "Nigeria" })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      throw new Error(payload?.error || `The outreach service returned ${response.status}.`);
    }
    if (payload?.ready === false || (!payload.configured?.whatsapp && !payload.configured?.termii && !payload.configured?.email)) {
      say("No WhatsApp, SMS or email provider is configured yet. Use the 1-Tap WhatsApp Fallback below.");
      return;
    }
    say(`Automated outreach: ${payload.sent || 0} sent, ${payload.skipped || 0} skipped (claimed, opted out or contacted in the last 7 days).`);
    void loadOutreachCounts();
    window.refreshAdminOutreachQueue?.();
  } catch (error) {
    say(`Automated outreach is unavailable: ${error.message}. Use the 1-Tap WhatsApp Fallback below.`);
  }
};

window.renderAdminFollowUpPanel = function () {
  if (!isAuthorizedAdmin(currentUser)) return;

  let panel = document.getElementById("admin-outreach-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "admin-outreach-panel";
    panel.className = "max-w-3xl mx-auto my-6 px-4";
    const footer = document.querySelector("footer");
    if (footer) document.body.insertBefore(panel, footer);
    else document.body.appendChild(panel);
  }

  if (!panel.dataset.outreachListenerAttached) {
    panel.addEventListener("click", (event) => {
      const button = event.target.closest("[data-outreach-action]");
      if (!button) return;
      const { outreachAction, businessId, outreachIntent } = button.dataset;
      if (outreachAction === "open") window.openOutreachWhatsApp(businessId);
      if (outreachAction === "claim-invite") window.sendClaimInvite(businessId);
      if (outreachAction === "copy-invite") window.copyClaimInvite(businessId);
      if (outreachAction === "follow-up") window.sendOutreachFollowUp(businessId, outreachIntent);
      if (outreachAction === "run-batch") window.runAutomatedOutreach();
      if (outreachAction === "refresh") window.refreshAdminOutreachQueue();
      if (outreachAction === "load-more") window.loadMoreAdminOutreach();
      if (outreachAction === "three-day-whatsapp") {
        const business = adminOutreachRows.find(item => item.id === businessId);
        if (business) window.sendThreeDayWhatsApp(business.id, business.name, business.whatsapp || business.phone);
      }
      if (outreachAction === "three-day-email") {
        const business = adminOutreachRows.find(item => item.id === businessId);
        if (business) window.sendThreeDayGmail(business.id, business.name, business.ownerEmail);
      }
    });
    panel.dataset.outreachListenerAttached = "true";
  }

  const options = outreachFilterOptions();
  const searchNeedle = adminOutreachSearch.trim().toLowerCase();
  const filteredRows = adminOutreachRows.filter((business) => {
    if (adminOutreachFilters.country && businessCountryLabel(business) !== adminOutreachFilters.country) return false;
    if (adminOutreachFilters.state && businessStateLabel(business) !== adminOutreachFilters.state) return false;
    if (adminOutreachFilters.city && businessCityLabel(business) !== adminOutreachFilters.city) return false;
    if (adminOutreachFilters.category && business.category !== adminOutreachFilters.category) return false;
    if (!searchNeedle) return true;
    const haystack = [
      business.name, business.category, businessCityLabel(business),
      businessStateLabel(business), businessCountryLabel(business),
      outreachPhone(business) || listingPhone(business)
    ].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(searchNeedle);
  });
  const visibleRows = filteredRows.slice(0, adminOutreachVisible);
  const hasMoreRows = filteredRows.length > visibleRows.length
    || adminOutreachRows.length < adminOutreachTotal;
  const countNoun = adminOutreachTab === "uncontacted" ? "unclaimed" : adminOutreachTab === "contacted" ? "contacted" : "claimed";
  // State, city, category and the search box only narrow the rows already
  // fetched, so the footer counts those instead of the country-wide total.
  const queueNarrowed = Boolean(
    adminOutreachFilters.state || adminOutreachFilters.city || adminOutreachFilters.category || searchNeedle
  );
  const countryOptions = ["Nigeria", ...options.countries.filter(country => country !== "Nigeria")];

  const tabButtons = OUTREACH_TABS.map(tab => `
    <button type="button" onclick="setAdminOutreachTab('${tab.id}')" class="${adminOutreachTab === tab.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700"} text-xs font-bold px-3 py-2 rounded-lg">${tab.label}</button>
  `).join("");

  const rows = visibleRows.length
    ? visibleRows.map((business) => {
        const phone = outreachPhone(business);
        const dialPhone = phone || listingPhone(business);
        const meta = [businessCityLabel(business), businessCountryLabel(business), business.category, dialPhone ? `+${dialPhone}` : "no phone"]
          .filter(Boolean)
          .map(escapeHtml)
          .join(" • ");
        const stamp = outreachTimestampLabel(business.followedUpAt || business.contactedAt || business.claimInviteSentAt);
        const profileHref = businessProfilePath(business);
        // Landline-only shops never get a wa.me invite; the admin dials them.
        const claimButton = adminOutreachTab === "claimed"
          ? ""
          : phone
            ? `<button type="button" data-outreach-action="claim-invite" data-business-id="${escapeHtml(business.id)}" class="bg-[#109B5A] hover:bg-[#0C8149] text-white text-xs font-bold px-3 py-2 rounded-lg">1-Tap WhatsApp Fallback</button>
             <button type="button" data-outreach-action="copy-invite" data-business-id="${escapeHtml(business.id)}" class="border border-emerald-300 bg-emerald-50 text-emerald-900 text-xs font-bold px-3 py-2 rounded-lg">Copy WhatsApp Invite</button>`
            : dialPhone
              ? `<a href="tel:+${escapeHtml(dialPhone)}" class="inline-flex items-center justify-center gap-1.5 bg-[#2855A1] hover:bg-[#21458A] text-white text-xs font-bold px-3 py-2 rounded-lg"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-phone"></use></svg>Call to Claim</a>`
              : `<span class="text-[11px] font-bold text-slate-400">No phone on file</span>`;
        const actions = adminOutreachTab === "contacted"
          ? `<div class="flex flex-wrap gap-1.5 justify-end">
               ${claimButton}
               ${OUTREACH_INTENTS.map(intent => `<button type="button" data-outreach-action="follow-up" data-outreach-intent="${intent.id}" data-business-id="${escapeHtml(business.id)}" ${phone ? "" : "disabled"} class="border border-slate-300 hover:bg-slate-50 disabled:opacity-40 text-slate-800 text-[11px] font-bold px-2.5 py-2 rounded-lg">${intent.label}</button>`).join("")}
             </div>`
          : adminOutreachTab === "claimed"
            ? `<a href="${escapeHtml(profileHref)}" class="border border-blue-200 bg-blue-50 text-blue-800 text-xs font-bold px-3 py-2 rounded-lg">View Profile</a>`
            : claimButton;
        return `
          <div class="bg-white p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900 truncate">${escapeHtml(business.name)}</div>
              <div class="text-[11px] text-slate-500 truncate">${meta}</div>
              ${stamp ? `<div class="text-[10px] text-slate-400 mt-0.5">Last touched ${escapeHtml(stamp)}${business.outreachIntent ? ` · ${escapeHtml(business.outreachIntent)}` : ""}</div>` : ""}
            </div>
            ${actions}
          </div>
        `;
      }).join("")
    : `<p class="text-xs text-slate-500 py-2">${adminOutreachLoaded ? "No businesses in this list yet." : "Loading outreach queue..."}</p>`;

  const due = getThreeDayPendingVendors();
  panel.innerHTML = `
    <div class="space-y-4">
      <section class="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-extrabold text-slate-900">WhatsApp Outreach Queue</h3>
            <p class="text-xs text-slate-500 mt-1">Filter by country, city, category and search. Nigeria is pinned first. Send a free wa.me claim invite with the shop's name, city and direct claim link.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-outreach-action="run-batch" class="bg-[#0B132B] text-white text-xs font-bold px-3 py-2 rounded-lg">Run automated outreach</button>
            <button type="button" data-outreach-action="refresh" class="border border-slate-300 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg">Refresh</button>
          </div>
        </div>
        <div id="outreach-counts" class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Unclaimed</p>
            <p class="text-lg font-extrabold text-slate-900" id="outreach-count-unclaimed">—</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Invited</p>
            <p class="text-lg font-extrabold text-slate-900" id="outreach-count-invited">—</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Claimed</p>
            <p class="text-lg font-extrabold text-emerald-700" id="outreach-count-claimed">—</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <p class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Opted out</p>
            <p class="text-lg font-extrabold text-slate-500" id="outreach-count-opted-out">—</p>
          </div>
        </div>
        <p id="outreach-batch-status" class="mt-2 text-[11px] font-semibold text-slate-500" role="status" aria-live="polite"></p>
        <label for="outreach-search" class="mt-3 flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2">
          <svg class="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" focusable="false"><use href="#icon-search"></use></svg>
          <input id="outreach-search" type="search" autocomplete="off" value="${escapeHtml(adminOutreachSearch)}" oninput="setAdminOutreachSearch(this.value)" placeholder="Search a business name, city or phone" class="w-full min-w-0 border-0 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none" aria-label="Search the claim invite queue" />
        </label>
        <div class="grid grid-cols-2 gap-2 mt-2">
          <select onchange="setAdminOutreachFilter('country', this.value)" class="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs bg-white">
            <option value="">All countries</option>
            ${countryOptions.map(country => `<option value="${escapeHtml(country)}" ${adminOutreachFilters.country === country ? "selected" : ""}>${escapeHtml(country)}</option>`).join("")}
          </select>
          <select onchange="setAdminOutreachFilter('state', this.value)" class="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs bg-white">
            <option value="">All states</option>
            ${options.states.map(state => `<option value="${escapeHtml(state)}" ${adminOutreachFilters.state === state ? "selected" : ""}>${escapeHtml(state)}</option>`).join("")}
          </select>
          <select onchange="setAdminOutreachFilter('city', this.value)" class="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs bg-white">
            <option value="">All cities</option>
            ${options.cities.map(city => `<option value="${escapeHtml(city)}" ${adminOutreachFilters.city === city ? "selected" : ""}>${escapeHtml(city)}</option>`).join("")}
          </select>
          <select onchange="setAdminOutreachFilter('category', this.value)" class="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs bg-white">
            <option value="">All categories</option>
            ${options.categories.map(category => `<option value="${escapeHtml(category)}" ${adminOutreachFilters.category === category ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")}
          </select>
        </div>
        <div class="flex flex-wrap gap-2 my-4">${tabButtons}</div>
        <div class="space-y-2">${rows}</div>
        ${adminOutreachLoaded ? `<div class="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p class="text-[11px] font-bold text-slate-500">Showing ${visibleRows.length} of ${queueNarrowed ? filteredRows.length : adminOutreachTotal} ${queueNarrowed ? "matching " : ""}${countNoun} shops${adminOutreachFilters.country ? ` in ${escapeHtml(adminOutreachFilters.country)}` : " across all countries"}${queueNarrowed && adminOutreachRows.length < adminOutreachTotal ? " · loading the rest" : ""}</p>
          ${hasMoreRows
            ? `<button type="button" data-outreach-action="load-more" class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Load More</button>`
            : ""}
        </div>` : ""}
      </section>
      <section class="bg-amber-50 border border-amber-300 rounded-2xl p-5 shadow-sm">
        <h3 class="text-sm font-extrabold text-amber-950 mb-1">Admin 3-Day Upgrade Follow-Ups (${due.length})</h3>
        <p class="text-xs text-amber-800 mb-3">${due.length ? "Send a friendly, zero-pressure Gold Badge invite to vendors live for 3+ days:" : "No 3-day upgrade follow-ups pending today."}</p>
        <div class="space-y-2">
          ${due.map(b => `
            <div class="bg-white p-3 rounded-xl border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div class="text-xs font-bold text-slate-900">${escapeHtml(b.name)}</div>
                <div class="text-[11px] text-slate-500">${escapeHtml(businessMarketLabel(b))} • ${escapeHtml(b.category)}</div>
              </div>
              <div class="flex gap-2">
                <button type="button" data-outreach-action="three-day-whatsapp" data-business-id="${escapeHtml(b.id)}" class="bg-emerald-600 text-white text-xs font-bold px-3 py-2 rounded-lg">WhatsApp</button>
                ${b.ownerEmail ? `<button type="button" data-outreach-action="three-day-email" data-business-id="${escapeHtml(b.id)}" class="bg-blue-600 text-white text-xs font-bold px-3 py-2 rounded-lg">Gmail</button>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </section>
    </div>
  `;
  void loadOutreachCounts();
};

// ---------------------------------------------------------------------------
// Marketplace helpers: API calls, phone capture, support, KYC, claims,
// inventory, and the buyer products feed.
// ---------------------------------------------------------------------------

const feedBusinessCache = new Map();
let feedLoaded = false;
let feedLoadPromise = null;
let myInventory = [];
let editingProductId = "";
let editingProductImage = "";
let importedProductImage = "";
const MAX_OWNER_PRODUCTS = 10;
const productSearchIndex = new Map();
let sellerKyc = null;

function setInlineFeedback(elementId, message, tone = "error") {
  const element = document.getElementById(elementId);
  if (!element) return;
  if (!message) {
    element.textContent = "";
    element.classList.add("hidden");
    return;
  }
  element.textContent = message;
  element.className = `rounded-lg px-3 py-2 text-center text-xs font-semibold ${
    tone === "success"
      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
      : tone === "info"
        ? "bg-slate-50 text-slate-700 border border-slate-200"
        : "bg-red-50 text-red-700 border border-red-200"
  }`;
  element.classList.remove("hidden");
}

function formatNaira(value) {
  return `₦${Number(value || 0).toLocaleString("en-NG")}`;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.readAsDataURL(file);
  });
}

// Product photos are stored as data URLs, so the resize happens in the browser.
// A phone camera file is 3–6 MB; at 1200px on the long edge and WebP quality
// 0.82 the same shot is 60–140 KB, which uploads in well under a second on
// mobile data and keeps the listing instant.
const PRODUCT_IMAGE_MAX_EDGE = 1200;
const PRODUCT_IMAGE_QUALITY = 0.82;

// The scaled box for a source image, never larger than the source itself.
function productImageTarget(width, height, maxEdge = PRODUCT_IMAGE_MAX_EDGE) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const edge = Math.max(1, Number(maxEdge) || 1);
  const scale = Math.min(1, edge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

let webpEncodeSupport = null;
function canvasSupportsWebp() {
  if (webpEncodeSupport !== null) return webpEncodeSupport;
  try {
    webpEncodeSupport = document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    webpEncodeSupport = false;
  }
  return webpEncodeSupport;
}

// createImageBitmap decodes off the main thread, which is the difference
// between a frozen form and an instant preview on a mid-range Android phone.
async function decodeImageSource(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      /* fall through to the <img> path (older Safari, SVG, HEIC) */
    }
  }
  const dataUrl = await fileToDataUrl(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read that image."));
    img.src = dataUrl;
  });
}

async function compressImageFile(file, maxWidth = PRODUCT_IMAGE_MAX_EDGE, quality = PRODUCT_IMAGE_QUALITY) {
  const source = await decodeImageSource(file);
  const width = source.width || source.naturalWidth || 1;
  const height = source.height || source.naturalHeight || 1;
  const target = productImageTarget(width, height, maxWidth);
  const canvas = document.createElement("canvas");
  canvas.width = target.width;
  canvas.height = target.height;
  const context = canvas.getContext("2d", { alpha: false });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  const type = canvasSupportsWebp() ? "image/webp" : "image/jpeg";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) return canvas.toDataURL(type, quality);
  return fileToDataUrl(blob);
}

function computeImageDHash(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 9;
      canvas.height = 8;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, 9, 8);
      const pixels = context.getImageData(0, 0, 9, 8).data;
      let bits = "";
      for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
          const left = (y * 9 + x) * 4;
          const right = (y * 9 + x + 1) * 4;
          const leftLuma = pixels[left] * 0.299 + pixels[left + 1] * 0.587 + pixels[left + 2] * 0.114;
          const rightLuma = pixels[right] * 0.299 + pixels[right + 1] * 0.587 + pixels[right + 2] * 0.114;
          bits += leftLuma > rightLuma ? "1" : "0";
        }
      }
      let hash = "";
      for (let index = 0; index < 64; index += 4) {
        hash += parseInt(bits.slice(index, index + 4), 2).toString(16);
      }
      resolve(hash);
    };
    image.onerror = () => reject(new Error("Could not read that image."));
    image.src = dataUrl;
  });
}

// The rules live in services/marketplace.mjs; this keeps the page's call site
// and its messages unchanged.
function scanProductListing({ title, description, price }) {
  return validateListing({ title, description, price });
}

async function findDuplicateProductImage(hash, businessId) {
  const snapshot = await getDocs(query(
    collection(db, "products"),
    where("status", "==", "active"),
    limit(300)
  ));
  return snapshot.docs
    .map(item => ({ id: item.id, ...item.data() }))
    .find(product => product.business_id !== businessId && Array.isArray(product.image_hashes) && product.image_hashes.includes(hash)) || null;
}

// --- Uniform direct contact actions for phone-verified shops -----------------

window.handleListingChannel = async (businessId, channel) => {
  const business = await resolveListingBusiness(businessId);
  if (!business) {
    // The listing was removed or the link is stale: drop the bad id and stay on
    // the directory instead of flashing an error toast.
    if (cleanStaleListingUrl()) window.renderLiveDirectory?.();
    return;
  }
  if (channel === "whatsapp") {
    if (!listingHasWhatsApp(business)) {
      showToast("No WhatsApp Number", "This shop has no WhatsApp number on file. Use Call Business instead.", "error");
      return;
    }
    trackContactClick(business.id, "whatsapp_click");
    openExternalUrl(listingWhatsAppUrl(business));
    return;
  }
  const phone = listingPhone(business);
  if (!phone) {
    showToast("No Phone Number", "This listing is not currently available for direct contact.", "error");
    return;
  }
  trackContactClick(business.id, "call_click");
  window.location.href = listingTelUrl(business);
};

window.openSupportModal = (businessId, name, address) => {
  const message = `Hello Swift Find Support,\n\nListing ID: ${businessId || "N/A"}\nBusiness Name: ${name || "N/A"}\nAddress: ${address || "N/A"}\n\nMy issue: `;
  const textarea = document.getElementById("support-modal-message");
  if (textarea) textarea.value = message;
  const whatsapp = document.getElementById("support-modal-whatsapp");
  if (whatsapp) whatsapp.href = `https://wa.me/2348128745721?text=${encodeURIComponent(message)}`;
  const email = document.getElementById("support-modal-email");
  if (email) email.href = `mailto:support@swiftfindhq.com.ng?subject=${encodeURIComponent(`Listing support: ${name || businessId || ""}`)}&body=${encodeURIComponent(message)}`;
  document.getElementById("support-modal")?.classList.remove("hidden");
};

window.closeSupportModal = () => {
  document.getElementById("support-modal")?.classList.add("hidden");
};

// --- Module 4: NIN KYC, claim gate -----------------------------------------

function calculateAge(dateOfBirth) {
  const today = new Date();
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

function fakeNinReason(value) {
  const nin = String(value || "").replace(/\D/g, "");
  if (!/^\d{11}$/.test(nin)) return "Enter a valid 11-digit NIN.";
  if (nin.startsWith("0")) return "A Nigerian NIN cannot start with 0.";
  const digits = nin.split("").map(Number);
  if (new Set(nin).size < 5) return "That NIN uses too few unique digits.";
  if (digits.every(digit => digit === digits[0])) return "Repeated-digit NINs are not accepted.";
  const ascending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1] + 1) % 10);
  const descending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1] + 9) % 10);
  if (ascending || descending) return "Sequential NIN patterns are not accepted.";
  return "";
}

function assertPlausibleNin(value) {
  const reason = fakeNinReason(value);
  if (reason) throw new Error(reason);
  return String(value || "").replace(/\D/g, "");
}

window.previewSelfie = async (event) => {
  const file = event.target.files?.[0];
  const preview = document.getElementById("kyc-selfie-preview");
  if (!file || !preview) return;
  preview.src = await compressImageFile(file, 240, 0.7);
  preview.classList.remove("hidden");
};

window.submitNinVerification = async (event) => {
  event.preventDefault();
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const rawNin = String(document.getElementById("kyc-nin")?.value || "").replace(/\D/g, "");
  const fullName = String(document.getElementById("kyc-full-name")?.value || "").trim().replace(/\s+/g, " ");
  const dobValue = String(document.getElementById("kyc-dob")?.value || "");
  const ninError = fakeNinReason(rawNin);
  if (ninError) {
    setInlineFeedback("kyc-feedback", ninError);
    return;
  }
  if (fullName.length < 3 || !/^[A-Za-z][A-Za-z .'-]{2,119}$/.test(fullName)) {
    setInlineFeedback("kyc-feedback", "Enter your full legal name as it appears on your NIN.");
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobValue)) {
    setInlineFeedback("kyc-feedback", "Enter your date of birth.");
    return;
  }
  const dateOfBirth = new Date(`${dobValue}T00:00:00Z`);
  if (Number.isNaN(dateOfBirth.getTime()) || dateOfBirth > new Date()) {
    setInlineFeedback("kyc-feedback", "Enter a valid date of birth.");
    return;
  }
  const age = calculateAge(dateOfBirth);
  if (age < 17) {
    setInlineFeedback("kyc-feedback", "Registration denied: Sellers on Swift Find must be at least 17 years old.");
    return;
  }
  if (sellerKyc?.kyc_status === "verified") {
    setInlineFeedback("kyc-feedback", "Your NIN identity is already verified.", "success");
    return;
  }
  const selfieFile = document.getElementById("kyc-selfie")?.files?.[0];
  const ninSlipFile = document.getElementById("kyc-nin-slip")?.files?.[0];
  if (!selfieFile) {
    setInlineFeedback("kyc-feedback", "Upload a live selfie for your KYC record.");
    return;
  }
  if (!ninSlipFile) {
    setInlineFeedback("kyc-feedback", "Upload a photo of your official NIMC NIN slip or government ID.");
    return;
  }
  const button = document.getElementById("kyc-submit-btn");
  if (button) button.disabled = true;
  setInlineFeedback("kyc-feedback", "Compressing your photos and saving the identity record…", "success");
  try {
    const [selfie, ninSlip] = await Promise.all([
      compressImageFile(selfieFile, 480, 0.6),
      compressImageFile(ninSlipFile, 720, 0.55)
    ]);
    // The gateway re-checks the NIN, the name/bank match and the photos, so the
    // browser is never the only gate on a payout identity.
    const saved = await window.escrowCall("submitWithdrawalIdentity", { nin: rawNin, fullName, dateOfBirth: dobValue, selfie, ninSlip });
    setInlineFeedback("kyc-feedback", `Identity verified for ${saved?.fullName || fullName}. Withdrawals are unlocked.`, "success");
    await window.refreshVendorWallet?.();
  } catch (error) {
    setInlineFeedback("kyc-feedback", error.message || "Could not save your identity for withdrawals.");
  } finally {
    if (button) button.disabled = false;
  }
};

function setupClaimVerification(claimRequest) {
  currentClaim = claimRequest?.businessId ? claimRequest : null;
  const panel = document.getElementById("claim-verify-panel");
  if (!panel) return;
  panel.classList.toggle("hidden", !currentClaim);
  if (!currentClaim) return;
  const name = document.getElementById("claim-business-name");
  if (name) name.textContent = currentClaim.name || "this shop";
  const phoneInput = document.getElementById("claim-phone");
  if (phoneInput && !phoneInput.value) {
    phoneInput.value = document.getElementById("biz-whatsapp")?.value || "";
  }
  const claimantName = document.getElementById("claim-name");
  if (claimantName && !claimantName.value) claimantName.value = currentUser?.displayName || "";
  getDoc(doc(db, "businesses", currentClaim.businessId)).then(snapshot => {
    if (!snapshot.exists()) return;
    const business = { id: snapshot.id, ...snapshot.data() };
    const count = document.getElementById("claim-lead-count");
    if (count) count.textContent = String(Number(business.lead_clicks ?? business.leadClicks ?? 0));
    renderClaimBusinessSnapshot(business);
  }).catch(() => {});
}

function renderClaimBusinessSnapshot(business) {
  const container = document.getElementById("claim-business-snapshot");
  if (!container || !business) return;
  const location = businessMarketLabel(business);
  const phone = listingPhone(business);
  container.innerHTML = `
    <div class="mt-3 rounded-xl border border-blue-200 bg-white p-3">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-start">
        ${business.photo ? `<img src="${escapeHtml(business.photo)}" alt="${escapeHtml(business.name)}" class="h-20 w-full rounded-lg object-cover sm:w-24" loading="lazy" />` : ""}
        <div class="min-w-0 flex-1">
          <p class="text-[10px] font-extrabold uppercase tracking-wide text-blue-700">Live public profile</p>
          <p class="text-sm font-extrabold text-slate-900">${escapeHtml(business.name || "Business")}</p>
          <p class="text-[11px] font-semibold text-slate-600">${escapeHtml(business.category || "Local business")} · ${escapeHtml(location)}</p>
          <p class="mt-1 text-[11px] text-slate-600">${escapeHtml(business.address || "")}</p>
          <p class="mt-1 line-clamp-2 text-[11px] text-slate-500">${escapeHtml(business.description || "")}</p>
          <div class="mt-2 flex flex-wrap gap-2 text-[10px] font-bold">
            ${phone ? `<a href="https://wa.me/${phone}" target="_blank" rel="noopener" class="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-white">WhatsApp ${escapeHtml(`+${phone}`)}</a>` : ""}
            <a href="${escapeHtml(businessProfilePath(business))}" target="_blank" rel="noopener" class="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-blue-800">View live profile</a>
          </div>
        </div>
      </div>
    </div>
  `;
}

function readClaimRequestForm() {
  return {
    claimantName: String(document.getElementById("claim-name")?.value || "").trim(),
    claimantRole: String(document.getElementById("claim-role")?.value || "owner"),
    claimantPhone: String(document.getElementById("claim-phone")?.value || "").trim(),
    cacDocumentUrl: String(document.getElementById("claim-cac-url")?.value || "").trim(),
    message: String(document.getElementById("claim-message")?.value || "").trim()
  };
}

window.submitBusinessClaim = async () => {
  if (!currentClaim?.businessId) return;
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const form = readClaimRequestForm();
  if (form.cacDocumentUrl && !/^https:\/\/\S+$/i.test(form.cacDocumentUrl)) {
    setInlineFeedback("claim-verify-feedback", "Enter a valid HTTPS CAC document link.");
    return;
  }
  setInlineFeedback("claim-verify-feedback", "Submitting your claim for admin review…", "success");
  try {
    await submitClaimRequest({
      ...currentClaim,
      claimantName: form.claimantName,
      claimantRole: form.claimantRole,
      claimantPhone: form.claimantPhone,
      cacDocumentUrl: form.cacDocumentUrl,
      message: form.message
    });
    clearPendingClaim();
    currentClaim = null;
    document.getElementById("claim-verify-panel")?.classList.add("hidden");
    updateClaimTrustPreview();
    showToast("Claim Submitted · Free Verification", "An admin will review the business and hand the shop to your account. There is no payment step.");
  } catch (error) {
    setInlineFeedback("claim-verify-feedback", error.message || "Could not submit your claim.");
  }
};

// --- Module 5: seller inventory -------------------------------------------

const PRODUCT_IMPORT_TIMEOUT_MS = 12000;

function productImportFeedback(message, tone = "error") {
  setInlineFeedback("product-import-feedback", message, tone);
}

async function fetchProductPageHtml(url) {
  for (const candidate of productImportFetchUrls(url)) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PRODUCT_IMPORT_TIMEOUT_MS);
    try {
      const response = await fetch(candidate, { signal: controller.signal, credentials: "omit", mode: "cors" });
      if (!response.ok) continue;
      const html = productImportPayloadText(candidate, await response.text());
      if (html.trim()) return html;
    } catch (error) {
      // A blocked origin, a dead mirror or a timeout just moves to the next URL.
    } finally {
      window.clearTimeout(timer);
    }
  }
  return "";
}

window.importProductFromLink = async () => {
  const input = document.getElementById("product-import-url");
  const button = document.getElementById("product-import-btn");
  const url = normalizeProductLink(input?.value);
  if (!url) {
    productImportFeedback("Paste a full product link that starts with https://");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "Importing…";
  }
  productImportFeedback("Reading the page preview…", "success");
  try {
    const html = await fetchProductPageHtml(url);
    if (!html) {
      productImportFeedback("That site blocked the preview. Paste the title, photo and price by hand — the rest of the form still works.");
      return;
    }
    const meta = parseProductMetadata(html, url);
    const filled = [];
    const setField = (id, value) => {
      if (!value) return;
      const field = document.getElementById(id);
      if (!field) return;
      field.value = String(value);
      filled.push(id);
    };
    setField("product-title", meta.title);
    setField("product-desc", meta.description);
    setField("product-price", meta.price >= 1000 ? meta.price : "");
    if (meta.image) {
      importedProductImage = meta.image;
      const preview = document.getElementById("product-photo-preview");
      if (preview) {
        preview.src = meta.image;
        preview.classList.remove("hidden");
      }
      filled.push("photo");
    }
    if (!filled.length) {
      productImportFeedback("No product details were found on that page. Fill the form by hand and post as usual.");
      return;
    }
    const host = new URL(url).hostname.replace(/^www\./, "");
    productImportFeedback(`Imported ${filled.length} field${filled.length === 1 ? "" : "s"} from ${host}. Check the photo and price before posting.`, "success");
  } catch (error) {
    productImportFeedback(error.message || "Could not read that link. Fill the form by hand and post as usual.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Import";
    }
  }
};

window.previewProductPhoto = async (event) => {
  const file = event.target.files?.[0];
  const preview = document.getElementById("product-photo-preview");
  if (!file || !preview) return;
  importedProductImage = "";
  preview.src = await compressImageFile(file, 320, 0.7);
  preview.classList.remove("hidden");
};

// --- Listing photos --------------------------------------------------------
// The photo generator lives in the generate-listing-image Edge Function (it holds
// the provider key and the storage bucket). The browser only asks it to act for a
// listing the signed-in seller owns, so a key never reaches the bundle.
async function callListingImageFunction(payload = {}) {
  const token = currentUser ? await currentUser.getIdToken().catch(() => "") : "";
  const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/generate-listing-image`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "x-firebase-token": token
    },
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || `The photo service returned ${response.status}.`);
  return body;
}

window.generateListingPhoto = async (productId, { silent = false } = {}) => {
  const id = String(productId || "").trim();
  if (!id) return { ok: false, reason: "missing_listing" };
  if (!currentUser) {
    if (!silent) window.openAuth(false);
    return { ok: false, reason: "signed_out" };
  }
  const button = document.querySelector(`[data-generate-photo="${id}"]`);
  const label = button ? button.textContent : "";
  if (button) {
    button.disabled = true;
    button.textContent = "Generating photo…";
  }
  try {
    const result = await callListingImageFunction({ action: "generate", productId: id });
    if (result?.url) {
      myInventory = myInventory.map(item => (String(item.id) === id
        ? { ...item, image_url: result.url, image_urls: [result.url], image: result.url, aiImage: { url: result.url } }
        : item));
      shopProductsCache.clear();
      renderMyInventory();
      if (!silent) showToast("Shop photo ready", "A real photo of this item is now on your listing.", "success");
      return { ok: true, url: result.url };
    }
    if (result?.skipped) {
      if (!silent) showToast("This listing already has its own photo", "Upload a new photo to replace it.", "info");
      return { ok: true, skipped: true };
    }
    throw new Error(result?.error || "The photo service is not configured yet.");
  } catch (error) {
    logger.warn("listing.photo_failed", { listingId: id, message: String(error?.message || error) });
    if (!silent) showToast("Could not generate the photo", error.message, "error");
    return { ok: false, reason: error.message };
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = label || "Generate photo";
    }
  }
};

window.generateAllListingPhotos = async () => {
  const missing = myInventory.filter(item => !String(item.image_url || "").startsWith("data:image/") && !item.aiImage?.url);
  if (!missing.length) {
    showToast("Every listing has a photo", "Upload a new photo any time to replace one.", "info");
    return;
  }
  for (const item of missing.slice(0, 4)) {
    await window.generateListingPhoto(item.id, { silent: true });
  }
  showToast("Photo pass finished", `${Math.min(missing.length, 4)} listing photo(s) checked.`, "success");
};

// --- Business Impact scorecard --------------------------------------------
// Views and leads are counted in Postgres (vendor_inquiry_totals), never guessed
// from the page, so the vendor sees the value the directory actually brought.
async function loadBusinessImpact(businessId) {
  const card = document.getElementById("business-impact-card");
  if (!card || !businessId) return;
  const totals = await fetchVendorInquiryTotals(businessId);
  const score = businessImpactScorecard(totals);
  const paint = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = String(value);
  };
  paint("business-impact-views", score.views);
  paint("business-impact-inquiries", score.inquiries);
  paint("business-impact-closed", score.closed);
  const note = document.getElementById("business-impact-note");
  if (note) {
    note.textContent = score.inquiries
      ? `${score.closed} of ${score.inquiries} tracked inquiries closed · ${score.answerRate}% close rate`
      : "Quote requests from your shop page and your products land here.";
  }
}

// The storefront's own price list. This is the full shelf, not a preview: every
// active item the shop carries, its price, and the one button that starts an
// in-app conversation about any of it.
async function loadProfileProducts(business) {
  const container = document.getElementById("profile-products");
  if (!container || !business?.id) return;
  container.innerHTML = '<p class="text-[11px] text-slate-500">Loading the price list…</p>';
  try {
    if (!shopProductsCache.has(String(business.id))) {
      await loadShopProducts([business.id]);
    }
    const products = shopProductsFor(business.id)
      .filter(product => Number(product.price) > 0 && product.in_stock !== false)
      .slice(0, MAX_OWNER_PRODUCTS);
    const summary = shopProductSummary(products);
    if (!products.length) {
      container.innerHTML = `<div class="rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-center">
        <p class="text-xs font-extrabold text-slate-800">Shop Products &amp; Price List</p>
        <p class="mt-1 text-[11px] text-slate-500">This shop has not posted its price list yet.</p>
        <button type="button" data-request-quote="${escapeHtml(business.id)}" class="mt-2 flex h-11 w-full items-center justify-center rounded-xl bg-[#109B5A] text-xs font-extrabold text-white">Request Quote / Message Shop</button>
      </div>`;
      return;
    }
    container.innerHTML = `<div class="rounded-2xl border border-slate-200 bg-white p-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-xs font-extrabold text-slate-900">Shop Products &amp; Price List</h4>
        <span class="text-[10px] font-extrabold text-emerald-700">${escapeHtml(summary.fromLabel)}</span>
      </div>
      <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        ${products.map(product => `
          <article class="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <img src="${escapeHtml(productPhotoSource(product).src)}" alt="${escapeHtml(product.title || "Product")}" loading="lazy" decoding="async" class="h-24 w-full object-cover" />
            <div class="p-2">
              <p class="line-clamp-2 text-[11px] font-extrabold text-slate-900">${escapeHtml(product.title || "Product")}</p>
              <p class="mt-0.5 text-xs font-extrabold text-emerald-700">${formatNaira(product.price)}</p>
              <button type="button" data-request-quote="${escapeHtml(business.id)}" data-product-id="${escapeHtml(product.id)}" class="mt-1 w-full rounded-lg border border-emerald-300 bg-emerald-50 py-1.5 text-[10px] font-extrabold text-emerald-900">Ask about this</button>
            </div>
          </article>`).join("")}
      </div>
      <button type="button" data-request-quote="${escapeHtml(business.id)}" class="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#109B5A] text-xs font-extrabold text-white">
        <svg class="h-4 w-4 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-whatsapp"></use></svg>
        Request Quote / Message Shop
      </button>
      <p class="mt-1.5 text-center text-[10px] font-semibold text-slate-500">Answered inside SwiftFind. Your number is never shared.</p>
    </div>`;
  } catch (error) {
    container.innerHTML = `<p class="text-[11px] text-slate-400">The price list could not be loaded.</p>`;
  }
}

async function loadProductSearchIndex() {
  try {
    const snapshot = await getDocs(query(
      collection(db, "products"),
      where("status", "==", "active"),
      limit(300)
    ));
    productSearchIndex.clear();
    snapshot.docs.forEach(item => {
      const product = item.data();
      if (!product.business_id || product.in_stock === false) return;
      const titles = productSearchIndex.get(product.business_id) || [];
      titles.push(product.title || "", product.category || "");
      productSearchIndex.set(product.business_id, titles);
    });
  } catch (error) {
    console.warn("Could not build the product search index:", error?.message || error);
  }
}
async function refreshMyInventory() {
  if (!currentUser) return;
  const list = document.getElementById("my-products-list");
  try {
    const snapshot = await getDocs(query(
      collection(db, "products"),
      where("sellerUid", "==", currentUser.uid),
      limit(100)
    ));
    myInventory = snapshot.docs
      .map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
      .sort((a, b) => timestampMillis(b.created_at) - timestampMillis(a.created_at));
    renderMyInventory();
  } catch (error) {
    if (list) list.innerHTML = `<p class="text-xs text-rose-600">Could not load inventory: ${escapeHtml(error.message)}</p>`;
  }
}

function renderMyInventory() {
  const list = document.getElementById("my-products-list");
  if (!list) return;
  if (!myInventory.length) {
    list.innerHTML = '<p class="text-xs text-slate-500">No products yet. Post your first item above.</p>';
    return;
  }
  list.innerHTML = myInventory.map(product => {
    const statusClass = product.status === "active"
      ? "bg-emerald-100 text-emerald-800"
      : product.status === "flagged" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700";
    return `
      <div class="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center">
        ${(() => {
          const photo = productPhotoSource(product);
          return `<div class="relative h-16 w-20 shrink-0"><img src="${escapeHtml(photo.src)}" alt="${escapeHtml(product.title)}" class="h-16 w-20 rounded-lg border object-cover" /></div>`;
        })()}
        <div class="min-w-0 flex-1">
          <p class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(product.title)}</p>
          <p class="text-[11px] text-slate-500">${formatNaira(product.price)} · ${escapeHtml(product.condition)} · expires ${new Date(timestampMillis(product.expires_at)).toLocaleDateString("en-NG")}</p>
          <span class="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${statusClass}">${escapeHtml(product.status)}</span>
          <span class="ml-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-700">${product.in_stock === false ? "Sold Out" : "In Stock"}</span>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="editProductListing('${escapeHtml(product.id)}')" class="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[10px] font-bold text-blue-800">Edit</button>
          <button type="button" data-generate-photo="${escapeHtml(product.id)}" onclick="generateListingPhoto('${escapeHtml(product.id)}')" class="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[10px] font-bold text-emerald-800">${product.aiImage?.url || String(product.image_url || "").startsWith("data:image/") ? "New photo" : "Generate photo"}</button>
          <button type="button" onclick="toggleProductStock('${escapeHtml(product.id)}', ${product.in_stock === false ? "false" : "true"})" class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-[10px] font-bold text-slate-700">${product.in_stock === false ? "Mark In Stock" : "Mark Sold Out"}</button>
          <button type="button" onclick="renewProductListing('${escapeHtml(product.id)}')" class="rounded-lg bg-blue-600 px-2.5 py-1.5 text-[10px] font-bold text-white">Renew / Bump</button>
          <button type="button" onclick="deleteProductListing('${escapeHtml(product.id)}')" class="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[10px] font-bold text-red-700">Delete</button>
        </div>
      </div>
    `;
  }).join("");
}

window.toggleProductStock = async (productId, inStock) => {
  try {
    await updateDoc(doc(db, "products", productId), {
      in_stock: !inStock,
      updated_at: serverTimestamp()
    });
    await refreshMyInventory();
    showToast("Stock Updated", "Your product card was updated.");
  } catch (error) {
    showToast("Could Not Update Stock", error.message, "error");
  }
};

window.renewProductListing = async (productId) => {
  try {
    const productRef = doc(db, "products", productId);
    const snapshot = await getDoc(productRef);
    if (!snapshot.exists()) throw new Error("Product not found.");
    const currentExpiry = timestampMillis(snapshot.data().expires_at);
    const start = Math.max(Date.now(), currentExpiry);
    await updateDoc(productRef, {
      expires_at: Timestamp.fromMillis(start + PRODUCT_EXPIRY_MS),
      updated_at: serverTimestamp()
    });
    await refreshMyInventory();
    showToast("Listing Renewed", "30 more days added to this product.");
  } catch (error) {
    showToast("Could Not Renew", error.message, "error");
  }
};

window.deleteProductListing = async (productId) => {
  if (!confirm("Delete this product from your inventory?")) return;
  try {
    await deleteDoc(doc(db, "products", productId));
    if (editingProductId === productId) resetProductForm();
    await refreshMyInventory();
    await loadProductSearchIndex();
    showToast("Product Deleted", "The product was removed.");
  } catch (error) {
    showToast("Could Not Delete", error.message, "error");
  }
};

function resetProductForm() {
  editingProductId = "";
  editingProductImage = "";
  importedProductImage = "";
  ["product-title", "product-price", "product-category", "product-desc", "product-photo", "product-import-url"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  document.getElementById("product-photo-preview")?.classList.add("hidden");
  document.getElementById("product-import-feedback")?.classList.add("hidden");
  const button = document.getElementById("product-submit-btn");
  if (button) button.textContent = "Post Item to Marketplace";
}

window.editProductListing = (productId) => {
  const product = myInventory.find(item => item.id === productId);
  if (!product) return;
  editingProductId = product.id;
  editingProductImage = product.image_urls?.[0] || "";
  document.getElementById("product-title").value = product.title || "";
  document.getElementById("product-price").value = String(product.price || "");
  document.getElementById("product-category").value = product.category || "";
  document.getElementById("product-desc").value = product.description || "";
  document.getElementById("product-condition").value = product.condition || "";
  const preview = document.getElementById("product-photo-preview");
  if (preview && editingProductImage) {
    preview.src = editingProductImage;
    preview.classList.remove("hidden");
  }
  const button = document.getElementById("product-submit-btn");
  if (button) button.textContent = "Save Product Changes";
  document.getElementById("inventory-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

// One create path for a product listing. The dashboard form and the dedicated
// /post-product page both call it so validation, moderation, photo checks and
// the stored field set cannot drift apart.
async function publishProductListing({ title, description, category, condition, price, image, imageHash = "", location = "", whatsapp = "", businessRef = null, business = null, meta = {} }) {
  if (!currentUser) throw new Error("Sign in to post a product.");
  // Listing is free and frictionless: no NIN, no selfie. Identity is only
  // checked once, later, when escrow money is withdrawn.
  if (!ownerBusinessClaimed && sellerKyc?.kyc_status !== "verified") {
    const claimed = await resolveOwnerBusinessRef().then(ref => getDoc(ref)).then(snap => snap.exists() && isBusinessClaimed(snap.data())).catch(() => false);
    if (!claimed) throw new Error("Claim your shop before posting inventory.");
    ownerBusinessClaimed = true;
  }
  const reasons = scanProductListing({ title, description, price });
  if (reasons.length) {
    throw new Error(reasons.includes("price_below_minimum")
      ? "The minimum allowed price is ₦1,000."
      : reasons.includes("price_outlier")
        ? "That price is outside the allowed marketplace range."
        : "Remove off-platform payment instructions, links, or phone numbers from the listing.");
  }
  if (!image) throw new Error("Add a product photo, or paste a product link to import its photo.");
  const resolvedRef = businessRef || await resolveOwnerBusinessRef();
  const resolvedBusiness = business || (await getDoc(resolvedRef)).data();
  if (!resolvedBusiness) throw new Error("Publish your business profile before posting inventory.");
  ownerBusinessClaimed = isBusinessClaimed(resolvedBusiness);
  if (imageHash && await findDuplicateProductImage(imageHash, resolvedRef.id)) {
    throw new Error("This photo is already used by another shop. Upload an original photo.");
  }
  const itemLocation = String(location || businessCityLabel(resolvedBusiness) || resolvedBusiness.hub || resolvedBusiness.city || "").slice(0, 80);
  const contactWhatsApp = whatsAppMobileNumber(whatsapp || resolvedBusiness.whatsapp || resolvedBusiness.phone || "") || "";
  const draft = buildProductDraft({
    title,
    description,
    price,
    category,
    condition,
    image,
    imageHash,
    location: itemLocation,
    whatsapp: contactWhatsApp,
    businessId: resolvedRef.id,
    businessName: String(resolvedBusiness.name || "").slice(0, 160),
    businessAddress: String(resolvedBusiness.address || "").slice(0, 240),
    businessTrustStatus: resolvedBusiness.trust_status,
    sellerUid: currentUser.uid,
    kycStatus: sellerKyc?.kyc_status === "verified" ? "verified" : "claimed_owner"
  });
  const checked = validateDraft(draft);
  if (!checked.ok) {
    logger.warn("product.draft_rejected", { issues: checked.issues });
    throw new Error("Some details are missing or invalid. Check the title, price, photo and description.");
  }
  // Optimistic first paint: the item lands in the vendor's inventory and in the
  // open feed immediately, then the row is confirmed with its real id when the
  // write answers. A failed write takes the row back out.
  const optimisticId = `optimistic:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const optimisticRow = {
    id: optimisticId,
    ...draft,
    ...meta,
    status: "active",
    in_stock: true,
    created_at: Date.now(),
    updated_at: Date.now(),
    pending: true
  };
  myInventory = [optimisticRow, ...myInventory];
  renderMyInventory();
  // The directory client owns the optimistic buffer; it is created inside the
  // boot closure, so it is reached through the handle it publishes.
  window.sfCatalogue?.addOptimistic?.(optimisticRow);
  feedLoaded = false;
  events.emit(EVENTS.PRODUCT_CREATED, { id: optimisticId, businessId: resolvedRef.id, location: itemLocation, optimistic: true });

  let created;
  try {
    created = await addDoc(collection(db, "products"), {
      ...draft,
      ...meta,
      expires_at: Timestamp.fromMillis(draft.expires_at),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });
  } catch (error) {
    myInventory = myInventory.filter((row) => row.id !== optimisticId);
    window.sfCatalogue?.dropOptimistic?.(optimisticId);
    renderMyInventory();
    throw error;
  }

  const settled = { ...optimisticRow, id: created.id, pending: false };
  myInventory = myInventory.map((row) => (row.id === optimisticId ? settled : row));
  window.sfCatalogue?.settleOptimistic?.(optimisticId, settled);
  renderMyInventory();
  events.emit(EVENTS.PRODUCT_CREATED, { id: created.id, businessId: resolvedRef.id, location: itemLocation });

  // A listing that went up with an imported or generated picture gets a real
  // photo of the item, quietly, behind the success card. A vendor's own upload is
  // never touched: generateListingPhoto() checks before it asks the function.
  if (!String(image || "").startsWith("data:image/")) {
    void window.generateListingPhoto?.(created.id, { silent: true });
  }
  shopProductsCache.delete(String(resolvedRef.id));
  // The server stays the truth, but it is no longer on the critical path: the
  // inventory re-read and the search index refresh happen behind the success card.
  void Promise.allSettled([refreshMyInventory(), loadProductSearchIndex()]);
  if (!document.getElementById("view-feed")?.classList.contains("hidden")) {
    void loadProductsFeed(true);
  }
  return { id: created.id, title, location: itemLocation, whatsapp: contactWhatsApp };
}

function populatePostProductCategories() {
  const select = document.getElementById("pp-category");
  if (!select || select.dataset.ready === "true") return;
  select.insertAdjacentHTML("beforeend", CATEGORIES.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join(""));
  select.dataset.ready = "true";
}

function populatePostProductLocations() {
  const list = document.getElementById("pp-location-options");
  if (!list || list.dataset.ready === "true") return;
  const cities = [...new Set([
    ...NIGERIA_CITIES.map(city => city.name),
    ...firebaseBusinesses.map(business => businessCityLabel(business)).filter(Boolean)
  ])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  list.innerHTML = cities.slice(0, 400).map(city => `<option value="${escapeHtml(city)}"></option>`).join("");
  list.dataset.ready = "true";
}

async function ownerPostProductShop(user = session.user()) {
  if (!user) return null;
  try {
    const ref = await resolveOwnerBusinessRef(user);
    const snapshot = await getDoc(ref);
    return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
  } catch (error) {
    console.warn("Could not load the shop for the post product page:", error?.message || error);
    return null;
  }
}

function isPostProductViewOpen() {
  const view = document.getElementById("view-post-product");
  return Boolean(view) && !view.classList.contains("hidden");
}

// The page has two states — a gate and the form — and the session store is the
// only thing allowed to decide which one. The page waits for the provider
// before it paints, and the session subscription repaints it when the answer
// changes, so a signed-in visitor is never left looking at the sign-in card.
async function renderPostProductPage({ keepSuccess = false } = {}) {
  const gate = document.getElementById("post-product-gate");
  const form = document.getElementById("post-product-form");
  const success = document.getElementById("post-product-success");
  const note = document.getElementById("post-product-shop-note");
  if (!gate || !form) return;
  populatePostProductCategories();
  populatePostProductLocations();
  if (!keepSuccess) success?.classList.add("hidden");
  const title = document.getElementById("post-product-gate-title");
  const copy = document.getElementById("post-product-gate-copy");
  const authButton = document.getElementById("post-product-gate-auth");
  const shopButton = document.getElementById("post-product-gate-shop");
  const dashboardButton = document.getElementById("post-product-gate-dashboard");
  const skeleton = document.getElementById("post-product-skeleton");
  const showSkeleton = () => {
    skeleton?.classList.remove("hidden");
    gate.classList.add("hidden");
    form.classList.add("hidden");
  };
  if (!session.isResolved()) {
    // The provider has not answered: reserve the form's space with a skeleton
    // instead of flashing the sign-in card and then yanking it away.
    showSkeleton();
    if (note) note.textContent = "";
    return;
  }
  const user = session.user() || currentUser || null;
  if (!user) {
    skeleton?.classList.add("hidden");
    gate.classList.remove("hidden");
    form.classList.add("hidden");
    [authButton, shopButton, dashboardButton].forEach(button => button?.classList.add("hidden"));
    if (title) title.textContent = "Sign in to post a product";
    if (copy) copy.textContent = "Posting is free. Sign in or create a free account, claim your shop, then publish up to 10 items.";
    if (note) note.textContent = "";
    return;
  }
  // Signed in: paint the form frame immediately and let the shop lookup decide
  // only whether the form is enabled, so the page never waits on a network call
  // to switch from the sign-in card to the form.
  showSkeleton();
  const shop = await ownerPostProductShop(user);
  const canPost = Boolean(user && shop && (isBusinessClaimed(shop) || ownerBusinessClaimed));
  skeleton?.classList.add("hidden");
  gate.classList.toggle("hidden", canPost);
  form.classList.toggle("hidden", !canPost);
  if (canPost) {
    const city = businessCityLabel(shop) || shop.hub || "";
    const locationInput = document.getElementById("pp-location");
    const whatsappInput = document.getElementById("pp-whatsapp");
    if (locationInput && !locationInput.value) locationInput.value = city;
    if (whatsappInput && !whatsappInput.value) whatsappInput.value = whatsAppMobileNumber(shop.whatsapp || shop.phone || "") || String(shop.phone || "");
    if (note) note.textContent = `Posting as ${shop.name}${city ? ` · ${city}` : ""}. Buyers chat in-app and pay through escrow; change the location if the item sits in another branch.`;
    return;
  }
  if (note) note.textContent = "";
  authButton?.classList.toggle("hidden", Boolean(user));
  shopButton?.classList.toggle("hidden", !user);
  dashboardButton?.classList.toggle("hidden", !user);
  if (shopButton && user) shopButton.textContent = "Claim / Create My Shop Now";
  if (title && copy) {
    title.textContent = user ? "One click unlocks your shop" : "Sign in to post a product";
    copy.textContent = user
      ? "You are signed in. Create your free shop profile now — no card, no NIN — and the form below opens straight away."
      : "Posting is free. Sign in or create a free account, claim your shop, then publish up to 10 items.";
  }
}

window.renderPostProductPage = renderPostProductPage;

// "adaeze.obi@gmail.com" → "Adaeze Obi". A new account should open on a shop
// with a human name, not on an email address.
function shopNameFromEmail(email) {
  const local = String(email || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  if (!local) return "My Shop";
  return local.split(/\s+/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ").slice(0, 60);
}

// A signed-in account can own a shop from its first second. Sign-up runs this
// automatically; the /post-product gate and the inventory panel offer it as one
// click, so nobody is ever stuck behind "Locked".
async function ensureDefaultShop({ auto = false } = {}) {
  const user = session.user() || currentUser;
  if (!user) return null;
  const ref = await resolveOwnerBusinessRef(user);
  const snap = await getDoc(ref);
  if (snap.exists() && String(snap.data()?.name || "").trim()) {
    return { id: snap.id, ...snap.data() };
  }
  const email = String(user.email || "");
  const name = String(user.displayName || "").trim() || shopNameFromEmail(email);
  const payload = {
    ownerUid: user.uid,
    ownerEmail: email,
    ownerName: name,
    name,
    category: "General Goods",
    city: "",
    state: "",
    country: "Nigeria",
    countryCode: "NG",
    description: "New SwiftFind shop. Add your address, photos and WhatsApp number to appear in the directory.",
    slug: `${directorySlug(name) || "shop"}-${String(user.uid).slice(0, 6)}`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  await setDoc(ref, payload, { merge: true });
  ownerBusinessClaimed = true;
  events.emit(EVENTS.CLAIM_SUBMITTED, { businessId: ref.id, reason: auto ? "auto_onboarding" : "one_click" });
  return { id: ref.id, ...payload };
}

window.createMyShopNow = async (event) => {
  const button = event?.currentTarget || document.getElementById("inventory-unlock-btn") || document.getElementById("post-product-gate-shop");
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  try {
    const shop = await ensureDefaultShop({ auto: false });
    if (!shop) throw new Error("Sign in first, then create your shop.");
    showToast("Shop ready", `${shop.name} is set up. Post your first product now.`);
    await Promise.all([renderPostProductPage(), refreshInventoryGate({ shop })]);
    return shop;
  } catch (error) {
    showToast("Could not create your shop", error.message || "Please try again.", "error");
    return null;
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
};

// The inventory panel unlocks itself. It used to be static markup with no way
// out, so a signed-in vendor read "Locked" and could never post anything.
async function refreshInventoryGate({ shop = undefined } = {}) {
  const lock = document.getElementById("inventory-lock");
  const tools = document.getElementById("inventory-tools");
  const badge = document.getElementById("inventory-status-badge");
  if (!lock || !tools) return;
  const user = session.user() || currentUser;
  let listing = shop;
  if (listing === undefined) {
    if (user) {
      lock.classList.remove("hidden");
      tools.classList.add("hidden");
      lock.innerHTML = `<p class="text-xs font-extrabold text-amber-900">Opening your shop…</p><div class="sf-skeleton" aria-hidden="true"><span></span><span></span><span></span></div>`;
    }
    listing = user ? await ownerPostProductShop(user) : null;
  }
  const unlocked = Boolean(user && listing && isBusinessClaimed(listing));
  tools.classList.toggle("hidden", !unlocked);
  lock.classList.toggle("hidden", unlocked);
  if (badge) {
    badge.textContent = unlocked ? "Unlocked" : "Locked";
    badge.className = unlocked
      ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-800"
      : "rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900";
  }
  if (unlocked) return;
  lock.innerHTML = user
    ? `<p class="text-xs font-extrabold text-amber-900">Your shop is not set up yet.</p>
       <p class="mt-1 text-[11px] font-semibold text-amber-800">One click creates your free shop profile and unlocks up to 10 product uploads. No card, no NIN.</p>
       <button id="inventory-unlock-btn" type="button" onclick="createMyShopNow(event)" class="mt-2 rounded-xl bg-[#109B5A] px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-700">Claim / Create My Shop Now</button>`
    : `<p class="text-xs font-extrabold text-amber-900">Sign in to manage inventory.</p>
       <p class="mt-1 text-[11px] font-semibold text-amber-800">Your shop unlocks up to 10 product uploads. Posting needs no NIN.</p>
       <button id="inventory-unlock-btn" type="button" onclick="openAuth(false)" class="mt-2 rounded-xl bg-[#109B5A] px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-700">Sign in free</button>`;
}

window.refreshInventoryGate = refreshInventoryGate;
window.ensureDefaultShop = ensureDefaultShop;

// Both the one-click button and the sign-in pipeline write the same plan, so
// the row shape lives in one place. Rows go through the single product write
// path, which keeps validation, moderation and the photo check in force.
async function writeCatalogPlan(shop, plan) {
  let created = 0;
  let removed = 0;
  for (const id of plan.remove) {
    try {
      await deleteDoc(doc(db, "products", id));
      removed += 1;
    } catch (error) {
      logger.warn("catalog.remove_failed", { id, message: error?.message || String(error) });
    }
  }
  for (const row of plan.create) {
    try {
      await publishProductListing({
        title: row.title,
        description: row.description,
        category: row.category,
        condition: row.condition,
        price: row.price,
        image: row.image || sampleProductPhoto(row),
        location: row.location || businessCityLabel(shop) || shop.hub || "",
        whatsapp: shop.whatsapp || shop.phone || "",
        businessRef: doc(db, "businesses", shop.id),
        business: shop,
        meta: {
          source: AI_CATALOG_SOURCE,
          ai_seed: row.seed,
          ai_generated_at: row.generatedAt,
          niche: row.niche,
          photo_key: row.photoKey || ""
        }
      });
      created += 1;
    } catch (error) {
      logger.warn("catalog.row_failed", { title: row.title, message: error?.message || String(error) });
    }
  }
  return { created, removed };
}

// One click fills the shelf with the shop's own category catalogue.
window.generateAiProducts = async (event) => {
  const button = event?.currentTarget || document.getElementById("ai-catalog-btn");
  const user = session.user() || currentUser;
  if (!user) {
    window.openAuth(false);
    return null;
  }
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "Writing your catalogue…";
  }
  try {
    const shop = await ownerPostProductShop(user);
    if (!shop || !isBusinessClaimed(shop)) throw new Error("Create your shop first, then generate products.");
    await refreshMyInventory();
    const plan = planCatalogBackfill({ business: shop, products: myInventory });
    if (!plan.changed) {
      showToast("Catalogue ready", "Your shop already has a full product catalogue.");
      return { created: 0, removed: 0 };
    }
    const result = await writeCatalogPlan(shop, plan);
    showToast("Products added", `${result.created} product${result.created === 1 ? "" : "s"} for ${shop.name} are live in your inventory.`);
    await refreshMyInventory();
    return result;
  } catch (error) {
    showToast("Could not generate products", error.message || "Please try again.", "error");
    return null;
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = "Generate AI Products & Photos for My Category";
    }
  }
};

window.previewPostProductPhoto = async (event) => {
  const file = event.target.files?.[0];
  const preview = document.getElementById("pp-photo-preview");
  if (!file || !preview) return;
  preview.src = await compressImageFile(file, 480, 0.7);
  preview.classList.remove("hidden");
};

function resetPostProductForm() {
  ["pp-title", "pp-category", "pp-condition", "pp-price", "pp-desc", "pp-photo"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  document.getElementById("pp-photo-preview")?.classList.add("hidden");
  setInlineFeedback("pp-feedback", "");
}

function showPostProductSuccess(posted) {
  document.getElementById("post-product-form")?.classList.add("hidden");
  document.getElementById("post-product-gate")?.classList.add("hidden");
  const copy = document.getElementById("post-product-success-copy");
  if (copy) {
    copy.textContent = `${posted.title} is live in the Products Feed${posted.location ? ` for ${posted.location}` : ""}. Buyers chat you on ${posted.whatsapp || "your saved WhatsApp number"} straight from the card.`;
  }
  document.getElementById("post-product-success")?.classList.remove("hidden");
}

window.submitPostProduct = async (event) => {
  event.preventDefault();
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const value = id => String(document.getElementById(id)?.value || "").trim();
  const title = value("pp-title");
  const category = value("pp-category");
  const condition = value("pp-condition");
  const description = value("pp-desc");
  const location = value("pp-location");
  const whatsapp = value("pp-whatsapp");
  const price = Math.round(Number(value("pp-price") || 0));
  const file = document.getElementById("pp-photo")?.files?.[0];
  const fail = (message) => { setInlineFeedback("pp-feedback", message); };
  if (title.length < 3) return fail("Add a product title of at least 3 characters.");
  if (!CATEGORIES.includes(category)) return fail("Choose a product category.");
  if (!PRODUCT_CONDITIONS.includes(condition)) return fail("Choose a product condition.");
  if (!(price >= 1000)) return fail("The minimum allowed price is ₦1,000.");
  if (description.length < 10) return fail("Describe the item in at least 10 characters.");
  if (location.length < 2) return fail("Add the city or town where buyers should inspect the item.");
  if (!whatsAppMobileNumber(whatsapp)) return fail("Add a WhatsApp mobile number buyers can chat, for example 08031234567.");
  if (!file) return fail("Add a photo of the item — your own photo, not a catalogue image.");
  const button = document.getElementById("pp-submit");
  if (button) button.disabled = true;
  setInlineFeedback("pp-feedback", "Compressing the photo and running the scam & stolen-image checks…", "success");
  try {
    const image = await compressImageFile(file);
    const posted = await publishProductListing({
      title, description, category, condition, price, image,
      imageHash: await computeImageDHash(image),
      location, whatsapp
    });
    resetPostProductForm();
    showPostProductSuccess(posted);
  } catch (error) {
    const reasons = Array.isArray(error?.details?.reasons) ? ` (${error.details.reasons.join(", ").replace(/_/g, " ")})` : "";
    setInlineFeedback("pp-feedback", `${error.message || "Could not post this item."}${reasons}`);
  } finally {
    if (button) button.disabled = false;
  }
};

window.postProduct = async (event) => {
  event.preventDefault();
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const title = String(document.getElementById("product-title")?.value || "").trim();
  const description = String(document.getElementById("product-desc")?.value || "").trim();
  const category = String(document.getElementById("product-category")?.value || "").trim();
  const condition = String(document.getElementById("product-condition")?.value || "").trim();
  const price = Math.round(Number(document.getElementById("product-price")?.value || 0));
  const file = document.getElementById("product-photo")?.files?.[0];
  const importedImage = file ? "" : importedProductImage;
  if (!file && !importedImage && !editingProductId) {
    setInlineFeedback("product-feedback", "Add a product photo, or paste a product link to import its photo.");
    return;
  }
  if (!ownerBusinessClaimed) {
    setInlineFeedback("product-feedback", "Claim your shop before posting inventory — it is free and needs no NIN.");
    return;
  }
  if (!editingProductId && myInventory.length >= MAX_OWNER_PRODUCTS) {
    setInlineFeedback("product-feedback", `You can keep up to ${MAX_OWNER_PRODUCTS} products. Edit or delete an older item to add another.`);
    return;
  }
  if (title.length < 3 || description.length < 10) {
    setInlineFeedback("product-feedback", "Add a clear title and a description of at least 10 characters.");
    return;
  }
  if (!PRODUCT_CONDITIONS.includes(condition)) {
    setInlineFeedback("product-feedback", "Choose a valid product condition.");
    return;
  }
  const moderationReasons = scanProductListing({ title, description, price });
  if (moderationReasons.length) {
    const message = moderationReasons.includes("price_below_minimum")
      ? "The minimum allowed price is ₦1,000."
      : moderationReasons.includes("price_outlier")
        ? "That price is outside the allowed marketplace range."
        : "Remove off-platform payment instructions, links, or phone numbers from the listing.";
    setInlineFeedback("product-feedback", message);
    return;
  }
  const button = document.getElementById("product-submit-btn");
  if (button) button.disabled = true;
  setInlineFeedback("product-feedback", "Compressing photo and running the scam & stolen-image checks…", "success");
  try {
    const compressed = file ? await compressImageFile(file) : editingProductImage;
    const hash = file ? await computeImageDHash(compressed) : "";
    const businessRef = await resolveOwnerBusinessRef();
    const businessSnap = await getDoc(businessRef);
    if (!businessSnap.exists()) throw new Error("Publish your business profile before posting inventory.");
    const business = businessSnap.data();
    ownerBusinessClaimed = isBusinessClaimed(business);
    if (file) {
      const duplicate = await findDuplicateProductImage(hash, businessRef.id);
      if (duplicate) throw new Error("This photo is already used by another shop. Upload an original photo.");
    }
    const existing = editingProductId ? myInventory.find(item => item.id === editingProductId) : null;
    if (editingProductId && !existing) throw new Error("That product could not be found in your inventory.");
    const kycStatus = sellerKyc?.kyc_status === "verified" ? "verified" : "claimed_owner";
    const productKycStatus = kycStatus === "verified" ? "verified" : "claimed_owner";
    const editable = {
      title,
      description,
      price,
      currency: "NGN",
      category,
      condition,
      image_urls: file ? [compressed] : (importedImage ? [importedImage] : existing.image_urls),
      image_url: file ? compressed : (importedImage || existing.image_url || existing.image_urls?.[0] || ""),
      image_hashes: file ? [hash] : existing.image_hashes,
      status: "active",
      moderation_reasons: [],
      kyc_status: productKycStatus,
      updated_at: serverTimestamp()
    };
    if (editingProductId) {
      await updateDoc(doc(db, "products", editingProductId), editable);
      setInlineFeedback("product-feedback", "Product changes saved.", "success");
    } else {
      await publishProductListing({
        title, description, category, condition, price,
        image: file ? compressed : importedImage,
        businessRef, business
      });
      setInlineFeedback("product-feedback", "Item posted live to the Products Feed.", "success");
    }
    resetProductForm();
    await refreshMyInventory();
    await loadProductSearchIndex();
    feedLoaded = false;
    if (currentDirectoryRoute.businessSlug) await loadProfileProducts({ id: businessRef.id, ...business });
  } catch (error) {
    const reasons = Array.isArray(error?.details?.reasons) ? ` (${error.details.reasons.join(", ").replace(/_/g, " ")})` : "";
    setInlineFeedback("product-feedback", `${error.message || "Could not post this item."}${reasons}`);
  } finally {
    if (button) button.disabled = false;
  }
};

// --- Module 7: buyer products feed ----------------------------------------

function productSeller(product) {
  return feedBusinessCache.get(product.business_id) || null;
}

// The static page path and the SPA route must agree, so both derive the slug
// from the same title + id hash (see functions/sitemap.js).
function productRouteId(product) {
  const raw = String(product?.id || "");
  if (!raw) return "item";
  let hash = 2166136261;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(6, "0").slice(-6);
}

function productPageSlug(product) {
  const title = directorySlug(product?.title || product?.name || "item") || "item";
  return `${title}-${productRouteId(product)}`;
}

function productPagePath(product) {
  const city = directorySlug(product?.business_city || product?.city || "");
  if (!city) return "/";
  return `/product/${city}/${productPageSlug(product)}`;
}

// A shared /product/<city>/<slug> link lands in the live feed with that item
// pinned first; the static page already covers the crawlable content.
async function openProductRoute(slug = currentDirectoryRoute.productSlug) {
  const wanted = String(slug || "").trim();
  if (!wanted) return;
  leavePostProductRoute();
  window.switchMarketplaceView("feed");
  await loadProductsFeed();
  // A late directory refresh must not leave the buyer back on the shop grid.
  window.switchMarketplaceView("feed");
  const product = feedProducts.find(item => productPageSlug(item) === wanted)
    || feedProducts.find(item => productPageSlug(item).startsWith(`${wanted}-`));
  if (!product) {
    const note = document.getElementById("products-nearby-note");
    if (note) {
      note.textContent = "This item is no longer available. Here are the newest products from sellers across Nigeria.";
      note.classList.remove("hidden");
    }
    showToast("Item Unavailable", "This item is no longer in the feed. Browse the latest listings instead.", "error");
    return;
  }
  focusedProductId = product.id;
  updateDirectoryMetadata();
  window.renderProductsFeed();
  const card = document.querySelector(`[data-product-whatsapp="${String(product.id).replace(/"/g, "")}"]`);
  card?.scrollIntoView({ behavior: "smooth", block: "center" });
}

window.openProductRoute = openProductRoute;

async function hydrateFeedBusinesses() {
  const ids = [...new Set(feedProducts.map(product => product.business_id).filter(Boolean))]
    .filter(id => !feedBusinessCache.has(id));
  await Promise.all(ids.map(async id => {
    try {
      const snapshot = await getDoc(doc(db, "businesses", id));
      if (snapshot.exists()) feedBusinessCache.set(id, { id: snapshot.id, ...snapshot.data() });
    } catch (error) {
      console.warn("Could not load seller for feed:", error?.message || error);
    }
  }));
}

async function loadProductsFeed(force = false) {
  if (feedLoadPromise && !force) return feedLoadPromise;
  // Switching the view starts a load and openProductRoute awaits one in the same
  // tick; two queries used to race and the slower render wiped the focused card.
  feedLoadPromise = (async () => {
    const grid = document.getElementById("products-feed-grid");
    if (!grid) return;
    if (feedLoaded && !force) return;
    grid.innerHTML = '<p class="col-span-full py-10 text-center text-xs text-slate-500">Loading the marketplace…</p>';
    try {
      const snapshot = await getDocs(query(
        collection(db, "products"),
        where("status", "==", "active"),
        limit(120)
      ));
      const now = Date.now();
      feedProducts = snapshot.docs
        .map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
        .filter(product => product.in_stock !== false && timestampMillis(product.expires_at) > now);
      await hydrateFeedBusinesses();
      feedProducts = feedProducts.filter(product => {
        const business = productSeller(product);
        return !business || (business.trust_status !== "suspended" && business.account_locked !== true);
      });
      feedLoaded = true;
      populateProductCities();
      renderProductsFeed();
    } catch (error) {
      grid.innerHTML = `<p class="col-span-full py-10 text-center text-xs text-rose-600">Could not load products: ${escapeHtml(error.message)}</p>`;
    }
  })();
  return feedLoadPromise;
}
function populateProductCities() {
  const select = document.getElementById("product-filter-city");
  if (!select) return;
  const current = select.value;
  const cities = [...new Set(feedProducts.map(product => product.business_city).filter(Boolean))].sort();
  select.innerHTML = '<option value="">All Cities / Locations</option>' + cities
    .map(city => `<option value="${escapeHtml(city)}">${escapeHtml(city)}</option>`)
    .join("");
  select.value = cities.includes(current) ? current : "";
}

// A city filter with no stock is not a dead end: search the same state, then
// the same country, and say plainly where the items came from. Pure so the
// fallback can be tested without the DOM.
function nearbyProductFallback(rows, { city = "", country = "", condition = "", search = "" } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const wantedCity = normalizeLeadKey(city);
  const matchesBase = (row) => {
    const product = row?.product || row || {};
    if (condition && String(product.condition || "") !== condition) return false;
    if (!search) return true;
    const haystack = `${product.title || ""} ${product.category || ""} ${product.description || ""} ${row?.sellerName || ""}`.toLowerCase();
    return haystack.includes(search);
  };
  const inCity = (row) => !wantedCity || normalizeLeadKey(row?.city) === wantedCity;
  const exact = list.filter((row) => inCity(row) && matchesBase(row));
  if (exact.length || (!city && !condition)) {
    return { items: exact, scope: "exact", city: "", state: "", count: exact.length };
  }
  const wantedState = stateForCity(city);
  const wantedCountry = normalizeLeadKey(country) ||
    normalizeLeadKey(list.find((row) => inCity(row))?.country) ||
    normalizeLeadKey(list.find((row) => normalizeLeadKey(row?.city) === wantedCity)?.country) ||
    "nigeria";
  const tiers = [
    { scope: "state", state: wantedState, rows: list.filter((row) => wantedState && row?.state === wantedState && matchesBase(row)) },
    { scope: "country", state: "", rows: list.filter((row) => normalizeLeadKey(row?.country) === wantedCountry && matchesBase(row)) },
    { scope: "anywhere", state: "", rows: list.filter(matchesBase) }
  ];
  const tier = tiers.find((item) => item.rows.length) || { scope: "none", state: "", rows: [] };
  const cities = [...new Set(tier.rows.map((row) => String(row?.city || "").trim()).filter(Boolean))].slice(0, 3);
  return {
    items: tier.rows.slice(0, 12),
    scope: tier.scope,
    city: cities[0] || "",
    state: tier.state || "",
    cities,
    count: tier.rows.length
  };
}

function nearbyProductNote(fallback, { city = "", condition = "" } = {}) {
  if (!fallback || !fallback.count || fallback.scope === "exact") return "";
  const subject = [condition, "item"].filter(Boolean).join(" ").toLowerCase();
  const where = fallback.cities.length > 1
    ? `${fallback.cities.slice(0, -1).join(", ")} and ${fallback.cities.slice(-1)[0]}`
    : fallback.city || "another city";
  const reach = fallback.scope === "state"
    ? `elsewhere in ${fallback.state}`
    : fallback.scope === "country" ? "in another city" : "further afield";
  return `No ${subject}${city ? ` in ${city}` : ""} yet — showing ${fallback.count} nearby ${fallback.scope === "state" ? `in ${fallback.state}` : reach}, around ${where}.`;
}

// One card for the feed and for the nearby fallback, so a fallback row can
// never look different from a local one.
function productFeedCardHtml(product) {
  const business = productSeller(product);
  const sellerName = business?.name || product.business_name || "Verified seller";
  const page = productPagePath(product);
  const photo = productPhotoSource(product);
  return `
      <article class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <a href="${escapeHtml(page)}" class="relative block">
          <img src="${escapeHtml(photo.src)}" alt="${escapeHtml(product.title)}" loading="lazy" class="h-40 w-full border-b border-slate-100 object-cover" />
        </a>
        <div class="p-3 flex-1 flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">${escapeHtml(product.condition)}</span>
          </div>
          <h3 class="text-sm font-extrabold leading-snug text-slate-900"><a href="${escapeHtml(page)}" class="hover:text-emerald-700">${escapeHtml(product.title)}</a></h3>
          <p class="text-lg font-extrabold text-slate-900">${formatNaira(product.price)}</p>
          <p class="text-[11px] text-slate-500">${business
            ? `<a href="${escapeHtml(businessProfilePath(business))}" class="font-bold text-slate-700 underline decoration-dotted hover:text-emerald-700">${escapeHtml(sellerName)}</a>`
            : escapeHtml(sellerName)} · ${escapeHtml(product.business_city || "Nigeria")}</p>
          ${business ? renderTrustLedger(business, { compact: true }) : ""}
          <div class="mt-auto grid grid-cols-1 gap-2 pt-1">
            <button type="button" data-product-whatsapp="${escapeHtml(product.id)}" class="w-full rounded-xl border border-emerald-300 bg-emerald-50 py-2.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100">WhatsApp Seller</button>
          </div>
        </div>
      </article>
    `;
}

window.renderProductsFeed = () => {
  const grid = document.getElementById("products-feed-grid");
  const empty = document.getElementById("products-feed-empty");
  const note = document.getElementById("products-nearby-note");
  if (!grid) return;
  const search = String(document.getElementById("product-search")?.value || "").toLowerCase();
  const city = String(document.getElementById("product-filter-city")?.value || "");
  const condition = String(document.getElementById("product-filter-condition")?.value || "");
  const rows = feedProducts.map(product => {
    const business = productSeller(product);
    const itemCity = String(product.business_city || business?.hub || business?.city || "");
    return {
      product,
      city: itemCity,
      country: String(business?.country || product.business_country || "Nigeria"),
      state: stateForCity(itemCity),
      sellerName: business?.name || product.business_name || ""
    };
  });
  const fallback = nearbyProductFallback(rows, { city, condition, search });
  const visible = fallback.items.map(row => row.product);
  if (focusedProductId && !search && !city && !condition) {
    const focused = visible.find(product => product.id === focusedProductId);
    if (focused) {
      visible.splice(visible.indexOf(focused), 1);
      visible.unshift(focused);
    }
  }
  const nearby = fallback.scope !== "exact" && visible.length > 0;
  if (note) {
    const message = nearbyProductNote(fallback, { city, condition });
    note.textContent = message;
    note.classList.toggle("hidden", !message);
  }
  empty?.classList.toggle("hidden", visible.length > 0);
  grid.innerHTML = visible.map(productFeedCardHtml).join("");
};

function attachProductFeedHandlers() {
  const grid = document.getElementById("products-feed-grid");
  if (!grid || grid.dataset.handlersAttached) return;
  grid.dataset.handlersAttached = "true";
  grid.addEventListener("click", (event) => {
    const whatsappButton = event.target.closest("[data-product-whatsapp]");
    if (whatsappButton) {
      event.preventDefault();
      const product = feedProducts.find(item => item.id === whatsappButton.dataset.productWhatsapp);
      if (!product) return;
      trackContactClick(product.business_id, "whatsapp_click");
      const business = productSeller(product);
      // A seller who posts for another branch can carry the item's own WhatsApp
      // number; otherwise the shop number wins.
      const phone = whatsAppMobileNumber(product.contact_whatsapp || "") || listingPhone(business || {});
      const message = `Hi ${business?.name || product.business_name}, I saw '${product.title}' for ₦${Number(product.price).toLocaleString("en-NG")} on Swift Find. Is it still available?`;
      if (phone) openExternalUrl(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`);
      else showToast("No Mobile Number", "This seller has no WhatsApp number on file yet.", "error");
    }
  });
}

window.switchMarketplaceView = (view) => {
  const showFeed = view === "feed";
  document.getElementById("view-home")?.classList.toggle("hidden", showFeed);
  document.getElementById("view-feed")?.classList.toggle("hidden", !showFeed);
  document.getElementById("view-auth")?.classList.add("hidden");
  document.getElementById("view-dashboard")?.classList.add("hidden");
  document.getElementById("view-post-product")?.classList.add("hidden");
  const directoryTab = document.getElementById("nav-tab-directory");
  const feedTab = document.getElementById("nav-tab-feed");
  if (directoryTab) directoryTab.setAttribute("aria-selected", showFeed ? "false" : "true");
  if (feedTab) feedTab.setAttribute("aria-selected", showFeed ? "true" : "false");
  if (showFeed) {
    attachProductFeedHandlers();
    loadProductsFeed();
  }
  window.syncMarketplaceChrome?.();
};

async function resolveOwnerBusinessRef(user = session.user() || currentUser) {
  if (!user?.uid) throw new Error("Sign in to manage a shop.");
  const ownRef = doc(db, "businesses", user.uid);
  const ownSnap = await getDoc(ownRef);
  if (ownSnap.exists()) return ownRef;
  const claimed = await getDocs(query(
    collection(db, "businesses"),
    where("ownerUid", "==", user.uid),
    limit(1)
  ));
  return claimed.empty ? ownRef : claimed.docs[0].ref;
}

function findDirectoryBusiness(businessId) {
  return [...firebaseBusinesses, ...(sharedBusiness ? [sharedBusiness] : [])]
    .find(business => business.id === businessId)
    || feedBusinessCache.get(businessId)
    || null;
}

// A shared link can name a shop this browser has never loaded: the first page is
// 24 rows, so a WhatsApp `?shop=osm-node-123` link has to ask Supabase before the
// card (and its contact button) can do anything useful.
async function resolveListingBusiness(idOrSlug) {
  const key = String(idOrSlug || "").trim();
  if (!key) return null;
  const cached = findDirectoryBusiness(key)
    || [...firebaseBusinesses, ...staticDirectoryFeed]
      .find(item => businessSlugFor(item) === key.toLowerCase() && Boolean(item.name));
  if (cached) return cached;
  const [byId, bySlug] = await Promise.allSettled([
    getDoc(doc(db, "businesses", key)),
    lookupDirectoryBusinessBySlug(key.replace(/^\/?(business|shop)\//i, ""))
  ]);
  if (byId.status === "fulfilled" && byId.value.exists()) {
    const business = { id: byId.value.id, ...byId.value.data() };
    feedBusinessCache.set(business.id, business);
    return business;
  }
  if (bySlug.status === "fulfilled" && bySlug.value) return bySlug.value;
  return null;
}

// A deleted or mistyped shop link should land on the directory, not on an error
// toast. Clearing the query string keeps the buyer's other filters intact.
function cleanStaleListingUrl() {
  const params = new URLSearchParams(window.location.search);
  const listingKeys = ["biz", "id", "shop", "business"];
  const hadListingParam = listingKeys.some(key => params.has(key));
  const onProfilePath = /^\/(business|review|shop)\//i.test(window.location.pathname);
  if (!hadListingParam && !onProfilePath) return false;
  listingKeys.forEach(key => params.delete(key));
  const query = params.toString();
  const target = `/${query ? `?${query}` : ""}`;
  try {
    window.history.replaceState(null, "", target);
  } catch (error) {
    console.warn("Could not clean the stale shop link:", error);
    return false;
  }
  currentDirectoryRoute.businessSlug = "";
  currentDirectoryRoute.reviewSlug = "";
  currentDirectoryRoute.businessId = "";
  routeBusinessLookupKey = "";
  highlightedShopId = "";
  return true;
}

// --- Shop detail sheet -------------------------------------------------------
// The card body is a single tap target, so everything secondary (full address,
// hours, profile link, reviews, claim, support, report) lives here instead of
// crowding the list.
function shopTrustSummary(business) {
  const cardVerified = isVerifiedBusiness(business) || businessTrustState(business) === TRUST_STATES.ACTIVE_VERIFIED;
  const pill = cardVerified
    ? `<span class="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-1 text-[11px] font-extrabold text-[#15803D]"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-verified"></use></svg>${escapeHtml(verificationTypeBadgeLabel(business))}</span>`
    : "";
  return `${pill}${renderTrustLedger(business)}`;
}

window.openShopDetailModal = async (businessId) => {
  const modal = document.getElementById("shop-detail-modal");
  const body = document.getElementById("shop-detail-body");
  const title = document.getElementById("shop-detail-title");
  const subtitle = document.getElementById("shop-detail-subtitle");
  if (!modal || !body || !title || !subtitle) return;
  modal.classList.remove("hidden");
  title.textContent = "Loading shop…";
  subtitle.textContent = "";
  body.innerHTML = `<p class="text-sm text-slate-500">Loading the shop details…</p>`;
  const business = await resolveListingBusiness(businessId);
  if (!business) {
    window.closeShopDetailModal();
    if (cleanStaleListingUrl()) window.renderLiveDirectory?.();
    return;
  }
  const cityLabel = businessCityLabel(business) || businessCountryLabel(business) || "Nigeria";
  const addressLabel = String(business.address || "").trim();
  const summary = String(business.description || "").trim();
  const reviewCount = Number(business.reviewCount || 0);
  const ratingAverage = Number(business.ratingAverage || 0);
  const canClaim = business.id && (!business.ownerUid || business.ownerUid !== currentUser?.uid);
  // The card keeps only a real https storefront photo, shown full width here so
  // the list stays a clean text row.
  const shopPhoto = String(business.photo || business.photoUrl || "").trim();
  const storefrontPhoto = /^https:\/\/[^\s"'<>()]+$/i.test(shopPhoto) ? shopPhoto : "";
  const contactAction = listingContactActionHtml(business, "card");
  title.textContent = business.name;
  subtitle.textContent = [business.category, cityLabel].filter(Boolean).join(" • ");
  body.innerHTML = `
    ${storefrontPhoto ? `<img src="${escapeHtml(storefrontPhoto)}" alt="${escapeHtml(business.name)} storefront" loading="lazy" decoding="async" class="h-40 w-full rounded-xl border border-slate-100 object-cover" />` : ""}
    ${shopTrustSummary(business)}
    ${summary ? `<p class="text-sm leading-relaxed text-[#334155]">${escapeHtml(summary)}</p>` : ""}
    ${reviewCount > 0 ? `<p class="flex items-center gap-1 text-sm text-[#334155]"><svg class="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" focusable="false"><use href="#icon-star"></use></svg><span class="font-extrabold">${ratingAverage.toFixed(1)}</span><span class="font-semibold text-[#64748B]">(${reviewCount} review${reviewCount === 1 ? "" : "s"})</span></p>` : ""}
    <div class="flex items-start gap-1.5 text-sm leading-relaxed text-slate-600">
      <svg class="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" focusable="false"><use href="#icon-pin"></use></svg>
      <p class="min-w-0 flex-1">
        <a href="${escapeHtml(listingMapsUrl(business))}" target="_blank" rel="noopener noreferrer" class="underline decoration-dotted hover:text-emerald-800">${escapeHtml(addressLabel || cityLabel)}</a>
        ${business.hours ? `<span class="mt-0.5 block text-[13px] text-slate-500">${escapeHtml(business.hours)}</span>` : ""}
      </p>
    </div>
    ${contactAction}
    ${listingWhatsAppControls(business)}
    ${business.id ? `<button type="button" data-save-business="${escapeHtml(business.id)}" onclick="window.toggleSavedShop('${escapeHtml(business.id)}')" class="w-full rounded-lg border border-[#E2E8F0] py-2.5 text-xs font-extrabold text-[#1D4ED8] hover:bg-slate-50">${isShopSaved(business.id) ? "Saved · tap to remove" : "Save this shop"}</button>` : ""}
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs font-semibold">
      <a href="${escapeHtml(businessProfilePath(business))}" class="text-slate-700 hover:text-emerald-700">Details</a>
      <a href="/review/${escapeHtml(businessSlugFor(business))}" class="text-slate-700 hover:text-emerald-700">Reviews</a>
      <a href="/review/${escapeHtml(businessSlugFor(business))}" class="text-slate-500 hover:text-emerald-700">Read / write a review</a>
      <button type="button" data-support-business-id="${escapeHtml(business.id || "")}" data-support-business-name="${escapeHtml(business.name)}" data-support-business-address="${escapeHtml(business.address || "")}" class="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800"><svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true" focusable="false"><use href="#icon-support"></use></svg>Support</button>
      ${business.id ? `<button type="button" data-report-business-id="${escapeHtml(business.id)}" class="text-slate-500 hover:text-red-700">Report</button>` : ""}
    </div>
    ${canClaim
      ? `<button type="button" data-claim-business="true" data-business-id="${escapeHtml(business.id)}" data-business-name="${escapeHtml(business.name)}" data-business-hub="${escapeHtml(businessCityLabel(business))}" data-business-category="${escapeHtml(business.category)}" class="w-full rounded-lg border border-emerald-300 bg-emerald-50 py-2.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100">Claim this listing · Free</button>`
      : ""}
  `;
};

// Buyers can report a dead chat number, admins can flip it in one tap. Both
// paths write hasWhatsApp:false, so the card switches to "Call Business".
function listingWhatsAppControls(business) {
  if (!business?.id) return "";
  const canChat = Boolean(listingWhatsAppNumber(business));
  const id = escapeHtml(business.id);
  if (isAuthorizedAdmin(currentUser)) {
    return `<button type="button" data-whatsapp-admin="${canChat ? "off" : "on"}" data-business-id="${id}" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-[11px] font-extrabold text-slate-700 hover:bg-slate-50">${canChat ? "Mark WhatsApp Not Working" : "Mark WhatsApp Working"}</button>`;
  }
  if (!canChat) return "";
  return `<button type="button" data-whatsapp-report="true" data-business-id="${id}" class="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-extrabold text-amber-900 hover:bg-amber-100">Report No WhatsApp</button>`;
}

function whatsappReporterToken() {
  try {
    const existing = localStorage.getItem(WHATSAPP_REPORTER_KEY);
    if (existing) return existing;
    const token = `buyer-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(WHATSAPP_REPORTER_KEY, token);
    return token;
  } catch (error) {
    return "anonymous";
  }
}

window.setShopWhatsAppWorking = async (businessId, working) => {
  if (!businessId || !isAuthorizedAdmin(currentUser)) return;
  const patch = { hasWhatsApp: Boolean(working), whatsappStatus: working ? "active" : "not_working" };
  try {
    await updateDoc(doc(db, "businesses", businessId), {
      ...patch,
      whatsappStatusUpdatedAt: new Date().toISOString(),
      whatsappStatusUpdatedBy: String(currentUser?.email || "admin").slice(0, 160)
    });
    syncDirectoryListing(businessId, patch);
    showToast(
      working ? "WhatsApp Re-enabled" : "Switched to Call Business",
      working ? "Buyers see the green Chat on WhatsApp button again." : "Buyers now see the royal blue Call Business button.",
      "success"
    );
    window.openShopDetailModal(businessId);
  } catch (error) {
    showToast("Could Not Update WhatsApp", error.message || "Try again in a moment.", "error");
  }
};

window.reportShopWhatsApp = async (businessId) => {
  if (!businessId) return;
  try {
    const result = await reportWhatsAppNotWorking(businessId, currentUser?.uid || whatsappReporterToken());
    const flipped = result?.flipped === true;
    // The reporter's own sheet flips at once; the stored flag (and so every card)
    // changes on the second distinct report, for the owner, or for an admin.
    syncDirectoryListing(businessId, { hasWhatsApp: false, whatsappStatus: "reported_not_working" });
    showToast(
      flipped ? "Switched to Call Business" : "Thanks — Report Received",
      flipped ? "This shop now shows Call Business instead of WhatsApp." : "We switch a shop to Call Business once another buyer confirms the number is dead.",
      "success"
    );
    window.openShopDetailModal(businessId);
  } catch (error) {
    showToast("Could Not Send Report", error.message || "Try again in a moment.", "error");
  }
};

document.addEventListener("click", (event) => {
  const adminToggle = event.target.closest?.("[data-whatsapp-admin]");
  if (adminToggle) {
    event.preventDefault();
    window.setShopWhatsAppWorking(adminToggle.dataset.businessId, adminToggle.dataset.whatsappAdmin === "on");
    return;
  }
  const reportButton = event.target.closest?.("[data-whatsapp-report]");
  if (reportButton) {
    event.preventDefault();
    window.reportShopWhatsApp(reportButton.dataset.businessId);
  }
});

window.closeShopDetailModal = () => {
  document.getElementById("shop-detail-modal")?.classList.add("hidden");
};

document.getElementById("shop-detail-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "shop-detail-modal") window.closeShopDetailModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.closeShopDetailModal();
});

function readPendingClaim() {
  try {
    const raw = localStorage.getItem(CLAIM_REQUEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function clearPendingClaim() {
  try {
    localStorage.removeItem(CLAIM_REQUEST_KEY);
  } catch (error) {
    console.warn("Could not clear pending claim:", error);
  }
}

async function submitClaimRequest(payload) {
  if (!currentUser || !payload?.businessId) return false;
  const phone = sanitizeInternationalPhone(payload.claimantPhone);
  if (!phone) throw new Error("Enter a valid WhatsApp number with your country code, e.g. +2348031234567 or +233201234567.");
  const businessId = String(payload.businessId);
  const claimantName = String(payload.claimantName || payload.name || "").trim().slice(0, 120);
  if (claimantName.length < 2) throw new Error("Enter the name of the person claiming this listing.");
  const claimantRole = CLAIM_ROLES.some(item => item.id === payload.claimantRole) ? payload.claimantRole : "owner";
  const existing = await getDocs(query(
    collection(db, "claim_requests"),
    where("claimantUid", "==", currentUser.uid),
    limit(50)
  ));
  if (existing.docs.some(item => item.data().businessId === businessId && item.data().status === "pending")) {
    throw new Error("You already have a pending claim for this shop.");
  }
  await addDoc(collection(db, "claim_requests"), {
    businessId,
    businessName: String(payload.name || payload.businessName || "Listing").slice(0, 160),
    claimantUid: currentUser.uid,
    claimantName,
    claimantRole,
    claimantEmail: String(currentUser.email || "").slice(0, 160),
    claimantPhone: phone,
    claimType: "free_verification",
    message: String(payload.message || "").slice(0, 400),
    cacDocumentUrl: String(payload.cacDocumentUrl || "").slice(0, 500),
    status: "pending",
    verificationStatus: "client_submitted",
    requiresAdminReview: true,
    createdAt: serverTimestamp()
  });
  return true;
}

async function flushPendingClaimRequest() {
  if (!currentUser) return;
  const pending = readPendingClaim();
  if (!pending?.businessId) return;
  window.showView("dashboard");
}

// Entry point for "Claim & Verify": ownership and customisation come first and
// cost nothing; the badge checkout only runs from the finished Trust Card preview.
async function resolveStaticBusinessId(businessId, name, hub) {
  if (!String(businessId || "").startsWith("static:")) return businessId;
  try {
    const snapshot = await getDocs(query(
      collection(db, "businesses"),
      where("name", "==", String(name || "")),
      limit(5)
    ));
    if (snapshot.empty) return "";
    const matches = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    const match = matches.find(item => !hub || businessCityLabel(item) === hub) || matches[0];
    return match?.id || "";
  } catch (error) {
    console.warn("Static listing could not be matched to a live record:", error);
    return "";
  }
}

window.startBusinessClaim = async (businessId, name, hub, category) => {
  if (String(businessId || "").startsWith("static:")) {
    businessId = await resolveStaticBusinessId(businessId, name, hub);
    if (!businessId) {
      showToast("Live Listing Unavailable", "This cached listing could not be matched to its live record. Try again when Firestore reads are available.", "error");
      return;
    }
  }
  currentClaim = { businessId, name, hub, category };
  try {
    localStorage.setItem(CLAIM_REQUEST_KEY, JSON.stringify(currentClaim));
  } catch (err) {
    showToast("Could Not Save Claim Details", err.message, "error");
    return;
  }
  if (!currentUser) {
    window.openAuth(true, "dashboard");
    return;
  }
  window.showView("dashboard");
  attachClaimPreviewListeners();
  updateClaimTrustPreview({ reveal: false });
  window.setTimeout(() => {
    document.getElementById("claim-verify-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    document.getElementById("biz-name")?.focus();
  }, 250);
};

// --- Module 8: bulk CSV seeding (admin) ----------------------------------
// An admin uploads a spreadsheet of shops, sees exactly what will be written,
// and gets one claim invitation per shop afterwards. Every row is a normal
// free listing: nothing here grants a badge, a payment or a paid placement.
const SEED_CSV_TEMPLATE_HEADERS = [
  "name", "category", "city", "state", "country", "phone", "whatsapp", "address", "description"
];
const SEED_CSV_MAX_ROWS = 300;
const SEED_CSV_BATCH_SIZE = 25;
const SEED_INVITE_ORIGIN = "https://swiftfindhq.com.ng";
let seedCsvRows = [];
let seedCsvImporting = false;
window.seedCsvResults = [];

// RFC 4180 enough: quoted fields may hold commas, quotes and newlines, and a
// spreadsheet saves CRLF plus a BOM. Excel is the only input this must survive.
function parseCsvText(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(cells => cells.some(cell => String(cell).trim()));
}

function seedCsvHeaderIndex(headerRow) {
  const index = new Map();
  headerRow.forEach((cell, position) => {
    index.set(String(cell).trim().toLowerCase().replace(/[^a-z]/g, ""), position);
  });
  return index;
}

function seedCsvCell(cells, header, names) {
  for (const name of names) {
    const position = header.get(name);
    if (position === undefined) continue;
    const value = String(cells[position] ?? "").trim();
    if (value) return value;
  }
  return "";
}

// The directory only shows a shop with a dialable mobile number, so a CSV row
// without one would import a listing nobody can ever see.
function seedPhoneIsUsable(digits) {
  if (!digits) return false;
  if (digits.startsWith("234")) return /^234(70|80|81|90|91)\d{8}$/.test(digits);
  return /^[1-9]\d{9,14}$/.test(digits);
}

function seedCsvDraft(cells, header, lineNumber) {
  const name = seedCsvCell(cells, header, ["name", "businessname", "shopname", "business"]);
  const categoryText = seedCsvCell(cells, header, ["category", "handwork", "trade"]);
  const city = seedCsvCell(cells, header, ["city", "hub", "lga", "town", "location"]);
  const state = seedCsvCell(cells, header, ["state", "region"]);
  const country = seedCsvCell(cells, header, ["country"]) || "Nigeria";
  const address = seedCsvCell(cells, header, ["address", "street", "landmark"]);
  const phone = seedCsvCell(cells, header, ["phone", "phonenumber", "mobile", "tel", "telephone"]);
  const whatsapp = seedCsvCell(cells, header, ["whatsapp", "whatsappnumber"]);
  const description = seedCsvCell(cells, header, ["description", "about", "notes"]);
  const problems = [];
  if (name.length < 2) problems.push("a business name is required");
  const category = matchDirectoryCategory(categoryText) ||
    CATEGORIES.find(item => item.toLowerCase() === categoryText.toLowerCase()) || "";
  if (!categoryText) problems.push("a category is required");
  else if (!category) problems.push(`"${categoryText}" is not one of the directory categories`);
  if (city.length < 2) problems.push("a city is required");
  const phoneDigits = sanitizeInternationalPhone(phone || whatsapp);
  const whatsappDigits = sanitizeInternationalPhone(whatsapp || phone);
  if (!phoneDigits && !whatsappDigits) problems.push("a phone or WhatsApp number is required");
  else if (!seedPhoneIsUsable(phoneDigits || whatsappDigits)) problems.push(`"${phone || whatsapp}" is not a usable mobile number`);
  const resolvedState = state || stateForCity(city) || "";
  return {
    lineNumber,
    name: name.slice(0, 120),
    category,
    hub: city.slice(0, 80),
    city: city.slice(0, 80),
    state: resolvedState.slice(0, 80),
    country: country.slice(0, 80),
    address: address.slice(0, 240),
    phone: phoneDigits || whatsappDigits,
    whatsapp: whatsappDigits || phoneDigits,
    description,
    problems,
    duplicate: ""
  };
}

function seedBusinessId(draft) {
  return `seed-${String(draft.phone || directorySlug(draft.name)).replace(/[^0-9a-z]/gi, "")}`;
}

function seedBusinessSlug(draft) {
  return directorySlug(draft.name) || seedBusinessId(draft);
}

// Mirrors the importer record so a seeded shop behaves exactly like an
// OpenStreetMap import: probation trust, no badge, published, no owner.
function seedBusinessRecord(draft) {
  const now = new Date().toISOString();
  const slug = seedBusinessSlug(draft);
  const description = draft.description
    ? draft.description.slice(0, 500)
    : `${draft.name} is listed in the ${draft.category} category in ${draft.city}${draft.country ? `, ${draft.country}` : ""}. Message or call the shop on WhatsApp for prices, stock, opening hours and delivery. Claim this free listing to update your WhatsApp, Instagram, photos and hours.`;
  return {
    id: seedBusinessId(draft),
    slug,
    data: {
      name: draft.name,
      slug,
      category: draft.category,
      hub: draft.hub,
      city: draft.city,
      state: draft.state,
      country: draft.country,
      address: draft.address,
      description,
      phone: draft.phone,
      whatsapp: draft.whatsapp,
      whatsappNumber: draft.whatsapp,
      hasWhatsApp: true,
      ownerUid: "",
      claimed: false,
      is_claimed: false,
      is_verified: false,
      is_featured: false,
      top_verified: false,
      isTopVerified: false,
      verified: false,
      verifiedTier: "listed",
      verification_level: "standard",
      verificationLevel: "standard",
      trust_status: "probation",
      outreachStatus: "uncontacted",
      published: true,
      source: "admin_csv",
      phone_source: "admin_csv",
      ratingAverage: 0,
      reviewCount: 0,
      lead_clicks: 0,
      profile_views: 0,
      whatsapp_clicks: 0,
      call_clicks: 0,
      buyer_inquiries: 0,
      createdAt: now,
      updatedAt: now
    }
  };
}

function seedInviteLink(draft) {
  return `${SEED_INVITE_ORIGIN}/business/${seedBusinessSlug(draft)}?claim=1`;
}

function seedInviteMessage(draft) {
  return `Hi ${draft.name} 👋 Your shop is listed free on SwiftFind HQ. Claim it to add your WhatsApp, photos and opening hours, and to request the free Verified badge: ${seedInviteLink(draft)}`;
}

function seedRowStatusClass(row) {
  if (row.problems.length) return "bg-red-50 text-red-700";
  if (row.duplicate) return "bg-amber-50 text-amber-800";
  return "bg-emerald-50 text-emerald-800";
}

function renderSeedCsvPreview() {
  const container = document.getElementById("admin-seed-preview");
  const button = document.getElementById("admin-seed-import");
  const summary = document.getElementById("admin-seed-summary");
  if (!container) return;
  const ready = seedCsvRows.filter(row => !row.problems.length && !row.duplicate);
  if (button) {
    button.disabled = seedCsvImporting || ready.length === 0;
    button.textContent = seedCsvImporting ? "Importing…" : `Import ${ready.length} shop${ready.length === 1 ? "" : "s"} free`;
  }
  if (summary) {
    const blocked = seedCsvRows.filter(row => row.problems.length).length;
    const duplicates = seedCsvRows.filter(row => row.duplicate).length;
    summary.textContent = seedCsvRows.length
      ? `${seedCsvRows.length} row${seedCsvRows.length === 1 ? "" : "s"} read · ${ready.length} ready · ${duplicates} already listed · ${blocked} need fixing`
      : "";
  }
  if (!seedCsvRows.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="mt-2 w-full min-w-[720px] text-left text-[11px]">
        <thead class="text-[10px] uppercase tracking-wide text-slate-500">
          <tr><th class="py-1 pr-2">Line</th><th class="py-1 pr-2">Shop</th><th class="py-1 pr-2">Category</th><th class="py-1 pr-2">City</th><th class="py-1 pr-2">Phone</th><th class="py-1 pr-2">Status</th></tr>
        </thead>
        <tbody>${seedCsvRows.map(row => `
          <tr class="border-t border-slate-100 align-top">
            <td class="py-1.5 pr-2 text-slate-400">${row.lineNumber}</td>
            <td class="py-1.5 pr-2 font-bold text-slate-900">${escapeHtml(row.name || "—")}</td>
            <td class="py-1.5 pr-2 text-slate-600">${escapeHtml(row.category || "—")}</td>
            <td class="py-1.5 pr-2 text-slate-600">${escapeHtml(row.city || "—")}</td>
            <td class="py-1.5 pr-2 text-slate-600">${escapeHtml(formatWhatsApp(row.phone || row.whatsapp) || "—")}</td>
            <td class="py-1.5 pr-2"><span class="inline-block rounded-full px-2 py-0.5 font-bold ${seedRowStatusClass(row)}">${escapeHtml(row.problems.length ? row.problems[0] : row.duplicate ? `already listed as ${row.duplicate}` : "ready")}</span></td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

// A phone already in the directory would create a twin listing, so the whole
// upload is checked against the live table in chunks before any write.
async function markSeedCsvDuplicates() {
  const phones = [...new Set(seedCsvRows.filter(row => !row.problems.length).map(row => row.phone || row.whatsapp))];
  const listed = new Map();
  for (let index = 0; index < phones.length; index += 40) {
    const chunk = phones.slice(index, index + 40);
    try {
      const snapshot = await getDocs(query(collection(db, "businesses"), where("phone", "in", chunk), limit(chunk.length)));
      snapshot.docs.forEach(docSnap => {
        const record = docSnap.data();
        listed.set(String(record.phone || ""), record.name || docSnap.id);
      });
    } catch (error) {
      console.warn("Could not check seeded phones against the directory:", error?.message || error);
    }
  }
  const seen = new Map();
  for (const row of seedCsvRows) {
    const phone = row.phone || row.whatsapp;
    if (!phone) continue;
    if (listed.has(phone)) row.duplicate = listed.get(phone);
    else if (seen.has(phone)) row.duplicate = `line ${seen.get(phone)} in this file`;
    else seen.set(phone, row.lineNumber);
  }
}

window.handleSeedCsvFile = async (event) => {
  if (!isAuthorizedAdmin(currentUser)) return;
  const file = event.target.files?.[0];
  seedCsvRows = [];
  window.seedCsvResults = [];
  renderSeedCsvResults([], []);
  if (!file) {
    renderSeedCsvPreview();
    return;
  }
  try {
    const table = parseCsvText(await file.text());
    if (table.length < 2) throw new Error("That file has no data rows.");
    const header = seedCsvHeaderIndex(table[0]);
    if (!header.has("name")) throw new Error("The first row must be a header that includes a name column.");
    seedCsvRows = table.slice(1, SEED_CSV_MAX_ROWS + 1).map((cells, position) => seedCsvDraft(cells, header, position + 2));
    renderSeedCsvPreview();
    await markSeedCsvDuplicates();
    renderSeedCsvPreview();
    setInlineFeedback(
      "admin-seed-feedback",
      table.length - 1 > SEED_CSV_MAX_ROWS
        ? `Only the first ${SEED_CSV_MAX_ROWS} rows were read. Split the file and upload the rest after.`
        : "",
      "info"
    );
  } catch (error) {
    seedCsvRows = [];
    renderSeedCsvPreview();
    setInlineFeedback("admin-seed-feedback", error.message || "Could not read that CSV.", "error");
  }
};

window.importSeedCsv = async () => {
  if (!isAuthorizedAdmin(currentUser)) return;
  const ready = seedCsvRows.filter(row => !row.problems.length && !row.duplicate);
  if (!ready.length || seedCsvImporting) return;
  seedCsvImporting = true;
  renderSeedCsvPreview();
  const imported = [];
  const failed = [];
  for (let index = 0; index < ready.length; index += SEED_CSV_BATCH_SIZE) {
    const chunk = ready.slice(index, index + SEED_CSV_BATCH_SIZE);
    const batch = writeBatch();
    for (const row of chunk) {
      const record = seedBusinessRecord(row);
      batch.set(doc(db, "businesses", record.id), record.data);
    }
    try {
      await batch.commit();
      imported.push(...chunk);
    } catch (error) {
      failed.push({ chunk, message: error.message || "Write failed" });
    }
    setInlineFeedback("admin-seed-feedback", `Writing ${Math.min(index + chunk.length, ready.length)} of ${ready.length}…`, "info");
  }
  seedCsvImporting = false;
  renderSeedCsvPreview();
  renderSeedCsvResults(imported, failed);
  setInlineFeedback(
    "admin-seed-feedback",
    failed.length
      ? `Imported ${imported.length}. ${failed.length} batch(es) failed: ${failed[0].message}`
      : `Imported ${imported.length} free shop${imported.length === 1 ? "" : "s"}. Copy the invitations below and send them.`,
    failed.length ? "error" : "success"
  );
  if (imported.length) window.refreshDirectoryFromServer?.({ reset: true })?.catch?.(() => {});
};

function renderSeedCsvResults(imported, failed = []) {
  window.seedCsvResults = imported || [];
  const container = document.getElementById("admin-seed-results");
  if (!container) return;
  if (!imported.length && !failed.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <div class="mt-1 flex flex-wrap items-center justify-between gap-2">
      <h4 class="text-xs font-extrabold text-slate-900">Claim Your Shop invitations (${imported.length})</h4>
      <button type="button" onclick="copyAllSeedInvites()" class="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-900">Copy all links</button>
    </div>
    <div class="mt-2 space-y-2">
      ${imported.map((row, index) => `
        <div class="rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <p class="text-xs font-extrabold text-slate-900">${escapeHtml(row.name)}</p>
              <p class="text-[11px] text-slate-500">${escapeHtml(row.category)} · ${escapeHtml(row.city)}${row.state ? `, ${escapeHtml(row.state)}` : ""}</p>
              <a href="${escapeHtml(seedInviteLink(row))}" target="_blank" rel="noopener noreferrer" class="mt-1 block truncate text-[11px] font-semibold text-emerald-700 underline">${escapeHtml(seedInviteLink(row))}</a>
            </div>
            <div class="flex shrink-0 flex-wrap gap-1.5">
              <button type="button" onclick="copySeedInvite(${index})" class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-[10px] font-bold text-slate-700">Copy link</button>
              <a href="https://wa.me/${escapeHtml(row.whatsapp || row.phone)}?text=${encodeURIComponent(seedInviteMessage(row))}" target="_blank" rel="noopener noreferrer" class="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[10px] font-bold text-white">WhatsApp invite</a>
            </div>
          </div>
        </div>`).join("")}
    </div>
    ${failed.length ? `<p class="mt-2 text-[11px] font-semibold text-red-700">${failed.length} batch(es) were not written: ${escapeHtml(failed[0].message)}</p>` : ""}`;
}

window.copySeedInvite = async (index) => {
  const row = (window.seedCsvResults || [])[Number(index)];
  if (!row) return;
  await copyTextToClipboard(seedInviteLink(row), "Invitation Copied", "Send this link to the shop owner on WhatsApp.");
};

window.copyAllSeedInvites = async () => {
  const rows = window.seedCsvResults || [];
  if (!rows.length) return;
  await copyTextToClipboard(
    rows.map(row => `${row.name} — ${seedInviteLink(row)}`).join("\n"),
    "All Invitations Copied",
    `${rows.length} claim links ready to send.`
  );
};

window.downloadSeedCsvTemplate = () => {
  const sample = [
    SEED_CSV_TEMPLATE_HEADERS.join(","),
    [
      "Chinedu Autos",
      "Auto Spare Parts & Accessories",
      "Nnewi",
      "Anambra",
      "Nigeria",
      "08031234567",
      "08031234567",
      "14 Nkwo Nnewi Road",
      "Genuine Toyota and Lexus spare parts with same-day fitting."
    ].map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")
  ].join("\n");
  const blob = new Blob([`\uFEFF${sample}\n`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "swiftfind-businesses-template.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

function claimRoleLabel(role) {
  return (CLAIM_ROLES.find(item => item.id === role) || CLAIM_ROLES[0]).label;
}

window.renderAdminClaimRequests = async function () {
  if (!isAuthorizedAdmin(currentUser)) return;
  const container = document.getElementById("admin-claim-requests");
  if (!container) return;
  try {
    const snapshot = await getDocs(query(
      collection(db, "claim_requests"),
      where("status", "==", "pending"),
      limit(30)
    ));
    if (snapshot.empty) {
      container.innerHTML = `<p class="text-xs text-slate-500 py-2">No claim requests are waiting.</p>`;
      return;
    }
    container.innerHTML = snapshot.docs.map((item) => {
      const request = item.data();
      const phone = formatWhatsApp(request.claimantPhone || "");
      const planLabel = "Free verification request";
      return `
        <div class="rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900 truncate">${escapeHtml(request.businessName || "Listing")}</div>
              <div class="mt-0.5 text-[11px] text-slate-600">${escapeHtml(request.claimantName || "Name not supplied")} · ${escapeHtml(claimRoleLabel(request.claimantRole || "owner"))}${phone ? ` · <a href="https://wa.me/${phone}" target="_blank" rel="noopener noreferrer" class="font-semibold text-emerald-700 underline">WhatsApp</a>` : ""}</div>
              <div class="text-[11px] text-slate-500 truncate">${escapeHtml(request.claimantEmail || "")} · listing ${escapeHtml(request.businessId || "")}</div>
              <div class="mt-1 text-[11px] font-semibold text-emerald-800">${escapeHtml(planLabel)} · no payment</div>
              ${request.message ? `<div class="mt-1 text-[11px] text-slate-600">${escapeHtml(request.message)}</div>` : ""}
            </div>
            <div class="flex shrink-0 flex-wrap gap-2">
              <button type="button" onclick="approveClaimRequest('${escapeHtml(item.id)}', '${escapeHtml(request.businessId || "")}', '${escapeHtml(request.claimantUid || "")}', true)" class="bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold px-3 py-2 rounded-lg">Approve Claim / Verify</button>
              <button type="button" onclick="approveClaimRequest('${escapeHtml(item.id)}', '${escapeHtml(request.businessId || "")}', '${escapeHtml(request.claimantUid || "")}', false)" class="border border-blue-300 text-blue-800 text-xs font-bold px-3 py-2 rounded-lg">Claim only</button>
              <button type="button" onclick="dismissClaimRequest('${escapeHtml(item.id)}')" class="border border-slate-300 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg">Dismiss</button>
            </div>
          </div>
        </div>
      `;
    }).join("");
  } catch (error) {
    container.innerHTML = `<p class="text-xs text-rose-600">Could not load claim requests: ${escapeHtml(error.message)}</p>`;
  }
};

window.approveClaimRequest = async (requestId, businessId, claimantUid, grantBadge = true) => {
  if (!isAuthorizedAdmin(currentUser) || !businessId || !claimantUid) return;
  try {
    const businessRef = doc(db, "businesses", businessId);
    const businessSnap = await getDoc(businessRef);
    if (!businessSnap.exists()) throw new Error("That listing no longer exists.");
    const business = businessSnap.data();
    const claimSnap = await getDoc(doc(db, "claim_requests", requestId));
    const now = Date.now();
    const type = verificationTypeOf(business);
    const tier2 = business.verification_level === "tier_2" || business.tier2Verified === true || business.physicalVerified === true;
    const badgeFields = grantBadge === false ? {} : {
      is_verified: true,
      isVerified: true,
      isTopVerified: true,
      top_verified: true,
      verified: true,
      verifiedBadge: true,
      tier1Verified: true,
      verifiedTier: "top_verified",
      verifiedSince: business.verifiedSince || business.verifiedAt || Timestamp.fromMillis(now),
      verifiedAt: Timestamp.fromMillis(now),
      verifiedUntil: Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS),
      verifiedExpiresAt: Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS),
      badgeExpiresAt: Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS),
      badge_expires_at: Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS),
      verification_level: tier2 ? "tier_2" : "tier_1",
      verificationLevel: tier2 ? "tier_2" : "tier_1",
      verification_type: type,
      cacVerified: type === VERIFICATION_TYPES.CAC,
      verificationSource: "admin_claim_approval",
      verifiedGrantedBy: currentUser.email || currentUser.uid,
      trust_status: "verified"
    };
    await updateDoc(businessRef, {
      ownerUid: claimantUid,
      claimed: true,
      is_claimed: true,
      claimedAt: serverTimestamp(),
      claimedBy: claimantUid,
      claimStatus: "approved",
      outreachStatus: "claimed",
      ...badgeFields,
      updatedAt: serverTimestamp()
    });
    await updateDoc(doc(db, "claim_requests", requestId), {
      status: "approved",
      reviewedAt: serverTimestamp(),
      reviewedBy: currentUser.email || currentUser.uid,
      verificationStatus: grantBadge === false ? "claim_approved" : "admin_verified",
      grantedBadge: grantBadge !== false
    });
    await reloadDirectoryListing(businessRef);
    showToast(
      grantBadge === false ? "Claim Approved" : "Claim Approved · Business Verified",
      grantBadge === false
        ? "The listing now belongs to the claimant's account. The badge was left unchanged."
        : "The listing now belongs to the claimant and the 30-day verified badge is live on their public card."
    );
    window.renderAdminClaimRequests();
    if (isAuthorizedAdmin(currentUser) && adminOutreachLoaded) window.refreshAdminOutreachQueue();
  } catch (error) {
    showToast("Could Not Approve Claim", error.message, "error");
  }
};

window.dismissClaimRequest = async (requestId) => {
  if (!isAuthorizedAdmin(currentUser)) return;
  try {
    await updateDoc(doc(db, "claim_requests", requestId), {
      status: "dismissed",
      reviewedAt: serverTimestamp(),
      reviewedBy: currentUser.email || currentUser.uid
    });
    window.renderAdminClaimRequests();
  } catch (error) {
    showToast("Could Not Dismiss Claim", error.message, "error");
  }
};

loadProductSearchIndex();

document.getElementById("buyer-request-city")?.addEventListener("change", updateBuyerRequestCityLabel);
document.getElementById("buyer-request-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "buyer-request-modal") window.closeBuyerRequestModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.closeBuyerRequestModal();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    // The versioned URL sidesteps the CDN copy of sw.js; updateViaCache keeps the
    // browser from reusing its HTTP cache when it checks for a newer worker.
    navigator.serviceWorker.register(`/sw.js?v=${SW_ASSET_VERSION}`, { scope: "/", updateViaCache: "none" })
      .then((registration) => registration.update().catch(() => {}))
      .catch((error) => console.warn("SwiftFind service worker registration failed:", error));
  });
  // sw.js calls skipWaiting() then clients.claim(), so a new worker takes over
  // this page mid-session. Reload once then, so the HTML and owner.js it controls
  // are the new build instead of the stale pair already in memory.
  //
  // The first visit is the exception: the page starts with no controller, and the
  // worker it just registered claiming it is not a deploy replacing an older
  // build. Reloading there threw away the paint the visitor was looking at and
  // re-ran the whole boot a second later, which is the flash on first load.
  let swController = Boolean(navigator.serviceWorker.controller);
  let swReloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const replacingAControlledPage = swController;
    swController = true;
    if (swReloaded || !replacingAControlledPage) return;
    swReloaded = true;
    window.location.reload();
  });
}

document.addEventListener("DOMContentLoaded", function () {
  // 1. Automatically lazy-load all images and iframes below the fold
  const mediaElements = document.querySelectorAll("img, iframe");
  mediaElements.forEach((el, index) => {
    // Skip the first 2 images so your top banner/logo loads immediately
    if (index > 1 && !el.hasAttribute("loading")) {
      el.setAttribute("loading", "lazy");
    }
  });

  // 2. Defer heavy third-party widgets (chatbots, analytics) until user interaction
  let scriptsLoaded = false;
  function loadDeferredScripts() {
    if (scriptsLoaded) return;
    scriptsLoaded = true;

    // If you have heavy tracking/chat scripts, trigger them here
    window.dispatchEvent(new Event("userInteracted"));
  }

  ["scroll", "mousemove", "touchstart", "keydown"].forEach((evt) => {
    window.addEventListener(evt, loadDeferredScripts, { once: true, passive: true });
  });
});


// The first routing pass runs while this module is still being evaluated, so
// showView(), openAuth() and applyDashboardSection() do not exist yet and the
// pass was parked in renderRouteForState(). This repeats it once the module has
// finished, which is what makes a shared deep link land on its page. It is the
// first paint of that page, not a repaint of the screen already on display, so
// it is forced past the router's same-screen dedupe.
function refreshRouterWhenShellIsReady() {
  const firstPaint = !shellReady;
  shellReady = true;
  // A claim link is checked before the directory paints, so the invited shop is
  // on screen from the first frame instead of after a flash of the homepage.
  if (claimTokenFromUrl()) void maybeOpenClaimToken();
  sfRouter.refresh({ reason: "shell-ready", force: firstPaint });
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", refreshRouterWhenShellIsReady, { once: true });
} else {
  refreshRouterWhenShellIsReady();
}

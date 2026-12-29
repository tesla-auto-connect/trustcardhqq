import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, setPersistence, browserLocalPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, collection, doc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, onSnapshot, query, where, orderBy, startAfter, limit, serverTimestamp, writeBatch, runTransaction, Timestamp, addDoc } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { NIGERIA_STATES, NIGERIA_CITIES, findState, stateForCity } from "/scripts/nigeria_geo.mjs";
import { AFRICA_COUNTRIES, countryName, countryIso2 } from "/scripts/africa_geo.mjs";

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
const db = getFirestore(app);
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
const NIN_HASH_PEPPER = "swiftfind-spark-v1";
const PRODUCT_CONDITIONS = ["Brand New", "UK Used", "Refurbished", "Repair Service"];
const PRODUCT_BANNED_PHRASES = ["pay outside", "no escrow", "telegram", "deposit before delivery"];

function injectTopSafetyTicker() {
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

  const msg = '<span class="badge-warn">Buyer Safety Notice</span> Before making any payment or purchasing any product from a seller, please inspect the item in person at their physical shop or request a live video verification first. SwiftFind HQ connects buyers directly with independent vendors and does not process product payments.';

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
  const borderColor = isError ? "#dc2626" : "#059669";
  const icon = isError ? "⚠️" : "✅";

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
  "Borehole Drilling & Water Treatment", "Tiles & Marble Installation"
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
  "pharmacies": "Pharmacy & Patent Medicine",
  "supermarkets": "Supermarket & Provisions",
  "photographers": "Photography & Videography"
});

let isSignupMode = true;
let currentUser = null;
let firebaseBusinesses = [];
let uploadedPhotoBase64 = "";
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
const DIRECTORY_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const DIRECTORY_REVALIDATE_LIMIT = 6;
const revalidatedListingIds = new Set();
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
let adminServiceRequests = [];
let adminBusinesses = [];
let adminServiceRequestsUnsubscribe = null;
let adminBusinessesUnsubscribe = null;
let adminListingReportsUnsubscribe = null;
let adminVendorNotificationsUnsubscribe = null;
let adminListingReports = [];
let adminVendorNotifications = [];
let adminPlatformOverview = {};
let adminBuyerRequestStats = { total: 0, leads: 0 };
let adminControlCenterListenersAttached = false;
let adminExpiryCountdownTimer = null;
let topVerifiedExpiryTimer = null;
let ownerListingUnsubscribe = null;
let adminPlatformOverviewUnsubscribe = null;
let adminBuyerRequestsUnsubscribe = null;
const DIRECTORY_CITIES = ["Lagos", "Abuja", "Onitsha", "Nnewi", "Awka", "Enugu"];
const TOP_VERIFIED_MONTHLY_NGN = 5000;
const TOP_VERIFIED_AMOUNT_KOBO = TOP_VERIFIED_MONTHLY_NGN * 100;
const TOP_VERIFIED_SLOTS_PER_MARKET = 3;
const ESCROW_FEE_RATE = 0.03;
const ESCROW_PLATFORM_FEE_PERCENT = 3;
const ESCROW_FEE_MIN_NGN = 400;
const ESCROW_FEE_CAP_NGN = 5000;
const ESCROW_MIN_ITEM_NGN = 500;
const ESCROW_MAX_ITEM_NGN = 5000000;
const PAYSTACK_PUBLIC_KEY = "pk_live_506911fdf192d219ddd8ef73eb30a3133c45dfe8";
const PAYSTACK_LIVE_KEY_PATTERN = /^pk_live_[0-9a-f]{40}$/i;
const PAYSTACK_TOP_VERIFIED_PLAN_CODE = "PLN_29oahp08lwqfnue";
const PENDING_SERVICE_ORDER_KEY = "swiftfind_pending_service_order";
const ESCROW_PENDING_KEY = "swiftfind_escrow_pending_order";
// Set before auth so a visitor who signs in mid-claim lands back on the listing
// they picked; readPendingClaim()/clearPendingClaim() are the only readers.
const CLAIM_REQUEST_KEY = "swiftfind_pending_claim";
const CLAIM_PAYMENT_SETTINGS_DOC = "payments";
const CLAIM_ROLES = Object.freeze([
  { id: "owner", label: "Owner" },
  { id: "manager", label: "Manager" },
  { id: "staff", label: "Staff" },
  { id: "family", label: "Family member" },
  { id: "representative", label: "Authorised representative" }
]);
const CLAIM_PLANS = Object.freeze([
  { id: "free_claim", label: "Free claim · ₦0" },
  { id: "verified_badge", label: "Verified badge" },
  { id: "featured_badge", label: "Featured badge" }
]);
let claimPaymentSettings = null;
const DEFAULT_CLAIM_PAYMENT_SETTINGS = Object.freeze({
  paystackPaymentLink: "",
  flutterwavePaymentLink: "",
  bankName: "",
  bankAccountName: "",
  bankAccountNumber: "",
  paymentNote: "Pay the badge fee, then paste your payment reference below. Your claim stays free until an admin approves the badge.",
  verifiedBadgePriceNgn: TOP_VERIFIED_MONTHLY_NGN,
  featuredBadgePriceNgn: 10000
});
let claimInviteAutoOpened = false;
let currentClaim = null;
const SERVICE_CHECKOUT_OPTIONS = Object.freeze({
  "Physical Shop Verification": { amountNaira: 20000 },
  "Custom .com.ng Website": { amountNaira: 35000 },
  "Google Maps & WhatsApp Catalog Setup": { amountNaira: 15000 }
});
let currentDirectoryRoute = { country: "", city: "", state: "", category: "", businessSlug: "", businessId: "", reviewSlug: "" };
let buyerRequestCategory = "";
let pendingServiceOrderId = "";
let pendingServicePaymentReference = "";
let pendingServicePaymentService = "";
let pendingServiceOrderDraft = null;
let reviewBusinessId = "";
let routeBusinessLookupKey = "";
const inquirySessionKeys = new Map();
const countedInquiryBusinesses = new Set();
const reviewSessionKeys = new Map();
const trackedProfileViews = new Set();

const BUYER_REQUEST_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const BUYER_REQUEST_MAX_VENDORS = 5;
const BUYER_REQUEST_THROTTLE_KEY = "swiftfind_buyer_request_throttle";
const TOP_VERIFIED_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const REFERRALS_PER_REWARD = 15;
const ENGAGEMENT_TYPES = ["profile_view", "whatsapp_click", "call_click", "escrow_click"];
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
// Public trust ledger: status state, verified-since date, completed escrow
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
  const completedEscrow = Math.max(0, Math.floor(Number(
    business?.completed_escrow_count ?? business?.completedEscrowCount ?? 0
  )));
  const badgeActive = Number.isFinite(badgeExpiryMs) && badgeExpiryMs > now;
  const badgeDaysLeft = badgeActive ? Math.ceil((badgeExpiryMs - now) / 86400000) : 0;
  return { state, verifiedSinceMs, badgeExpiryMs, badgeActive, badgeDaysLeft, completedEscrow };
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
  const escrowText = `${ledger.completedEscrow} escrow deal${ledger.completedEscrow === 1 ? "" : "s"} completed`;
  const badge = badgeCountdownLabel(business);
  if (compact) {
    return `<div class="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
      <span class="rounded-full border px-2 py-0.5 ${meta.tone}">${meta.icon} ${escapeHtml(meta.label)}</span>
      ${verifiedSince ? `<span class="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600">Verified since ${escapeHtml(verifiedSince)}</span>` : ""}
      <span class="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-600">${escapeHtml(escrowText)}</span>
      ${ledger.badgeActive ? `<span class="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">${escapeHtml(verificationTypeBadgeLabel(business))}</span>` : ""}
      <span class="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 ${badge.tone}">${escapeHtml(badge.text)}</span>
    </div>`;
  }
  const rows = [
    { label: "Status", value: `${meta.icon} ${meta.label}` },
    { label: "Verified since", value: verifiedSince || "Not verified yet" },
    { label: "Completed escrow", value: escrowText },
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
        ? '<p class="mt-2 rounded-lg bg-white/80 px-2 py-1.5 text-[10px] font-bold text-red-800">This shop was suspended or flagged after buyer reports. Do not send money outside escrow.</p>'
        : ledger.state === TRUST_STATES.UNVERIFIED
          ? '<p class="mt-2 rounded-lg bg-white/80 px-2 py-1.5 text-[10px] font-bold text-amber-900">Not yet verified by SwiftFind. Pay only through escrow, or inspect the item in person first.</p>'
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
    `🛡️ ${ledger.completedEscrow} escrow deal${ledger.completedEscrow === 1 ? "" : "s"} completed safely`,
    ``,
    `Verify my Trust Card before you pay: ${url}`,
    `Pay safely with Escrow — SwiftFind holds the money until you confirm delivery.`,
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
  return Number(expiry);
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
  } else if (business.top_verified !== true && business.paystackSubscriptionStatus !== "active") {
    return false;
  }
  return String(business.whatsapp || business.phone || "").replace(/\D/g, "").length >= 10;
}

function selectTopVerifiedLeadVendors(businesses, { city, category = "", limit: maxVendors = BUYER_REQUEST_MAX_VENDORS } = {}, now = Date.now()) {
  const cityKey = normalizeLeadKey(city);
  const categoryKey = normalizeLeadKey(category);
  if (!cityKey) return [];
  const max = Math.max(0, Math.min(BUYER_REQUEST_MAX_VENDORS, Number(maxVendors) || BUYER_REQUEST_MAX_VENDORS));
  return (Array.isArray(businesses) ? businesses : [])
    .filter(business => isLeadEligibleVendor(business, now))
    .filter(business => normalizeLeadKey(business.hub || business.city) === cityKey)
    .filter(business => !categoryKey || normalizeLeadKey(business.category) === categoryKey)
    .map(business => ({
      business,
      score: Number(business.ratingAverage ?? business.rating ?? 0) * 100 +
        Number(business.reviewCount ?? business.reviews ?? 0) +
        Math.min(100, Number(business.buyer_inquiries ?? business.buyerInquiries ?? 0) || 0)
    }))
    .sort((a, b) => b.score - a.score || String(a.business.name || "").localeCompare(String(b.business.name || "")))
    .slice(0, max)
    .map(entry => entry.business);
}

function buildBuyerLeadMessage({ city, requestDetails, buyerPhone }) {
  const cleanCity = String(city || "").trim();
  const details = String(requestDetails || "").trim();
  const phone = String(buyerPhone || "").replace(/\D/g, "");
  return `New Verified Buyer Lead in ${cleanCity}: '${details}' — Message buyer directly on WhatsApp: https://wa.me/${phone}`;
}

function monthKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function postEngagement(businessId, type, sessionKey) {
  if (!businessId || !ENGAGEMENT_TYPES.includes(type) || !sessionKey) return false;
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
        if (type === "escrow_click") updates.escrow_clicks = Number(business.escrow_clicks ?? 0) + 1;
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

function trackContactClick(businessId, type) {
  if (!businessId || !["whatsapp_click", "call_click", "escrow_click"].includes(type)) return;
  postEngagement(businessId, type, getEngagementSessionKey(businessId));
  const cached = firebaseBusinesses.find(b => b.id === businessId);
  if (cached) {
    cached.lead_clicks = Number(cached.lead_clicks ?? cached.leadClicks ?? 0) + 1;
    cached.leadClicks = cached.lead_clicks;
    if (type !== "escrow_click") {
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

async function lookupDirectoryBusinessBySlug(slug) {
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!cleanSlug) return null;
  const indexed = await getDocs(query(collection(db, "businesses"), where("slug", "==", cleanSlug), limit(2)));
  if (indexed.size === 1) {
    const business = { id: indexed.docs[0].id, ...indexed.docs[0].data() };
    return listingPhone(business) ? business : null;
  }
  if (indexed.size > 1) return null;
  const allBusinesses = await getDocs(collection(db, "businesses"));
  const all = allBusinesses.docs
    .map(item => ({ id: item.id, ...item.data() }))
    .filter(item => listingPhone(item));
  const direct = all.filter(item => directorySlug(item.name) === cleanSlug);
  if (direct.length === 1) return direct[0];
  const suffixed = /^(.*)-(\d+)$/.exec(cleanSlug);
  if (suffixed) {
    const baseMatches = all
      .filter(item => directorySlug(item.name) === suffixed[1])
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const chosen = baseMatches[Number(suffixed[2]) - 1];
    if (chosen) return chosen;
  }
  return null;
}

function parseDirectoryRoute() {
  const segments = window.location.pathname.split("/").filter(Boolean);
  const params = new URLSearchParams(window.location.search);
  const route = { country: "", city: "", state: "", category: "", businessSlug: "", businessId: "", reviewSlug: "" };

  if (segments[0] === "review" && segments[1]) {
    route.reviewSlug = segments[1].toLowerCase();
    route.businessId = params.get("id") || "";
    return route;
  }
  if (segments[0] === "business") {
    route.businessSlug = (segments[1] || "").toLowerCase();
    route.businessId = params.get("biz") || params.get("id") || params.get("shop") || params.get("business") || "";
    route.legacyBusinessId = !route.businessSlug && Boolean(route.businessId);
    return route;
  }

  // /fashion-designers/tema, /auto-parts/nnewi, /phones/lagos
  const categoryAlias = CATEGORY_ROUTE_ALIASES[String(segments[0] || "").toLowerCase()];
  if (categoryAlias && segments[1]) {
    const cityName = knownCityNames().find(name => directorySlug(name) === segments[1].toLowerCase());
    route.category = categoryAlias;
    route.city = cityName || segments[1].replace(/-/g, " ").replace(/\b\w/g, char => char.toUpperCase());
    route.state = stateForCity(route.city);
    route.country = cityCountryLabel(route.city);
    return route;
  }

  if (segments[0] === "category" && segments[1]) {
    route.category = matchDirectoryCategory(segments[1]);
    return route;
  }

  // /country/ghana, /country/ghana/accra, /country/ghana/category/pharmacy-and-patent-medicine
  if (segments[0] === "country" && segments[1]) {
    route.country = matchAfricaCountry(segments[1]) || segments[1].replace(/-/g, " ");
    if (segments[2] === "category" && segments[3]) {
      route.category = matchDirectoryCategory(segments[3]);
    } else if (segments[2]) {
      const knownCity = knownCityNames().find(name => directorySlug(name) === segments[2].toLowerCase());
      route.city = knownCity || segments[2].replace(/-/g, " ").replace(/\b\w/g, char => char.toUpperCase());
      route.state = knownCity ? stateForCity(knownCity) : "";
      if (segments[3]) route.category = matchDirectoryCategory(segments[3]);
    }
    return route;
  }

  // /state/anambra, /state/anambra/phone-laptop-repairs, /state/anambra/category/phone-laptop-repairs
  if (segments[0] === "state" && segments[1]) {
    const state = findState(segments[1]);
    if (state) {
      route.state = state.name;
      const categorySlug = segments[2] === "category" ? segments[3] : segments[2];
      route.category = matchDirectoryCategory(categorySlug);
    }
    return route;
  }

  // /onitsha, /onitsha/phone-laptop-repairs, /ikeja, /port-harcourt ...
  const city = knownCityNames().find(name => directorySlug(name) === (segments[0] || "").toLowerCase());
  if (city) {
    route.city = city;
    route.state = stateForCity(city);
    if (segments[1]) route.category = matchDirectoryCategory(segments[1]);
    return route;
  }

  const state = findState(segments[0]);
  if (state) {
    route.state = state.name;
    if (segments[1]) route.category = matchDirectoryCategory(segments[1]);
  }
  return route;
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
  return cities;
}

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
  if (categorySelect) categorySelect.value = route.category;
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
  const isShopRoute = Boolean(currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug);
  const isAccountRoute = ["/dashboard", "/admin"].includes(window.location.pathname);
  const visible = Boolean(city || category) && !isShopRoute && !isAccountRoute;
  banner.classList.toggle("hidden", !visible);
  if (!visible) return;
  const title = document.getElementById("buyer-request-banner-title");
  const copy = document.getElementById("buyer-request-banner-copy");
  if (title) {
    title.textContent = city && category
      ? `Broadcast to Top Verified ${category} shops in ${city}`
      : city
        ? `Broadcast to Top Verified shops in ${city}`
        : `Broadcast to Top Verified ${category} shops`;
  }
  if (copy) {
    copy.textContent = city && category
      ? `Send one quick request to up to 5 active ★ Top Verified ${category} shops in ${city}. They reply directly on WhatsApp.`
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
    context.textContent = category ? `Category: ${category}` : "No category selected — we will match any Top Verified shop in your city.";
    context.classList.toggle("hidden", false);
  }
  const phone = document.getElementById("buyer-request-phone");
  if (phone && !phone.value) phone.value = localStorage.getItem("swiftfind_buyer_phone") || "";
  const feedback = document.getElementById("buyer-request-feedback");
  if (feedback) feedback.classList.add("hidden");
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
    setFeedback("Select your city so we can match the right verified shops.", "error");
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
  if (throttled) {
    setFeedback("Please wait a few minutes before broadcasting another request.", "warning");
    if (button) button.disabled = false;
    return;
  }
  if (duplicate) {
    setFeedback("This request was already sent. Please wait for a verified shop to reply on WhatsApp.", "warning");
    if (button) button.disabled = false;
    return;
  }
  setFeedback("Routing your request to verified shops...", "warning");
  try {
    const category = buyerRequestCategory || "";
    const requestId = await hashedRecordId([
      "buyer_request",
      normalizedPhone,
      city.toLowerCase(),
      category.toLowerCase(),
      requestDetails.toLowerCase(),
      bucket
    ].join(":"));
    const vendorDocs = await Promise.all(["hub", "city"].map(field => getDocs(query(
      collection(db, "businesses"),
      where(field, "==", city),
      limit(300)
    )).catch(() => null)).concat(["top_verified", "isTopVerified"].map(field => getDocs(query(
      collection(db, "businesses"),
      where(field, "==", true),
      limit(300)
    )).catch(() => null))));
    const businessMap = new Map();
    vendorDocs.filter(Boolean).forEach(snapshot => {
      snapshot.docs.forEach(item => businessMap.set(item.id, { id: item.id, ...item.data() }));
    });
    const vendors = selectTopVerifiedLeadVendors(Array.from(businessMap.values()), {
      city,
      category,
      limit: BUYER_REQUEST_MAX_VENDORS
    });
    const message = buildBuyerLeadMessage({ city, requestDetails, buyerPhone: normalizedPhone });
    const requestPayload = {
      requestDetails,
      city,
      category,
      buyerWhatsapp: normalizedPhone,
      sourcePath: window.location.pathname.slice(0, 200),
      status: vendors.length ? "routed" : "awaiting_vendors",
      matchedVendors: vendors.length,
      vendorIds: vendors.map(vendor => vendor.id),
      alertsSent: 0,
      alertsQueued: vendors.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const batch = writeBatch(db);
    batch.set(doc(db, "buyer_requests", requestId), requestPayload);
    vendors.forEach(vendor => {
      const notificationId = safeRecordId(`buyer_lead_${requestId}_${vendor.id}`);
      batch.set(doc(db, "vendor_notifications", notificationId), {
        businessId: vendor.id,
        businessName: vendor.name || "",
        phone: normalizeBuyerPhone(String(vendor.whatsapp || vendor.phone || "")),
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
    try {
      localStorage.setItem("swiftfind_buyer_phone", buyerPhone);
      localStorage.setItem(BUYER_REQUEST_THROTTLE_KEY, String(Date.now()));
      localStorage.setItem(fingerprintKey, String(Date.now()));
    } catch (err) {
      console.warn("Could not save the buyer request throttle:", err);
    }
    const matched = vendors.length;
    if (matched > 0) {
      setFeedback(`Request sent to ${matched} active ★ Top Verified shop${matched === 1 ? "" : "s"} in ${city}. They will message you directly on WhatsApp.`, "success");
      if (need) need.value = "";
    } else {
      setFeedback(`Request saved. No active ★ Top Verified shop matched ${city}${category ? ` · ${category}` : ""} yet. Our team will follow up.`, "warning");
    }
    window.setTimeout(window.closeBuyerRequestModal, 4200);
  } catch (error) {
    if (error?.code === "permission-denied") {
      setFeedback("This request was already sent. Please wait for a verified shop to reply on WhatsApp.", "warning");
    } else {
      setFeedback(error.message || "Could not send your request. Please try again.", "error");
    }
  } finally {
    if (button) button.disabled = false;
  }
};

function updateDirectoryMetadata(listedBusinesses = []) {
  const { country, city, category, businessSlug, businessId, reviewSlug, state } = currentDirectoryRoute;
  const countryLabel = country || "";
  const cityLabel = city || "";
  const categoryLabel = category || "";
  const stateLabel = state || (cityLabel ? stateForCity(cityLabel) : "");
  const placeLabel = cityLabel || stateLabel || countryLabel;
  const titleSuffix = stateLabel && cityLabel && stateLabel !== cityLabel ? `, ${stateLabel}` : "";
  let title = "Top Verified Businesses & Handwork Across Africa | Swift Find";
  let heading = "Verified Businesses & Services Across Africa";
  if (businessSlug || reviewSlug) {
    const slug = businessSlug || reviewSlug;
    const business = slug.replace(/-/g, " ");
    title = `${business.replace(/\b\w/g, char => char.toUpperCase())} | Swift Find`;
    heading = reviewSlug
      ? `Review ${business.replace(/\b\w/g, char => char.toUpperCase())}`
      : `Business Profile: ${business.replace(/\b\w/g, char => char.toUpperCase())}`;
  } else if (countryLabel && cityLabel && categoryLabel) {
    title = `Swift Find ${cityLabel}, ${countryLabel} | Verified ${categoryLabel}`;
    heading = `Verified ${categoryLabel} in ${cityLabel}, ${countryLabel}`;
  } else if (countryLabel && categoryLabel) {
    title = `Swift Find ${countryLabel} | Verified ${categoryLabel}`;
    heading = `Verified ${categoryLabel} in ${countryLabel}`;
  } else if (countryLabel && cityLabel) {
    title = `Swift Find ${cityLabel}, ${countryLabel} | Verified Businesses, Shops & Handwork`;
    heading = `Verified Businesses & Services in ${cityLabel}, ${countryLabel}`;
  } else if (countryLabel) {
    title = `Swift Find ${countryLabel} | Verified Businesses, Shops & Handwork`;
    heading = `Verified Businesses & Services in ${countryLabel}`;
  } else if (placeLabel && categoryLabel) {
    title = `Swift Find ${placeLabel} | Verified ${categoryLabel}${titleSuffix}`;
    heading = `Verified ${categoryLabel} in ${placeLabel}${titleSuffix}`;
  } else if (placeLabel) {
    title = `Swift Find ${placeLabel} | Verified Businesses, Shops & Handwork${titleSuffix}`;
    heading = `Verified Businesses & Services in ${placeLabel}${titleSuffix}`;
  } else if (categoryLabel) {
    title = `Swift Find | Verified ${categoryLabel} Across Africa`;
    heading = `Verified ${categoryLabel} Businesses & Services`;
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
  const slotSummary = topVerifiedSlotSummary(listedBusinesses, { city: cityLabel, state: stateLabel, category: categoryLabel });
  const description = (businessSlug || reviewSlug) && profileBusiness
    ? `Explore ${profileBusiness.name} in ${businessMarketLabel(profileBusiness)} on Swift Find. ${Number(profileBusiness.reviewCount) > 0 ? `${Number(profileBusiness.ratingAverage).toFixed(1)}★ from ${Number(profileBusiness.reviewCount)} reviews. ` : ""}View shop details and contact the business directly on WhatsApp.`
    : businessSlug || reviewSlug
      ? `View this business profile on Swift Find and contact the shop directly.`
      : countryLabel
        ? `Find verified ${categoryLabel ? categoryLabel.toLowerCase() : "shops, artisans and services"} in ${[cityLabel || stateLabel, countryLabel].filter(Boolean).join(", ")}. ${slotSummary.remaining} of ${slotSummary.total} ★ Top Featured spots still open. Chat with local businesses directly on WhatsApp across Africa.`
        : placeLabel
          ? `Find verified ${categoryLabel ? categoryLabel.toLowerCase() : "shops, artisans and services"} in ${placeLabel}${titleSuffix}. ${slotSummary.remaining} of ${slotSummary.total} ★ Top Featured spots still open. Chat with local businesses directly on WhatsApp — Swift Find Africa.`
          : `Discover verified ${categoryLabel ? categoryLabel.toLowerCase() : "businesses and services"} across Africa on Swift Find. Compare local shops, see open Top Featured spots and contact businesses directly.`;
  document.title = title;
  const headingElement = document.getElementById("directory-heading");
  if (headingElement) headingElement.textContent = heading;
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

function initializeDirectoryRouting() {
  restoreSpaFallbackPath();
  populateHubOptions();
  populateCountryOptions();
  applyDirectoryRoute(parseDirectoryRoute());
  const isReviewRoute = Boolean(currentDirectoryRoute.reviewSlug);
  const isServicesRoute = window.location.pathname === "/services";
  document.getElementById("view-home")?.classList.toggle("hidden", isReviewRoute || isServicesRoute);
  document.getElementById("view-review")?.classList.toggle("hidden", !isReviewRoute);
  document.getElementById("view-services")?.classList.toggle("hidden", !isServicesRoute);
  updateDirectoryMetadata();
  if (new URLSearchParams(window.location.search).get("request") === "1" &&
    (currentDirectoryRoute.city || currentDirectoryRoute.category)) {
    window.setTimeout(() => window.openBuyerRequestModal(), 350);
  }
}

window.handleDirectoryFilterChange = () => {
  const nextPath = routePathFromFilters();
  window.history.pushState({}, "", nextPath);
  applyDirectoryRoute(parseDirectoryRoute());
  window.renderLiveDirectory?.();
};

window.addEventListener("popstate", () => {
  initializeDirectoryRouting();
  window.renderLiveDirectory?.();
});

document.addEventListener("click", event => {
  const link = event.target.closest('a[href^="/"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const targetUrl = new URL(link.href, window.location.origin);
  const pathSegments = targetUrl.pathname.split("/").filter(Boolean);
  const isDirectoryRoute = pathSegments.length === 0 ||
    pathSegments[0] === "category" ||
    pathSegments[0] === "country" ||
    pathSegments[0] === "state" ||
    pathSegments[0] === "business" ||
    pathSegments[0] === "review" ||
    pathSegments[0] === "services" ||
    DIRECTORY_CITIES.some(city => directorySlug(city) === pathSegments[0]);
  if (!isDirectoryRoute) return;
  event.preventDefault();
  window.history.pushState({}, "", `${targetUrl.pathname}${targetUrl.search}`);
  initializeDirectoryRouting();
  window.renderLiveDirectory?.();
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
initializeDirectoryRouting();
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

  const cacheSnapshot = window.getSwiftFindCacheSnapshot();
  if (cacheSnapshot && cacheSnapshot.data.length > 0) {
    firebaseBusinesses = cacheSnapshot.data;
    triggerDirectoryRender();
    revalidateCachedListings(cacheSnapshot.data, cacheSnapshot.savedAt)
      .catch(err => console.warn("Cached listings could not be revalidated:", err));
  }

  const startDirectorySync = () => {
    const firstPageQuery = query(collection(db, "businesses"), orderBy("isTopVerified", "desc"), limit(DIRECTORY_PAGE_SIZE));

    onSnapshot(firstPageQuery, (snapshot) => {
      const firstPage = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      const firstPageIds = new Set(firstPage.map(b => b.id));
      additionalBusinesses = additionalBusinesses.filter(b => !firstPageIds.has(b.id));
      firebaseBusinesses = [...firstPage, ...additionalBusinesses];
      if (orderedPagesLoaded === 0) {
        lastVisibleBusinessDoc = snapshot.docs[snapshot.docs.length - 1] || null;
        hasMoreOrderedBusinesses = snapshot.docs.length === DIRECTORY_PAGE_SIZE;
      }
      hasMoreBusinesses = hasMoreOrderedBusinesses || hasMoreLegacyBusinesses;
      window.saveSwiftFindCache(firebaseBusinesses);
      triggerDirectoryRender();
      if (window.renderAdminFollowUpPanel) window.renderAdminFollowUpPanel();

      if (snapshot.docs.length < DIRECTORY_PAGE_SIZE && !legacyFallbackLoaded) {
        legacyFallbackLoaded = true;
        getDocs(query(collection(db, "businesses"), limit(DIRECTORY_PAGE_SIZE))).then((legacySnapshot) => {
          const existingIds = new Set(firebaseBusinesses.map(b => b.id));
          const legacyPage = legacySnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
          const missingLegacyListings = legacyPage.filter(b => !existingIds.has(b.id));
          additionalBusinesses.push(...missingLegacyListings);
          firebaseBusinesses = [...firebaseBusinesses, ...missingLegacyListings];
          lastLegacyBusinessDoc = legacySnapshot.docs[legacySnapshot.docs.length - 1] || null;
          hasMoreLegacyBusinesses = legacySnapshot.docs.length === DIRECTORY_PAGE_SIZE;
          hasMoreBusinesses = hasMoreOrderedBusinesses || hasMoreLegacyBusinesses;
          window.saveSwiftFindCache(firebaseBusinesses);
          triggerDirectoryRender();
        }).catch((err) => console.warn("Legacy listings could not be loaded:", err));
      }
    }, (err) => console.warn("Directory refresh failed:", err));

    const urlParams = new URLSearchParams(window.location.search);
    const sharedBusinessId = urlParams.get("biz") || urlParams.get("id") || urlParams.get("shop") || urlParams.get("business");
    highlightedShopId = sharedBusinessId || "";
    if (sharedBusinessId) {
      getDoc(doc(db, "businesses", sharedBusinessId)).then((snapshot) => {
        if (!snapshot.exists()) return;
        const shared = { id: snapshot.id, ...snapshot.data() };
        if (!listingPhone(shared)) return;
        sharedBusiness = shared;
        triggerDirectoryRender();
      }).catch((err) => console.warn("Shared listing could not be loaded:", err));
    }
  };

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", startDirectorySync, { once: true });
  } else {
    startDirectorySync();
  }

window.loadMoreListings = async () => {
  if (!hasMoreBusinesses || isLoadingMoreBusinesses) return;
  isLoadingMoreBusinesses = true;
  const button = document.getElementById("load-more-btn");
  if (button) {
    button.disabled = true;
    button.textContent = "Loading...";
  }

  try {
    const pageRequests = [];
    if (hasMoreOrderedBusinesses && lastVisibleBusinessDoc) {
      pageRequests.push(getDocs(query(
        collection(db, "businesses"),
        orderBy("isTopVerified", "desc"),
        startAfter(lastVisibleBusinessDoc),
        limit(DIRECTORY_PAGE_SIZE)
      )).then(snapshot => {
        orderedPagesLoaded += 1;
        lastVisibleBusinessDoc = snapshot.docs[snapshot.docs.length - 1] || lastVisibleBusinessDoc;
        hasMoreOrderedBusinesses = snapshot.docs.length === DIRECTORY_PAGE_SIZE;
        return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      }));
    }
    if (hasMoreLegacyBusinesses && lastLegacyBusinessDoc) {
      pageRequests.push(getDocs(query(
        collection(db, "businesses"),
        startAfter(lastLegacyBusinessDoc),
        limit(DIRECTORY_PAGE_SIZE)
      )).then(snapshot => {
        lastLegacyBusinessDoc = snapshot.docs[snapshot.docs.length - 1] || lastLegacyBusinessDoc;
        hasMoreLegacyBusinesses = snapshot.docs.length === DIRECTORY_PAGE_SIZE;
        return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      }));
    }
    const pageBusinesses = (await Promise.all(pageRequests)).flat();
    const existingIds = new Set(firebaseBusinesses.map(b => b.id));
    const newBusinesses = pageBusinesses.filter(b => !existingIds.has(b.id));
    additionalBusinesses.push(...newBusinesses);
    firebaseBusinesses = [...firebaseBusinesses, ...newBusinesses];
    hasMoreBusinesses = hasMoreOrderedBusinesses || hasMoreLegacyBusinesses;
    window.saveSwiftFindCache(firebaseBusinesses);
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

  

function initializeFirebaseAuth() {
  authPersistenceReady.then(() => {
    onAuthStateChanged(auth, (user) => {
      if (currentUser?.uid !== user?.uid && ownerListingUnsubscribe) {
        ownerListingUnsubscribe();
        ownerListingUnsubscribe = null;
      }
      currentUser = user;
      if (user) {
        expireOwnTopVerifiedBadge()
          .catch(err => console.warn("Could not check the signed-in business badge expiry:", err));
        flushPendingClaimRequest()
          .catch(err => console.warn("Could not send the pending claim request:", err));
        window.handleDashboardDeepLink?.();
      } else if (window.location.pathname === "/dashboard" || window.location.pathname === "/admin") {
        window.openAuth(false);
      }
      const nav = document.getElementById("nav-actions");
      if (isAuthorizedAdmin(user)) {
        startAdminControlCenter();
      } else {
        stopAdminControlCenter();
      }
      if (!nav) return;
      if (user) {
        nav.innerHTML = '<button type="button" onclick="openGuideManual(\'about\')" class="text-white text-xs font-bold px-2.5 py-2 rounded-lg hover:bg-white/10">Guide Manual</button><button onclick="showView(\'dashboard\')" class="bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl">My Dashboard</button>';
        if (!document.getElementById("view-auth").classList.contains("hidden")) window.showView("dashboard");
        if (window.renderAdminFollowUpPanel) window.renderAdminFollowUpPanel();
      } else {
        nav.innerHTML = '<button type="button" onclick="openGuideManual(\'about\')" class="text-white text-xs font-bold px-2.5 py-2 rounded-lg hover:bg-white/10">Guide Manual</button><button onclick="openAuth(false)" class="text-white text-sm font-bold px-3 py-2">Log In</button><button onclick="openAuth(true)" class="bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl">+ Add Business Free</button>';
      }
    });
  }).catch((err) => {
    console.error("Could not configure persistent sign-in:", err);
    showToast("Sign-In Setup Error", authErrorMessage(err, "Could not prepare sign-in. Reload the page and try again."), "error");
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeFirebaseAuth, { once: true });
} else {
  initializeFirebaseAuth();
}

window.showView = (v) => {
  ["home", "auth", "dashboard", "feed", "services"].forEach(id => {
    const el = document.getElementById("view-" + id);
    if (el) el.classList.add("hidden");
  });
  const target = document.getElementById("view-" + v);
  if (target) target.classList.remove("hidden");
  const directoryTab = document.getElementById("nav-tab-directory");
  const feedTab = document.getElementById("nav-tab-feed");
  if (directoryTab && feedTab) {
    const onFeed = v === "feed";
    directoryTab.className = onFeed
      ? "rounded-lg bg-white/10 px-3 py-1.5 text-xs font-extrabold text-slate-200 hover:bg-white/20 transition"
      : "rounded-lg bg-white px-3 py-1.5 text-xs font-extrabold text-[#0B132B] shadow-sm transition";
    feedTab.className = onFeed
      ? "rounded-lg bg-white px-3 py-1.5 text-xs font-extrabold text-[#0B132B] shadow-sm transition"
      : "rounded-lg bg-white/10 px-3 py-1.5 text-xs font-extrabold text-slate-200 hover:bg-white/20 transition";
    directoryTab.setAttribute("aria-selected", onFeed ? "false" : "true");
    feedTab.setAttribute("aria-selected", onFeed ? "true" : "false");
  }
  if (v === "services") {
    document.title = "Vendor Services | SwiftFind HQ";
    document.querySelector('meta[name="description"]')?.setAttribute("content", "Optional vendor services from SwiftFind HQ: business websites, Google Maps and WhatsApp catalog setup, and physical shop verification across Nigeria and Africa.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  if (v === "feed") {
    attachProductFeedHandlers();
    loadProductsFeed();
  }
  if (v === "dashboard" && currentUser) loadUserDashboard();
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

window.startAddBusinessFlow = () => currentUser ? window.showView("dashboard") : window.openAuth(true);

window.openAuth = (signup = true) => {
  isSignupMode = signup;
  const title = document.getElementById("auth-title");
  const submitBtn = document.getElementById("auth-submit-btn");
  const toggleText = document.getElementById("auth-toggle-text");
  const toggleBtn = document.getElementById("auth-toggle-btn");
  const resetButton = document.getElementById("forgot-password-btn");
  const resetFeedback = document.getElementById("password-reset-feedback");

  if (title) title.textContent = signup ? "Create Business Account" : "Welcome Back";
  if (submitBtn) submitBtn.textContent = signup ? "Create Free Account" : "Log In";
  if (toggleText) toggleText.textContent = signup ? "Already have an account?" : "Don't have an account?";
  if (toggleBtn) toggleBtn.textContent = signup ? "Log In" : "Sign Up";
  if (resetButton) resetButton.classList.toggle("hidden", signup);
  if (resetFeedback) resetFeedback.classList.add("hidden");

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
      showToast("Account Created!", "Welcome to SwiftFind HQ. Complete your shop profile below to go live.");
    } else {
      await signInWithEmailAndPassword(auth, email, pass);
      showToast("Welcome Back!", "You are logged into your business dashboard.");
    }
    window.showView("dashboard");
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
  showToast("Logged Out", "You have been signed out safely.");
  window.showView("home");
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
    const upgradeButton = document.getElementById("upgrade-btn");
    if (upgradeButton) {
      upgradeButton.textContent = isFeaturedActive(listing)
        ? "★ Top Featured · renew after expiry"
        : listing.topFeaturedPaymentStatus === "paid"
          ? "Renew ★ Top Featured"
          : "Upgrade to ★ Top Featured";
    }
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
  setDashboardMetric("owner-profile-views-count", initialListing?.profile_views ?? initialListing?.profileViews);
  setDashboardMetric("owner-inquiries-count", initialListing?.buyer_inquiries ?? initialListing?.buyerInquiries ?? initialListing?.inquiriesCount);
  setDashboardMetric("owner-whatsapp-clicks-count", initialListing?.whatsapp_clicks ?? initialListing?.whatsappClicks);
  setDashboardMetric("owner-call-clicks-count", initialListing?.call_clicks ?? initialListing?.callClicks);
  if (initialListing) renderOwnerVerificationLevel(initialListing);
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
  loadKycState().then(() => refreshSellerPayouts());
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
    `Completed escrow: ${ledger.completedEscrow} deal${ledger.completedEscrow === 1 ? "" : "s"}`,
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
  context.fillText("Scan to verify before you pay", 540, qrBoxY + 620, 860);
  context.fillStyle = "#cbd5e1";
  context.font = "500 22px Arial";
  context.fillText(profileUrl, 540, qrBoxY + 658, 930);
  context.fillStyle = "#fbbf24";
  context.font = "800 24px Arial";
  context.fillText("Funds are held in Escrow until delivery is confirmed", 540, qrBoxY + 700, 900);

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
    photo: uploadedPhotoBase64
  };
}

function validateBusinessFormValues(values) {
  if (!values.name) throw new Error("Add your business name before saving.");
  if (values.cac && !isValidCacNumber(values.cac)) {
    throw new Error("Enter a valid CAC RC, BN or IT registration number.");
  }
  if (isValidCacNumber(values.cac)) values.cac = normalizeCacNumber(values.cac);
  const normalizedWhatsapp = sanitizeNigerianPhone(values.whatsapp);
  if (normalizedWhatsapp) values.whatsapp = normalizedWhatsapp;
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

// Publishing is free and deliberately separate from billing: the badge checkout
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
  await setDoc(docRef, {
    ownerUid: currentUser.uid,
    ...values,
    slug: directorySlug(values.name),
    ownerEmail: currentUser.email || "",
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
  } catch (err) {
    showToast("Could Not Publish Business", err.message, "error");
  }
  btn.disabled = false;
  btn.textContent = "Save & Publish Business";
};

// --- Free ownership first, billing second ---------------------------------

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
  renderClaimBillingState(business);
  if (reveal) panel.classList.remove("hidden");
}

function renderClaimBillingState(business) {
  const button = document.getElementById("claim-activate-btn");
  if (!button) return;
  const heading = document.getElementById("claim-activate-heading");
  const note = document.getElementById("claim-activate-note");
  const step = document.getElementById("claim-activate-step");
  const admin = isAuthorizedAdmin(currentUser);
  const active = admin ? isTopVerifiedActive(business) : isFeaturedActive(business);
  const type = verificationTypeOf(business);
  const requirements = verificationRequirements(business, type);
  const missing = requirements.filter(requirement => !requirement.ok);

  if (step) {
    step.textContent = admin
      ? "Admin · verify free"
      : active ? "Step 3 · Featured placement active" : "Step 3 · Optional featured placement";
  }
  button.disabled = active && !admin;
  button.classList.toggle("opacity-60", active && !admin);
  button.classList.toggle("cursor-not-allowed", active && !admin);
  if (admin) {
    if (heading) heading.textContent = "Admin verification · ₦0";
    button.textContent = active
      ? "Extend verified badge free (Admin · ₦0)"
      : "Verify this business free (Admin · ₦0)";
    if (note) note.textContent = "Admin access bypasses Paystack entirely. The badge is granted for 30 days at ₦0.";
  } else if (active) {
    if (heading) heading.textContent = "Your featured placement is live";
    button.textContent = "★ Top Featured Placement active";
    if (note) note.textContent = "Paid and live for 30 days. Verification remains an admin review and is never bought with this payment.";
  } else {
    if (heading) heading.textContent = "Get seen above standard listings";
    button.textContent = "Get ★ Top Featured Placement (₦5,000)";
    if (note) note.textContent = "₦5,000 for 30 days · Paystack card checkout · placement activates after payment. Verified status stays admin-approved.";
  }

  const list = document.getElementById("claim-verify-requirements");
  if (list) {
    list.innerHTML = requirements.map(requirement =>
      `<li class="${requirement.ok ? "text-emerald-700" : "text-amber-800"}">${requirement.ok ? "✅" : "○"} ${escapeHtml(requirement.label)}</li>`
    ).join("") +
      `<li class="mt-1 border-t border-slate-100 pt-1 text-slate-600">Path: ${escapeHtml(verificationTypeOptionLabel(type))}${missing.length ? ` · ${missing.length} item(s) to add` : " · all requirements met"}</li>`;
  }

  const verificationRow = document.getElementById("claim-preview-verification");
  if (verificationRow) {
    verificationRow.textContent = `${verificationTypeOptionLabel(type)}${active ? " · active" : missing.length ? " · pending details" : " · ready"}`;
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
          claimPlan: form.claimPlan,
          paymentReference: form.paymentReference,
          paymentProofUrl: form.paymentProofUrl,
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
      `${values.name} is live with a Pending Verification stamp. Activate the badge whenever you are ready — nothing is charged until you do.${claimNote}`,
      "success"
    );
    window.renderLiveDirectory();
  } catch (error) {
    setInlineFeedback("claim-verify-feedback", error.message || "Could not save your profile.");
  }
};

window.activateVerifiedBadgeFromPreview = async () => {
  if (!currentUser) {
    window.openAuth(true);
    return;
  }
  const feedback = document.getElementById("claim-billing-feedback");
  const say = (message, tone = "warn") => {
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = tone === "success"
      ? "mt-2 rounded-lg border border-emerald-300 bg-emerald-100 px-3 py-2 text-center text-[11px] font-semibold text-emerald-900"
      : "mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-center text-[11px] font-semibold text-amber-900";
    feedback.classList.remove("hidden");
  };
  if (!dashboardListingId) {
    say("Save your free profile first — it costs ₦0 and takes one click.");
    return;
  }
  const business = await loadOwnListing();
  if (!business) {
    say("Save your free profile first, then activate the badge.");
    return;
  }
  if (isAuthorizedAdmin(currentUser)) {
    say("Verifying this business for free as admin — Paystack is skipped…", "success");
    try {
      await adminGrantVerifiedBadge(await resolveOwnerBusinessRef());
      showToast("Verified Free (Admin · ₦0)", "The badge is active for 30 days with no Paystack charge.", "success");
      await loadUserDashboard();
      window.renderLiveDirectory();
      updateClaimTrustPreview({ reveal: true });
    } catch (error) {
      say(error.message || "Could not activate the badge.");
    }
    return;
  }
  await window.openVerifyModal();
  say("Opening secure Paystack checkout…", "success");
  await window.startTopVerifiedCheckout();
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
    if (digits.startsWith("2340")) {
      digits = `234${digits.slice(4)}`;
    } else if (/^0(70|80|81|90|91)\d{8}$/.test(digits)) {
      digits = `234${digits.slice(1)}`;
    }
    if (/^[1-9]\d{7,14}$/.test(digits)) return digits;
  }
  return "";
}

function formatWhatsApp(num) {
  return sanitizeInternationalPhone(num);
}

function listingPhone(business) {
  return sanitizeInternationalPhone(business?.whatsapp || business?.phone || "");
}

function listingWhatsAppUrl(business) {
  const phone = listingPhone(business);
  if (!phone) return "";
  const message = `Hi ${business.name}, I found your shop on Swift Find and would like to make an inquiry.`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function listingTelUrl(business) {
  const phone = listingPhone(business);
  return phone ? `tel:+${phone}` : "";
}

function listingMapsUrl(business) {
  const query = [
    business?.name || "",
    business?.address || "",
    businessCityLabel(business || {}),
    businessStateLabel(business || {}),
    businessCountryLabel(business || {})
  ].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function openExternalUrl(url) {
  if (!url) return;
  window.open(url, "_blank", "noopener");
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

function isFeaturedActive(business, now = Date.now()) {
  if (business?.is_featured !== true && business?.isFeatured !== true && business?.featured !== true) return false;
  const expiry = firstLedgerMillis(business, ["featured_expires_at", "featuredUntil", "featuredExpiresAt"]);
  return !Number.isFinite(expiry) || expiry > now;
}

function badgeExpiryLabel(business) {
  const expiry = firstLedgerMillis(business, ["verifiedUntil", "verifiedExpiresAt", "badgeExpiresAt", "badge_expires_at"]);
  if (!Number.isFinite(expiry)) return "the end of the paid period";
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

function topVerifiedSlotSummary(businesses, { city = "", state = "", category = "" } = {}) {
  const cityNeedle = String(city || "").toLowerCase();
  const stateNeedle = String(state || "").toLowerCase();
  const claimed = businesses.filter((business) => {
    if (!isFeaturedActive(business)) return false;
    if (category && business.category !== category) return false;
    if (cityNeedle && businessCityLabel(business).toLowerCase() !== cityNeedle) return false;
    if (stateNeedle && businessStateLabel(business).toLowerCase() !== stateNeedle) return false;
    return true;
  }).length;
  const total = TOP_VERIFIED_SLOTS_PER_MARKET;
  return { claimed: Math.min(claimed, total), remaining: Math.max(total - claimed, 0), total };
}

function updateScarcityBanner(businesses) {
  const banner = document.getElementById("scarcity-banner");
  if (!banner) return;
  const route = currentDirectoryRoute;
  const city = route.city || "";
  const state = route.state || "";
  const category = route.category || "";
  const onProfile = Boolean(route.businessSlug || route.reviewSlug || route.businessId);
  const locationLabel = city || state || "";
  if (onProfile || !locationLabel) {
    banner.classList.add("hidden");
    return;
  }
  const summary = topVerifiedSlotSummary(businesses, { city, state, category });
  const scope = category ? `${category} in ${locationLabel}` : locationLabel;
  const headline = document.getElementById("scarcity-banner-headline");
  const copy = document.getElementById("scarcity-banner-copy");
  const dots = document.getElementById("scarcity-banner-dots");
  if (headline) {
    headline.textContent = `${summary.claimed} of ${summary.total} Top Featured Spots Claimed — ${summary.remaining} Spot${summary.remaining === 1 ? "" : "s"} Left`;
  }
  if (copy) {
    copy.textContent = summary.remaining > 0
      ? `Only ${summary.total} ★ Top Featured slots exist for ${scope}. Claimed shops get first place and every buyer request routed to them.`
      : `All ${summary.total} ★ Top Featured slots for ${scope} are taken. The next opening is announced to the waiting list first.`;
  }
  if (dots) {
    dots.innerHTML = Array.from({ length: summary.total }, (_, index) => {
      const filled = index < summary.claimed;
      return `<span class="inline-flex h-2.5 w-8 rounded-full ${filled ? "bg-amber-400" : "bg-white/25"}"></span>`;
    }).join("");
  }
  banner.classList.remove("hidden");
  banner.dataset.scope = scope;
}

function ownerBadgeStatusLabel(business) {
  if (isVerifiedBusiness(business)) return "Verified · Admin Approved";
  if (isFeaturedActive(business)) return "★ Top Featured Placement";
  if (business?.topFeaturedPaymentStatus === "paid" || business?.topVerifiedPaymentStatus === "paid") {
    return "Featured placement lapsed · renew to relist at the top";
  }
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
    paystackSubscriptionStatus: "expired",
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

window.renderAdminPaymentSettings = async function () {
  if (!isAuthorizedAdmin(currentUser)) return;
  const feedback = document.getElementById("admin-payment-settings-feedback");
  try {
    const snapshot = await getDoc(doc(db, "admin_settings", CLAIM_PAYMENT_SETTINGS_DOC));
    const settings = normalizeClaimPaymentSettings(snapshot.exists() ? snapshot.data() : {});
    claimPaymentSettings = settings;
    const setValue = (id, value) => {
      const input = document.getElementById(id);
      if (input) input.value = value;
    };
    setValue("admin-paystack-link", settings.paystackPaymentLink);
    setValue("admin-flutterwave-link", settings.flutterwavePaymentLink);
    setValue("admin-bank-name", settings.bankName);
    setValue("admin-bank-account-name", settings.bankAccountName);
    setValue("admin-bank-account-number", settings.bankAccountNumber);
    setValue("admin-payment-note", settings.paymentNote);
    setValue("admin-verified-price", settings.verifiedBadgePriceNgn);
    setValue("admin-featured-price", settings.featuredBadgePriceNgn);
    if (feedback) feedback.classList.add("hidden");
  } catch (error) {
    if (feedback) {
      feedback.textContent = `Could not load payment settings: ${error.message}`;
      feedback.className = "mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
  }
};

window.saveAdminPaymentSettings = async () => {
  if (!isAuthorizedAdmin(currentUser)) return;
  const feedback = document.getElementById("admin-payment-settings-feedback");
  const read = (id) => String(document.getElementById(id)?.value || "").trim();
  const paystackPaymentLink = read("admin-paystack-link");
  const flutterwavePaymentLink = read("admin-flutterwave-link");
  if (paystackPaymentLink && !isValidHttpsUrl(paystackPaymentLink)) {
    if (feedback) {
      feedback.textContent = "Paystack payment link must start with https://.";
      feedback.className = "mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
    return;
  }
  if (flutterwavePaymentLink && !isValidHttpsUrl(flutterwavePaymentLink)) {
    if (feedback) {
      feedback.textContent = "Flutterwave payment link must start with https://.";
      feedback.className = "mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
    return;
  }
  try {
    const payload = normalizeClaimPaymentSettings({
      paystackPaymentLink,
      flutterwavePaymentLink,
      bankName: read("admin-bank-name"),
      bankAccountName: read("admin-bank-account-name"),
      bankAccountNumber: read("admin-bank-account-number"),
      paymentNote: read("admin-payment-note"),
      verifiedBadgePriceNgn: Number(read("admin-verified-price")) || DEFAULT_CLAIM_PAYMENT_SETTINGS.verifiedBadgePriceNgn,
      featuredBadgePriceNgn: Number(read("admin-featured-price")) || DEFAULT_CLAIM_PAYMENT_SETTINGS.featuredBadgePriceNgn
    });
    await setDoc(doc(db, "admin_settings", CLAIM_PAYMENT_SETTINGS_DOC), {
      ...payload,
      updatedAt: serverTimestamp(),
      updatedBy: currentUser.email || currentUser.uid
    }, { merge: true });
    claimPaymentSettings = payload;
    window.renderClaimPaymentInstructions?.();
    if (feedback) {
      feedback.textContent = "Payment settings saved. Vendors now see these instructions on the claim form.";
      feedback.className = "mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800";
      feedback.classList.remove("hidden");
    }
  } catch (error) {
    if (feedback) {
      feedback.textContent = `Could not save payment settings: ${error.message}`;
      feedback.className = "mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700";
      feedback.classList.remove("hidden");
    }
  }
};

function renderAdminRevenueOverview() {
  const setText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  };
  const totalListings = adminBusinesses.length;
  const claimedShops = adminBusinesses.filter(business => Boolean(
    business.ownerUid || business.contactVerified === true || business.claimed === true || business.claimStatus === "claimed"
  )).length;
  const activeVerified = adminBusinesses.filter(business => isVerifiedBusiness(business)).length;
  const activeFeatured = adminBusinesses.filter(business => isFeaturedActive(business)).length;
  const pendingOutreach = adminBusinesses.filter(business => !business.contactedAt).length;
  const buyerRequests = Math.max(
    Number(adminPlatformOverview.total_buyer_requests || 0),
    adminBuyerRequestStats.total
  );
  const buyerLeads = Math.max(
    Number(adminPlatformOverview.total_buyer_leads_routed || 0),
    adminBuyerRequestStats.leads
  );
  setText("admin-stat-total-listings", totalListings.toLocaleString("en-NG"));
  setText("admin-stat-claimed-shops", claimedShops.toLocaleString("en-NG"));
  setText("admin-stat-active-verified", activeVerified.toLocaleString("en-NG"));
  setText("admin-stat-mrr", `₦${(activeFeatured * TOP_VERIFIED_MONTHLY_NGN).toLocaleString("en-NG")}/mo`);
  setText("admin-stat-pending-outreach", pendingOutreach.toLocaleString("en-NG"));
  setText("admin-stat-buyer-leads", buyerLeads.toLocaleString("en-NG"));
  setText("admin-stat-buyer-requests", buyerRequests.toLocaleString("en-NG"));
}

function renderAdminControlCenter() {
  renderAdminRevenueOverview();
  renderAdminListingReports();
  renderAdminNotificationQueue();
  const requestsContainer = document.getElementById("admin-service-requests");
  if (requestsContainer) {
    requestsContainer.innerHTML = adminServiceRequests.length
      ? adminServiceRequests.map(request => {
          const phone = formatWhatsApp(request.phone);
          const status = request.status === "completed" ? "completed" : "pending";
          const createdAt = timestampMillis(request.createdAt);
          const createdLabel = Number.isFinite(createdAt) ? new Date(createdAt).toLocaleString() : "Date unavailable";
          const message = `Hello ${request.businessName || "there"}, following up on your ${request.service || "SwiftFind HQ"} request.`;
          const paidLabel = request.paymentStatus === "paid"
            ? `Paid ₦${(Number(request.amount || 0) / 100).toLocaleString()} · ${request.intakeStatus === "submitted" ? "intake complete" : "intake pending"}`
            : "Unpaid legacy request";
          const intakeDetails = [
            request.streetAddress,
            request.landmark ? `Near ${request.landmark}` : "",
            request.preferredInspectionWindow ? `Preferred: ${request.preferredInspectionWindow}` : "",
            request.businessAssets ? `Assets: ${request.businessAssets}` : "",
            request.shopVideoUrl ? `Shop video: ${request.shopVideoUrl}` : ""
          ].filter(Boolean).join(" · ");
          const whatsapp = phone
            ? `<a href="https://wa.me/${phone}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener" class="rounded-lg bg-emerald-600 px-3 py-2 text-center text-xs font-bold text-white">Chat on WhatsApp</a>`
            : `<span class="text-xs text-slate-400">No valid WhatsApp number</span>`;
          return `
            <article class="rounded-xl border border-slate-200 p-3">
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-xs font-bold text-slate-900">${escapeHtml(request.businessName)} · ${escapeHtml(request.city)}</p>
                  <p class="mt-1 text-xs text-slate-600">${escapeHtml(request.service)}</p>
                  <p class="mt-1 text-[11px] text-slate-500">${escapeHtml(request.phone)} · ${escapeHtml(request.email || "Email unavailable")} · ${escapeHtml(createdLabel)}</p>
                  <p class="mt-1 text-[11px] font-semibold ${request.paymentStatus === "paid" ? "text-emerald-700" : "text-amber-700"}">${escapeHtml(paidLabel)}</p>
                  ${intakeDetails ? `<p class="mt-1 break-words text-[11px] text-slate-600">${escapeHtml(intakeDetails)}</p>` : ""}
                  <span class="mt-2 inline-block rounded-full px-2 py-1 text-[10px] font-bold ${status === "completed" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}">${status === "completed" ? "Completed" : "Pending"}</span>
                </div>
                <div class="flex shrink-0 flex-wrap gap-2">
                  ${whatsapp}
                  <button type="button" data-admin-request-id="${escapeHtml(request.id)}" data-admin-next-status="${status === "completed" ? "pending" : "completed"}" class="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">${status === "completed" ? "Reopen Request" : "Mark Completed"}</button>
                </div>
              </div>
            </article>
          `;
        }).join("")
      : `<p class="py-2 text-xs text-slate-500">No service requests yet.</p>`;
  }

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
        const featured = isFeaturedActive(business);
        const expiry = timestampMillis(business.verifiedUntil ?? business.verifiedExpiresAt ?? business.badgeExpiresAt ?? business.badge_expires_at);
        const featuredExpiry = firstLedgerMillis(business, ["featured_expires_at", "featuredUntil", "featuredExpiresAt"]);
        const remainingLabel = (millis) => {
          if (!Number.isFinite(millis)) return "No active expiry";
          const remaining = Math.max(0, millis - Date.now());
          const days = Math.floor(remaining / 86400000);
          const hours = Math.floor((remaining % 86400000) / 3600000);
          return `${days}d ${hours}h remaining`;
        };
        const expiryLabel = remainingLabel(expiry);
        const featuredLabel = remainingLabel(featuredExpiry);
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
                <p class="mt-1 text-[11px] font-semibold ${featured ? "text-indigo-700" : "text-slate-500"}">${featured ? "★ Top Featured" : "Not featured"} · ${escapeHtml(featuredLabel)} · ${Number(business.referralCount || 0)} referrals</p>
              </div>
              <div class="flex shrink-0 flex-wrap gap-2">
                <button type="button" data-admin-badge-action="${active ? "revoke" : "activate"}" data-admin-business-id="${escapeHtml(business.id)}" class="rounded-lg ${active ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"} px-3 py-2 text-xs font-bold text-white">${active ? "Remove Verification" : "Verify (Admin)"}</button>
                <button type="button" data-admin-feature-action="${featured ? "unfeature" : "feature"}" data-admin-business-id="${escapeHtml(business.id)}" class="rounded-lg ${featured ? "border border-indigo-300 bg-white text-indigo-800" : "bg-indigo-600 text-white"} px-3 py-2 text-xs font-bold">${featured ? "Remove Featured" : "Make Featured"}</button>
              </div>
            </div>
          </article>
        `;
      }).join("")
    : `<p class="py-2 text-xs text-slate-500">${search ? "No businesses match this search." : "No registered businesses found."}</p>`;
}

function startAdminControlCenter() {
  if (!isAuthorizedAdmin(currentUser)) return;
  const panel = document.getElementById("admin-control-center");
  panel?.classList.remove("hidden");
  if (panel && !adminControlCenterListenersAttached) {
    panel.addEventListener("input", event => {
      if (event.target.id === "admin-business-search") renderAdminControlCenter();
    });
    panel.addEventListener("click", async event => {
      const requestButton = event.target.closest("[data-admin-request-id]");
      if (requestButton) {
        const nextStatus = requestButton.dataset.adminNextStatus;
        if (!["pending", "completed"].includes(nextStatus)) return;
        requestButton.disabled = true;
        try {
          await updateDoc(doc(db, "service_requests", requestButton.dataset.adminRequestId), { status: nextStatus });
          if (nextStatus === "completed") {
            const request = adminServiceRequests.find(item => item.id === requestButton.dataset.adminRequestId);
            if (request?.service === "Physical Shop Verification") {
              await markBusinessPhysicalVerified(request);
            }
          }
        } catch (err) {
          showToast("Could Not Update Service Request", err.message, "error");
          requestButton.disabled = false;
        }
        return;
      }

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

      const featureButton = event.target.closest("[data-admin-feature-action]");
      if (featureButton) {
        featureButton.disabled = true;
        try {
          await adminSetFeaturedPlacement(featureButton.dataset.adminBusinessId, featureButton.dataset.adminFeatureAction === "feature");
          await reloadDirectoryListing(doc(db, "businesses", featureButton.dataset.adminBusinessId));
        } catch (err) {
          showToast("Could Not Update Featured Placement", err.message, "error");
          featureButton.disabled = false;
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
          // Admins verify shops for ₦0; no Paystack checkout and no subscription.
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
            topVerifiedPaymentStatus: "revoked",
            trust_status: "unverified",
            updatedAt: serverTimestamp()
          });
          await reloadDirectoryListing(doc(db, "businesses", businessId));
        }
        showToast(action === "activate" ? "Verified Free (Admin · ₦0)" : "Badge Revoked", action === "activate"
          ? "The badge is active for 30 days with no Paystack charge."
          : "The business badge has been revoked.");
      } catch (err) {
        showToast("Could Not Update Business Badge", err.message, "error");
        badgeButton.disabled = false;
      }
    });
    adminControlCenterListenersAttached = true;
  }

  if (!adminServiceRequestsUnsubscribe) {
    adminServiceRequestsUnsubscribe = onSnapshot(
      query(collection(db, "service_requests"), orderBy("createdAt", "desc")),
      snapshot => {
        adminServiceRequests = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        renderAdminControlCenter();
      },
      err => showAdminListenerError("Could Not Load Service Requests", err)
    );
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
        renderAdminRevenueOverview();
      },
      err => showAdminListenerError("Could Not Load Buyer Requests", err)
    );
  }
  if (!adminPlatformOverviewUnsubscribe) {
    adminPlatformOverviewUnsubscribe = onSnapshot(
      doc(db, "platform_metrics", "overview"),
      snapshot => {
        adminPlatformOverview = snapshot.exists() ? snapshot.data() : {};
        renderAdminRevenueOverview();
      },
      err => showAdminListenerError("Could Not Load Revenue Metrics", err)
    );
  }
  if (!adminExpiryCountdownTimer) {
    adminExpiryCountdownTimer = setInterval(renderAdminControlCenter, 60 * 1000);
  }
  if (!adminOutreachLoaded && !adminOutreachLoading) window.refreshAdminOutreachQueue();
  window.renderAdminEscrowPayouts();
  window.renderAdminClaimRequests();
  window.renderAdminPaymentSettings();
}

function stopAdminControlCenter() {
  adminServiceRequestsUnsubscribe?.();
  adminBusinessesUnsubscribe?.();
  adminListingReportsUnsubscribe?.();
  adminVendorNotificationsUnsubscribe?.();
  adminPlatformOverviewUnsubscribe?.();
  adminBuyerRequestsUnsubscribe?.();
  adminServiceRequestsUnsubscribe = null;
  adminBusinessesUnsubscribe = null;
  adminListingReportsUnsubscribe = null;
  adminVendorNotificationsUnsubscribe = null;
  adminPlatformOverviewUnsubscribe = null;
  adminBuyerRequestsUnsubscribe = null;
  adminBuyerRequestStats = { total: 0, leads: 0 };
  adminServiceRequests = [];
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
  const allBusinesses = [
    ...firebaseBusinesses,
    ...(sharedBusiness && !firebaseBusinesses.some(b => b.id === sharedBusiness.id) ? [sharedBusiness] : [])
  ]
    .map(b => ({
      ...b,
      hub: b.hub || b.city || "",
      description: b.description || b.desc || "",
      photo: b.photo || b.photoUrl || b.image || "",
      whatsapp: b.whatsapp || b.phone || "",
      verified: isVerifiedBusiness(b)
    }));
  const directoryBusinesses = allBusinesses.filter(b => Boolean(b.id) && Boolean(listingPhone(b)));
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
      if (business && listingPhone(business)) {
        sharedBusiness = business;
        currentDirectoryRoute.businessId = business.id;
        window.renderLiveDirectory();
      } else if (currentDirectoryRoute.reviewSlug === routeSlug) {
        const title = document.getElementById("review-business-title");
        const summary = document.getElementById("review-business-summary");
        if (title) title.textContent = "Business listing not found";
        if (summary) summary.textContent = "This review link is no longer available.";
      }
    }).catch(error => {
      console.warn("Could not load the business profile for this route:", error);
    });
  }
  const routeState = currentDirectoryRoute.state || "";
  const routeCountry = currentDirectoryRoute.country || "";
  const filtered = directoryBusinesses
    .filter(b =>
      currentDirectoryRoute.businessSlug || currentDirectoryRoute.reviewSlug || currentDirectoryRoute.businessId
        ? b === profileBusiness
        : (!q || `${b.name} ${b.category} ${b.description} ${b.address} ${(productSearchIndex.get(b.id) || []).join(" ")}`.toLowerCase().includes(q)) &&
          (!routeCountry || businessCountryLabel(b).toLowerCase() === routeCountry.toLowerCase()) &&
          (!hub || businessCityLabel(b) === hub || directorySlug(businessCityLabel(b)) === directorySlug(hub)) &&
          (!routeState || businessStateLabel(b) === routeState) &&
          (!cat || b.category === cat)
    )
    .sort((a, b) => Number(isFeaturedActive(b)) - Number(isFeaturedActive(a)) ||
      Number(isVerifiedBusiness(b)) - Number(isVerifiedBusiness(a)));
  updateDirectoryMetadata(filtered);
  updateScarcityBanner(directoryBusinesses);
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
  const onServicesRoute = window.location.pathname === "/services";
  document.getElementById("view-home")?.classList.toggle("hidden", Boolean(currentDirectoryRoute.reviewSlug) || onServicesRoute);
  document.getElementById("view-services")?.classList.toggle("hidden", !onServicesRoute);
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
      const escrowButton = event.target.closest("[data-escrow-business-id]");
      if (escrowButton) {
        event.preventDefault();
        window.openEscrowModal(escrowButton.dataset.escrowBusinessId);
        return;
      }
      const reportButton = event.target.closest("[data-report-business-id]");
      if (reportButton) {
        event.preventDefault();
        window.reportBusinessListing(reportButton.dataset.reportBusinessId, reportButton.dataset.reportDefaultReason || "");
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
  if (isProfileRoute && profileBusiness) loadProfileProducts(profileBusiness);
  const loadMoreButton = document.getElementById("load-more-btn");
  if (loadMoreButton) loadMoreButton.classList.toggle("hidden", !hasMoreBusinesses);

  if (!filtered.length) {
    grid.innerHTML = '<div class="col-span-full text-center py-12 text-slate-500 text-sm">No phone-verified businesses match your filter yet.</div>';
    return;
  }

  grid.innerHTML = filtered.map(b => {
    const profileHref = businessProfilePath(b);
    const reviewHref = `/review/${businessSlugFor(b)}`;
    const rating = Number(b.ratingAverage) > 0
      ? `<span class="text-amber-600">★ ${Number(b.ratingAverage).toFixed(1)}</span> <span class="text-slate-500">(${Number(b.reviewCount || 0)} reviews)</span>`
      : `<span class="text-slate-500">No reviews yet</span>`;
    const isProfileRoute = Boolean(currentDirectoryRoute.businessSlug) && b === profileBusiness;
    const trustState = businessTrustState(b);
    const escrowDisabled = trustState === TRUST_STATES.SUSPENDED;
    const cardFeatured = isFeaturedActive(b);
    // One verified flag for the whole card: the stored `verified` field can lag
    // behind an admin grant, while the ledger state is what buyers trust.
    const cardVerified = isVerifiedBusiness(b) || trustState === TRUST_STATES.ACTIVE_VERIFIED;
    return `
    <div id="${b.id ? `listing-${String(b.id).replace(/[^a-zA-Z0-9_-]/g, "-")}` : ""}" class="bg-white rounded-2xl border ${cardVerified ? 'border-amber-400 ring-1 ring-amber-200' : cardFeatured ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-200'} ${b.id === highlightedShopId ? 'ring-4 ring-blue-500 scroll-mt-24' : ''} shadow-sm overflow-hidden flex flex-col justify-between">
      ${b.photo ? `<img src="${escapeHtml(b.photo)}" alt="${escapeHtml(b.name)}" loading="lazy" decoding="async" class="w-full h-44 object-cover border-b border-slate-100" />` : ''}
      <div class="p-4">
        <div class="flex flex-wrap justify-between items-start gap-2 mb-2">
          <span class="text-[11px] font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded">${escapeHtml(b.category)}</span>
          <span class="flex items-center gap-1 shrink-0">
            ${!isBusinessClaimed(b) ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200" title="The owner has not claimed this listing yet">Unclaimed Listing</span>` : ''}
            ${isFeaturedActive(b) ? `<span class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-500 text-white">★ Top Featured</span>` : ''}
            ${cardVerified ? `<span class="gold-badge text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">★ Top Verified · ${escapeHtml(verificationTypeBadgeLabel(b))}</span>` : ''}
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200" title="Buyers can pay through SwiftFind Escrow">🛡️ Escrow</span>
          </span>
        </div>
        <h3 class="font-extrabold text-base text-slate-900"><a href="${profileHref}" class="hover:underline">${escapeHtml(b.name)}</a></h3>
        ${!cardVerified && b.id && (!b.ownerUid || b.ownerUid !== currentUser?.uid)
          ? `<button type="button" data-claim-business="true" data-business-id="${escapeHtml(b.id)}" data-business-name="${escapeHtml(b.name)}" data-business-hub="${escapeHtml(businessCityLabel(b))}" data-business-category="${escapeHtml(b.category)}" class="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-100">${!isBusinessClaimed(b) ? "Claim &amp; Verify" : "Own this shop? Claim &amp; Verify"}</button>`
          : ""}
        <p class="mt-1 text-xs">${rating}</p>
        ${renderTrustLedger(b, { compact: true })}
        <p class="text-xs text-slate-600 mt-1.5 line-clamp-2">${escapeHtml(b.description)}</p>
        ${/^https:\/\//i.test(String(b.shopVideoUrl || "")) ? `<a href="${escapeHtml(b.shopVideoUrl)}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-block text-xs font-semibold text-blue-700 hover:underline">View live shop photo/video</a>` : ""}
        ${renderPublicLinks(b)}
        <div class="mt-3 space-y-1 text-xs text-slate-500 border-t border-slate-100 pt-2.5">
          <div><strong>${escapeHtml(b.hub)}:</strong> <a href="${escapeHtml(listingMapsUrl(b))}" target="_blank" rel="noopener noreferrer" class="text-blue-700 underline decoration-dotted hover:text-blue-900">${escapeHtml(b.address)}</a></div>
          <div>${escapeHtml(b.hours)}</div>
        </div>
      </div>
      ${isProfileRoute ? `${renderTrustLedger(b)}${renderVerificationBreakdown(b)}<div id="profile-products" class="px-4 pb-3"><p class="text-[11px] text-slate-500">Loading products…</p></div>` : ""}
      ${isProfileRoute && cardVerified && b.id && (!b.ownerUid || b.ownerUid !== currentUser?.uid)
        ? `<div class="px-4 pb-2"><button type="button" data-claim-business="true" data-business-id="${escapeHtml(b.id)}" data-business-name="${escapeHtml(b.name)}" data-business-hub="${escapeHtml(businessCityLabel(b))}" data-business-category="${escapeHtml(b.category)}" class="w-full rounded-xl border-2 border-blue-300 bg-blue-50 py-2.5 text-xs font-extrabold text-blue-900 hover:bg-blue-100">Claim &amp; Verify This Business · Free</button></div>`
        : ""}
      <div class="px-4 pb-2">
        ${escrowDisabled
          ? `<button type="button" disabled class="w-full rounded-xl bg-slate-200 py-2.5 text-[11px] font-extrabold text-slate-500">Escrow disabled · vendor suspended or flagged</button>`
          : `<button type="button" data-escrow-business-id="${escapeHtml(b.id || "")}" class="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700">🛡️ Pay Safely via SwiftFind Escrow</button>`}
        ${isProfileRoute ? `<ol class="mt-2 grid grid-cols-3 gap-1 text-center text-[9px] font-bold text-emerald-900"><li class="rounded-lg border border-emerald-200 bg-emerald-50 px-1 py-1">1. Buyer locks funds</li><li class="rounded-lg border border-emerald-200 bg-emerald-50 px-1 py-1">2. Vendor delivers</li><li class="rounded-lg border border-emerald-200 bg-emerald-50 px-1 py-1">3. Funds released</li></ol>` : ""}
      </div>
      <div class="px-4 pb-4 grid grid-cols-3 gap-2">
            <button type="button" data-listing-channel="whatsapp" data-business-id="${escapeHtml(b.id || "")}" data-engagement-type="whatsapp_click" class="bg-emerald-600 hover:bg-emerald-700 text-white text-center text-xs font-bold py-2.5 rounded-xl transition flex items-center justify-center gap-1"><i class="fa-brands fa-whatsapp"></i> WhatsApp</button>
            <button type="button" data-listing-channel="call" data-business-id="${escapeHtml(b.id || "")}" data-engagement-type="call_click" class="bg-slate-100 hover:bg-slate-200 text-slate-800 text-center text-xs font-bold py-2.5 rounded-xl transition flex items-center justify-center gap-1"><i class="fa-solid fa-phone"></i> Call Direct</button>
            <button type="button" data-support-business-id="${escapeHtml(b.id || "")}" data-support-business-name="${escapeHtml(b.name)}" data-support-business-address="${escapeHtml(b.address || "")}" class="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold py-2.5 rounded-xl text-center transition"><i class="fa-solid fa-headset"></i> Support</button>
      </div>
      <div class="px-4 pb-4 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <a href="${reviewHref}" class="font-semibold text-blue-700 hover:underline">Read / write a review</a>
        ${b.id ? `<button type="button" data-report-business-id="${escapeHtml(b.id)}" ${isProfileRoute ? 'data-report-default-reason="Suspicious listing"' : ""} class="${isProfileRoute ? "rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-700 hover:bg-red-100" : "font-semibold text-slate-500 hover:text-red-700"}">${isProfileRoute ? "&#128681; Report suspicious listing" : "Report listing"}</button>` : ""}
      </div>
    </div>
  `;
  }).join("");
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

function createPaystackReference(prefix) {
  const randomPart = (typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`).replace(/[^a-zA-Z0-9]/g, "").slice(0, 24);
  return `${prefix}-${Date.now()}-${randomPart}`.slice(0, 100);
}

function openPaystackCheckout({ email, amountKobo, reference, planCode = "", metadata = {}, onSuccess, onCancel }) {
  // A test/misconfigured key would only fail inside Paystack's iframe, after the
  // buyer has already committed to paying, so refuse it before setup runs.
  if (!PAYSTACK_LIVE_KEY_PATTERN.test(PAYSTACK_PUBLIC_KEY)) {
    throw new Error("Card payments are not configured for live NGN checkout. Contact support before paying.");
  }
  if (!window.PaystackPop || typeof window.PaystackPop.setup !== "function") {
    throw new Error("Paystack checkout could not load. Refresh and try again.");
  }
  const handler = window.PaystackPop.setup({
    key: PAYSTACK_PUBLIC_KEY,
    email,
    amount: amountKobo,
    currency: "NGN",
    ref: reference,
    ...(planCode ? { plan: planCode } : {}),
    metadata,
    callback: (response) => {
      Promise.resolve(onSuccess(response)).catch((error) => {
        console.error("[SwiftFind] Paystack callback handling failed", error);
      });
    },
    onClose: () => {
      if (typeof onCancel === "function") onCancel();
    }
  });
  if (!handler || typeof handler.openIframe !== "function") {
    throw new Error("Paystack checkout could not open. Refresh and try again.");
  }
  handler.openIframe();
}

function serviceAmountKobo(service) {
  const amountNaira = Number(SERVICE_CHECKOUT_OPTIONS[service]?.amountNaira);
  return Number.isSafeInteger(amountNaira) && amountNaira > 0 ? amountNaira * 100 : 0;
}

function readPendingServiceOrderDraft() {
  try {
    const raw = localStorage.getItem(PENDING_SERVICE_ORDER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn("Could not read pending service order draft:", error);
    return null;
  }
}

function rememberPendingServiceOrderDraft(draft) {
  pendingServiceOrderDraft = draft;
  try {
    localStorage.setItem(PENDING_SERVICE_ORDER_KEY, JSON.stringify(draft));
  } catch (error) {
    console.warn("Could not persist pending service order draft:", error);
  }
}

function clearPendingServiceOrderDraft() {
  pendingServiceOrderDraft = null;
  try {
    localStorage.removeItem(PENDING_SERVICE_ORDER_KEY);
  } catch (error) {
    console.warn("Could not clear pending service order draft:", error);
  }
}

window.handleDashboardDeepLink = () => {
  const params = new URLSearchParams(window.location.search);
  const renewalRequested = ["1", "top_verified", "top-verified"].includes(params.get("renew") || "");
  const upgradeRequested = ["1", "top_verified", "top-verified"].includes(params.get("upgrade") || "");
  if (!currentUser) return;
  if (window.location.pathname === "/admin") {
    if (!isAuthorizedAdmin(currentUser)) {
      showToast("Admin Access Only", "Sign in with the SwiftFind owner account to open the Admin Control Center.", "error");
      return;
    }
    window.showView("dashboard");
    setTimeout(() => document.getElementById("admin-control-center")?.scrollIntoView({ behavior: "smooth" }), 400);
    return;
  }
  if (window.location.pathname !== "/dashboard" && !renewalRequested && !upgradeRequested) return;
  window.showView("dashboard");
  if (renewalRequested || upgradeRequested) {
    setTimeout(() => window.openVerifyModal(), 600);
  }
};

if (firebaseBusinesses && firebaseBusinesses.length) window.renderLiveDirectory();
// Self-serve badge renewal: the paid Paystack reference is written first, then
// firestore.rules checks that reference against paystack_subscriptions before
// the owner is allowed to flip the badge fields, so no admin step is needed.
async function activateSelfServeBadge(paidReference) {
  const businessRef = await resolveOwnerBusinessRef();
  const snapshot = await getDoc(businessRef);
  if (!snapshot.exists()) throw new Error("Your business profile could not be found for featured placement.");
  const business = snapshot.data();
  const now = Date.now();
  const subscriptionSnap = paidReference
    ? await getDoc(doc(db, "paystack_subscriptions", paidReference))
    : null;
  const paidUntil = subscriptionSnap?.exists?.()
    ? ledgerMillis(subscriptionSnap.data().featuredExpiresAt || subscriptionSnap.data().badgeExpiresAt)
    : NaN;
  const expiresAtMs = Math.min(
    Number.isFinite(paidUntil) ? paidUntil : now + TOP_VERIFIED_DAYS_MS,
    now + TOP_VERIFIED_DAYS_MS
  );
  if (expiresAtMs <= now) {
    throw new Error("This payment reference has already covered its featured period. Contact support if you were charged twice.");
  }
  const expiresAt = Timestamp.fromMillis(expiresAtMs);
  await updateDoc(businessRef, {
    is_featured: true,
    isFeatured: true,
    featured: true,
    featuredAt: Timestamp.fromMillis(now),
    featured_expires_at: expiresAt,
    featuredUntil: expiresAt,
    featuredExpiresAt: expiresAt,
    topFeaturedPaymentReference: paidReference,
    topFeaturedPaymentStatus: "paid",
    topFeaturedPaymentAt: serverTimestamp(),
    paystackSubscriptionStatus: "active",
    updatedAt: serverTimestamp()
  });
  await reloadDirectoryListing(businessRef);
}

// Admins verify a shop for ₦0 from the dashboard or the control center. This
// never opens Paystack and never writes paystack_subscriptions; firestore.rules
// lets the admin branch of the businesses update rule carry the badge fields.
async function adminSetFeaturedPlacement(businessId, featured) {
  if (!isAuthorizedAdmin(currentUser)) throw new Error("Admin access only.");
  if (!businessId) throw new Error("Choose a business first.");
  const now = Date.now();
  const expiresAt = Timestamp.fromMillis(featured ? now + TOP_VERIFIED_DAYS_MS : now);
  await updateDoc(doc(db, "businesses", businessId), {
    is_featured: featured,
    isFeatured: featured,
    featured,
    featured_expires_at: expiresAt,
    featuredUntil: expiresAt,
    featuredExpiresAt: expiresAt,
    topFeaturedPaymentStatus: featured ? "admin_grant" : "revoked",
    topFeaturedPaymentAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  showToast(featured ? "Featured Placement On" : "Featured Placement Off", featured
    ? "The shop now sorts above non-featured listings in its category and city."
    : "The shop is back in the standard listing order.");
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
    topVerifiedPaymentStatus: "admin_grant",
    topVerifiedPaymentAt: serverTimestamp(),
    topVerifiedGrantedBy: currentUser.email || currentUser.uid,
    trust_status: "verified",
    updatedAt: serverTimestamp()
  });
  await reloadDirectoryListing(businessRef);
  return { businessRef, business, type, expiresAt };
}

async function saveTopVerifiedSubscription(response, fallbackReference) {
  const paidReference = String(response?.reference || response?.trxref || fallbackReference || "").trim();
  if (!paidReference) throw new Error("Paystack did not return a payment reference.");
  const business = await loadOwnListing();
  const subscriptionRef = doc(db, "paystack_subscriptions", paidReference);
  const existing = await getDoc(subscriptionRef);
  if (existing.exists()) {
    if (existing.data().ownerUid !== currentUser.uid) {
      throw new Error("This Paystack reference belongs to a different account.");
    }
  } else {
    await setDoc(subscriptionRef, {
      ownerUid: currentUser.uid,
      businessId: dashboardListingId || currentUser.uid,
      businessName: business?.name || "",
      email: currentUser.email || "",
      planCode: PAYSTACK_TOP_VERIFIED_PLAN_CODE,
      amount: TOP_VERIFIED_AMOUNT_KOBO,
      currency: "NGN",
      paymentReference: paidReference,
      paymentType: "monthly",
      status: "active",
      verificationStatus: "paystack_inline_callback",
      activationStatus: "auto_activated",
      paymentChannel: String(response?.channel || ""),
      createdAt: serverTimestamp(),
      paidAt: serverTimestamp(),
      badgeExpiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
      featuredExpiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000)
    });
  }
  await activateSelfServeBadge(paidReference);
  return paidReference;
}

window.openVerifyModal = async () => {
  document.getElementById("verify-modal").classList.remove("hidden");
  const oneTimeOption = document.getElementById("badge-one-time-option");
  oneTimeOption?.classList.add("hidden");
  const paymentType = document.getElementById("badge-payment-type");
  if (paymentType) paymentType.value = "monthly";
  const feedback = document.getElementById("payment-feedback");
  if (!currentUser) return;
  feedback?.classList.add("hidden");
  const business = await loadOwnListing();
  if (!business) {
    if (feedback) {
      feedback.textContent = "Publish your business profile before starting payment.";
      feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-amber-50 border border-amber-200 text-amber-800";
      feedback.classList.remove("hidden");
    }
    return;
  }
  if (isFeaturedActive(business)) {
    if (feedback) {
      feedback.textContent = `Your ★ Top Featured Placement is live until ${new Date(firstLedgerMillis(business, ["featured_expires_at", "featuredUntil", "featuredExpiresAt"])).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}. Nothing else to pay — renew after it expires.`;
      feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-emerald-50 border border-emerald-200 text-emerald-800";
      feedback.classList.remove("hidden");
    }
    return;
  }
};
window.closeVerifyModal = () => document.getElementById("verify-modal").classList.add("hidden");

window.startTopVerifiedCheckout = async () => {
  const feedback = document.getElementById("payment-feedback");
  if (!currentUser) {
    window.closeVerifyModal();
    window.openAuth(false);
    return;
  }
  if (isAuthorizedAdmin(currentUser)) {
    // Free admin verification: Paystack is bypassed completely.
    try {
      await adminGrantVerifiedBadge(await resolveOwnerBusinessRef());
      showToast("Verified Free (Admin · ₦0)", "The badge is active for 30 days with no Paystack charge.", "success");
      window.closeVerifyModal();
      await loadUserDashboard();
      window.renderLiveDirectory();
      updateClaimTrustPreview({ reveal: true });
    } catch (error) {
      if (feedback) {
        feedback.textContent = error.message || "Could not activate the badge.";
        feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-red-50 border border-red-200 text-red-700";
        feedback.classList.remove("hidden");
      }
    }
    return;
  }
  if (!dashboardListingId) {
    if (feedback) {
      feedback.textContent = "Publish your business profile before starting payment.";
      feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-amber-50 border border-amber-200 text-amber-800";
      feedback.classList.remove("hidden");
    }
    return;
  }
  const email = currentUser.email || "";
  if (!email) {
    if (feedback) {
      feedback.textContent = "Add a valid account email before starting payment.";
      feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-amber-50 border border-amber-200 text-amber-800";
      feedback.classList.remove("hidden");
    }
    return;
  }
  const business = await loadOwnListing();
  if (business && isFeaturedActive(business)) {
    showToast(
      "Featured Placement Active",
      "Your Top Featured Placement is already live. You can renew it after it expires.",
      "warning"
    );
    return;
  }
  const button = document.getElementById("paystack-checkout-btn");
  if (button) {
    button.disabled = true;
    button.textContent = "Opening secure checkout…";
  }
  let paymentCompleted = false;
  try {
    const reference = createPaystackReference("SF-TV");
    openPaystackCheckout({
      email,
      amountKobo: TOP_VERIFIED_AMOUNT_KOBO,
      reference,
      metadata: {
        ownerUid: currentUser.uid,
        businessId: dashboardListingId || currentUser.uid,
        purpose: "top_verified_30_day_badge",
        planCode: PAYSTACK_TOP_VERIFIED_PLAN_CODE
      },
      onSuccess: async (response) => {
        paymentCompleted = true;
        try {
          const paidReference = await saveTopVerifiedSubscription(response, reference);
          showToast("Badge Activated", `Payment ${paidReference} is saved and your Gold ★ Top Verified badge is live for 30 days.`, "success");
          window.closeVerifyModal();
          await loadUserDashboard();
          window.renderLiveDirectory();
        } catch (error) {
          console.error("[SwiftFind] Could not save Top Verified subscription", error);
          if (feedback) {
            feedback.textContent = error.message || "Payment completed, but the subscription could not be saved. Contact support with your Paystack reference.";
            feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-red-50 border border-red-200 text-red-700";
            feedback.classList.remove("hidden");
          }
        }
      },
      onCancel: () => {
        if (paymentCompleted || !feedback) return;
        feedback.textContent = "Checkout cancelled. No payment was taken.";
        feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-amber-50 border border-amber-200 text-amber-800";
        feedback.classList.remove("hidden");
      }
    });
  } catch (error) {
    console.error("[SwiftFind] Top Verified checkout initialization failed", error);
    if (feedback) {
      feedback.textContent = error.message || "Could not start Paystack checkout.";
      feedback.className = "mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center bg-red-50 border border-red-200 text-red-700";
      feedback.classList.remove("hidden");
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Continue to secure Paystack checkout";
    }
  }
};

function servicePayLabel(service) {
  const amount = SERVICE_CHECKOUT_OPTIONS[service]?.amountNaira;
  return amount ? `Pay ₦${amount.toLocaleString("en-NG")} and continue` : "Pay and continue";
}

function setServiceFeedback(feedback, message, tone = "error") {
  if (!feedback) return;
  const tones = {
    success: "bg-emerald-50 border border-emerald-200 text-emerald-800",
    warning: "bg-amber-50 border border-amber-200 text-amber-800",
    error: "bg-red-50 border border-red-200 text-red-700"
  };
  feedback.textContent = message;
  feedback.className = `text-xs font-semibold rounded-lg px-3 py-2 text-center ${tones[tone] || tones.error}`;
  feedback.classList.remove("hidden");
}

function serviceCheckoutErrorMessage(error, fallback = "Payment checkout could not start. Please refresh and retry; if it continues, contact support.") {
  const code = String(error?.code || "").replace(/^functions\//, "");
  const raw = typeof error?.message === "string" ? error.message.trim() : "";
  const generic = !raw || /^(internal|internal error|unknown|error)$/i.test(raw);
  if (!generic && code !== "internal") return raw;
  return {
    "failed-precondition": "Payment is not configured correctly on our side. Please contact support so we can finish your order.",
    "unavailable": "The payment service is temporarily unavailable. Please try again in a moment.",
    "invalid-argument": "Please check your service details and try again.",
    "unauthenticated": "Please sign in again, then retry the service payment.",
    "permission-denied": "This payment does not belong to your account.",
    "not-found": "The payment service is not available. Please refresh and try again."
  }[code] || fallback;
}

function logServiceError(action, error, extra = {}) {
  console.error(`[SwiftFind] ${action}`, error, extra);
}

window.openServiceRequest = async (service) => {
  const modal = document.getElementById("service-request-modal");
  const selected = document.getElementById("service-request-selected");
  const feedback = document.getElementById("service-request-feedback");
  if (!modal || !selected) return;
  if (!pendingServicePaymentReference) {
    const draft = readPendingServiceOrderDraft();
    if (draft?.reference) {
      pendingServiceOrderDraft = draft;
      pendingServicePaymentReference = draft.reference;
      pendingServicePaymentService = draft.service || "";
    }
  }
  if (pendingServicePaymentReference && pendingServicePaymentService !== service) {
    showToast("Finish Saving Your Paid Order", "Retry saving your completed payment before starting another service order.", "error");
    return;
  }
  selected.value = service;
  feedback?.classList.add("hidden");
  const requestForm = document.getElementById("service-request-form");
  requestForm?.reset();
  selected.value = service;
  pendingServiceOrderId = "";
  document.getElementById("service-intake-fields")?.classList.add("hidden");
  document.getElementById("service-request-submit")?.classList.add("hidden");
  document.getElementById("service-payment-retry")?.classList.toggle("hidden", !pendingServicePaymentReference);
  document.getElementById("service-request-pay")?.classList.toggle("hidden", Boolean(pendingServicePaymentReference));
  if (pendingServicePaymentReference && feedback) {
    setServiceFeedback(feedback, "A payment was completed, but the paid order is not saved yet. Retry saving; do not pay again.", "warning");
  }
  const inspection = service === "Physical Shop Verification";
  const addressInput = document.getElementById("service-request-address");
  const landmarkInput = document.getElementById("service-request-landmark");
  if (addressInput) addressInput.required = false;
  if (landmarkInput) landmarkInput.required = false;
  const windowInput = document.getElementById("service-request-window");
  const assetsInput = document.getElementById("service-request-assets");
  const videoInput = document.getElementById("service-request-video");
  windowInput?.classList.toggle("hidden", !inspection);
  if (windowInput) windowInput.required = inspection;
  assetsInput?.classList.toggle("hidden", inspection);
  if (assetsInput) assetsInput.required = !inspection;
  videoInput?.classList.toggle("hidden", inspection);
  document.getElementById("service-request-pay").textContent = servicePayLabel(service);
  modal.classList.remove("hidden");
  if (currentUser) {
    try {
      const snap = await getDoc(doc(db, "businesses", currentUser.uid));
      if (snap.exists()) {
        const business = snap.data();
        document.getElementById("service-request-business").value = business.name || "";
        document.getElementById("service-request-city").value = business.hub || business.city || "";
        document.getElementById("service-request-phone").value = business.whatsapp || business.phone || "";
        document.getElementById("service-request-email").value = currentUser.email || "";
      }
    } catch (err) {
      console.warn("Could not prefill service request details:", err);
    }
  }
};

window.closeServiceRequest = () => document.getElementById("service-request-modal")?.classList.add("hidden");

window.verifyPendingServicePayment = async (reference = pendingServicePaymentReference) => {
  const feedback = document.getElementById("service-request-feedback");
  const retryButton = document.getElementById("service-payment-retry");
  const draft = pendingServiceOrderDraft || readPendingServiceOrderDraft();
  if (!draft) {
    setServiceFeedback(feedback, "No pending paid order was found. Start a new checkout.", "warning");
    return;
  }
  const paidReference = String(reference || draft.reference || "").trim();
  if (!paidReference) return;
  pendingServicePaymentReference = paidReference;
  pendingServicePaymentService = draft.service;
  if (retryButton) {
    retryButton.disabled = true;
    retryButton.textContent = "Saving paid order…";
  }
  try {
    const savedReference = await savePaidServiceOrder({ ...draft, reference: paidReference });
    showServiceIntakeStep(savedReference);
  } catch (error) {
    logServiceError("Service order save failed", error);
    setServiceFeedback(
      feedback,
      serviceCheckoutErrorMessage(error, "Payment was received but the order could not be saved yet. Retry saving; do not pay again."),
      "error"
    );
    retryButton?.classList.remove("hidden");
  } finally {
    if (retryButton) {
      retryButton.disabled = false;
      retryButton.textContent = "Retry saving paid order";
    }
  }
};

async function savePaidServiceOrder(draft, response = {}) {
  if (!currentUser) throw new Error("Sign in to save your paid service order.");
  const paidReference = String(response?.reference || response?.trxref || draft.reference || "").trim();
  if (!paidReference) throw new Error("Paystack did not return a payment reference.");
  const orderRef = doc(db, "service_requests", paidReference);
  const existing = await getDoc(orderRef);
  if (existing.exists()) {
    if (existing.data().requesterUid !== currentUser.uid) {
      throw new Error("This Paystack reference belongs to a different account.");
    }
    return paidReference;
  }
  await setDoc(orderRef, {
    businessName: draft.fields.businessName,
    city: draft.fields.city,
    phone: draft.fields.phone,
    email: draft.fields.email,
    service: draft.fields.service,
    amount: draft.amountKobo,
    currency: "NGN",
    paymentReference: paidReference,
    paymentStatus: "paid",
    intakeStatus: "awaiting",
    status: "pending",
    requesterUid: currentUser.uid,
    verificationStatus: "paystack_inline_callback",
    paymentChannel: String(response?.channel || ""),
    createdAt: serverTimestamp(),
    paidAt: serverTimestamp()
  });
  return paidReference;
}

function showServiceIntakeStep(reference) {
  const feedback = document.getElementById("service-request-feedback");
  pendingServiceOrderId = reference;
  pendingServicePaymentReference = "";
  pendingServicePaymentService = "";
  clearPendingServiceOrderDraft();
  const addressInput = document.getElementById("service-request-address");
  const landmarkInput = document.getElementById("service-request-landmark");
  if (addressInput) addressInput.required = true;
  if (landmarkInput) landmarkInput.required = true;
  document.getElementById("service-intake-fields")?.classList.remove("hidden");
  document.getElementById("service-request-submit")?.classList.remove("hidden");
  document.getElementById("service-request-pay")?.classList.add("hidden");
  document.getElementById("service-payment-retry")?.classList.add("hidden");
  if (feedback) {
    setServiceFeedback(feedback, "Payment received. Complete the intake form to send your paid order to our service team.", "success");
  }
}

window.startServiceCheckout = async () => {
  const button = document.getElementById("service-request-pay");
  const feedback = document.getElementById("service-request-feedback");
  const fields = {
    businessName: document.getElementById("service-request-business").value.trim(),
    city: document.getElementById("service-request-city").value.trim(),
    phone: document.getElementById("service-request-phone").value.trim(),
    email: document.getElementById("service-request-email").value.trim(),
    service: document.getElementById("service-request-selected").value
  };
  if (!currentUser) {
    setServiceFeedback(feedback, "Sign in before paying for a service so we can attach the order to your account.", "warning");
    window.openAuth(false);
    return;
  }
  if (!fields.businessName || !fields.city || !fields.phone || !fields.email) {
    document.getElementById("service-request-form").reportValidity();
    return;
  }
  const amountKobo = serviceAmountKobo(fields.service);
  if (!amountKobo) {
    setServiceFeedback(feedback, "Please choose a valid service and try again.", "error");
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "Opening secure checkout…";
  }
  const reference = createPaystackReference("SF-SVC");
  const draft = { reference, service: fields.service, amountKobo, fields };
  rememberPendingServiceOrderDraft(draft);
  pendingServicePaymentService = fields.service;
  pendingServicePaymentReference = "";
  let paymentCompleted = false;
  try {
    openPaystackCheckout({
      email: fields.email,
      amountKobo,
      reference,
      metadata: {
        purpose: "paid_service",
        service: fields.service,
        businessName: fields.businessName,
        city: fields.city,
        phone: fields.phone,
        ownerUid: currentUser.uid
      },
      onSuccess: async (response) => {
        paymentCompleted = true;
        const paidReference = String(response?.reference || response?.trxref || reference).trim();
        const paidDraft = { ...draft, reference: paidReference };
        rememberPendingServiceOrderDraft(paidDraft);
        pendingServicePaymentReference = paidReference;
        try {
          const savedReference = await savePaidServiceOrder(paidDraft, response);
          showServiceIntakeStep(savedReference);
        } catch (error) {
          logServiceError("Service order save failed after payment", error, { service: fields.service, reference: paidReference });
          setServiceFeedback(
            feedback,
            serviceCheckoutErrorMessage(error, "Payment was received but the order could not be saved. Retry saving; do not pay again."),
            "error"
          );
          document.getElementById("service-payment-retry")?.classList.remove("hidden");
          document.getElementById("service-request-pay")?.classList.add("hidden");
        }
      },
      onCancel: () => {
        if (paymentCompleted) return;
        pendingServicePaymentService = "";
        pendingServicePaymentReference = "";
        clearPendingServiceOrderDraft();
        setServiceFeedback(feedback, "Checkout cancelled. No payment was taken.", "warning");
      }
    });
  } catch (error) {
    pendingServicePaymentService = "";
    pendingServicePaymentReference = "";
    clearPendingServiceOrderDraft();
    logServiceError("Service checkout initialization failed", error, { service: fields.service });
    setServiceFeedback(feedback, serviceCheckoutErrorMessage(error), "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = servicePayLabel(fields.service);
    }
  }
};

window.submitServiceRequest = async (event) => {
  event.preventDefault();
  const submitButton = document.getElementById("service-request-submit");
  const feedback = document.getElementById("service-request-feedback");
  const service = document.getElementById("service-request-selected").value;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Submitting paid order…";
  }
  try {
    if (!pendingServiceOrderId) throw new Error("Complete Paystack payment before submitting service intake.");
    await updateDoc(doc(db, "service_requests", pendingServiceOrderId), {
      streetAddress: document.getElementById("service-request-address").value.trim(),
      landmark: document.getElementById("service-request-landmark").value.trim(),
      preferredInspectionWindow: document.getElementById("service-request-window").value.trim(),
      businessAssets: document.getElementById("service-request-assets").value.trim(),
      shopVideoUrl: document.getElementById("service-request-video").value.trim(),
      intakeStatus: "submitted",
      intakeSubmittedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    if (feedback) {
      setServiceFeedback(feedback, "Paid order received! Your complete intake is now in the Admin Service Orders Feed.", "success");
    }
    document.getElementById("service-request-form").reset();
    document.getElementById("service-request-selected").value = service;
    document.getElementById("service-request-submit")?.classList.add("hidden");
    pendingServiceOrderId = "";
    pendingServicePaymentService = "";
    clearPendingServiceOrderDraft();
  } catch (err) {
    logServiceError("Service intake submission failed", err, { service });
    setServiceFeedback(feedback, serviceCheckoutErrorMessage(err, "Could not submit your request. Please try again; your payment is safe."), "error");
  } finally {
    feedback?.classList.remove("hidden");
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Submit paid service intake";
    }
  }
};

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
      throw new Error(`You need ${REFERRALS_PER_REWARD} verified referrals to claim this badge.`);
    }
    if (!isValidCacNumber(business.cac) || !hasLiveShopProof(business)) {
      throw new Error("Add a CAC RC/BN number and a live shop photo or shop-front video URL before activating Tier 1 · Digital Verified.");
    }
    const verifiedAt = Timestamp.now();
    const verifiedUntil = Timestamp.fromMillis(verifiedAt.toMillis() + TOP_VERIFIED_DAYS_MS);
    const verificationLevel = business.tier2Verified === true || business.physicalVerified === true ? "tier_2" : "tier_1";
    await updateDoc(businessRef, {
      referralRewardsClaimed: rewardsClaimed + 1,
      claimableReferrals: claimableReferrals - REFERRALS_PER_REWARD,
      is_featured: true,
      isFeatured: true,
      featured: true,
      featuredAt: verifiedAt,
      featured_expires_at: verifiedUntil,
      featuredUntil: verifiedUntil,
      featuredExpiresAt: verifiedUntil,
      topFeaturedPaymentStatus: "referral_reward"
    });
    showToast("Free Featured Placement Activated", "Your referral reward gives 30 days of Top Featured placement. Verification is still reviewed by an admin.");
    await loadUserDashboard();
  } catch (err) {
    showToast("Could Not Claim Reward", err.message, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Claim Free 30-Day ★ Top Featured Placement";
    }
  }
};

window.getThreeDayPendingVendors = function () {
  const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  return firebaseBusinesses.filter(b => {
    const joinedAt = b.createdAt ? Number(b.createdAt) : 0;
    const isThreeDaysOld = joinedAt > 0 && (now - joinedAt) >= THREE_DAYS_MS;
    const isOwnedListing = Boolean(b.ownerUid) && b.source !== "osm";
    return isOwnedListing && !b.verified && isThreeDaysOld && !b.followUpSent;
  });
};

window.sendThreeDayWhatsApp = async function (bizId, bizName, phone) {
    const cleanPhone = formatWhatsApp(phone);
  const msg = encodeURIComponent(
    `Hello ${bizName}! Your business has been live on SwiftFind Nigeria (swiftfindhq.com.ng) for 3 days now and local buyers can find you for free.\n\n` +
    `Whenever you're ready to stand out at the top of search results with a Gold ★ Top Verified subscription (₦5,000/month), you can activate it anytime on your profile at swiftfindhq.com.ng.\n\n` +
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
    `Whenever you'd like to rank at the top of search results with a Gold ★ Top Verified subscription (₦5,000/month), you can activate it anytime on swiftfindhq.com.ng.\n\n` +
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
const OUTREACH_QUERY_LIMIT = 300;

const OUTREACH_OPENERS = [
  (b) => `Good day ${b.name}. I'm from SwiftFind HQ, the Africa-wide directory buyers use to find shops like yours in ${b.market}.\n\nWe keep only three Top Verified slots open for ${b.category} in ${b.market}. ${b.slotsLine} A customer searching there today reaches whichever shop holds the slot first.\n\nIf you want one of them, search "Swift Find" on Google and open your city page. No rush on my side either way.`,
  (b) => `Hello ${b.name}, this is Swift Find. We list verified ${b.category.toLowerCase()} businesses in ${b.market} for buyers who search before they buy.\n\nThree Top Verified slots exist per category in ${b.market} and ${b.slotsLine} When a slot is taken the next shop behind you gets the customer.\n\nYou can see the page by searching "Swift Find" on Google and choosing ${b.city}. I'll leave the decision with you.`,
  (b) => `${b.name}, good afternoon. Swift Find here — we route buyers who are searching for ${b.category.toLowerCase()} in ${b.market}.\n\nEach category in ${b.market} carries only three Top Verified slots. ${b.slotsLine} Shops that hold a slot are the ones buyers see first and message directly.\n\nIf it interests you, search "Swift Find" on Google and look at the ${b.city} page. If not, no problem at all.`,
  (b) => `Good morning ${b.name}. I run listings at SwiftFind HQ, an Africa-wide business directory. Your shop came up while we were mapping ${b.category.toLowerCase()} shops in ${b.market}.\n\nWe cap Top Verified at three per category in each city, and ${b.slotsLine} The remaining slot decides which shop a ready buyer is sent to first.\n\nHave a look by searching "Swift Find" on Google whenever you have a moment.`,
  (b) => `Hello ${b.name}, Swift Find here. Quick note for ${b.market}: three Top Verified slots per category, no more. ${b.slotsLine}\n\nBuyers searching for ${b.category.toLowerCase()} are shown those shops first and message them directly on WhatsApp. When all three are taken, the rest of the category waits.\n\nIf you'd like to see it, search "Swift Find" on Google and open the ${b.city} page. Either way, I wish you good sales.`,
  (b) => `${b.name}, good day. This is Swift Find — the directory that sends buyers to verified ${b.category.toLowerCase()} shops in ${b.market}.\n\nWe keep the field tight: three Top Verified slots per category, per city. ${b.slotsLine} The shop holding the last slot takes the enquiries that come in.\n\nSearch "Swift Find" on Google if you want to look at the ${b.city} page. No follow-up needed if it's not for you.`,
  (b) => `Good afternoon ${b.name}. I'm writing from Swift Find about ${b.category.toLowerCase()} listings in ${b.market}.\n\nThere are three Top Verified positions for your category in ${b.city}, and ${b.slotsLine} Buyers are routed to those positions first, so the last one usually goes to whoever moves on it.\n\nYou can check it yourself by searching "Swift Find" on Google. Thank you for your time.`,
  (b) => `Hello ${b.name}, Swift Find here. We are the directory buyers check before they travel to a shop in ${b.market}.\n\nFor ${b.category.toLowerCase()} in ${b.city} we allow three Top Verified slots only. ${b.slotsLine} Once they are filled, the next shop in line gets the enquiries.\n\nIf you want to see the page, search "Swift Find" on Google. I'll leave it there.`
];

const OUTREACH_FOLLOWUPS = {
  curious: [
    (b) => `Thanks for asking, ${b.name}. SwiftFind HQ is an Africa-wide directory: buyers search their city and category, see the shops listed, and message them directly on WhatsApp.\n\nTop Verified is the paid position — three slots per category in ${b.market}. ${b.slotsLine} You can look at your own city page by searching "Swift Find" on Google.`,
    (b) => `Appreciate the question, ${b.name}. In short: we put ${b.category.toLowerCase()} shops in front of buyers who are already searching in ${b.market}.\n\nThree Top Verified slots exist per category in ${b.city}, and ${b.slotsLine} The rest of the category stays below them.\n\nSearch "Swift Find" on Google to see how the ${b.city} page reads.`,
    (b) => `Good question, ${b.name}. The directory is free to be listed in. Top Verified is the position that buyers see first, capped at three shops per category in ${b.market}.\n\n${b.slotsLine} If a slot is open and someone else takes it, the next enquiry goes to them.\n\nYou can review it yourself — search "Swift Find" on Google, then open ${b.city}.`,
    (b) => `Happy to explain, ${b.name}. Buyers land on Swift Find, choose ${b.city} and ${b.category.toLowerCase()}, and message a shop straight from the page.\n\nOnly three Top Verified slots exist per category in ${b.market}. ${b.slotsLine} Everything else sits underneath.\n\nSearch "Swift Find" on Google if you'd like to see the layout.`,
    (b) => `Fair question, ${b.name}. Nothing complicated: a buyer opens Swift Find, picks ${b.city}, and sees ${b.category.toLowerCase()} shops with the Top Verified ones first.\n\nThree slots per category in ${b.market}, and ${b.slotsLine} You can confirm all of it by searching "Swift Find" on Google.`
  ],
  skeptic: [
    (b) => `Fair point, ${b.name} — and no, I won't send links. If you want to check us, search "Swift Find" on Google and open the ${b.city} page yourself.\n\nThat page shows the three Top Verified slots for ${b.category.toLowerCase()} in ${b.market}. ${b.slotsLine} Judge it on what you see.`,
    (b) => `Understood, ${b.name}. No links from me. Search "Swift Find" on Google, choose ${b.city}, and the page will show exactly which slots are taken in ${b.category.toLowerCase()}.\n\n${b.slotsLine} If it doesn't look right to you, ignore this message entirely.`,
    (b) => `That's a healthy instinct, ${b.name}. I'd rather you verify it independently: search "Swift Find" on Google and look at the ${b.city} listings.\n\nThree Top Verified slots per category in ${b.market}, ${b.slotsLine} The page speaks for itself better than I can.`,
    (b) => `Completely reasonable, ${b.name}. I won't push a link. Search "Swift Find" on Google and open ${b.city} — the ${b.category.toLowerCase()} section shows what a buyer sees.\n\n${b.slotsLine} If the page doesn't convince you, there's nothing more to discuss.`,
    (b) => `No argument there, ${b.name}. Verify us on your own terms: search "Swift Find" on Google, then open the ${b.city} page.\n\n${b.slotsLine} for ${b.category.toLowerCase()} in ${b.market}. Take your time with it.`
  ],
  price: [
    (b) => `Straight answer, ${b.name}: Top Verified is a monthly position, and it is capped at three shops per category in ${b.market}.\n\n${b.slotsLine} If you want the exact figure and what it covers, search "Swift Find" on Google, open ${b.city}, and the badge section shows it plainly.`,
    (b) => `Fair question, ${b.name}. It's a monthly subscription rather than a one-off, which is why the slots stay limited to three per category in ${b.market}.\n\n${b.slotsLine} Search "Swift Find" on Google and open the ${b.city} page to see the details in writing.`,
    (b) => `Understood, ${b.name}. I'd rather you read the terms than take my word: search "Swift Find" on Google, open ${b.city}, and the Top Verified section lists the monthly amount and what changes for your shop.\n\n${b.slotsLine} No pressure to decide today.`,
    (b) => `Good to know you're weighing it, ${b.name}. The position is monthly and limited to three per category in ${b.market}, so ${b.slotsLine.toLowerCase()}\n\nSearch "Swift Find" on Google for the ${b.city} page and the exact terms.`,
    (b) => `${b.name}, the honest summary: monthly, three slots per category in ${b.market}, and buyers are routed to those slots first.\n\n${b.slotsLine} If you want the figure in writing, search "Swift Find" on Google and open ${b.city}.`
  ],
  not_interested: [
    (b) => `Noted, ${b.name} — thank you for the straight answer. I'll leave the ${b.category.toLowerCase()} slot in ${b.market} open for now.\n\nIf it stays unused, it goes to the next shop in line at the end of the month. No hard feelings either way.`,
    (b) => `Understood, ${b.name}. I won't take more of your time.\n\nThe slot stays available until someone in ${b.market} takes it; after that the ${b.category.toLowerCase()} enquiries go to them. Wishing your shop a strong season.`,
    (b) => `Appreciated, ${b.name}. Consider it closed on my side.\n\nJust so it isn't a surprise later: only three Top Verified slots exist for ${b.category.toLowerCase()} in ${b.market}, and unused ones pass to the next shop in line. All the best.`,
    (b) => `Fair enough, ${b.name}. I'll step back.\n\nIf you change your mind, search "Swift Find" on Google and the ${b.city} page will show whether the slot is still open. Good sales to you.`,
    (b) => `No problem at all, ${b.name}. Thanks for replying — most don't.\n\nThe ${b.category.toLowerCase()} slot in ${b.market} stays open until the next shop claims it. Wishing you well.`
  ]
};

const OUTREACH_INTENTS = [
  { id: "curious", label: "Curious / What's that?" },
  { id: "skeptic", label: "Link Skeptic / No links" },
  { id: "price", label: "Asking Price / How it works" },
  { id: "not_interested", label: "Not Interested / Takeaway" }
];

let adminOutreachRows = [];
let adminOutreachFilters = { country: "", state: "", city: "", category: "" };

function outreachContext(business) {
  const city = businessCityLabel(business) || "your city";
  const state = businessStateLabel(business);
  const country = businessCountryLabel(business);
  const market = state && state !== city ? `${city}, ${state}` : city;
  const marketLabel = country && country !== "Nigeria" && !market.toLowerCase().includes(country.toLowerCase())
    ? `${market}, ${country}`
    : market;
  const summary = topVerifiedSlotSummary(firebaseBusinesses.length ? firebaseBusinesses : adminOutreachRows, { city, state });
  const slotsLine = summary.remaining === 0
    ? `All ${summary.total} slots are currently taken, so the position only opens when one is released.`
    : `${summary.remaining} of ${summary.total} slot${summary.remaining === 1 ? " is" : "s are"} still open.`;
  return {
    name: String(business.name || "there").trim(),
    category: business.category || "local business",
    city,
    country,
    market: marketLabel,
    slotsLine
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
  adminOutreachFilters[field] = value || "";
  if (field === "country") {
    adminOutreachFilters.state = "";
    adminOutreachFilters.city = "";
  }
  if (field === "state") adminOutreachFilters.city = "";
  window.renderAdminFollowUpPanel();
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
  window.renderAdminFollowUpPanel();
  try {
    const statuses = outreachTabStatus();
    const snapshots = await Promise.all(statuses.map(status => getDocs(query(
      collection(db, "businesses"),
      where("outreachStatus", "==", status),
      limit(OUTREACH_QUERY_LIMIT)
    ))));
    const rows = new Map();
    snapshots.forEach(snapshot => snapshot.docs.forEach(item => {
      const data = item.data();
      rows.set(item.id, { id: item.id, ...data, outreachStage: normalizeOutreachStatus(data.outreachStatus) });
    }));
    adminOutreachRows = Array.from(rows.values()).sort((a, b) =>
      timestampMillis(b.createdAt) - timestampMillis(a.createdAt)
    );
    adminOutreachBusinesses = adminOutreachRows;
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
  return formatWhatsApp(business.whatsapp || business.phone);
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
      if (outreachAction === "refresh") window.refreshAdminOutreachQueue();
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
  const filteredRows = adminOutreachRows.filter((business) => {
    if (adminOutreachFilters.country && businessCountryLabel(business) !== adminOutreachFilters.country) return false;
    if (adminOutreachFilters.state && businessStateLabel(business) !== adminOutreachFilters.state) return false;
    if (adminOutreachFilters.city && businessCityLabel(business) !== adminOutreachFilters.city) return false;
    if (adminOutreachFilters.category && business.category !== adminOutreachFilters.category) return false;
    return true;
  });

  const tabButtons = OUTREACH_TABS.map(tab => `
    <button type="button" onclick="setAdminOutreachTab('${tab.id}')" class="${adminOutreachTab === tab.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700"} text-xs font-bold px-3 py-2 rounded-lg">${tab.label}</button>
  `).join("");

  const rows = filteredRows.length
    ? filteredRows.map((business) => {
        const phone = outreachPhone(business);
        const meta = [businessCityLabel(business), businessCountryLabel(business), business.category, phone ? `+${phone}` : "no phone"]
          .filter(Boolean)
          .map(escapeHtml)
          .join(" • ");
        const stamp = outreachTimestampLabel(business.followedUpAt || business.contactedAt || business.claimInviteSentAt);
        const profileHref = businessProfilePath(business);
        const claimButton = adminOutreachTab === "claimed"
          ? ""
          : `<button type="button" data-outreach-action="claim-invite" data-business-id="${escapeHtml(business.id)}" ${phone ? "" : "disabled"} class="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold px-3 py-2 rounded-lg">Send Claim Invite</button>
             <button type="button" data-outreach-action="copy-invite" data-business-id="${escapeHtml(business.id)}" class="border border-emerald-300 bg-emerald-50 text-emerald-900 text-xs font-bold px-3 py-2 rounded-lg">Copy WhatsApp Invite</button>`;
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
            <p class="text-xs text-slate-500 mt-1">Filter by country, city, category and status. Send a free wa.me claim invite with the shop's name, city and direct claim link.</p>
          </div>
          <button type="button" data-outreach-action="refresh" class="border border-slate-300 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg">Refresh</button>
        </div>
        <div class="grid grid-cols-2 gap-2 mt-3">
          <select onchange="setAdminOutreachFilter('country', this.value)" class="w-full rounded-xl border border-slate-300 px-2 py-2 text-xs bg-white">
            <option value="">All countries</option>
            ${options.countries.map(country => `<option value="${escapeHtml(country)}" ${adminOutreachFilters.country === country ? "selected" : ""}>${escapeHtml(country)}</option>`).join("")}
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
        <p class="mt-3 text-[10px] text-slate-400">Showing ${filteredRows.length} of ${adminOutreachRows.length} loaded for this status (up to ${OUTREACH_QUERY_LIMIT} per status).</p>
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
};

// ---------------------------------------------------------------------------
// Marketplace helpers: API calls, phone capture, support, KYC, claims,
// inventory, and the buyer products feed.
// ---------------------------------------------------------------------------

const feedBusinessCache = new Map();
let feedProducts = [];
let feedLoaded = false;
let myInventory = [];
let editingProductId = "";
let editingProductImage = "";
const MAX_OWNER_PRODUCTS = 10;
const productSearchIndex = new Map();
let sellerKyc = null;

function setInlineFeedback(elementId, message, tone = "error") {
  const element = document.getElementById(elementId);
  if (!element) return;
  element.textContent = message;
  element.className = `rounded-lg px-3 py-2 text-center text-xs font-semibold ${
    tone === "success" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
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

async function compressImageFile(file, maxWidth = 1000, quality = 0.8) {
  const dataUrl = await fileToDataUrl(file);
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read that image."));
    img.src = dataUrl;
  });
  const scale = Math.min(1, maxWidth / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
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

function scanProductListing({ title, description, price }) {
  const reasons = [];
  const text = `${title}\n${description}`.toLowerCase();
  if (PRODUCT_BANNED_PHRASES.some(phrase => text.includes(phrase))) reasons.push("off_platform_payment");
  if (/https?:\/\/|www[.]/i.test(text)) reasons.push("external_link");
  const digits = text.replace(/\D/g, "");
  if (/0[789][01]\d{8}|234[789][01]\d{9}/.test(digits)) reasons.push("phone_number");
  if (!Number.isInteger(price) || price < 1000) reasons.push("price_below_minimum");
  if (price > 50000000) reasons.push("price_outlier");
  return reasons;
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

window.handleListingChannel = (businessId, channel) => {
  const business = findDirectoryBusiness(businessId);
  if (!business) {
    showToast("Shop Not Loaded", "Refresh the page and try again.", "error");
    return;
  }
  const phone = listingPhone(business);
  if (!phone) {
    showToast("No Mobile Number", "This listing is not currently available for direct contact.", "error");
    return;
  }
  if (channel === "whatsapp") {
    trackContactClick(business.id, "whatsapp_click");
    openExternalUrl(listingWhatsAppUrl(business));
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

// --- Module 4: NIN KYC, payout bank lock, claim gate -----------------------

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

async function hashNin(nin) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${NIN_HASH_PEPPER}:${nin}`));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function reserveNinHash(ninHash, existingHash = "") {
  if (existingHash === ninHash || sellerKyc?.nin_hash === ninHash) return;
  try {
    await setDoc(doc(db, "nin_registry", ninHash), {
      uid: currentUser.uid,
      createdAt: serverTimestamp()
    });
  } catch (error) {
    if (error?.code === "permission-denied") {
      throw new Error("This NIN is already verified on another Swift Find account.");
    }
    throw error;
  }
}

function normalizedName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

async function loadKycState() {
  sellerKyc = null;
  if (currentUser) {
    try {
      const snapshot = await getDoc(doc(db, "seller_kyc", currentUser.uid));
      sellerKyc = snapshot.exists() ? snapshot.data() : null;
    } catch (error) {
      console.warn("Could not load KYC record:", error?.message || error);
    }
  }
  renderKycState();
}

function renderKycState() {
  const status = sellerKyc?.kyc_status || "unverified";
  const badge = document.getElementById("kyc-status-badge");
  if (badge) {
    const map = {
      verified: ["Verified", "bg-emerald-600 text-white"],
      unverified: ["Unverified", "bg-slate-200 text-slate-700"],
      rejected_underage: ["Rejected · underage", "bg-red-600 text-white"],
      rejected_mismatch: ["Rejected · mismatch", "bg-red-600 text-white"]
    };
    const [label, classes] = map[status] || map.unverified;
    badge.textContent = label;
    badge.className = `rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${classes}`;
  }
  const copy = document.getElementById("kyc-status-copy");
  if (copy) {
    copy.textContent = status === "verified"
      ? `Age gate passed${sellerKyc?.verified_full_name ? ` for ${sellerKyc.verified_full_name}` : ""}. Your KYC submission is stored for review, and your account is ${sellerKyc?.trust_status || "probation"} until 3 completed escrow sales.`
      : status === "rejected_underage"
        ? "Registration denied: Sellers on Swift Find must be at least 17 years old."
        : status === "rejected_mismatch"
          ? "The NIN details did not match. Check your name and date of birth, then try again."
          : "Submit your 11-digit NIN, full name, date of birth and selfie. Sellers must be at least 17 years old.";
  }
  const trust = document.getElementById("kyc-trust-status");
  if (trust) {
    const completed = Number(sellerKyc?.completed_escrow_count || 0);
    trust.textContent = `Trust status: ${sellerKyc?.trust_status || "probation"} · ${completed}/3 completed escrow sales${sellerKyc?.is_google_verified ? " · Google verified" : ""}.`;
  }
  const payoutStatus = document.getElementById("payout-account-status");
  if (payoutStatus) {
    payoutStatus.textContent = sellerKyc?.payout_account_name
      ? `Payout account locked to ${sellerKyc.payout_account_name} · ${sellerKyc.payout_bank_code} · ****${String(sellerKyc.payout_account_number || "").slice(-4)}`
      : "Add the bank account that should receive escrow payouts. The account name must match your verified NIN name.";
  }
  const unlocked = status === "verified" || ownerBusinessClaimed;
  document.getElementById("inventory-lock")?.classList.toggle("hidden", unlocked);
  document.getElementById("inventory-tools")?.classList.toggle("hidden", !unlocked);
  const inventoryBadge = document.getElementById("inventory-status-badge");
  if (inventoryBadge) {
    inventoryBadge.textContent = unlocked ? (status === "verified" ? "Verified Seller" : "Claimed Shop") : "Locked";
    inventoryBadge.className = `rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${unlocked ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"}`;
  }
  if (unlocked) refreshMyInventory();
}

window.previewSelfie = async (event) => {
  const file = event.target.files?.[0];
  const preview = document.getElementById("kyc-selfie-preview");
  if (!file || !preview) return;
  preview.src = await compressImageFile(file, 240, 0.7);
  preview.classList.remove("hidden");
};

async function persistSparkKyc({ nin, fullName, dateOfBirth, selfieFile, ninSlipFile }) {
  const selfie = await compressImageFile(selfieFile, 480, 0.6);
  const ninSlip = await compressImageFile(ninSlipFile, 720, 0.55);
  const ninHash = await hashNin(nin);
  const submissionRef = doc(db, "kyc_submissions", currentUser.uid);
  const sellerRef = doc(db, "seller_kyc", currentUser.uid);
  const [submissionSnap, sellerSnap] = await Promise.all([getDoc(submissionRef), getDoc(sellerRef)]);
  const previousSubmission = submissionSnap.exists() ? submissionSnap.data() : null;
  const previousSeller = sellerSnap.exists() ? sellerSnap.data() : null;
  await reserveNinHash(ninHash, previousSeller?.nin_hash || previousSubmission?.nin_hash || "");
  const age = calculateAge(dateOfBirth);
  await setDoc(submissionRef, {
    uid: currentUser.uid,
    nin_hash: ninHash,
    nin_last4: nin.slice(-4),
    full_name: fullName,
    date_of_birth: Timestamp.fromDate(dateOfBirth),
    age_at_submission: age,
    selfie_data_url: selfie,
    nin_slip_data_url: ninSlip,
    nin_pattern_ok: true,
    nin_registry_reserved: true,
    kyc_status: "verified",
    verification_method: "spark_dob_age_gate",
    nimc_verified: false,
    created_at: previousSubmission?.created_at || serverTimestamp(),
    updated_at: serverTimestamp()
  });
  await setDoc(sellerRef, {
    nin_hash: ninHash,
    verified_full_name: fullName,
    verified_dob: Timestamp.fromDate(dateOfBirth),
    nin_slip_data_url: ninSlip,
    kyc_status: "verified",
    is_google_verified: false,
    trust_status: "probation",
    completed_escrow_count: Number(previousSeller?.completed_escrow_count || 0),
    kyc_verified_at: serverTimestamp(),
    verification_method: "spark_dob_age_gate",
    nimc_verified: false,
    nin_pattern_ok: true,
    nin_registry_reserved: true,
    createdAt: previousSeller?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return { ninHash, fullName, dateOfBirth, selfie, ninSlip, age };
}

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
    setInlineFeedback("kyc-feedback", "Your NIN identity is already verified. Use Request Payout on a confirmed escrow sale.", "success");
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
  setInlineFeedback("kyc-feedback", "Saving your NIN identity and NIMC slip…", "success");
  try {
    const identity = await persistSparkKyc({
      nin: rawNin,
      fullName,
      dateOfBirth,
      selfieFile,
      ninSlipFile
    });
    setInlineFeedback("kyc-feedback", `Age gate passed for ${identity.fullName}. NIN slip, selfie and NIN hash saved for review.`, "success");
    await loadKycState();
    await refreshSellerPayouts();
  } catch (error) {
    setInlineFeedback("kyc-feedback", error.message || "Could not save your KYC submission.");
  } finally {
    if (button) button.disabled = false;
  }
};

window.savePayoutAccount = async (event) => {
  event.preventDefault();
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  const bankCode = String(document.getElementById("payout-bank-code")?.value || "").trim();
  const accountNumber = String(document.getElementById("payout-account-number")?.value || "").replace(/\D/g, "");
  const accountName = String(document.getElementById("payout-account-name")?.value || "").trim().replace(/\s+/g, " ");
  if (!bankCode || !/^\d{10}$/.test(accountNumber) || accountName.length < 3) {
    setInlineFeedback("payout-feedback", "Select your bank, enter a 10-digit account number, and type the account name.");
    return;
  }
  try {
    const kycSnap = await getDoc(doc(db, "seller_kyc", currentUser.uid));
    if (!kycSnap.exists() || kycSnap.data().kyc_status !== "verified") {
      throw new Error("Complete the 17+ NIN age gate before adding a payout account.");
    }
    const verifiedName = kycSnap.data().verified_full_name || "";
    if (normalizedName(accountName) !== normalizedName(verifiedName)) {
      throw new Error("The bank account name must match your verified NIN name.");
    }
    await updateDoc(doc(db, "seller_kyc", currentUser.uid), {
      payout_bank_code: bankCode,
      payout_account_number: accountNumber,
      payout_account_name: accountName,
      payout_verified_at: serverTimestamp()
    });
    setInlineFeedback("payout-feedback", `Payout account saved for ${accountName}. Escrow payouts go to ****${accountNumber.slice(-4)}.`, "success");
    await loadKycState();
  } catch (error) {
    setInlineFeedback("payout-feedback", error.message || "Could not save that bank account.");
  }
};

let sellerPayoutOrders = [];
let activePayoutOrder = null;

function payoutRequestStatusLabel(status) {
  return {
    pending_admin_release: "Pending admin release",
    approved: "Approved",
    released: "Released",
    rejected: "Rejected"
  }[status] || status || "";
}

function setPayoutGateFeedback(message, tone = "error") {
  setInlineFeedback("payout-gate-feedback", message, tone);
}

window.closePayoutGate = () => {
  document.getElementById("payout-gate-modal")?.classList.add("hidden");
  activePayoutOrder = null;
};

async function refreshSellerPayouts() {
  if (!currentUser) return;
  const container = document.getElementById("seller-payout-orders");
  if (!container) return;
  try {
    const ownerRef = await resolveOwnerBusinessRef();
    const businessId = ownerRef.id;
    const [ordersSnap, requestsSnap] = await Promise.all([
      getDocs(query(
        collection(db, "escrow_orders"),
        where("businessId", "==", businessId),
        limit(80)
      )),
      getDocs(query(
        collection(db, "payout_requests"),
        where("sellerUid", "==", currentUser.uid),
        limit(50)
      ))
    ]);
    const requestsByOrder = new Map(requestsSnap.docs.map(item => [item.id, { id: item.id, ...item.data() }]));
    sellerPayoutOrders = ordersSnap.docs
      .map(item => ({ id: item.id, ...item.data() }))
      .filter(order => normalizeEscrowStatus(order.status) === ESCROW_STATUS.DELIVERY_CONFIRMED)
      .sort((a, b) => timestampMillis(b.buyerConfirmedAt) - timestampMillis(a.buyerConfirmedAt))
      .map(order => ({ ...order, payoutRequest: requestsByOrder.get(order.id) || null }));
    renderSellerPayouts();
  } catch (error) {
    container.innerHTML = `<p class="text-xs text-rose-600">Could not load escrow sales: ${escapeHtml(error.message)}</p>`;
  }
}

function renderSellerPayouts() {
  const container = document.getElementById("seller-payout-orders");
  if (!container) return;
  if (!sellerPayoutOrders.length) {
    container.innerHTML = '<p class="text-xs text-slate-500">No buyer-confirmed escrow sales yet. When a buyer confirms receipt, the order appears here for payout.</p>';
    return;
  }
  container.innerHTML = sellerPayoutOrders.map((order) => {
    const item = Math.round(Number(order.itemAmount ?? order.itemPriceNgn ?? 0));
    const fee = Number(order.escrowFee ?? order.feeNgn ?? escrowFeeFor(item));
    const request = order.payoutRequest;
    const action = request
      ? `<span class="rounded-lg bg-slate-100 px-3 py-2 text-[10px] font-extrabold text-slate-600">${escapeHtml(payoutRequestStatusLabel(request.status))}</span>`
      : `<button type="button" onclick="openPayoutGate('${escapeHtml(order.id)}')" class="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-extrabold text-white hover:bg-emerald-800">Request Payout</button>`;
    return `
      <div class="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <p class="truncate text-xs font-extrabold text-slate-900">${escapeHtml(order.itemTitle || order.businessName || "Escrow sale")}</p>
          <p class="text-[11px] text-slate-500">Item ${formatNaira(item)} · fee ${formatNaira(fee)} · payout ${formatNaira(item)}</p>
          <p class="text-[10px] text-slate-400">Order ${escapeHtml(order.id)} · buyer confirmed</p>
        </div>
        ${action}
      </div>`;
  }).join("");
}

function payoutGateUsesVerifiedIdentity(kyc, submission) {
  return Boolean(
    kyc?.kyc_status === "verified"
    && kyc.nin_hash
    && kyc.verified_full_name
    && submission?.selfie_data_url
    && submission?.nin_slip_data_url
  );
}

window.openPayoutGate = async (orderId) => {
  const order = sellerPayoutOrders.find(item => item.id === orderId);
  if (!order || !currentUser) return;
  activePayoutOrder = order;
  try {
    const [kycSnap, submissionSnap] = await Promise.all([
      getDoc(doc(db, "seller_kyc", currentUser.uid)),
      getDoc(doc(db, "kyc_submissions", currentUser.uid))
    ]);
    const kyc = kycSnap.exists() ? kycSnap.data() : null;
    const submission = submissionSnap.exists() ? submissionSnap.data() : null;
    const bankComplete = Boolean(kyc?.payout_bank_code && kyc?.payout_account_number && kyc?.payout_account_name);
    if (payoutGateUsesVerifiedIdentity(kyc, submission) && bankComplete) {
      await createPayoutRequest(order, {
        ninHash: kyc.nin_hash,
        fullName: kyc.verified_full_name,
        verifiedDob: kyc.verified_dob,
        selfie: submission.selfie_data_url,
        ninSlip: submission.nin_slip_data_url
      }, {
        bankCode: kyc.payout_bank_code,
        accountNumber: kyc.payout_account_number,
        accountName: kyc.payout_account_name
      });
      return;
    }

    const usesVerified = payoutGateUsesVerifiedIdentity(kyc, submission);
    document.getElementById("payout-order-id").value = order.id;
    document.getElementById("payout-order-summary").textContent = `${order.itemTitle || order.businessName || "Escrow sale"} · ${formatNaira(order.itemPriceNgn)}`;
    document.getElementById("payout-summary-item").textContent = formatNaira(order.itemPriceNgn);
    document.getElementById("payout-summary-fee").textContent = formatNaira(escrowFeeFor(order.itemPriceNgn));
    document.getElementById("payout-summary-net").textContent = formatNaira(order.itemPriceNgn);
    document.getElementById("payout-full-name").value = kyc?.verified_full_name || "";
    document.getElementById("payout-dob").value = kyc?.verified_dob?.toDate
      ? kyc.verified_dob.toDate().toISOString().slice(0, 10)
      : "";
    document.getElementById("payout-identity-fields").classList.toggle("hidden", usesVerified);
    document.getElementById("payout-verified-note").classList.toggle("hidden", !usesVerified);
    document.getElementById("payout-gate-bank-code").value = kyc?.payout_bank_code || "";
    document.getElementById("payout-gate-account-number").value = kyc?.payout_account_number || "";
    document.getElementById("payout-gate-account-name").value = kyc?.payout_account_name || kyc?.verified_full_name || "";
    document.getElementById("payout-nin").value = "";
    document.getElementById("payout-selfie").value = "";
    document.getElementById("payout-nin-slip").value = "";
    document.getElementById("payout-gate-feedback").classList.add("hidden");
    document.getElementById("payout-gate-modal").classList.remove("hidden");
  } catch (error) {
    showToast("Payout Gate Error", error.message, "error");
  }
};

async function createPayoutRequest(order, identity, bank) {
  if (!currentUser) return;
  const requestRef = doc(db, "payout_requests", order.id);
  const existing = await getDoc(requestRef);
  if (existing.exists()) {
    showToast("Payout Already Requested", `Status: ${payoutRequestStatusLabel(existing.data().status)}.`, "success");
    window.closePayoutGate();
    await refreshSellerPayouts();
    return;
  }
  const itemPriceNgn = Math.round(Number(order.itemPriceNgn || 0));
  const feeNgn = escrowFeeFor(itemPriceNgn);
  let verifiedDob = identity.verifiedDob;
  if (!verifiedDob?.toDate) {
    const dobDate = identity.dateOfBirth || (verifiedDob ? new Date(verifiedDob) : null);
    if (!(dobDate instanceof Date) || Number.isNaN(dobDate.getTime())) {
      throw new Error("Your verified date of birth is missing. Re-run the payout identity gate.");
    }
    verifiedDob = Timestamp.fromDate(dobDate);
  }
  await setDoc(requestRef, {
    orderId: order.id,
    businessId: order.businessId,
    businessName: order.businessName || "",
    buyerUid: order.buyerUid || "",
    sellerUid: currentUser.uid,
    itemPriceNgn,
    feePercent: ESCROW_PLATFORM_FEE_PERCENT,
    feeNgn,
    sellerNetNgn: itemPriceNgn,
    totalNgn: itemPriceNgn + feeNgn,
    bank_code: bank.bankCode,
    account_number: bank.accountNumber,
    account_name: bank.accountName,
    nin_hash: identity.ninHash,
    verified_full_name: identity.fullName,
    verified_dob: verifiedDob,
    selfie_data_url: identity.selfie,
    nin_slip_data_url: identity.ninSlip,
    nimc_verified: false,
    verification_method: "spark_payout_gate",
    status: "pending_admin_release",
    createdAt: serverTimestamp(),
    requestedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  window.closePayoutGate();
  showToast("Payout Requested", `Admin release queued. Fee ${formatNaira(feeNgn)} · payout ${formatNaira(itemPriceNgn)}.`, "success");
  await refreshSellerPayouts();
}

window.submitPayoutGate = async (event) => {
  event.preventDefault();
  if (!currentUser || !activePayoutOrder) return;
  const order = activePayoutOrder;
  const button = document.getElementById("payout-gate-submit");
  if (button) button.disabled = true;
  setPayoutGateFeedback("Checking payout identity…", "success");
  try {
    const [kycSnap, submissionSnap] = await Promise.all([
      getDoc(doc(db, "seller_kyc", currentUser.uid)),
      getDoc(doc(db, "kyc_submissions", currentUser.uid))
    ]);
    const kyc = kycSnap.exists() ? kycSnap.data() : null;
    const submission = submissionSnap.exists() ? submissionSnap.data() : null;
    const identityHidden = document.getElementById("payout-identity-fields").classList.contains("hidden");
    let identity;
    if (identityHidden && payoutGateUsesVerifiedIdentity(kyc, submission)) {
      identity = {
        ninHash: kyc.nin_hash,
        fullName: kyc.verified_full_name,
        verifiedDob: kyc.verified_dob,
        selfie: submission.selfie_data_url,
        ninSlip: submission.nin_slip_data_url
      };
    } else {
      const nin = assertPlausibleNin(document.getElementById("payout-nin")?.value || "");
      const fullName = String(document.getElementById("payout-full-name")?.value || "").trim().replace(/\s+/g, " ");
      const dobValue = String(document.getElementById("payout-dob")?.value || "");
      if (fullName.length < 3) throw new Error("Enter your full legal name as it appears on your NIN.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dobValue)) throw new Error("Enter your date of birth.");
      const dateOfBirth = new Date(`${dobValue}T00:00:00Z`);
      if (Number.isNaN(dateOfBirth.getTime()) || dateOfBirth > new Date()) throw new Error("Enter a valid date of birth.");
      if (calculateAge(dateOfBirth) < 17) {
        throw new Error("Registration denied: Sellers on Swift Find must be at least 17 years old.");
      }
      const selfieFile = document.getElementById("payout-selfie")?.files?.[0];
      const slipFile = document.getElementById("payout-nin-slip")?.files?.[0];
      if (!selfieFile) throw new Error("Upload a live selfie for the payout gate.");
      if (!slipFile) throw new Error("Upload your official NIMC NIN slip or government ID.");

      if (kyc?.kyc_status === "verified" && kyc.nin_hash) {
        const ninHash = await hashNin(nin);
        if (ninHash !== kyc.nin_hash) throw new Error("That NIN does not match the identity already verified on this account.");
        const selfie = await compressImageFile(selfieFile, 480, 0.6);
        const ninSlip = await compressImageFile(slipFile, 720, 0.55);
        const age = calculateAge(kyc.verified_dob?.toDate ? kyc.verified_dob.toDate() : dateOfBirth);
        await setDoc(doc(db, "kyc_submissions", currentUser.uid), {
          uid: currentUser.uid,
          nin_hash: kyc.nin_hash,
          nin_last4: nin.slice(-4),
          full_name: kyc.verified_full_name,
          date_of_birth: kyc.verified_dob,
          age_at_submission: age,
          selfie_data_url: selfie,
          nin_slip_data_url: ninSlip,
          nin_pattern_ok: true,
          nin_registry_reserved: true,
          kyc_status: "verified",
          verification_method: "spark_dob_age_gate",
          nimc_verified: false,
          created_at: submission?.created_at || serverTimestamp(),
          updated_at: serverTimestamp()
        });
        const verifiedDob = kyc.verified_dob?.toDate ? kyc.verified_dob : Timestamp.fromDate(dateOfBirth);
        identity = { ninHash: kyc.nin_hash, fullName: kyc.verified_full_name, verifiedDob, dateOfBirth, selfie, ninSlip };
      } else {
        identity = await persistSparkKyc({ nin, fullName, dateOfBirth, selfieFile, ninSlipFile });
        identity.verifiedDob = Timestamp.fromDate(dateOfBirth);
      }
      await loadKycState();
    }

    const bankCode = String(document.getElementById("payout-gate-bank-code")?.value || "").trim();
    const accountNumber = String(document.getElementById("payout-gate-account-number")?.value || "").replace(/\D/g, "");
    const accountName = String(document.getElementById("payout-gate-account-name")?.value || "").trim().replace(/\s+/g, " ");
    if (!/^\d{3,6}$/.test(bankCode) || !/^\d{10}$/.test(accountNumber) || accountName.length < 3) {
      throw new Error("Select your bank, enter a 10-digit NUBAN, and type the account name.");
    }
    if (normalizedName(accountName) !== normalizedName(identity.fullName)) {
      throw new Error("The bank account name must match your verified NIN name.");
    }
    await updateDoc(doc(db, "seller_kyc", currentUser.uid), {
      payout_bank_code: bankCode,
      payout_account_number: accountNumber,
      payout_account_name: accountName,
      payout_verified_at: serverTimestamp()
    });
    await createPayoutRequest(order, identity, { bankCode, accountNumber, accountName });
  } catch (error) {
    setPayoutGateFeedback(error.message || "Could not request this payout.");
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
  loadClaimPaymentSettings();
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
    claimPlan: String(document.getElementById("claim-plan")?.value || "free_claim"),
    paymentReference: String(document.getElementById("claim-payment-reference")?.value || "").trim(),
    paymentProofUrl: String(document.getElementById("claim-payment-proof")?.value || "").trim(),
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
  if (form.paymentProofUrl && !/^https:\/\/\S+$/i.test(form.paymentProofUrl)) {
    setInlineFeedback("claim-verify-feedback", "Payment proof link must start with https://.");
    return;
  }
  setInlineFeedback("claim-verify-feedback", "Submitting your claim for admin review…", "success");
  try {
    await submitClaimRequest({
      ...currentClaim,
      claimantName: form.claimantName,
      claimantRole: form.claimantRole,
      claimantPhone: form.claimantPhone,
      claimPlan: form.claimPlan,
      paymentReference: form.paymentReference,
      paymentProofUrl: form.paymentProofUrl,
      cacDocumentUrl: form.cacDocumentUrl,
      message: form.message
    });
    clearPendingClaim();
    currentClaim = null;
    document.getElementById("claim-verify-panel")?.classList.add("hidden");
    updateClaimTrustPreview();
    showToast("Claim Submitted · Profile Still Free", "An admin will review and hand the shop to your account. Your Trust Card keeps the Pending Verification stamp until the badge is activated.");
    window.renderClaimPaymentInstructions?.();
  } catch (error) {
    setInlineFeedback("claim-verify-feedback", error.message || "Could not submit your claim.");
  }
};

// --- Module 5: seller inventory -------------------------------------------

window.previewProductPhoto = async (event) => {
  const file = event.target.files?.[0];
  const preview = document.getElementById("product-photo-preview");
  if (!file || !preview) return;
  preview.src = await compressImageFile(file, 320, 0.7);
  preview.classList.remove("hidden");
};

async function loadProfileProducts(business) {
  const container = document.getElementById("profile-products");
  if (!container || !business?.id) return;
  try {
    const snapshot = await getDocs(query(
      collection(db, "products"),
      where("business_id", "==", business.id),
      limit(MAX_OWNER_PRODUCTS)
    ));
    const products = snapshot.docs
      .map(item => ({ id: item.id, ...item.data() }))
      .filter(product => product.status === "active" && product.in_stock !== false);
    container.innerHTML = products.length
      ? `<div class="mb-2 flex items-center justify-between"><h4 class="text-xs font-extrabold text-slate-900">Products & Services</h4><span class="text-[10px] font-semibold text-slate-400">${products.length} listed</span></div>
         <div class="grid grid-cols-2 gap-2">${products.map(product => `
           <article class="overflow-hidden rounded-xl border border-slate-200 bg-white">
             ${(product.image_url || product.image_urls?.[0]) ? `<img src="${escapeHtml(product.image_url || product.image_urls[0])}" alt="${escapeHtml(product.title || "Product")}" loading="lazy" class="h-24 w-full object-cover" />` : ""}
             <div class="p-2">
               <p class="line-clamp-2 text-[11px] font-extrabold text-slate-900">${escapeHtml(product.title || "Product")}</p>
               <p class="mt-0.5 text-xs font-extrabold text-emerald-700">${formatNaira(product.price)}</p>
               <p class="mt-0.5 line-clamp-2 text-[10px] text-slate-500">${escapeHtml(product.description || "")}</p>
             </div>
           </article>`).join("")}</div>`
      : "";
  } catch (error) {
    container.innerHTML = `<p class="text-[11px] text-slate-400">Products could not be loaded.</p>`;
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
        ${(product.image_url || product.image_urls?.[0]) ? `<img src="${escapeHtml(product.image_url || product.image_urls[0])}" alt="${escapeHtml(product.title)}" class="h-16 w-20 rounded-lg object-cover border" />` : ""}
        <div class="min-w-0 flex-1">
          <p class="text-xs font-extrabold text-slate-900 truncate">${escapeHtml(product.title)}</p>
          <p class="text-[11px] text-slate-500">${formatNaira(product.price)} · ${escapeHtml(product.condition)} · expires ${new Date(timestampMillis(product.expires_at)).toLocaleDateString("en-NG")}</p>
          <span class="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${statusClass}">${escapeHtml(product.status)}</span>
          <span class="ml-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-700">${product.in_stock === false ? "Sold Out" : "In Stock"}</span>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="editProductListing('${escapeHtml(product.id)}')" class="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[10px] font-bold text-blue-800">Edit</button>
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
  ["product-title", "product-price", "product-category", "product-desc", "product-photo"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  document.getElementById("product-photo-preview")?.classList.add("hidden");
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
  if (!file && !editingProductId) {
    setInlineFeedback("product-feedback", "Add a product photo.");
    return;
  }
  if (sellerKyc?.kyc_status !== "verified" && !ownerBusinessClaimed) {
    setInlineFeedback("product-feedback", "Claim this shop or complete the 17+ NIN age gate before posting inventory.");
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
    const compressed = file ? await compressImageFile(file, 700, 0.6) : editingProductImage;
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
    const now = Date.now();
    const kycStatus = sellerKyc?.kyc_status === "verified" ? "verified" : "claimed_owner";
    const productKycStatus = kycStatus === "verified" ? "verified" : "claimed_owner";
    const editable = {
      title,
      description,
      price,
      currency: "NGN",
      category,
      condition,
      image_urls: file ? [compressed] : existing.image_urls,
      image_url: file ? compressed : (existing.image_url || existing.image_urls?.[0] || ""),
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
      await addDoc(collection(db, "products"), {
        ...editable,
        business_id: businessRef.id,
        sellerUid: currentUser.uid,
        business_name: String(business.name || "").slice(0, 160),
        business_city: String(business.hub || business.city || business.state || "").slice(0, 80),
        business_address: String(business.address || "").slice(0, 240),
        business_trust_status: ["probation", "verified", "suspended"].includes(business.trust_status) ? business.trust_status : "probation",
        in_stock: true,
        expires_at: Timestamp.fromMillis(now + PRODUCT_EXPIRY_MS),
        created_at: serverTimestamp()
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

function productIsEscrowOnly(product) {
  const business = productSeller(product);
  if (!business) return product.business_trust_status !== "verified";
  const completed = Number(business.completed_escrow_count ?? 0);
  return (business.trust_status || "probation") !== "verified" || completed < 3;
}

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

window.renderProductsFeed = () => {
  const grid = document.getElementById("products-feed-grid");
  const empty = document.getElementById("products-feed-empty");
  if (!grid) return;
  const search = String(document.getElementById("product-search")?.value || "").toLowerCase();
  const city = String(document.getElementById("product-filter-city")?.value || "");
  const condition = String(document.getElementById("product-filter-condition")?.value || "");
  const visible = feedProducts.filter(product => {
    const business = productSeller(product);
    const haystack = `${product.title} ${product.category} ${product.description} ${business?.name || product.business_name || ""}`.toLowerCase();
    return (!search || haystack.includes(search))
      && (!city || product.business_city === city)
      && (!condition || product.condition === condition);
  });
  empty?.classList.toggle("hidden", visible.length > 0);
  grid.innerHTML = visible.map(product => {
    const business = productSeller(product);
    const sellerName = business?.name || product.business_name || "Verified seller";
    const escrowOnly = productIsEscrowOnly(product);
    return `
      <article class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        ${(product.image_url || product.image_urls?.[0]) ? `<img src="${escapeHtml(product.image_url || product.image_urls[0])}" alt="${escapeHtml(product.title)}" loading="lazy" class="h-40 w-full object-cover border-b border-slate-100" />` : ""}
        <div class="p-3 flex-1 flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">${escapeHtml(product.condition)}</span>
            <span class="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">🛡️ Escrow</span>
          </div>
          <h3 class="text-sm font-extrabold text-slate-900 leading-snug">${escapeHtml(product.title)}</h3>
          <p class="text-lg font-extrabold text-slate-900">${formatNaira(product.price)}</p>
          <p class="text-[11px] text-slate-500">${escapeHtml(sellerName)} · ${escapeHtml(product.business_city || "Nigeria")}</p>
          ${business ? renderTrustLedger(business, { compact: true }) : ""}
          ${escrowOnly ? '<p class="rounded-lg bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800">New seller · Escrow only until 3 completed sales</p>' : ""}
          <div class="mt-auto grid grid-cols-1 gap-2 pt-1">
            <button type="button" data-product-escrow="${escapeHtml(product.id)}" class="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700">Pay via Escrow</button>
            ${escrowOnly
              ? '<button type="button" disabled class="w-full rounded-xl bg-slate-100 py-2.5 text-xs font-extrabold text-slate-400">WhatsApp locked in probation</button>'
              : `<button type="button" data-product-whatsapp="${escapeHtml(product.id)}" class="w-full rounded-xl border border-emerald-300 bg-emerald-50 py-2.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100">WhatsApp Seller</button>`}
          </div>
        </div>
      </article>
    `;
  }).join("");
};

function attachProductFeedHandlers() {
  const grid = document.getElementById("products-feed-grid");
  if (!grid || grid.dataset.handlersAttached) return;
  grid.dataset.handlersAttached = "true";
  grid.addEventListener("click", (event) => {
    const escrowButton = event.target.closest("[data-product-escrow]");
    if (escrowButton) {
      event.preventDefault();
      const product = feedProducts.find(item => item.id === escrowButton.dataset.productEscrow);
      if (product) window.openEscrowModal(product.business_id, { product });
      return;
    }
    const whatsappButton = event.target.closest("[data-product-whatsapp]");
    if (whatsappButton) {
      event.preventDefault();
      const product = feedProducts.find(item => item.id === whatsappButton.dataset.productWhatsapp);
      if (!product) return;
      trackContactClick(product.business_id, "whatsapp_click");
      const business = productSeller(product);
      const phone = listingPhone(business || {});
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
  const directoryTab = document.getElementById("nav-tab-directory");
  const feedTab = document.getElementById("nav-tab-feed");
  if (directoryTab) {
    directoryTab.className = showFeed
      ? "rounded-lg bg-white/10 px-3 py-1.5 text-xs font-extrabold text-slate-200 hover:bg-white/20 transition"
      : "rounded-lg bg-white px-3 py-1.5 text-xs font-extrabold text-[#0B132B] shadow-sm transition";
    directoryTab.setAttribute("aria-selected", showFeed ? "false" : "true");
  }
  if (feedTab) {
    feedTab.className = showFeed
      ? "rounded-lg bg-white px-3 py-1.5 text-xs font-extrabold text-[#0B132B] shadow-sm transition"
      : "rounded-lg bg-white/10 px-3 py-1.5 text-xs font-extrabold text-slate-200 hover:bg-white/20 transition";
    feedTab.setAttribute("aria-selected", showFeed ? "true" : "false");
  }
  if (showFeed) {
    attachProductFeedHandlers();
    loadProductsFeed();
  }
};

// ---------------------------------------------------------------------------
// SwiftFind Escrow checkout (Paystack inline, 3% platform fee, min ₦400, max ₦5,000, release PIN)
// ---------------------------------------------------------------------------

let escrowBusiness = null;
let escrowProduct = null;

// Canonical escrow ledger statuses. Legacy orders written before this upgrade
// used lowercase values, so reads normalise them instead of failing.
const ESCROW_STATUS = Object.freeze({
  HELD: "HELD_IN_ESCROW",
  DELIVERY_CONFIRMED: "DELIVERY_CONFIRMED",
  RELEASED: "RELEASED"
});

const ESCROW_LEGACY_STATUS = Object.freeze({
  paid_in_escrow: ESCROW_STATUS.HELD,
  ready_for_payout: ESCROW_STATUS.DELIVERY_CONFIRMED,
  paid_out: ESCROW_STATUS.RELEASED
});

function normalizeEscrowStatus(status) {
  return ESCROW_LEGACY_STATUS[status] || status || "";
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function generateEscrowPin() {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return String(1000 + (buffer[0] % 9000));
}

function escrowFeeFor(itemPriceNgn) {
  const price = Math.max(0, Math.round(Number(itemPriceNgn) || 0));
  return Math.min(ESCROW_FEE_CAP_NGN, Math.max(ESCROW_FEE_MIN_NGN, Math.round(price * ESCROW_FEE_RATE)));
}

function rememberPendingEscrow(order) {
  try {
    localStorage.setItem(ESCROW_PENDING_KEY, JSON.stringify(order));
  } catch (error) {
    console.warn("Could not persist escrow order locally:", error);
  }
}

function readPendingEscrow() {
  try {
    const raw = localStorage.getItem(ESCROW_PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function clearPendingEscrow() {
  try {
    localStorage.removeItem(ESCROW_PENDING_KEY);
  } catch (error) {
    console.warn("Could not clear pending escrow order:", error);
  }
}

async function resolveOwnerBusinessRef() {
  const ownRef = doc(db, "businesses", currentUser.uid);
  const ownSnap = await getDoc(ownRef);
  if (ownSnap.exists()) return ownRef;
  const claimed = await getDocs(query(
    collection(db, "businesses"),
    where("ownerUid", "==", currentUser.uid),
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

window.openEscrowModal = (businessId, options = {}) => {
  const modal = document.getElementById("escrow-modal");
  const business = findDirectoryBusiness(businessId);
  if (!modal || !business) {
    showToast("Shop Not Loaded", "Refresh the page and try again.", "error");
    return;
  }
  if (businessTrustState(business) === TRUST_STATES.SUSPENDED) {
    showToast("Vendor Suspended", "Escrow is disabled for suspended or flagged vendors. Report the listing instead.", "error");
    return;
  }
  escrowBusiness = business;
  escrowProduct = options.product || null;
  const nameEl = document.getElementById("escrow-business-name");
  const marketEl = document.getElementById("escrow-business-market");
  const titleEl = document.getElementById("escrow-item-title");
  if (nameEl) nameEl.textContent = business.name || "This shop";
  if (marketEl) marketEl.textContent = `${businessMarketLabel(business)} • ${business.category || ""}`;
  if (titleEl) {
    titleEl.textContent = escrowProduct ? `Item: ${escrowProduct.title}` : "";
    titleEl.classList.toggle("hidden", !escrowProduct);
  }
  const emailInput = document.getElementById("escrow-buyer-email");
  if (emailInput && !emailInput.value) emailInput.value = currentUser?.email || "";
  const buyerNameInput = document.getElementById("escrow-buyer-name");
  if (buyerNameInput && !buyerNameInput.value) buyerNameInput.value = currentUser?.displayName || "";
  const priceInput = document.getElementById("escrow-item-price");
  if (priceInput) priceInput.value = escrowProduct ? String(escrowProduct.price) : "";
  const trackingEl = document.getElementById("escrow-tracking-id");
  if (trackingEl) trackingEl.textContent = "";
  const feedback = document.getElementById("escrow-feedback");
  if (feedback) feedback.classList.add("hidden");
  const pinPanel = document.getElementById("escrow-pin-panel");
  if (pinPanel) pinPanel.classList.add("hidden");
  const payPanel = document.getElementById("escrow-pay-panel");
  if (payPanel) payPanel.classList.remove("hidden");
  const confirmPanel = document.getElementById("escrow-confirm-panel");
  if (confirmPanel) confirmPanel.classList.add("hidden");
  trackContactClick(business.id, "escrow_click");
  updateEscrowSummary();
  modal.classList.remove("hidden");
};

window.closeEscrowModal = () => {
  document.getElementById("escrow-modal")?.classList.add("hidden");
};

window.openEscrowExplainer = () => {
  document.getElementById("escrow-explainer-modal")?.classList.remove("hidden");
};

window.closeEscrowExplainer = () => {
  document.getElementById("escrow-explainer-modal")?.classList.add("hidden");
};

window.startBuyerSafetySearch = () => {
  window.showView("home");
  switchMarketplaceView("directory");
  const search = document.getElementById("search-input");
  search?.scrollIntoView({ behavior: "smooth", block: "center" });
  search?.focus();
};

window.showEscrowConfirm = () => {
  document.getElementById("escrow-modal")?.classList.remove("hidden");
  const payPanel = document.getElementById("escrow-pay-panel");
  const confirmPanel = document.getElementById("escrow-confirm-panel");
  const pinPanel = document.getElementById("escrow-pin-panel");
  if (payPanel) payPanel.classList.add("hidden");
  if (pinPanel) pinPanel.classList.add("hidden");
  if (confirmPanel) confirmPanel.classList.remove("hidden");
  const pending = readPendingEscrow();
  const orderInput = document.getElementById("escrow-confirm-order");
  if (orderInput && pending?.orderId && !orderInput.value) orderInput.value = pending.orderId;
};

function setEscrowFeedback(message, tone = "error") {
  const feedback = document.getElementById("escrow-feedback");
  if (!feedback) return;
  feedback.textContent = message;
  feedback.className = `mt-3 text-xs font-semibold rounded-lg px-3 py-2 text-center ${
    tone === "success" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
  }`;
}

function updateEscrowSummary() {
  const feeLabel = document.getElementById("escrow-fee-label");
  if (feeLabel) feeLabel.textContent = `SwiftFind escrow fee (${ESCROW_PLATFORM_FEE_PERCENT}% · min ₦${ESCROW_FEE_MIN_NGN.toLocaleString("en-NG")} · max ₦${ESCROW_FEE_CAP_NGN.toLocaleString("en-NG")})`;
  const input = document.getElementById("escrow-item-price");
  const itemEl = document.getElementById("escrow-summary-item");
  const feeEl = document.getElementById("escrow-summary-fee");
  const totalEl = document.getElementById("escrow-summary-total");
  const price = Math.round(Number(input?.value || 0));
  const fee = Number.isFinite(price) && price > 0 ? escrowFeeFor(price) : 0;
  const naira = (value) => `₦${Number(value || 0).toLocaleString("en-NG")}`;
  if (itemEl) itemEl.textContent = naira(price);
  if (feeEl) feeEl.textContent = naira(fee);
  if (totalEl) totalEl.textContent = naira(price + fee);
}

// Inline oninput handlers live outside the module scope, so the summary updater
// has to be reachable from the markup.
window.updateEscrowSummary = updateEscrowSummary;

window.startEscrowCheckout = async () => {
  if (!currentUser) {
    showToast("Sign In Required", "Escrow orders are tied to your account so only you can confirm delivery.", "error");
    window.openAuth(true);
    return;
  }
  const business = escrowBusiness;
  if (!business?.id) {
    showToast("Shop Not Loaded", "Refresh the page and try again.", "error");
    return;
  }
  if (businessTrustState(business) === TRUST_STATES.SUSPENDED) {
    setEscrowFeedback("This vendor is suspended or flagged. Escrow checkout is disabled.");
    return;
  }
  const priceInput = document.getElementById("escrow-item-price");
  const emailInput = document.getElementById("escrow-buyer-email");
  const buyerName = String(document.getElementById("escrow-buyer-name")?.value || "").trim();
  const deliveryDetails = String(document.getElementById("escrow-delivery-details")?.value || "").trim();
  const itemAmount = Math.round(Number(priceInput?.value || 0));
  const email = String(emailInput?.value || currentUser.email || "").trim();
  if (!Number.isFinite(itemAmount) || itemAmount < ESCROW_MIN_ITEM_NGN) {
    setEscrowFeedback(`Enter the agreed item amount of at least ₦${ESCROW_MIN_ITEM_NGN.toLocaleString("en-NG")}.`);
    return;
  }
  if (itemAmount > ESCROW_MAX_ITEM_NGN) {
    setEscrowFeedback(`Escrow is capped at ₦${ESCROW_MAX_ITEM_NGN.toLocaleString("en-NG")} per order. Contact support for larger deals.`);
    return;
  }
  if (buyerName.length < 2 || buyerName.length > 120) {
    setEscrowFeedback("Enter the buyer's full name (2-120 characters).");
    return;
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    setEscrowFeedback("Enter a valid email address for your Paystack receipt.");
    return;
  }
  if (deliveryDetails.length < 5 || deliveryDetails.length > 600) {
    setEscrowFeedback("Add delivery details: what was agreed, where it goes, and the delivery deadline.");
    return;
  }

  const escrowFee = escrowFeeFor(itemAmount);
  const totalPaid = itemAmount + escrowFee;
  const orderRef = doc(collection(db, "escrow_orders"));
  const trackingId = orderRef.id;
  const reference = createPaystackReference("ESCROW");
  setEscrowFeedback("Opening Paystack checkout…", "success");

  try {
    openPaystackCheckout({
      email,
      amountKobo: totalPaid * 100,
      reference,
      metadata: {
        type: "escrow_order",
        businessId: business.id,
        vendorId: business.id,
        businessName: business.name || "",
        itemAmountNgn: itemAmount,
        escrowFeeNgn: escrowFee,
        totalPaidNgn: totalPaid,
        orderId: orderRef.id,
        trackingId
      },
      onSuccess: async (response) => {
        const paidReference = String(response?.reference || response?.trxref || reference).trim();
        const pin = generateEscrowPin();
        const pinHash = await sha256Hex(`${orderRef.id}:${pin}`);
        await setDoc(orderRef, {
          orderId: orderRef.id,
          trackingId,
          vendorId: business.id,
          businessId: business.id,
          businessName: business.name || "",
          businessCity: businessCityLabel(business),
          ...(escrowProduct ? { itemTitle: escrowProduct.title, productId: escrowProduct.id } : {}),
          buyerUid: currentUser.uid,
          buyerName,
          buyerEmail: email,
          itemAmount,
          escrowFee,
          totalPaid,
          itemPriceNgn: itemAmount,
          feeNgn: escrowFee,
          totalNgn: totalPaid,
          currency: "NGN",
          deliveryDetails,
          paystackReference: paidReference,
          status: ESCROW_STATUS.HELD,
          pinHash,
          createdAt: serverTimestamp(),
          paidAt: serverTimestamp()
        });
        rememberPendingEscrow({ orderId: orderRef.id, businessId: business.id, pin, itemPrice: itemAmount, feeNgn: escrowFee, totalNgn: totalPaid });
        const pinEl = document.getElementById("escrow-pin-value");
        if (pinEl) pinEl.textContent = pin;
        const trackingEl = document.getElementById("escrow-tracking-id");
        if (trackingEl) trackingEl.textContent = trackingId;
        const refEl = document.getElementById("escrow-order-reference");
        if (refEl) refEl.textContent = orderRef.id;
        document.getElementById("escrow-pay-panel")?.classList.add("hidden");
        document.getElementById("escrow-pin-panel")?.classList.remove("hidden");
        setEscrowFeedback("Payment received. Your money is held in escrow until you confirm delivery.", "success");
      },
      onCancel: () => setEscrowFeedback("Checkout closed. Nothing was charged.")
    });
  } catch (error) {
    setEscrowFeedback(error.message || "Could not start Paystack checkout. Please try again.");
  }
};

window.confirmEscrowRelease = async () => {
  if (!currentUser) {
    showToast("Sign In Required", "Sign in with the account that paid for this order.", "error");
    window.openAuth(true);
    return;
  }
  const orderId = String(document.getElementById("escrow-confirm-order")?.value || "").trim();
  const pin = String(document.getElementById("escrow-confirm-pin")?.value || "").trim();
  if (!/^[A-Za-z0-9]{10,60}$/.test(orderId)) {
    setEscrowFeedback("Enter the escrow order ID from your receipt.");
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    setEscrowFeedback("Enter the 4-digit release PIN shown after payment.");
    return;
  }
  try {
    const orderRef = doc(db, "escrow_orders", orderId);
    const snapshot = await getDoc(orderRef);
    if (!snapshot.exists()) {
      setEscrowFeedback("No escrow order found with that ID.");
      return;
    }
    const order = snapshot.data();
    const status = normalizeEscrowStatus(order.status);
    if (order.buyerUid !== currentUser.uid) {
      setEscrowFeedback("This order belongs to a different account.");
      return;
    }
    if (status === ESCROW_STATUS.DELIVERY_CONFIRMED) {
      setEscrowFeedback("Delivery is already confirmed. SwiftFind will release the payout to the shop.", "success");
      return;
    }
    if (status === ESCROW_STATUS.RELEASED) {
      setEscrowFeedback("This order is already released and the shop has been paid.", "success");
      return;
    }
    if (status !== ESCROW_STATUS.HELD) {
      setEscrowFeedback(`This order is ${escrowStatusLabel(order.status)}.`);
      return;
    }
    if (order.pinHash) {
      const candidateHash = await sha256Hex(`${orderId}:${pin}`);
      if (candidateHash !== order.pinHash) {
        setEscrowFeedback("That PIN does not match this order. Check your receipt and try again.");
        return;
      }
    }
    await updateDoc(orderRef, {
      status: ESCROW_STATUS.DELIVERY_CONFIRMED,
      buyerConfirmedAt: serverTimestamp()
    });
    clearPendingEscrow();
    setEscrowFeedback("Delivery confirmed. The shop will be paid out by SwiftFind.", "success");
    document.getElementById("escrow-confirm-panel")?.classList.add("hidden");
  } catch (error) {
    setEscrowFeedback(error.message || "Could not confirm this order. Please try again.");
  }
};

function escrowStatusLabel(status) {
  return {
    [ESCROW_STATUS.HELD]: "HELD_IN_ESCROW · money held",
    [ESCROW_STATUS.DELIVERY_CONFIRMED]: "DELIVERY_CONFIRMED · payout due",
    [ESCROW_STATUS.RELEASED]: "RELEASED · paid to vendor"
  }[normalizeEscrowStatus(status)] || status || "unknown";
}

function escrowStatusPill(status) {
  const normalized = normalizeEscrowStatus(status);
  if (normalized === ESCROW_STATUS.RELEASED) return "bg-slate-100 text-slate-700";
  if (normalized === ESCROW_STATUS.DELIVERY_CONFIRMED) return "bg-emerald-100 text-emerald-800";
  return "bg-amber-100 text-amber-800";
}

window.openEscrowTracking = (orderId = "") => {
  const input = document.getElementById("escrow-track-id");
  const normalized = String(orderId || "").trim();
  if (input && normalized) input.value = normalized;
  const feedback = document.getElementById("escrow-track-feedback");
  if (feedback) feedback.classList.add("hidden");
  document.getElementById("escrow-track-modal")?.classList.remove("hidden");
  if (normalized) window.lookupEscrowOrder();
};

window.closeEscrowTracking = () => {
  document.getElementById("escrow-track-modal")?.classList.add("hidden");
};

function renderEscrowTracking(order) {
  const container = document.getElementById("escrow-track-result");
  if (!container) return;
  const status = normalizeEscrowStatus(order.status);
  const itemAmount = Number(order.itemAmount ?? order.itemPriceNgn ?? 0);
  const escrowFee = Number(order.escrowFee ?? order.feeNgn ?? escrowFeeFor(itemAmount));
  const totalPaid = Number(order.totalPaid ?? order.totalNgn ?? itemAmount + escrowFee);
  const createdLabel = Number.isFinite(timestampMillis(order.createdAt))
    ? new Date(timestampMillis(order.createdAt)).toLocaleString("en-NG")
    : "Just now";
  const steps = [
    { key: ESCROW_STATUS.HELD, label: "Buyer locked funds" },
    { key: ESCROW_STATUS.DELIVERY_CONFIRMED, label: "Delivery confirmed" },
    { key: ESCROW_STATUS.RELEASED, label: "Funds released to vendor" }
  ];
  const orderIndex = steps.findIndex(step => step.key === status);
  container.innerHTML = `
    <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-extrabold text-slate-900">${escapeHtml(order.businessName || "Escrow order")}</p>
        <span class="rounded-full px-2 py-0.5 text-[10px] font-extrabold ${escrowStatusPill(order.status)}">${escapeHtml(escrowStatusLabel(order.status))}</span>
      </div>
      <p class="mt-1 break-all text-[10px] text-slate-500">Tracking ID ${escapeHtml(order.trackingId || order.orderId || order.id)} · Paystack ${escapeHtml(order.paystackReference || "n/a")}</p>
      <p class="mt-1 text-[10px] text-slate-500">Paid ${escapeHtml(createdLabel)}</p>
      <dl class="mt-2 space-y-1 text-[11px] text-slate-700">
        <div class="flex justify-between"><dt>Item amount</dt><dd class="font-bold">${formatNaira(itemAmount)}</dd></div>
        <div class="flex justify-between"><dt>Escrow fee</dt><dd class="font-bold">${formatNaira(escrowFee)}</dd></div>
        <div class="flex justify-between border-t border-slate-200 pt-1"><dt>Total paid</dt><dd class="font-extrabold">${formatNaira(totalPaid)}</dd></div>
      </dl>
      ${order.deliveryDetails ? `<p class="mt-2 text-[11px] text-slate-600"><span class="font-bold">Delivery:</span> ${escapeHtml(order.deliveryDetails)}</p>` : ""}
      <ol class="mt-2 space-y-1 text-[10px] font-bold">
        ${steps.map((step, index) => `<li class="${index <= orderIndex ? "text-emerald-700" : "text-slate-400"}">${index <= orderIndex ? "✅" : "○"} ${escapeHtml(step.label)}</li>`).join("")}
      </ol>
      ${status === ESCROW_STATUS.HELD
        ? `<button type="button" onclick="confirmEscrowDelivery('${escapeHtml(order.id)}')" class="mt-3 w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700">Confirm Delivery</button>
           <p class="mt-1 text-center text-[10px] text-slate-500">Only tap this after the item or service has been delivered as agreed.</p>`
        : status === ESCROW_STATUS.DELIVERY_CONFIRMED
          ? '<p class="mt-3 rounded-lg bg-emerald-50 px-2 py-1.5 text-center text-[10px] font-bold text-emerald-800">Delivery confirmed. SwiftFind is releasing the payout to the vendor.</p>'
          : '<p class="mt-3 rounded-lg bg-slate-100 px-2 py-1.5 text-center text-[10px] font-bold text-slate-700">Payout released. This escrow order is closed.</p>'}
    </div>
  `;
}

window.lookupEscrowOrder = async () => {
  const orderId = String(document.getElementById("escrow-track-id")?.value || "").trim();
  const feedback = document.getElementById("escrow-track-feedback");
  const showFeedback = (message, tone = "error") => {
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `mt-3 rounded-lg px-3 py-2 text-center text-xs font-semibold ${
      tone === "success" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
    }`;
    feedback.classList.remove("hidden");
  };
  if (!/^[A-Za-z0-9]{10,60}$/.test(orderId)) {
    showFeedback("Enter the escrow tracking ID from your receipt.");
    return;
  }
  if (!currentUser) {
    showFeedback("Sign in with the account that paid for this order.");
    window.openAuth(false);
    return;
  }
  try {
    const snapshot = await getDoc(doc(db, "escrow_orders", orderId));
    if (!snapshot.exists()) {
      showFeedback("No escrow order found with that tracking ID.");
      return;
    }
    const order = { id: snapshot.id, ...snapshot.data() };
    if (isAuthorizedAdmin(currentUser) || order.buyerUid === currentUser.uid) {
      renderEscrowTracking(order);
      showFeedback("Order loaded.", "success");
    } else {
      showFeedback("This escrow order belongs to a different buyer account.");
    }
  } catch (error) {
    showFeedback(error.message || "Could not load this escrow order.");
  }
};

window.confirmEscrowDelivery = async (orderId) => {
  const feedback = document.getElementById("escrow-track-feedback");
  const showFeedback = (message, tone = "error") => {
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = `mt-3 rounded-lg px-3 py-2 text-center text-xs font-semibold ${
      tone === "success" ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
    }`;
    feedback.classList.remove("hidden");
  };
  if (!currentUser) {
    window.openAuth(false);
    return;
  }
  try {
    const orderRef = doc(db, "escrow_orders", orderId);
    const snapshot = await getDoc(orderRef);
    if (!snapshot.exists()) {
      showFeedback("No escrow order found with that tracking ID.");
      return;
    }
    const order = snapshot.data();
    if (order.buyerUid !== currentUser.uid) {
      showFeedback("Only the buyer who paid can confirm delivery.");
      return;
    }
    const status = normalizeEscrowStatus(order.status);
    if (status !== ESCROW_STATUS.HELD) {
      showFeedback(`This order is ${escrowStatusLabel(order.status)}.`, status === ESCROW_STATUS.RELEASED ? "success" : "error");
      return;
    }
    await updateDoc(orderRef, {
      status: ESCROW_STATUS.DELIVERY_CONFIRMED,
      buyerConfirmedAt: serverTimestamp()
    });
    clearPendingEscrow();
    renderEscrowTracking({ id: orderId, ...order, status: ESCROW_STATUS.DELIVERY_CONFIRMED });
    showFeedback("Delivery confirmed. SwiftFind will release the payout to the vendor.", "success");
    window.renderLiveDirectory();
  } catch (error) {
    showFeedback(error.message || "Could not confirm delivery for this order.");
  }
};

window.renderAdminEscrowPayouts = async function () {
  if (!isAuthorizedAdmin(currentUser)) return;
  const container = document.getElementById("admin-escrow-payouts");
  if (!container) return;
  try {
    const [snapshot, requestsSnap, kycSnap] = await Promise.all([
      getDocs(query(
        collection(db, "escrow_orders"),
        where("status", "in", [
          ESCROW_STATUS.HELD,
          ESCROW_STATUS.DELIVERY_CONFIRMED,
          "paid_in_escrow",
          "ready_for_payout"
        ]),
        limit(40)
      )),
      getDocs(query(
        collection(db, "payout_requests"),
        where("status", "==", "pending_admin_release"),
        limit(100)
      )).catch(() => ({ docs: [] })),
      getDocs(collection(db, "seller_kyc")).catch(() => ({ docs: [] }))
    ]);
    const payoutRequests = new Map(requestsSnap.docs.map(item => [item.id, item.data()]));
    const kycBySeller = new Map(kycSnap.docs.map(item => [item.id, item.data()]));
    const orders = snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
      .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt));
    if (!orders.length) {
      container.innerHTML = `<p class="text-xs text-slate-500 py-2">No escrow orders are waiting for payout.</p>`;
      return;
    }
    container.innerHTML = orders.map((order) => {
      const request = payoutRequests.get(order.id);
      const kyc = kycBySeller.get(order.buyerUid) || kycBySeller.get(order.vendorId) || kycBySeller.get(order.businessId);
      const bankCode = request?.bank_code || kyc?.payout_bank_code || "";
      const accountNumber = String(request?.account_number || kyc?.payout_account_number || "");
      const accountName = request?.account_name || kyc?.payout_account_name || request?.verified_full_name || kyc?.verified_full_name || "";
      const bankLabel = bankCode && accountNumber
        ? `Payout bank: ${escapeHtml(bankCode)} ****${escapeHtml(accountNumber.slice(-4))} · ${escapeHtml(accountName || "name on file")}`
        : "Vendor payout bank details missing — complete the payout gate first.";
      const status = normalizeEscrowStatus(order.status);
      return `
      <div class="rounded-xl border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-bold text-slate-900 truncate">${escapeHtml(order.businessName || "Shop")} · ${escapeHtml(order.businessCity || "")}</div>
          <div class="text-[11px] text-slate-500">Item ${formatNaira(order.itemAmount ?? order.itemPriceNgn)} · fee ${formatNaira(order.escrowFee ?? order.feeNgn)} · total ${formatNaira(order.totalPaid ?? order.totalNgn)}</div>
          <div class="text-[10px] font-bold ${escrowStatusPill(order.status)} inline-block rounded-full px-2 py-0.5">${escapeHtml(escrowStatusLabel(order.status))}</div>
          <div class="text-[10px] ${bankCode ? "text-emerald-700" : "text-amber-700"}">${bankLabel}</div>
          <div class="text-[10px] text-slate-400">Order ${escapeHtml(order.id)} · buyer ${escapeHtml(order.buyerEmail || "")} · ref ${escapeHtml(order.paystackReference || "")}</div>
          ${request ? '<div class="text-[10px] text-emerald-700">NIN slip + selfie on file for this payout.</div>' : ""}
        </div>
        ${status === ESCROW_STATUS.DELIVERY_CONFIRMED
          ? `<button type="button" onclick="markEscrowReleased('${escapeHtml(order.id)}')" class="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-3 py-2 rounded-lg">Mark Released</button>`
          : `<span class="text-[10px] font-bold text-amber-700">Awaiting buyer delivery confirmation</span>`}
      </div>`;
    }).join("");
  } catch (error) {
    container.innerHTML = `<p class="text-xs text-rose-600">Could not load escrow orders: ${escapeHtml(error.message)}</p>`;
  }
};

window.markEscrowReleased = async (orderId) => {
  if (!isAuthorizedAdmin(currentUser)) return;
  try {
    const orderRef = doc(db, "escrow_orders", orderId);
    const snapshot = await getDoc(orderRef);
    if (!snapshot.exists()) throw new Error("This escrow order no longer exists.");
    const order = snapshot.data();
    await updateDoc(orderRef, {
      status: ESCROW_STATUS.RELEASED,
      releasedAt: serverTimestamp()
    });
    const requestRef = doc(db, "payout_requests", orderId);
    const requestSnap = await getDoc(requestRef);
    if (requestSnap.exists()) {
      await updateDoc(requestRef, {
        status: "released",
        reviewedAt: serverTimestamp(),
        paidAt: serverTimestamp(),
        adminNote: "Released from the SwiftFind escrow release center"
      });
    }
    if (order.businessId) {
      const businessRef = doc(db, "businesses", order.businessId);
      const businessSnap = await getDoc(businessRef);
      if (businessSnap.exists()) {
        const business = businessSnap.data();
        const completed = Number(business.completed_escrow_count || 0) + 1;
        await updateDoc(businessRef, {
          completed_escrow_count: completed,
          trust_status: completed >= 3 ? "verified" : (business.trust_status || "probation"),
          last_completed_escrow_at: serverTimestamp()
        });
      }
    }
    showToast("Payout Released", "The seller payout was recorded, marked RELEASED and the public escrow ledger was updated.");
    window.renderAdminEscrowPayouts();
    window.renderLiveDirectory();
  } catch (error) {
    showToast("Could Not Release Payout", error.message, "error");
  }
};

window.markEscrowPaidOut = window.markEscrowReleased;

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

function normalizeClaimPaymentSettings(data = {}) {
  const numberOr = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    paystackPaymentLink: isValidHttpsUrl(data.paystackPaymentLink) ? data.paystackPaymentLink : "",
    flutterwavePaymentLink: isValidHttpsUrl(data.flutterwavePaymentLink) ? data.flutterwavePaymentLink : "",
    bankName: String(data.bankName || "").slice(0, 120),
    bankAccountName: String(data.bankAccountName || "").slice(0, 120),
    bankAccountNumber: String(data.bankAccountNumber || "").replace(/[^0-9]/g, "").slice(0, 20),
    paymentNote: String(data.paymentNote || DEFAULT_CLAIM_PAYMENT_SETTINGS.paymentNote).slice(0, 500),
    verifiedBadgePriceNgn: numberOr(data.verifiedBadgePriceNgn, DEFAULT_CLAIM_PAYMENT_SETTINGS.verifiedBadgePriceNgn),
    featuredBadgePriceNgn: numberOr(data.featuredBadgePriceNgn, DEFAULT_CLAIM_PAYMENT_SETTINGS.featuredBadgePriceNgn)
  };
}

async function loadClaimPaymentSettings({ force = false } = {}) {
  if (claimPaymentSettings && !force) return claimPaymentSettings;
  try {
    const snapshot = await getDoc(doc(db, "admin_settings", CLAIM_PAYMENT_SETTINGS_DOC));
    claimPaymentSettings = normalizeClaimPaymentSettings(snapshot.exists() ? snapshot.data() : {});
  } catch (error) {
    console.warn("Could not load claim payment settings:", error);
    claimPaymentSettings = normalizeClaimPaymentSettings({});
  }
  window.renderClaimPaymentInstructions?.();
  return claimPaymentSettings;
}

function claimPlanPriceNgn(plan, settings = claimPaymentSettings || DEFAULT_CLAIM_PAYMENT_SETTINGS) {
  if (plan === "featured_badge") return Number(settings.featuredBadgePriceNgn) || DEFAULT_CLAIM_PAYMENT_SETTINGS.featuredBadgePriceNgn;
  if (plan === "verified_badge") return Number(settings.verifiedBadgePriceNgn) || DEFAULT_CLAIM_PAYMENT_SETTINGS.verifiedBadgePriceNgn;
  return 0;
}

window.renderClaimPaymentInstructions = () => {
  const container = document.getElementById("claim-payment-instructions");
  if (!container) return;
  const plan = document.getElementById("claim-plan")?.value || "free_claim";
  const settings = claimPaymentSettings || normalizeClaimPaymentSettings({});
  if (plan === "free_claim") {
    container.innerHTML = `<p class="text-[11px] font-semibold text-emerald-800">Free claim: ₦0. Your profile and Trust Card stay free forever; the badge is optional.</p>`;
    return;
  }
  const price = claimPlanPriceNgn(plan, settings);
  const links = [
    settings.paystackPaymentLink
      ? `<a href="${escapeHtml(settings.paystackPaymentLink)}" target="_blank" rel="noopener noreferrer" class="rounded-lg bg-sky-600 px-3 py-2 text-[11px] font-bold text-white">Pay with Paystack</a>`
      : "",
    settings.flutterwavePaymentLink
      ? `<a href="${escapeHtml(settings.flutterwavePaymentLink)}" target="_blank" rel="noopener noreferrer" class="rounded-lg bg-orange-600 px-3 py-2 text-[11px] font-bold text-white">Pay with Flutterwave</a>`
      : ""
  ].filter(Boolean).join("");
  const bank = settings.bankName || settings.bankAccountNumber
    ? `<p class="mt-2 text-[11px] text-slate-700"><strong>Bank transfer:</strong> ${escapeHtml(settings.bankName || "Bank")} · ${escapeHtml(settings.bankAccountName || "Account name pending")} · <span class="font-mono font-bold">${escapeHtml(settings.bankAccountNumber || "Number pending")}</span></p>`
    : "";
  container.innerHTML = `
    <div class="space-y-2">
      <p class="text-[11px] font-bold text-slate-900">${escapeHtml((CLAIM_PLANS.find(item => item.id === plan) || CLAIM_PLANS[1]).label)} · ₦${price.toLocaleString("en-NG")}</p>
      ${links ? `<div class="flex flex-wrap gap-2">${links}</div>` : `<p class="text-[11px] font-semibold text-amber-800">Payment link is being configured. Pay to the bank details below and paste your reference.</p>`}
      ${bank}
      <p class="text-[10px] text-slate-500">${escapeHtml(settings.paymentNote)}</p>
    </div>
  `;
};

async function submitClaimRequest(payload) {
  if (!currentUser || !payload?.businessId) return false;
  const phone = sanitizeInternationalPhone(payload.claimantPhone);
  if (!phone) throw new Error("Enter a valid WhatsApp number with your country code, e.g. +2348031234567 or +233201234567.");
  const businessId = String(payload.businessId);
  const claimantName = String(payload.claimantName || payload.name || "").trim().slice(0, 120);
  if (claimantName.length < 2) throw new Error("Enter the name of the person claiming this listing.");
  const claimantRole = CLAIM_ROLES.some(item => item.id === payload.claimantRole) ? payload.claimantRole : "owner";
  const claimPlan = CLAIM_PLANS.some(item => item.id === payload.claimPlan) ? payload.claimPlan : "free_claim";
  const paymentReference = String(payload.paymentReference || "").trim().slice(0, 200);
  const paymentProofUrl = String(payload.paymentProofUrl || "").trim().slice(0, 500);
  if (paymentProofUrl && !isValidHttpsUrl(paymentProofUrl)) {
    throw new Error("Payment proof link must start with https://.");
  }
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
    claimPlan,
    paymentReference,
    paymentProofUrl,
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
window.startBusinessClaim = async (businessId, name, hub, category) => {
  currentClaim = { businessId, name, hub, category };
  try {
    localStorage.setItem(CLAIM_REQUEST_KEY, JSON.stringify(currentClaim));
  } catch (err) {
    showToast("Could Not Save Claim Details", err.message, "error");
    return;
  }
  if (!currentUser) {
    window.openAuth(true);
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

function claimPlanLabel(plan) {
  return (CLAIM_PLANS.find(item => item.id === plan) || CLAIM_PLANS[0]).label;
}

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
      const planLabel = claimPlanLabel(request.claimPlan || "free_claim");
      const paymentLine = request.paymentReference
        ? ` · Ref: <span class="font-mono">${escapeHtml(request.paymentReference)}</span>`
        : "";
      return `
        <div class="rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900 truncate">${escapeHtml(request.businessName || "Listing")}</div>
              <div class="mt-0.5 text-[11px] text-slate-600">${escapeHtml(request.claimantName || "Name not supplied")} · ${escapeHtml(claimRoleLabel(request.claimantRole || "owner"))}${phone ? ` · <a href="https://wa.me/${phone}" target="_blank" rel="noopener noreferrer" class="font-semibold text-emerald-700 underline">WhatsApp</a>` : ""}</div>
              <div class="text-[11px] text-slate-500 truncate">${escapeHtml(request.claimantEmail || "")} · listing ${escapeHtml(request.businessId || "")}</div>
              <div class="mt-1 text-[11px] font-semibold text-amber-800">${escapeHtml(planLabel)}${paymentLine}${request.paymentProofUrl ? ` · <a href="${escapeHtml(request.paymentProofUrl)}" target="_blank" rel="noopener noreferrer" class="text-blue-700 underline">Payment proof</a>` : ""}</div>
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
    const claimData = claimSnap.exists() ? claimSnap.data() : {};
    const featured = claimData.claimPlan === "featured_badge" && grantBadge !== false;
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
      topVerifiedPaymentStatus: "claim_approved",
      topVerifiedPaymentAt: serverTimestamp(),
      topVerifiedGrantedBy: currentUser.email || currentUser.uid,
      trust_status: "verified",
      ...(featured ? {
        featured: true,
        isFeatured: true,
        featuredSince: Timestamp.fromMillis(now),
        featuredUntil: Timestamp.fromMillis(now + TOP_VERIFIED_DAYS_MS)
      } : {})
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
document.getElementById("escrow-item-price")?.addEventListener("input", updateEscrowSummary);

document.getElementById("buyer-request-city")?.addEventListener("change", updateBuyerRequestCityLabel);
document.getElementById("buyer-request-modal")?.addEventListener("click", (event) => {
  if (event.target.id === "buyer-request-modal") window.closeBuyerRequestModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.closeBuyerRequestModal();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" })
      .catch((error) => console.warn("SwiftFind service worker registration failed:", error));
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

// SwiftFind escrow marketplace: the buyer and vendor surfaces that sit on top
// of the catalogue. owner.js owns the directory and the router; this module
// renders every marketplace page and talks to the escrow gateway, which is the
// only thing allowed to read or write orders, chats and notifications.
import { getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "/supabase/config.js";
import { productPhotoSource } from "/product-photos.js?v=3";
import { walletSummary, canWithdraw } from "/services/escrow.mjs";
import {
  PAYSTACK_INLINE_SRC,
  buildInlineConfig,
  escrowTotals,
  isPaidStatus,
  simulatedPaymentsEnabled,
  validateInlineConfig
} from "/services/payments.mjs";
import { events, EVENTS } from "/services/events.mjs";

const ESCROW_RPC = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/rpc/escrow_gateway`;
// The only endpoint that may mark an order paid. It holds the Paystack secret.
const PAYSTACK_VERIFY_URL = `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/paystack-webhook`;
// The payout engine: verifies a bank account, creates the Paystack recipient and
// sends the transfer. It holds the secret key, so the browser only ever asks it
// to do things and never sees a credential.
const PAYSTACK_PAYOUT_URL = `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/paystack-payout`;
const SIMULATED_PAYMENTS_KEY = "swiftfind_simulated_payments";
let paystackInlinePromise = null;

const PAGES = ["listings", "product", "vendor", "messages", "chat", "checkout", "order", "notifications", "admin"];

const state = {
  user: null,
  route: null,
  products: [],
  product: null,
  chat: null,
  order: null,
  wallet: null,
  notifications: { unreadCount: 0, unreadChats: 0 },
  filters: { search: "", category: "", city: "", condition: "" },
  proof: { photos: [], waybill: "" },
  disputePhotos: []
};

let chatTimer = 0;

function authInstance() {
  try {
    return getAuth(getApp());
  } catch (error) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function money(value) {
  const amount = Number(value) || 0;
  return `₦${amount.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}

function timeAgo(value) {
  const then = new Date(value || 0).getTime();
  if (!Number.isFinite(then) || then <= 0) return "";
  const seconds = Math.max(1, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(then).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

function toast(title, message = "", type = "success") {
  if (typeof window.showToast === "function") window.showToast(title, message, type);
}

function el(id) {
  return document.getElementById(id);
}

function setHtml(id, html) {
  const node = el(id);
  if (node) node.innerHTML = html;
}

function spinner(label = "Loading…") {
  return `<p class="py-8 text-center text-xs font-semibold text-slate-500">${escapeHtml(label)}</p>`;
}

function notice(message, tone = "info") {
  const tones = {
    info: "border-slate-200 bg-slate-50 text-slate-700",
    warn: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-rose-200 bg-rose-50 text-rose-700",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800"
  };
  return `<p class="rounded-xl border px-3 py-2 text-xs font-semibold ${tones[tone] || tones.info}">${escapeHtml(message)}</p>`;
}

function formMessage(id, message, tone = "error") {
  const node = el(id);
  if (!node) return;
  const tones = {
    error: "text-rose-700",
    success: "text-emerald-700",
    info: "text-slate-600"
  };
  node.className = `text-[11px] font-semibold ${tones[tone] || tones.error}`;
  node.textContent = message || "";
}

// ---------------------------------------------------------------------------
// Escrow gateway client
// ---------------------------------------------------------------------------

async function idToken() {
  const auth = authInstance();
  const user = auth?.currentUser || state.user;
  if (!user) return "";
  try {
    return await user.getIdToken();
  } catch (error) {
    return "";
  }
}

async function escrow(action, payload = {}) {
  const token = await idToken();
  const response = await fetch(ESCROW_RPC, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ p_action: action, p_payload: payload, p_token: token })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || data?.error || "Escrow request failed.");
  if (data?.error) throw new Error(data.error);
  return data;
}

// Reads need no account; the gateway answers public catalogue actions without
// a token, so the home page and the storefronts stay crawlable and fast.
const PUBLIC_ACTIONS = new Set(["listProducts", "getProduct", "listVendorProducts"]);

// owner.js owns the directory and the bank/identity forms, so it needs the same
// signed gateway call rather than a second copy of the auth plumbing.
window.escrowCall = escrow;

function needsAuth(action) {
  return !PUBLIC_ACTIONS.has(action);
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

const NAV_EVENT = "sf:navigate";

function navigate(path) {
  const current = `${window.location.pathname}${window.location.search}`;
  if (current !== path) {
    try {
      window.history.pushState({}, "", path);
    } catch (error) {
      window.location.assign(path);
      return;
    }
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
}

window.sfNavigate = navigate;

window.goBackToHome = (event) => {
  event?.preventDefault();
  navigate("/");
  return false;
};

// A back control that never dead-ends: history first, the catalogue second.
window.marketplaceBack = (event) => {
  event?.preventDefault();
  if (window.history.length > 1) {
    window.history.back();
  } else {
    navigate("/listings");
  }
  return false;
};

function showPage(name) {
  PAGES.forEach(page => el(`view-${page}`)?.classList.add("hidden"));
  ["home", "feed", "post-product", "auth", "dashboard", "review"].forEach(page =>
    el(`view-${page}`)?.classList.add("hidden"));
  el(`view-${name}`)?.classList.remove("hidden");
  document.body.classList.add("sf-focus-page");
  if (PAGE_TITLES[name]) document.title = PAGE_TITLES[name];
  window.scrollTo({ top: 0, behavior: "auto" });
}

window.marketplaceActive = () => PAGES.some(page => el(`view-${page}`)?.classList.contains("hidden") === false);

// owner.js calls this whenever it shows one of its own views, so a marketplace
// page can never stay painted underneath the directory or the dashboard.
window.closeMarketplaceViews = () => {
  PAGES.forEach(page => el(`view-${page}`)?.classList.add("hidden"));
  document.body.classList.remove("sf-focus-page");
  clearInterval(chatTimer);
};

function requireSignIn(message = "Sign in to continue with escrow.") {
  return `<div class="rounded-2xl border border-amber-200 bg-amber-50 p-4">
    <p class="text-sm font-extrabold text-amber-900">Sign in to continue</p>
    <p class="mt-1 text-xs font-semibold text-amber-900">${escapeHtml(message)}</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <a href="/login" class="rounded-xl bg-[#109B5A] px-4 py-2.5 text-xs font-extrabold text-white">Log in</a>
      <a href="/register" class="rounded-xl border border-emerald-300 bg-white px-4 py-2.5 text-xs font-extrabold text-emerald-800">Create free account</a>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Product cards
// ---------------------------------------------------------------------------

function productCard(product) {
  const photo = productPhotoSource(product);
  const image = `<div class="relative">
      <img src="${escapeHtml(photo.src)}" alt="${escapeHtml(product.title || "")}" class="h-32 w-full object-cover" loading="lazy" decoding="async" />
    </div>`;
  const place = [product.city, product.state].filter(Boolean).join(", ");
  // Every card names the shop that is actually selling the item, and the name
  // is the door to that shop's storefront. The card stays a div rather than one
  // big link so the seller link is a real, separately tappable anchor.
  const seller = product.vendor || {};
  const sellerName = String(seller.name || product.business_name || "SwiftFind seller");
  const sellerRef = String(seller.id || product.business_id || product.businessId || "");
  const productHref = `/product/${encodeURIComponent(product.id)}`;
  const sellerHref = sellerRef ? `/vendor/${encodeURIComponent(sellerRef)}` : "";
  const soldBy = sellerHref
    ? `<a href="${sellerHref}" data-sold-by="${escapeHtml(sellerRef)}" class="mt-0.5 block truncate text-[10px] font-extrabold text-[#0B132B] underline-offset-2 hover:underline">Sold by ${escapeHtml(sellerName)}</a>`
    : `<p class="mt-0.5 truncate text-[10px] font-extrabold text-[#0B132B]">Sold by ${escapeHtml(sellerName)}</p>`;
  return `<div class="group block overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
    <a href="${productHref}" class="block">${image}</a>
    <div class="space-y-1 p-2.5">
      <a href="${productHref}" class="line-clamp-2 block text-[12px] font-extrabold leading-tight text-slate-900 hover:text-emerald-700">${escapeHtml(product.title)}</a>
      <p class="text-sm font-extrabold text-emerald-700">${money(product.price)}</p>
      <p class="truncate text-[10px] font-semibold text-slate-500">${escapeHtml(place || product.vendor?.name || "Nigeria")}</p>
      ${soldBy}
      <p class="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-emerald-700">🛡️ Escrow</p>
    </div>
  </div>`;
}

// The escrow band: one sentence, one shield, one tone. Paid orders use the
// green hold band, disputes the amber one and closed orders the muted one.
function escrowStrip(message, detail = "", tone = "hold") {
  const icon = tone === "warn"
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 16H3z"/><path d="M12 9v5M12 17h.01"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/><path d="M9 12l2 2 4-4"/></svg>';
  return `<div class="sf-escrow-strip${tone === "warn" ? " sf-escrow-strip--warn" : tone === "muted" ? " sf-escrow-strip--muted" : ""}">${icon}<span>${escapeHtml(message)}${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</span></div>`;
}

// One line that answers "where is my money?" on every order state.
function orderEscrowStrip(order) {
  const held = money(order.total);
  switch (String(order.status || "")) {
    case "FUNDS_HELD_IN_ESCROW":
      return escrowStrip(`${held} is held in escrow by Swift Find.`, "The vendor is paid only after you confirm the item.");
    case "DISPATCHED_IN_TRANSIT":
      return escrowStrip(`${held} is still held. Inspect the item, then release it.`, "Compare the goods with the pre-shipment photos before you release.");
    case "COMPLETED_RELEASED":
      return escrowStrip(`${held} was released to the vendor.`, `Released ${order.releasedAt ? timeAgo(order.releasedAt) : "after your confirmation"}.`, "muted");
    case "DISPUTED":
      return escrowStrip(`${held} is frozen while Swift Find reviews your dispute.`, "An admin releases the vendor or refunds you, never the other way around.", "warn");
    case "REFUNDED":
      return escrowStrip(`${held} was refunded to you.`, "The vendor was not paid.", "muted");
    default:
      return escrowStrip(`${held} is tracked by Swift Find escrow.`);
  }
}

function emptyListings(message) {
  return `<div class="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
    <p class="text-sm font-extrabold text-slate-800">Nothing here yet</p>
    <p class="mt-1 text-xs text-slate-500">${escapeHtml(message)}</p>
    <a href="/post-product" class="mt-3 inline-block rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white">Post the first item free</a>
  </div>`;
}

// ---------------------------------------------------------------------------
// Home: featured and latest listings
// ---------------------------------------------------------------------------

async function mountHomeListings() {
  const featured = el("home-featured");
  const latest = el("home-latest");
  if (!featured || !latest) return;
  if (state.products.length && featured.dataset.ready === "true") return;
  try {
    const { products = [] } = await escrow("listProducts", { limit: 12 });
    state.products = products;
    const top = products.slice(0, 4);
    const rest = products.slice(0, 8);
    if (top.length) {
      setHtml("home-featured-grid", top.map(productCard).join(""));
      featured.classList.remove("hidden");
    }
    if (rest.length) {
      setHtml("home-latest-grid", rest.map(productCard).join(""));
      latest.classList.remove("hidden");
    }
    featured.dataset.ready = "true";
  } catch (error) {
    console.warn("Could not load home listings:", error?.message || error);
  }
}

window.mountHomeListings = mountHomeListings;

// ---------------------------------------------------------------------------
// /listings
// ---------------------------------------------------------------------------

function fillListingOptions(products) {
  const categorySelect = el("listings-category");
  const citySelect = el("listings-city");
  const conditionSelect = el("listings-condition");
  if (!categorySelect || categorySelect.dataset.ready === "true") return;
  const categories = [...new Set(products.map(item => item.category).filter(Boolean))].sort();
  const cities = [...new Set(products.map(item => item.city).filter(Boolean))].sort();
  const conditions = [...new Set(products.map(item => item.condition).filter(Boolean))].sort();
  categorySelect.insertAdjacentHTML("beforeend",
    categories.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join(""));
  citySelect.insertAdjacentHTML("beforeend",
    cities.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join(""));
  conditionSelect.insertAdjacentHTML("beforeend",
    conditions.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join(""));
  categorySelect.dataset.ready = "true";
}

async function renderListings() {
  const grid = el("listings-grid");
  if (!grid) return;
  grid.innerHTML = `<p class="col-span-full py-10 text-center text-xs text-slate-500">Loading listings…</p>`;
  try {
    const { products = [] } = await escrow("listProducts", { ...state.filters, limit: 120 });
    state.products = products.length ? products : state.products;
    fillListingOptions(state.products);
    setHtml("listings-count", `${products.length} item${products.length === 1 ? "" : "s"} · escrow protected`);
    grid.innerHTML = products.length
      ? products.map(productCard).join("")
      : emptyListings("No listing matches those filters yet.");
  } catch (error) {
    grid.innerHTML = `<p class="col-span-full py-10 text-center text-xs text-rose-600">${escapeHtml(error.message)}</p>`;
  }
}

window.applyListingsFilters = () => {
  state.filters = {
    search: el("listings-search")?.value.trim() || "",
    category: el("listings-category")?.value || "",
    city: el("listings-city")?.value || "",
    condition: el("listings-condition")?.value || ""
  };
  renderListings();
};

// ---------------------------------------------------------------------------
// /product/:id
// ---------------------------------------------------------------------------

function galleryHtml(product) {
  const images = (product.images || []).map(src => String(src || "").trim()).filter(Boolean);
  const uploaded = productPhotoSource(product);
  const photos = uploaded.sample ? [] : images;
  const main = uploaded.src;
  const thumbs = photos.length > 1
    ? `<div class="mt-2 flex gap-2 overflow-x-auto pb-1">${photos.map((src, index) => `
        <button type="button" onclick="selectProductImage('${escapeHtml(src)}', this)"
          class="h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${index === 0 ? "border-emerald-500" : "border-transparent"}"
          aria-label="Show photo ${index + 1}">
          <img src="${escapeHtml(src)}" alt="" class="h-full w-full object-cover" loading="lazy" />
        </button>`).join("")}</div>`
    : "";
  return `<div>
    <div class="relative">
      <img id="product-main-image" src="${escapeHtml(main)}" alt="${escapeHtml(product.title)}" class="h-64 w-full rounded-2xl bg-slate-100 object-cover sm:h-96" />
    </div>
    ${uploaded.sample ? '<p class="mt-2 text-[11px] font-semibold text-slate-500">The seller has not uploaded a photo of this item yet. Ask for live photos in chat before you pay.</p>' : ""}
    ${thumbs}
  </div>`;
}

window.selectProductImage = (src, button) => {
  const main = el("product-main-image");
  if (main) main.src = src;
  button?.parentElement?.querySelectorAll("button").forEach(node => {
    node.classList.remove("border-emerald-500");
    node.classList.add("border-transparent");
  });
  button?.classList.remove("border-transparent");
  button?.classList.add("border-emerald-500");
};

async function renderProduct(productId) {
  const body = el("product-page-body");
  if (!body) return;
  body.innerHTML = spinner("Loading item…");
  let product = null;
  try {
    const result = await escrow("getProduct", { productId });
    product = result.product;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
    return;
  }
  if (!product) {
    body.innerHTML = notice("This item is no longer available.", "error");
    return;
  }
  state.product = product;
  document.title = `${product.title} | SwiftFind HQ`;
  const place = [product.city, product.state].filter(Boolean).join(", ") || "Nigeria";
  const vendor = product.vendor || {};
  body.innerHTML = `
    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      ${galleryHtml(product)}
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          ${vendor.verified ? `<span class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-800">★ Verified vendor</span>` : ""}
          ${product.condition ? `<span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-700">${escapeHtml(product.condition)}</span>` : ""}
          ${product.category ? `<span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-700">${escapeHtml(product.category)}</span>` : ""}
        </div>
        <h1 id="product-page-title" class="text-xl font-extrabold leading-tight text-slate-900">${escapeHtml(product.title)}</h1>
        <p class="text-2xl font-extrabold text-emerald-700">${money(product.price)}</p>
        <p class="text-xs font-semibold text-slate-600">📍 ${escapeHtml(place)}</p>
        <a href="/vendor/${encodeURIComponent(vendor.id || "")}" data-sold-by="${escapeHtml(vendor.id || "")}" class="inline-block text-[11px] font-extrabold text-[#0B132B] underline-offset-2 hover:underline">Sold by ${escapeHtml(vendor.name || "SwiftFind seller")}</a>
        <div class="rounded-2xl border border-emerald-200 bg-emerald-50 p-3">
          <p class="text-xs font-extrabold text-emerald-900">🛡️ Protected by SwiftFind Escrow</p>
          <p class="mt-1 text-[11px] font-semibold text-emerald-800">Your payment is held until you receive the item and confirm it matches the seller's dispatch photos.</p>
        </div>
        ${window.renderBusinessBanner ? window.renderBusinessBanner({ ...vendor, name: vendor.name || "SwiftFind vendor", category: product.category || vendor.category, hub: place }, { variant: "card" }) : ""}
        <a href="/vendor/${encodeURIComponent(vendor.id || "")}" class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 transition hover:border-emerald-300">
          <span class="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900 text-xs font-extrabold text-white">${escapeHtml((vendor.name || "SF").slice(0, 2).toUpperCase())}</span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-extrabold text-slate-900">${escapeHtml(vendor.name || "SwiftFind vendor")}</span>
            <span class="block text-[11px] font-semibold text-slate-500">Visit storefront →</span>
          </span>
        </a>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" onclick="startProductChat('${escapeHtml(product.id)}')" class="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-extrabold text-slate-800 transition hover:bg-slate-50">💬 Chat with Seller</button>
          <button type="button" onclick="buyWithEscrow('${escapeHtml(product.id)}')" class="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-xs font-extrabold text-white transition hover:bg-emerald-700">🛡️ Buy Safely with Escrow</button>
        </div>
        <p id="product-action-status" class="text-[11px] font-semibold text-slate-600" role="status" aria-live="polite"></p>
      </div>
    </div>
    <section class="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
      <h2 class="text-sm font-extrabold text-slate-900">Description</h2>
      <p class="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-700">${escapeHtml(product.description || "No description was provided for this item.")}</p>
    </section>
    <section class="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <h2 class="text-sm font-extrabold text-slate-900">How buying works here</h2>
      <ol class="mt-2 space-y-1 text-[11px] font-semibold text-slate-600">
        <li>1. Pay into escrow. The vendor is told to prepare your item.</li>
        <li>2. The vendor uploads pre-shipment photos and the waybill before dispatch.</li>
        <li>3. Inspect the item, then release the money — or dispute it with your own photos.</li>
      </ol>
    </section>`;
}

// Buyer intent is attributed to the shop and the item before the thread opens,
// so the vendor's Business Impact card counts a lead even if the buyer leaves.
async function logProductInquiry(product, kind = "chat") {
  const businessId = String(product?.vendor?.id || product?.business_id || product?.businessId || "");
  if (!businessId) return;
  try {
    await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/buyer_inquiry_events`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        id: `inq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        data: {
          businessId,
          listingId: businessId,
          productId: String(product?.id || ""),
          buyerId: String(state.user?.uid || ""),
          type: kind,
          status: "new",
          createdAt: new Date().toISOString()
        }
      })
    });
  } catch (error) {
    console.warn("Could not record the inquiry:", error?.message || error);
  }
}

window.startProductChat = async (productId) => {
  if (!state.user) {
    toast("Sign in to chat", "Create a free account to message this vendor.", "error");
    navigate("/login");
    return;
  }
  formMessage("product-action-status", "Opening the conversation…", "info");
  void logProductInquiry(state.product || { id: productId }, "chat");
  try {
    const { chatId } = await escrow("startChat", { productId });
    navigate(`/messages/${chatId}`);
  } catch (error) {
    formMessage("product-action-status", error.message, "error");
  }
};

window.buyWithEscrow = (productId) => {
  void logProductInquiry(state.product || { id: productId }, "escrow");
  navigate(`/checkout/${encodeURIComponent(productId)}`);
};

// ---------------------------------------------------------------------------
// /vendor/:id
// ---------------------------------------------------------------------------

// Older listings were imported without a city on the business record, so the
// storefront falls back to the hubs its live products sit in.
function locationFromProducts(products) {
  const hubs = [...new Set(products.map(p => p.city).filter(Boolean))];
  return hubs.slice(0, 2).join(", ") || "Nigeria";
}

async function renderVendor(vendorId) {
  const body = el("vendor-page-body");
  if (!body) return;
  body.innerHTML = spinner("Loading storefront…");
  try {
    const { products = [] } = await escrow("listVendorProducts", { vendorId, limit: 120 });
    const vendor = products[0]?.vendor || {};
    const name = vendor.name || "SwiftFind vendor";
    document.title = `${name} | SwiftFind HQ`;
    // The storefront banner is the same generated brand banner the directory
    // card uses, so a shop looks identical everywhere it appears.
    const shop = {
      ...vendor,
      name,
      category: vendor.category || products[0]?.category || "Escrow storefront",
      hub: vendor.hub || [vendor.city, vendor.state].filter(Boolean).join(", ")
    };
    const banner = window.renderBusinessBanner
      ? window.renderBusinessBanner(shop, { variant: "profile" })
      : "";
    body.innerHTML = `
      <div class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        ${banner}
        <div class="flex flex-wrap items-center gap-3 p-4">
          <span class="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900 text-base font-extrabold text-white">${escapeHtml(name.slice(0, 2).toUpperCase())}</span>
          <div class="min-w-0">
            <h1 id="vendor-page-title" class="text-lg font-extrabold text-slate-900">${escapeHtml(name)}</h1>
            <p class="text-xs font-semibold text-slate-600">📍 ${escapeHtml([vendor.city, vendor.state].filter(Boolean).join(", ") || locationFromProducts(products))}</p>
          </div>
          ${vendor.verified ? `<span class="ml-auto rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-extrabold uppercase text-amber-800">★ Verified</span>` : ""}
        </div>
        <p class="px-4 pb-4 text-[11px] font-semibold text-slate-500">${products.length} active item${products.length === 1 ? "" : "s"} · every purchase is escrow protected. Contact details are shared inside the order page, never before.</p>
      </div>
      <div class="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        ${products.length ? products.map(productCard).join("") : emptyListings("This storefront has no active items right now.")}
      </div>
      <button type="button" onclick="chatWithBusiness('${escapeHtml(vendorId)}')" class="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-emerald-600 bg-white px-4 py-3 text-sm font-extrabold text-emerald-800">💬 Chat with this seller in escrow</button>`;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
  }
}

// ---------------------------------------------------------------------------
// /messages
// ---------------------------------------------------------------------------

async function renderMessages() {
  const body = el("messages-body");
  if (!body) return;
  if (!state.user) {
    body.innerHTML = requireSignIn("Your inbox holds every escrow conversation.");
    return;
  }
  body.innerHTML = spinner("Loading conversations…");
  try {
    const { chats = [] } = await escrow("listChats");
    if (!chats.length) {
      body.innerHTML = `<div class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
        <p class="text-sm font-extrabold text-slate-800">No conversations yet</p>
        <p class="mt-1 text-xs text-slate-500">Open an item and tap “Chat with Seller” to start talking inside SwiftFind.</p>
        <a href="/listings" class="mt-3 inline-block rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white">Browse listings</a>
      </div>`;
      return;
    }
    body.innerHTML = `<ul class="space-y-2">${chats.map(chat => `
      <li>
        <a href="/messages/${encodeURIComponent(chat.id)}" class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition hover:border-emerald-300">
          ${chat.productImage
            ? `<img src="${escapeHtml(chat.productImage)}" alt="" class="h-14 w-14 shrink-0 rounded-xl object-cover" loading="lazy" />`
            : `<span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[10px] font-extrabold uppercase text-slate-400">Item</span>`}
          <span class="min-w-0 flex-1">
            <span class="flex items-center justify-between gap-2">
              <span class="truncate text-sm font-extrabold text-slate-900">${escapeHtml(chat.productTitle)}</span>
              ${chat.unread ? `<span class="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold text-white">${chat.unread} new</span>` : ""}
            </span>
            <span class="mt-0.5 block truncate text-[11px] font-semibold text-slate-500">${escapeHtml(chat.role === "buyer" ? `To ${chat.vendorName}` : "Buyer enquiry")} · ${money(chat.productPrice)}</span>
            <span class="mt-0.5 block truncate text-[11px] text-slate-400">${escapeHtml(chat.lastMessage || "Say hello and ask about the item")}</span>
          </span>
          <span class="shrink-0 text-[10px] font-semibold text-slate-400">${escapeHtml(timeAgo(chat.updatedAt))}</span>
        </a>
      </li>`).join("")}</ul>`;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
  }
}

// ---------------------------------------------------------------------------
// /messages/:chatId
// ---------------------------------------------------------------------------

function chatProductCard(product, order) {
  if (!product) return "";
  const escrowHref = order?.id ? `/order/${order.id}` : `/checkout/${encodeURIComponent(product.id)}`;
  return `<div class="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
    <div class="flex items-center gap-3">
      ${product.image
        ? `<img src="${escapeHtml(product.image)}" alt="" class="h-16 w-16 shrink-0 rounded-xl object-cover" loading="lazy" />`
        : `<span class="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[10px] font-extrabold uppercase text-slate-400">Item</span>`}
      <div class="min-w-0 flex-1">
        <a href="/product/${encodeURIComponent(product.id)}" class="block truncate text-sm font-extrabold text-slate-900 hover:underline">${escapeHtml(product.title)}</a>
        <p class="text-base font-extrabold text-emerald-700">${money(product.price)}</p>
        <p class="text-[10px] font-semibold text-slate-500">${escapeHtml(product.vendor?.name || "Vendor")}</p>
      </div>
    </div>
    <a href="${escrowHref}" class="mt-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-700">🛡️ Buy Safely with Escrow</a>
    ${order?.id ? `<p class="mt-1 text-center text-[10px] font-semibold text-slate-500">Order status: ${escapeHtml(String(order.status || "").replace(/_/g, " ").toLowerCase())}</p>` : ""}
  </div>`;
}

async function renderChat(chatId) {
  const body = el("chat-body");
  if (!body) return;
  if (!state.user) {
    body.innerHTML = requireSignIn("Sign in to read this conversation.");
    return;
  }
  if (body.dataset.chatId !== chatId) body.innerHTML = spinner("Opening conversation…");
  try {
    const data = await escrow("getChat", { chatId });
    state.chat = { ...data, id: chatId };
    const { chat, product, messages = [], order, canShareContact } = data;
    setHtml("chat-title", chat.vendorName || "Conversation");
    document.title = `${chat.productTitle} · Chat | SwiftFind HQ`;
    const bubbles = messages.length
      ? messages.map(message => `
        <li class="flex ${message.mine ? "justify-end" : "justify-start"}">
          <div class="max-w-[80%] rounded-2xl px-3 py-2 text-xs font-semibold ${message.mine ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-800"}">
            <p class="whitespace-pre-line">${escapeHtml(message.body)}</p>
            <p class="mt-1 text-[9px] ${message.mine ? "text-emerald-100" : "text-slate-500"}">${escapeHtml(timeAgo(message.createdAt))}</p>
          </div>
        </li>`).join("")
      : `<li class="py-6 text-center text-[11px] font-semibold text-slate-500">No messages yet. Ask about the item — keep the payment on SwiftFind.</li>`;
    body.dataset.chatId = chatId;
    const shopChatCard = product || !chat.vendorId
      ? ""
      : `<div class="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          ${window.renderBusinessBanner ? window.renderBusinessBanner({ name: chat.vendorName, hub: chat.vendorHub || "" }, { variant: "card" }) : ""}
          <a href="/vendor/${encodeURIComponent(chat.vendorId)}" class="mt-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-extrabold text-white">🛡️ Shop this seller's escrow listings</a>
        </div>`;
    body.innerHTML = `
      ${chatProductCard(product, order)}${shopChatCard}
      <div class="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3">
        <p class="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">Safety notice</p>
        <p class="mt-1 text-[11px] font-semibold text-amber-900">Never share phone numbers, bank details or pay outside escrow before an order is funded. Messages containing contact details are blocked automatically. ${canShareContact ? "This order is funded, so the vendor's number is available on the order page." : ""}</p>
      </div>
      <ul id="chat-messages" class="mt-3 max-h-[52vh] space-y-2 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3">${bubbles}</ul>
      <form class="mt-2 flex items-end gap-2" onsubmit="event.preventDefault(); sendChatMessage('${escapeHtml(chatId)}')">
        <label class="flex-1">
          <span class="sr-only">Message</span>
          <textarea id="chat-input" rows="2" maxlength="1200" placeholder="Ask about condition, delivery or the dispatch photos…" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"></textarea>
        </label>
        <button type="submit" class="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-emerald-700">Send</button>
      </form>
      <p id="chat-status" class="mt-1 text-[11px] font-semibold text-rose-700" role="status" aria-live="polite"></p>`;
    const list = el("chat-messages");
    if (list) list.scrollTop = list.scrollHeight;
    await escrow("markChatRead", { chatId }).catch(() => {});
    refreshBadges();
    clearInterval(chatTimer);
    chatTimer = window.setInterval(() => {
      if (window.location.pathname === `/messages/${chatId}`) renderChat(chatId);
    }, 12000);
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
  }
}

window.sendChatMessage = async (chatId) => {
  const input = el("chat-input");
  const body = String(input?.value || "").trim();
  if (!body) return;
  formMessage("chat-status", "");
  const button = document.querySelector("#view-chat button[type=submit]");
  if (button) button.disabled = true;
  try {
    await escrow("sendMessage", { chatId, body });
    if (input) input.value = "";
    await renderChat(chatId);
  } catch (error) {
    formMessage("chat-status", error.message, "error");
  } finally {
    if (button) button.disabled = false;
  }
};

// ---------------------------------------------------------------------------
// /checkout/:productId
// ---------------------------------------------------------------------------

async function renderCheckout(productId) {
  const body = el("checkout-body");
  if (!body) return;
  body.innerHTML = spinner("Preparing your escrow checkout…");
  let product = null;
  try {
    const result = await escrow("getProduct", { productId });
    product = result.product;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
    return;
  }
  if (!state.user) {
    body.innerHTML = requireSignIn("Escrow checkout needs an account so we know whose money is held.");
    return;
  }
  state.product = product;
  const { price, fee, total } = escrowTotals(product.price);
  const simulation = simulatedPaymentsEnabled({
    hostname: window.location.hostname,
    search: window.location.search,
    storedFlag: (() => {
      try { return window.localStorage.getItem(SIMULATED_PAYMENTS_KEY) || ""; } catch (error) { return ""; }
    })()
  });
  document.title = `Escrow checkout · ${product.title} | SwiftFind HQ`;
  body.innerHTML = `
    ${escrowStrip("Your money is held by Swift Find, not the seller.", "Nothing is released until you confirm the item matches the dispatch photos.")}
    <div class="mt-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div class="flex items-center gap-3">
        ${product.image ? `<img src="${escapeHtml(product.image)}" alt="" class="h-16 w-16 rounded-xl object-cover" />` : ""}
        <div class="min-w-0">
          <p class="truncate text-sm font-extrabold text-slate-900">${escapeHtml(product.title)}</p>
          <p class="text-[11px] font-semibold text-slate-500">${escapeHtml(product.vendor?.name || "Vendor")} · ${escapeHtml(product.city || product.state || "Nigeria")}</p>
        </div>
      </div>
      <dl class="mt-4 space-y-2 text-xs font-semibold text-slate-700">
        <div class="flex items-center justify-between"><dt>Product price</dt><dd>${money(price)}</dd></div>
        <div class="flex items-center justify-between"><dt>Escrow service fee (5%)</dt><dd>${money(fee)}</dd></div>
        <div class="flex items-center justify-between border-t border-dashed border-slate-300 pt-2 text-sm font-extrabold text-slate-900"><dt>Total payable</dt><dd>${money(total)}</dd></div>
      </dl>
      <p class="mt-3 text-[11px] font-semibold text-slate-500">SwiftFind holds the product price in escrow. The 5% fee covers inspection support and dispute handling; the vendor is paid only after you confirm the goods.</p>
    </div>

    <div class="mt-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 class="text-sm font-extrabold text-slate-900">Payment method</h2>
      <div class="mt-2 space-y-2">
        <label class="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-extrabold text-emerald-900">
          <input type="radio" name="escrow-provider" value="paystack" checked class="h-4 w-4" />
          Card, bank transfer or USSD via Paystack
          <span class="ml-auto rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-extrabold uppercase text-white">Secure</span>
        </label>
        ${simulation ? `
        <label class="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-extrabold text-amber-900">
          <input type="radio" name="escrow-provider" value="simulated" class="h-4 w-4" />
          Simulated escrow payment (local testing only)
          <span class="ml-auto rounded-full bg-amber-200 px-2 py-0.5 text-[9px] font-extrabold uppercase text-amber-900">Dev</span>
        </label>` : ""}
      </div>
      <button type="button" id="checkout-pay-btn" onclick="payWithEscrow('${escapeHtml(product.id)}')" class="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-emerald-700">Pay ${money(total)} into escrow</button>
      <p id="checkout-status" class="mt-2 text-center text-[11px] font-semibold text-rose-700" role="status" aria-live="polite"></p>
      <p class="mt-2 text-center text-[10px] text-slate-500">Card details never touch SwiftFind. Paystack confirms the charge before the funds count as held.</p>
    </div>`;
}

// Paystack Inline is loaded on demand so the directory never pays for it and a
// blocked third-party script cannot stop the page from rendering.
function loadPaystackInline() {
  if (window.PaystackPop?.setup) return Promise.resolve(window.PaystackPop);
  if (paystackInlinePromise) return paystackInlinePromise;
  paystackInlinePromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PAYSTACK_INLINE_SRC;
    script.async = true;
    script.onload = () => (window.PaystackPop?.setup ? resolve(window.PaystackPop) : reject(new Error("Paystack did not start.")));
    script.onerror = () => reject(new Error("Paystack could not load. Check your connection and try again."));
    document.head.appendChild(script);
  }).catch((error) => {
    paystackInlinePromise = null;
    throw error;
  });
  return paystackInlinePromise;
}

// The browser never marks an order paid: it asks the server, which verifies the
// charge with Paystack before the order leaves AWAITING_PAYMENT.
async function confirmPaystackPayment(orderId, reference) {
  const token = await idToken();
  const response = await fetch(PAYSTACK_VERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ action: "verify", orderId, reference, firebaseToken: token })
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok && data?.ok === true, status: data?.status || "", reason: data?.reason || "" };
}

// A charge is only taken when the server can verify it. Without this guard a
// buyer could pay while the webhook has no Paystack key and the order would
// never leave AWAITING_PAYMENT.
async function paymentProviderReady() {
  try {
    const response = await fetch(PAYSTACK_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ action: "status" })
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => ({}));
    return data?.configured === true;
  } catch (error) {
    return false;
  }
}

// Every payout call carries the Firebase token: the function decides what the
// caller may do, and the database decides what is owed.
async function payoutCall(action, payload = {}) {
  const token = await idToken().catch(() => "");
  const response = await fetch(PAYSTACK_PAYOUT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ action, firebaseToken: token, ...payload })
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok && data?.ok !== false, status: response.status, data, error: data?.error || data?.message || "" };
}

// The payout button must not promise a transfer the engine cannot send.
async function payoutProviderReady() {
  try {
    const response = await fetch(PAYSTACK_PAYOUT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ action: "status" })
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => ({}));
    return data?.configured === true;
  } catch (error) {
    return false;
  }
}

// Confirm delivery → release → pay the vendor, in that order. A payout failure
// never undoes the release: the money stays in the platform balance and the cron
// sweep retries it.
async function releaseAndPayVendor(orderId) {
  await escrow("confirmRelease", { orderId });
  const payout = await payoutCall("payout", { orderId });
  return payout;
}

async function waitForEscrowFunding(orderId, attempts = 6, delayMs = 1500) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const { order } = await escrow("getOrder", { orderId });
    if (isPaidStatus(order.status)) return order;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

window.payWithEscrow = async (productId) => {
  const provider = document.querySelector('input[name="escrow-provider"]:checked')?.value || "paystack";
  const button = el("checkout-pay-btn");
  if (button) button.disabled = true;
  try {
    if (provider !== "simulated") {
      const ready = await paymentProviderReady();
      if (!ready) {
        formMessage("checkout-status", "Card payments are being switched on. Nothing was charged — please try again shortly.", "error");
        if (button) button.disabled = false;
        return;
      }
    }
    formMessage("checkout-status", "Creating your escrow order…", "info");
    const order = await escrow("createOrder", { productId, paymentProvider: provider });

    if (provider === "simulated") {
      toast("Funds held in escrow", "Local test order created — no money moved.");
      navigate(`/order/${order.orderId}`);
      return;
    }

    const email = String(state.user?.email || order.email || "").trim();
    const config = buildInlineConfig({
      orderId: order.orderId,
      email,
      amountNaira: order.total,
      amountKobo: order.amountKobo,
      productId,
      vendorId: state.product?.vendor?.id || "",
      onSuccess: (response) => {
        formMessage("checkout-status", "Paystack confirmed the charge. Verifying with the server…", "info");
        confirmPaystackPayment(order.orderId, String(response?.reference || order.orderId))
          .then(async (verification) => {
            if (!verification.ok) {
              const funded = await waitForEscrowFunding(order.orderId, 4, 1500);
              if (!funded) {
                formMessage("checkout-status", "Payment received. We are still confirming it with Paystack — open the order to see the latest status.", "info");
                toast("Payment confirming", "Paystack has your payment; the order updates the moment it clears.");
                navigate(`/order/${order.orderId}`);
                return;
              }
            }
            toast("Funds held in escrow", "The vendor has been asked to dispatch your item.");
            navigate(`/order/${order.orderId}`);
          })
          .catch(() => {
            formMessage("checkout-status", "Payment received but confirmation failed. Nothing is lost — open the order to check the status.", "info");
            navigate(`/order/${order.orderId}`);
          });
      },
      onClose: () => {
        // Closing the popup is not a payment. The order stays AWAITING_PAYMENT.
        formMessage("checkout-status", "Paystack closed before the charge completed. Nothing was charged.", "error");
        if (button) button.disabled = false;
      }
    });

    const check = validateInlineConfig(config);
    if (!check.ok) {
      formMessage("checkout-status", check.issues.includes("email_missing")
        ? "Your account needs an email address before you can pay."
        : "This order cannot be paid right now. Please reload and try again.", "error");
      return;
    }

    formMessage("checkout-status", "Opening Paystack…", "info");
    const paystack = await loadPaystackInline();
    paystack.setup(config).openIframe();
  } catch (error) {
    formMessage("checkout-status", error.message || "Payment could not start.", "error");
    if (button) button.disabled = false;
  }
};


// ---------------------------------------------------------------------------
// /order/:orderId
// ---------------------------------------------------------------------------

const STATUS_LABELS = {
  AWAITING_PAYMENT: "⏳ Awaiting Paystack confirmation",
  FUNDS_HELD_IN_ESCROW: "🛡️ Funds held in escrow",
  DISPATCHED_IN_TRANSIT: "🚚 Dispatched — inspect on arrival",
  COMPLETED_RELEASED: "✅ Completed — funds released",
  DISPUTED: "⚠️ Disputed — funds frozen",
  REFUNDED: "↩️ Refunded to buyer"
};

function statusPill(status) {
  const tone = status === "DISPUTED"
    ? "bg-rose-100 text-rose-800"
    : status === "COMPLETED_RELEASED"
      ? "bg-emerald-100 text-emerald-800"
      : status === "REFUNDED"
        ? "bg-slate-200 text-slate-800"
        : "bg-amber-100 text-amber-900";
  return `<span class="inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${tone}">${escapeHtml(STATUS_LABELS[status] || status || "Order")}</span>`;
}

function proofGallery(urls, emptyLabel) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) return `<p class="text-[11px] font-semibold text-slate-400">${escapeHtml(emptyLabel)}</p>`;
  return `<div class="flex flex-wrap gap-2">${list.map(src => `
    <a href="${escapeHtml(src)}" target="_blank" rel="noopener" class="block">
      <img src="${escapeHtml(src)}" alt="Proof photo" class="h-20 w-24 rounded-lg border border-slate-200 object-cover" loading="lazy" />
    </a>`).join("")}</div>`;
}

function dispatchForm() {
  return `<form class="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm" onsubmit="event.preventDefault(); submitDispatchProof('${escapeHtml(state.order?.id || "")}')">
    <h2 class="text-sm font-extrabold text-slate-900">Step 1 · Upload dispatch proof</h2>
    <p class="mt-1 text-[11px] font-semibold text-slate-500">Photograph the item as packed plus the waybill. These photos are what the buyer compares on arrival.</p>
    <label class="mt-3 block">
      <span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Pre-shipment photos (1–6)</span>
      <input type="file" accept="image/*" multiple onchange="collectProofPhotos(this, 'photos')" class="mt-1 w-full rounded-xl border border-dashed border-slate-300 px-3 py-2.5 text-xs" />
    </label>
    <div id="proof-photos-preview" class="mt-2 flex flex-wrap gap-2"></div>
    <label class="mt-3 block">
      <span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Waybill / dispatch receipt photo</span>
      <input type="file" accept="image/*" onchange="collectProofPhotos(this, 'waybill')" class="mt-1 w-full rounded-xl border border-dashed border-slate-300 px-3 py-2.5 text-xs" />
    </label>
    <div id="proof-waybill-preview" class="mt-2"></div>
    <div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
      <label class="block"><span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Transport / rider</span>
        <input id="dispatch-company" type="text" required placeholder="GIG Logistics" class="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>
      <label class="block"><span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Driver name</span>
        <input id="dispatch-driver" type="text" required placeholder="Musa Ibrahim" class="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>
      <label class="block"><span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Driver phone</span>
        <input id="dispatch-phone" type="tel" required inputmode="tel" placeholder="08031234567" class="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></label>
    </div>
    <button type="submit" class="mt-3 flex min-h-[46px] w-full items-center justify-center rounded-xl bg-emerald-600 px-4 py-3 text-xs font-extrabold text-white transition hover:bg-emerald-700">Mark as dispatched</button>
    <p id="dispatch-status" class="mt-2 text-center text-[11px] font-semibold text-rose-700" role="status" aria-live="polite"></p>
  </form>`;
}

function buyerInspectionPanel(order) {
  return `<section class="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
    <h2 class="text-sm font-extrabold text-slate-900">Step 2 · Inspect and decide</h2>
    <p class="mt-1 text-[11px] font-semibold text-slate-500">Compare the item with the vendor's pre-shipment photos and the waybill before you release anything.</p>
    <div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <button type="button" id="confirm-release-btn" onclick="confirmGoodsReceived('${escapeHtml(order.id)}')" class="min-h-[46px] rounded-xl bg-emerald-600 px-4 py-3 text-xs font-extrabold text-white transition hover:bg-emerald-700">✅ Confirm goods match &amp; release funds</button>
      <button type="button" onclick="toggleDisputeForm()" class="min-h-[46px] rounded-xl border border-rose-300 bg-white px-4 py-3 text-xs font-extrabold text-rose-700 transition hover:bg-rose-50">⚠️ Report issue (upload photo proof)</button>
    </div>
    <div id="dispute-form" class="hidden mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3">
      <label class="block"><span class="text-[10px] font-extrabold uppercase tracking-wide text-rose-800">What went wrong?</span>
        <textarea id="dispute-reason" rows="3" minlength="10" maxlength="1000" placeholder="The screen is cracked and the keyboard does not match the photos." class="mt-1 w-full rounded-xl border border-rose-300 px-3 py-2 text-sm"></textarea></label>
      <label class="mt-2 block"><span class="text-[10px] font-extrabold uppercase tracking-wide text-rose-800">Photos of the problem (1–6)</span>
        <input type="file" accept="image/*" multiple onchange="collectDisputePhotos(this)" class="mt-1 w-full rounded-xl border border-dashed border-rose-300 bg-white px-3 py-2.5 text-xs" /></label>
      <div id="dispute-photos-preview" class="mt-2 flex flex-wrap gap-2"></div>
      <button type="button" onclick="submitOrderIssue('${escapeHtml(order.id)}')" class="mt-2 min-h-[44px] w-full rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-extrabold text-white">Freeze funds &amp; open dispute</button>
      <p id="dispute-status" class="mt-2 text-center text-[11px] font-semibold text-rose-700" role="status" aria-live="polite"></p>
    </div>
    <p id="order-action-status" class="mt-2 text-center text-[11px] font-semibold text-rose-700" role="status" aria-live="polite"></p>
  </section>`;
}

function contactCard(order) {
  if (!order.contactUnlocked) {
    return `<section class="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <h2 class="text-sm font-extrabold text-slate-900">Vendor contact</h2>
      <p class="mt-1 text-[11px] font-semibold text-slate-500">🔒 The vendor's phone number unlocks here once your escrow payment is confirmed.</p>
    </section>`;
  }
  const phone = String(order.contact?.phone || "");
  const whatsapp = String(order.contact?.whatsapp || "");
  const waLink = whatsapp
    ? `https://wa.me/${whatsapp.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(`Hello ${order.vendorName}, this is about order ${order.id} on SwiftFind (escrow funded).`)}`
    : "";
  return `<section class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
    <h2 class="text-sm font-extrabold text-emerald-900">🔓 Vendor contact unlocked</h2>
    <p class="mt-1 text-[11px] font-semibold text-emerald-800">${order.status === "COMPLETED_RELEASED"
      ? `This trade is closed and ${escapeHtml(order.vendorName)} has been paid. Keep the number for warranty and delivery follow-up.`
      : `Your payment is held in escrow, so you can now reach ${escapeHtml(order.vendorName)} directly about delivery.`}</p>
    <div class="mt-3 flex flex-wrap gap-2">
      ${phone ? `<a href="tel:${escapeHtml(phone)}" class="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white">📞 Call ${escapeHtml(phone)}</a>` : ""}
      ${waLink ? `<a href="${escapeHtml(waLink)}" target="_blank" rel="noopener" class="rounded-xl bg-[#109B5A] px-4 py-2.5 text-xs font-extrabold text-white">💬 WhatsApp vendor</a>` : ""}
      ${!phone && !waLink ? `<p class="text-[11px] font-semibold text-emerald-800">This vendor has no public number; keep using the in-app chat.</p>` : ""}
    </div>
  </section>`;
}

async function renderOrder(orderId) {
  const body = el("order-body");
  if (!body) return;
  if (!state.user) {
    body.innerHTML = requireSignIn("Sign in to see this escrow order.");
    return;
  }
  body.innerHTML = spinner("Loading order…");
  try {
    const { order } = await escrow("getOrder", { orderId });
    state.order = order;
    document.title = `Order ${String(order.id).slice(-6).toUpperCase()} | SwiftFind HQ`;
    const isSeller = order.role === "seller";
    const isBuyer = order.role === "buyer";
    const dispatch = order.dispatch || null;
    const dispute = order.dispute || null;
    const paidSteps = ["FUNDS_HELD_IN_ESCROW", "DISPATCHED_IN_TRANSIT", "COMPLETED_RELEASED", "DISPUTED", "REFUNDED"];
    body.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 id="order-title" class="text-lg font-extrabold text-slate-900">Order ${escapeHtml(String(order.id).slice(-6).toUpperCase())}</h1>
        ${statusPill(order.status)}
      </div>
      <div class="mt-3">${orderEscrowStrip(order)}</div>
      ${order.status === "AWAITING_PAYMENT" ? `<div class="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3">
        <p class="text-xs font-extrabold text-amber-900">This order is waiting for a Paystack payment.</p>
        <p class="mt-1 text-[11px] font-semibold text-amber-800">Nothing is held until Paystack confirms the charge. If you already paid, this page updates as soon as the confirmation arrives.</p>
        <a href="/checkout/${encodeURIComponent(order.productId)}" class="mt-2 inline-flex min-h-[40px] items-center rounded-xl bg-emerald-600 px-4 py-2 text-[11px] font-extrabold text-white">Complete payment</a>
      </div>` : ""}
      <div class="mt-3 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        ${order.productImage ? `<img src="${escapeHtml(order.productImage)}" alt="" class="h-16 w-16 rounded-xl object-cover" />` : ""}
        <div class="min-w-0 flex-1">
          <a href="/product/${encodeURIComponent(order.productId)}" class="block truncate text-sm font-extrabold text-slate-900 hover:underline">${escapeHtml(order.productTitle)}</a>
          <p class="text-[11px] font-semibold text-slate-500">${escapeHtml(order.vendorName)} · ${money(order.total)} held</p>
          <p class="text-[10px] font-semibold text-slate-400">Ref ${escapeHtml(order.paymentReference || order.id)}</p>
        </div>
        <a href="/messages/${encodeURIComponent(order.chatId)}" class="shrink-0 rounded-xl border border-slate-300 px-3 py-2 text-[11px] font-extrabold text-slate-700">Open chat</a>
      </div>

      <div class="mt-3 grid grid-cols-3 gap-2 text-center">
        <div class="rounded-xl border ${paidSteps.includes(order.status) ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"} p-2">
          <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Paid</p>
          <p class="text-[11px] font-extrabold text-slate-900">${money(order.total)}</p>
        </div>
        <div class="rounded-xl border ${["DISPATCHED_IN_TRANSIT", "COMPLETED_RELEASED", "DISPUTED"].includes(order.status) ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"} p-2">
          <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Dispatched</p>
          <p class="text-[11px] font-extrabold text-slate-900">${dispatch ? escapeHtml(timeAgo(dispatch.submittedAt)) : "Pending"}</p>
        </div>
        <div class="rounded-xl border ${["COMPLETED_RELEASED", "REFUNDED"].includes(order.status) ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"} p-2">
          <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Released</p>
          <p class="text-[11px] font-extrabold text-slate-900">${order.releasedAt ? escapeHtml(timeAgo(order.releasedAt)) : order.refundedAt ? "Refunded" : "Not yet"}</p>
        </div>
      </div>

      ${isSeller && order.status === "FUNDS_HELD_IN_ESCROW" ? `<div class="mt-3">${dispatchForm()}</div>` : ""}
      ${isBuyer && order.status === "FUNDS_HELD_IN_ESCROW" ? `<div class="mt-3">${notice("Waiting for the vendor to upload dispatch photos and the waybill. You will be notified.", "info")}</div>` : ""}

      ${dispatch ? `<section class="mt-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="text-sm font-extrabold text-slate-900">Dispatch proof</h2>
        <p class="mt-1 text-[11px] font-semibold text-slate-500">Uploaded ${escapeHtml(timeAgo(dispatch.submittedAt))} by ${escapeHtml(order.vendorName)}</p>
        <p class="mt-3 text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Pre-shipment photos</p>
        <div class="mt-1">${proofGallery(dispatch.photos, "No pre-shipment photos.")}</div>
        <p class="mt-3 text-[10px] font-extrabold uppercase tracking-wide text-slate-600">Waybill / dispatch receipt</p>
        <div class="mt-1">${proofGallery([dispatch.waybillPhoto], "No waybill photo.")}</div>
        <div class="mt-3 grid grid-cols-1 gap-1 rounded-xl bg-slate-50 p-2 text-[11px] font-semibold text-slate-700 sm:grid-cols-3">
          <p>Transport: <span class="font-extrabold">${escapeHtml(dispatch.transportCompany)}</span></p>
          <p>Driver: <span class="font-extrabold">${escapeHtml(dispatch.driverName)}</span></p>
          <p>Driver phone: <span class="font-extrabold">${escapeHtml(dispatch.driverPhone)}</span></p>
        </div>
      </section>` : ""}

      ${isBuyer && order.status === "DISPATCHED_IN_TRANSIT" ? `<div class="mt-3">${buyerInspectionPanel(order)}</div>` : ""}

      ${dispute ? `<section class="mt-3 rounded-2xl border border-rose-200 bg-rose-50 p-4">
        <h2 class="text-sm font-extrabold text-rose-900">⚠️ Dispute opened</h2>
        <p class="mt-1 text-[11px] font-semibold text-rose-800">${escapeHtml(dispute.reason)}</p>
        <p class="mt-1 text-[10px] font-semibold text-rose-700">Escrow is frozen. SwiftFind reviews the photos and either releases the vendor or refunds you.</p>
        <div class="mt-2">${proofGallery(dispute.photos, "")}</div>
      </section>` : ""}

      ${order.payoutStatus ? `<div class="mt-3 rounded-2xl border ${order.payoutStatus === "paid" ? "border-emerald-200 bg-emerald-50" : order.payoutStatus === "failed" ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50"} p-3">
        <p class="text-xs font-extrabold ${order.payoutStatus === "paid" ? "text-emerald-900" : order.payoutStatus === "failed" ? "text-rose-900" : "text-amber-900"}">
          ${order.payoutStatus === "paid" ? "Vendor paid" : order.payoutStatus === "failed" ? "Payout needs attention" : "Payout on the way"}
        </p>
        <p class="mt-1 text-[11px] font-semibold ${order.payoutStatus === "paid" ? "text-emerald-800" : order.payoutStatus === "failed" ? "text-rose-800" : "text-amber-800"}">
          ${order.payoutStatus === "paid"
            ? `${money(order.payoutAmount || order.price)} left escrow and is with the vendor's bank. SwiftFind kept the ${money(order.fee)} escrow fee.`
            : order.payoutStatus === "failed"
              ? "Paystack could not complete the transfer. The money is still in escrow and the engine retries automatically."
              : "The full product price is being transferred to the vendor's verified bank account. SwiftFind keeps the escrow fee."}
        </p>
      </div>` : ""}
      <div class="mt-3">${contactCard(order)}</div>
      <p class="mt-3 text-[10px] text-slate-500">Order id ${escapeHtml(order.id)} · payment ${escapeHtml(order.paymentProvider || "simulated")}</p>`;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
  }
}

// Proof uploads are compressed in the browser so a phone photo stays inside the
// gateway limit. The escrow function still validates every payload.
async function compressImage(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that photo."));
    reader.readAsDataURL(file);
  });
  try {
    const image = await new Promise((resolve, reject) => {
      const node = new Image();
      node.onload = () => resolve(node);
      node.onerror = () => reject(new Error("bad image"));
      node.src = dataUrl;
    });
    const max = 900;
    const scale = Math.min(1, max / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.62);
  } catch (error) {
    return dataUrl;
  }
}

function previewPhotos(id, urls) {
  setHtml(id, (urls || []).map(src => `<img src="${escapeHtml(src)}" alt="" class="h-16 w-16 rounded-lg border border-slate-200 object-cover" />`).join(""));
}

window.collectProofPhotos = async (input, kind) => {
  const files = [...(input.files || [])].slice(0, kind === "photos" ? 6 : 1);
  if (!files.length) return;
  const compressed = [];
  for (const file of files) compressed.push(await compressImage(file));
  if (kind === "photos") {
    state.proof.photos = compressed;
    previewPhotos("proof-photos-preview", compressed);
  } else {
    state.proof.waybill = compressed[0] || "";
    previewPhotos("proof-waybill-preview", [state.proof.waybill]);
  }
};

// Releasing money and opening a dispute are the two irreversible buyer actions,
// so both take a second, explicit tap instead of a native dialog.
window.confirmGoodsReceived = async (orderId) => {
  const button = el("confirm-release-btn");
  if (button && button.dataset.armed !== "1") {
    button.dataset.armed = "1";
    button.textContent = "Tap again to release the money";
    button.classList.add("ring-4", "ring-emerald-200");
    return;
  }
  if (button) button.setAttribute("aria-busy", "true");
  try {
    const payout = await releaseAndPayVendor(orderId);
    const paid = payout?.ok && ["processing", "success"].includes(String(payout?.data?.status || ""));
    toast(
      paid ? "Funds released" : "Funds released · payout queued",
      paid
        ? "The vendor has been paid straight to their bank. Thanks for keeping the trade safe."
        : "The order is complete. The payout is queued and the engine retries it automatically."
    );
    await renderOrder(orderId);
  } catch (error) {
    toast("Could not release the funds", error.message, "error");
    if (button) {
      button.removeAttribute("data-armed");
      button.removeAttribute("aria-busy");
      button.textContent = "✅ Confirm goods match & release funds";
      button.classList.remove("ring-4", "ring-emerald-200");
    }
  }
};

window.toggleDisputeForm = () => {
  const form = el("dispute-form");
  if (!form) return;
  form.classList.toggle("hidden");
  if (!form.classList.contains("hidden")) el("dispute-reason")?.focus();
};

window.submitOrderIssue = async (orderId) => {
  const status = el("dispute-status");
  const reason = String(el("dispute-reason")?.value || "").trim();
  if (reason.length < 10) {
    if (status) status.textContent = "Tell us what went wrong in at least 10 characters.";
    return;
  }
  if (!state.disputePhotos.length) {
    if (status) status.textContent = "Add at least one photo of the problem.";
    return;
  }
  if (status) status.textContent = "Freezing the funds and opening the dispute…";
  try {
    await escrow("reportDispute", { orderId, reason, photos: state.disputePhotos });
    state.disputePhotos = [];
    toast("Dispute opened", "The funds stay frozen until SwiftFind reviews your photos.");
    await renderOrder(orderId);
  } catch (error) {
    if (status) status.textContent = error.message;
  }
};

window.collectDisputePhotos = async (input) => {
  const files = [...(input.files || [])].slice(0, 6);
  const compressed = [];
  for (const file of files) compressed.push(await compressImage(file));
  state.disputePhotos = compressed;
  previewPhotos("dispute-photos-preview", compressed);
};

window.submitDispatchProof = async (orderId) => {
  const photos = state.proof.photos;
  const waybillPhoto = state.proof.waybill;
  if (!photos.length) return formMessage("dispatch-status", "Upload at least one pre-shipment photo.", "error");
  if (!waybillPhoto) return formMessage("dispatch-status", "Upload a photo of the waybill.", "error");
  formMessage("dispatch-status", "Uploading proof…", "info");
  try {
    await escrow("submitDispatch", {
      orderId,
      photos,
      waybillPhoto,
      transportCompany: el("dispatch-company")?.value.trim() || "",
      driverName: el("dispatch-driver")?.value.trim() || "",
      driverPhone: el("dispatch-phone")?.value.trim() || ""
    });
    state.proof = { photos: [], waybill: "" };
    toast("Dispatch uploaded", "The buyer has been notified to inspect the item.");
    await renderOrder(orderId);
    refreshBadges();
  } catch (error) {
    formMessage("dispatch-status", error.message, "error");
  }
};

// ---------------------------------------------------------------------------
// /notifications
// ---------------------------------------------------------------------------

const NOTIFICATION_ICONS = {
  message: "💬",
  escrow_payment: "🛡️",
  waybill_upload: "🚚",
  funds_released: "✅",
  dispute: "⚠️",
  refund: "↩️",
  payout: "🏦",
  system: "🔔"
};

async function renderNotifications() {
  const body = el("notifications-body");
  if (!body) return;
  if (!state.user) {
    body.innerHTML = requireSignIn("Notifications tell you when escrow moves.");
    return;
  }
  body.innerHTML = spinner("Loading notifications…");
  try {
    const { notifications = [], unreadCount = 0 } = await escrow("listNotifications");
    if (!notifications.length) {
      body.innerHTML = `<div class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
        <p class="text-sm font-extrabold text-slate-800">Nothing yet</p>
        <p class="mt-1 text-xs text-slate-500">Escrow payments, waybill uploads and fund releases all land here.</p>
      </div>`;
      return;
    }
    body.innerHTML = `
      <p class="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">${unreadCount} unread</p>
      <ul class="space-y-2">${notifications.map(note => `
        <li>
          <a href="${escapeHtml(note.link || "/")}" class="flex gap-3 rounded-2xl border ${note.read ? "border-slate-200 bg-white" : "border-emerald-300 bg-emerald-50/60"} p-3 shadow-sm transition hover:border-emerald-400">
            <span class="text-lg">${NOTIFICATION_ICONS[note.type] || "🔔"}</span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-2">
                <span class="truncate text-sm font-extrabold text-slate-900">${escapeHtml(note.title)}</span>
                <span class="shrink-0 text-[10px] font-semibold text-slate-400">${escapeHtml(timeAgo(note.createdAt))}</span>
              </span>
              <span class="mt-0.5 block text-[11px] font-semibold text-slate-600">${escapeHtml(note.body)}</span>
            </span>
          </a>
        </li>`).join("")}</ul>`;
  } catch (error) {
    body.innerHTML = notice(error.message, "error");
  }
}

window.markAllNotificationsRead = async (event) => {
  event?.preventDefault();
  if (!state.user) return false;
  try {
    await escrow("markNotificationsRead");
    refreshBadges();
    if (!el("view-notifications")?.classList.contains("hidden")) renderNotifications();
    toast("Notifications cleared", "Everything is marked as read.");
  } catch (error) {
    toast("Could not update notifications", error.message, "error");
  }
  return false;
};

// ---------------------------------------------------------------------------
// /admin
// ---------------------------------------------------------------------------

function adminOrderCard(order) {
  const dispatch = order.dispatch || {};
  const dispute = order.dispute || {};
  const open = ["FUNDS_HELD_IN_ESCROW", "DISPATCHED_IN_TRANSIT", "DISPUTED"].includes(order.status);
  return `<article class="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        ${order.productImage ? `<img src="${escapeHtml(order.productImage)}" alt="" class="h-10 w-10 rounded-lg object-cover" />` : ""}
        <div class="min-w-0">
          <p class="truncate text-xs font-extrabold text-slate-900">${escapeHtml(order.productTitle)}</p>
          <p class="text-[10px] font-semibold text-slate-500">${escapeHtml(order.vendorName)} · ${escapeHtml(order.buyerEmail || "buyer")}</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        ${statusPill(order.status)}
        <a href="/order/${encodeURIComponent(order.id)}" class="text-[10px] font-extrabold text-emerald-700 underline">Open</a>
      </div>
    </header>
    <div class="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <section>
        <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Pre-shipment (${(dispatch.photos || []).length})</p>
        <div class="mt-1">${proofGallery(dispatch.photos, "Not uploaded")}</div>
      </section>
      <section>
        <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Waybill</p>
        <div class="mt-1">${proofGallery([dispatch.waybillPhoto], "Not uploaded")}</div>
        ${dispatch.transportCompany ? `<p class="mt-1 text-[10px] font-semibold text-slate-600">${escapeHtml(dispatch.transportCompany)} · ${escapeHtml(dispatch.driverName || "")} · ${escapeHtml(dispatch.driverPhone || "")}</p>` : ""}
      </section>
      <section>
        <p class="text-[9px] font-extrabold uppercase tracking-wide text-slate-500">Buyer dispute (${(dispute.photos || []).length})</p>
        <div class="mt-1">${proofGallery(dispute.photos, "No dispute photos")}</div>
        ${dispute.reason ? `<p class="mt-1 text-[10px] font-semibold text-rose-700">${escapeHtml(dispute.reason)}</p>` : ""}
      </section>
    </div>
    <footer class="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
      <p class="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">${money(order.total)} · fee ${money(order.fee)}</p>
      ${open ? `<button type="button" onclick="adminResolveOrder('${escapeHtml(order.id)}', 'release', this)" class="ml-auto rounded-xl bg-emerald-600 px-3 py-2 text-[10px] font-extrabold text-white">Release funds to vendor</button>
      <button type="button" onclick="adminResolveOrder('${escapeHtml(order.id)}', 'refund', this)" class="rounded-xl border border-rose-300 bg-white px-3 py-2 text-[10px] font-extrabold text-rose-700">Refund buyer</button>` : `<span class="ml-auto text-[10px] font-semibold text-slate-500">Closed</span>`}
    </footer>
  </article>`;
}

async function renderAdmin() {
  const body = el("admin-body");
  if (!body) return;
  if (!state.user) {
    body.innerHTML = requireSignIn("Sign in with the admin account to open the command centre.");
    return;
  }
  body.innerHTML = spinner("Loading escrow totals…");
  // The platform directory totals only exist on this page, never on a vendor
  // dashboard, so the admin mounts that panel after the escrow totals.
  window.mountAdminControlCenter?.();
  try {
    const { totals = {}, orders = [] } = await escrow("adminOverview");
    const cards = [
      { label: "Total escrow held", value: money(totals.heldFunds), tone: "bg-amber-50 text-amber-900" },
      { label: "Commission earned", value: money(totals.commission), tone: "bg-emerald-50 text-emerald-900" },
      { label: "Active orders", value: String(totals.activeOrders ?? 0), tone: "bg-slate-50 text-slate-900" },
      { label: "Disputed orders", value: String(totals.disputedOrders ?? 0), tone: "bg-rose-50 text-rose-900" },
      { label: "Active listings", value: String(totals.activeListings ?? 0), tone: "bg-slate-50 text-slate-900" },
      { label: "Released orders", value: String(totals.releasedOrders ?? 0), tone: "bg-emerald-50 text-emerald-900" }
    ];
    body.innerHTML = `
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        ${cards.map(card => `<div class="rounded-2xl p-3 ${card.tone}">
          <p class="text-[9px] font-extrabold uppercase tracking-wide opacity-80">${escapeHtml(card.label)}</p>
          <p class="mt-1 text-base font-extrabold">${escapeHtml(card.value)}</p>
        </div>`).join("")}
      </div>
      <h2 class="mt-4 text-sm font-extrabold text-slate-900">Orders and visual proof</h2>
      <p class="text-[11px] font-semibold text-slate-500">Compare the vendor's dispatch photos with the buyer's dispute photos before you release or refund.</p>
      <div id="admin-orders" class="mt-2 space-y-2">
        ${orders.length ? orders.map(adminOrderCard).join("") : `<p class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs font-semibold text-slate-500">No escrow orders yet.</p>`}
      </div>`;
  } catch (error) {
    const message = /admins only/i.test(error.message)
      ? "This account is not the SwiftFind admin. Sign in with the admin email to open the command centre."
      : error.message;
    body.innerHTML = notice(message, "error");
  }
}

// Both admin outcomes move real money, so the button arms itself once and the
// second tap confirms. No native dialog: it is dismissed by automation.
const armedAdminActions = new Set();
window.adminResolveOrder = async (orderId, action, button) => {
  const key = `${orderId}:${action}`;
  const label = action === "release" ? "release the funds to the vendor" : "refund the buyer";
  if (!armedAdminActions.has(key)) {
    armedAdminActions.add(key);
    if (button) button.textContent = "Tap again to confirm";
    toast("Confirm the payout", `Tap the same button again to ${label}.`, "info");
    window.setTimeout(() => {
      armedAdminActions.delete(key);
      if (button) button.textContent = action === "release" ? "Release funds to vendor" : "Refund buyer";
    }, 8000);
    return;
  }
  armedAdminActions.delete(key);
  if (button) button.disabled = true;
  try {
    await escrow("adminResolve", { orderId, action });
    toast("Order updated", action === "release" ? "Funds released to the vendor." : "Buyer refunded.");
    await renderAdmin();
  } catch (error) {
    toast("Could not update the order", error.message, "error");
    if (button) button.disabled = false;
  }
};

// ---------------------------------------------------------------------------
// /dashboard escrow wallet
// ---------------------------------------------------------------------------

window.refreshVendorWallet = async () => {
  if (!state.user) return;
  try {
    const { wallet = {}, payoutAccount = null, identity = null, payouts = [] } = await escrow("wallet");
    state.wallet = wallet;
    const summary = walletSummary(wallet);
    if (el("wallet-pending")) el("wallet-pending").textContent = summary.pendingLabel;
    if (el("wallet-available")) el("wallet-available").textContent = summary.availableLabel;
    if (el("wallet-disputed")) el("wallet-disputed").textContent = money(summary.disputed);
    if (el("wallet-withdrawn")) el("wallet-withdrawn").textContent = money(summary.withdrawn);
    if (el("overview-pending")) el("overview-pending").textContent = summary.pendingLabel;
    if (el("overview-available")) el("overview-available").textContent = summary.availableLabel;
    events.emit(EVENTS.WALLET_UPDATED, { available: summary.available, pending: summary.pending });
    if (payoutAccount) {
      if (el("payout-bank")) el("payout-bank").value = payoutAccount.bankName || "";
      if (el("payout-account-number")) el("payout-account-number").value = payoutAccount.accountNumber || "";
      if (el("payout-account-name")) el("payout-account-name").value = payoutAccount.accountName || "";
    }
    paintPayoutAccount(payoutAccount);
    paintPayoutLedger(payouts, wallet);
    paintWithdrawalIdentity(identity);
  } catch (error) {
    console.warn("Could not load the escrow wallet:", error?.message || error);
  }
  try {
    const { orders = [] } = await escrow("listOrders", { role: "seller" });
    setHtml("vendor-orders", orders.length
      ? `<p class="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Escrow orders</p>
        <ul class="space-y-1">${orders.slice(0, 8).map(order => `
          <li><a href="/order/${encodeURIComponent(order.id)}" class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-semibold text-slate-700">
            <span class="truncate">${escapeHtml(order.productTitle)}</span>
            <span class="shrink-0 font-extrabold">${money(order.total)}</span>
            <span class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-extrabold uppercase text-slate-600">${escapeHtml(String(order.status || "").replace(/_/g, " ").toLowerCase())}</span>
          </a></li>`).join("")}</ul>`
      : "");
  } catch (error) {
    console.warn("Could not load vendor orders:", error?.message || error);
  }
};

// A saved account is not a payable account: Paystack needs a transfer recipient,
// so the badge says which of the two the vendor has.
function paintPayoutAccount(account) {
  const badge = el("payout-verified-badge");
  if (!badge) return;
  const verified = account?.verified === true;
  badge.textContent = verified ? "Verified · payouts ready" : account ? "Saved · verify to enable payouts" : "No account saved";
  badge.className = `rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${verified ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`;
}

// Every transfer the engine has made, newest first, with the escrow fee shown
// once so the vendor can see exactly what the platform kept.
function paintPayoutLedger(payouts, wallet) {
  const list = el("payout-history");
  if (!list) return;
  const rows = Array.isArray(payouts) ? payouts : [];
  const fee = Number(wallet?.commission || 0);
  const feeLine = fee > 0
    ? `<p class="mt-2 text-[10px] font-semibold text-slate-500">Escrow service fees retained by SwiftFind: ${money(fee)}</p>`
    : "";
  if (!rows.length) {
    list.innerHTML = `<p class="text-[11px] font-semibold text-slate-500">No payouts yet. When a buyer confirms delivery, the full product price is transferred to your bank automatically.</p>${feeLine}`;
    return;
  }
  list.innerHTML = `<p class="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">Payout history</p>
    <ul class="mt-1 space-y-1">${rows.slice(0, 8).map(row => {
      const status = String(row.status || "").toLowerCase();
      const tone = status === "success" ? "bg-emerald-100 text-emerald-800"
        : status === "failed" || status === "reversed" ? "bg-rose-100 text-rose-800"
        : "bg-amber-100 text-amber-900";
      return `<li class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-semibold text-slate-700">
        <span class="truncate">${money(row.amount)}${row.orderId ? ` · order ${escapeHtml(String(row.orderId).slice(-6).toUpperCase())}` : " · balance"}</span>
        <span class="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase ${tone}">${escapeHtml(status || "queued")}</span>
      </li>`;
    }).join("")}</ul>${feeLine}`;
}

// The identity panel only needs to answer one question: can this seller withdraw?
function paintWithdrawalIdentity(identity) {
  const verified = identity?.verified === true;
  const badge = el("kyc-status-badge");
  if (badge) {
    badge.textContent = verified ? "Verified" : "Not verified";
    badge.className = `rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${verified ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`;
  }
  const copy = el("kyc-status-copy");
  if (copy && verified) {
    copy.textContent = `Identity verified${identity.fullName ? ` for ${identity.fullName}` : ""}${identity.ninLast4 ? ` · NIN ending ${identity.ninLast4}` : ""}. Withdrawals are unlocked.`;
  }
  const form = el("kyc-form");
  if (form && verified) form.classList.add("hidden");
  if (form && !verified) form.classList.remove("hidden");
}

// Saving the account and verifying it are one step: Paystack resolves the
// account name and stores a transfer recipient, and only then can money move.
window.verifyPayoutAccount = async () => {
  const bankName = el("payout-bank")?.value.trim() || "";
  const accountNumber = el("payout-account-number")?.value.trim() || "";
  const status = el("payout-status");
  const button = el("verify-payout-button");
  if (!bankName || !/^[1-9][0-9]{9}$/.test(accountNumber)) {
    if (status) status.textContent = "Enter your bank name and a 10-digit account number.";
    return false;
  }
  if (button) button.setAttribute("aria-busy", "true");
  if (status) status.textContent = "Checking the account with Paystack…";
  try {
    if (!(await payoutProviderReady())) {
      if (status) status.textContent = "Payouts are being switched on. Your account will be verified automatically.";
      return false;
    }
    const result = await payoutCall("resolveAccount", { bankName, accountNumber });
    if (!result.ok) {
      if (status) status.textContent = result.error || "Paystack could not verify that account.";
      toast("Could not verify that account", result.error || "Check the bank and account number.", "error");
      return false;
    }
    const data = result.data || {};
    if (el("payout-account-name")) el("payout-account-name").value = data.accountName || "";
    if (status) status.textContent = data.message || "Account verified.";
    toast("Bank account verified", `${data.accountName || "Account"} · ${data.bankName || bankName}`);
    await window.refreshVendorWallet();
    return true;
  } catch (error) {
    if (status) status.textContent = error.message || "Could not verify that account.";
    return false;
  } finally {
    if (button) button.removeAttribute("aria-busy");
  }
};

window.savePayoutAccount = () => window.verifyPayoutAccount();

// Moving money out of escrow takes two deliberate taps: a native confirm() is
// dismissed by automation and by some in-app browsers, which made the button
// look broken. The gateway is the real gate, including the identity check.
let withdrawalArmed = false;
window.requestWithdrawal = async () => {
  const status = el("payout-status");
  const button = el("withdraw-button");
  const gate = canWithdraw(state.wallet);
  const available = gate.amount;
  if (gate.reason === "no_available_balance") {
    toast("Nothing to withdraw", "Released escrow funds appear here first.", "error");
    return false;
  }
  if (gate.reason === "payout_account_missing") {
    toast("Save your payout account", "Add the bank account the payout should land in, then withdraw.", "error");
    return false;
  }
  if (!gate.ok) {
    toast("Withdrawal blocked", "The amount is not available to withdraw right now.", "error");
    return false;
  }
  if (!withdrawalArmed) {
    withdrawalArmed = true;
    if (button) button.textContent = `Tap again to withdraw ${money(available)}`;
    if (status) status.textContent = "Identity and bank account are checked when you confirm.";
    window.setTimeout(() => {
      withdrawalArmed = false;
      if (button) button.textContent = "Withdraw available balance";
    }, 8000);
    return false;
  }
  withdrawalArmed = false;
  if (button) button.textContent = "Withdraw available balance";
  if (status) status.textContent = "Requesting withdrawal…";
  try {
    const result = await payoutCall("withdraw", { amount: available });
    if (!result.ok) throw new Error(result.error || "Could not start the withdrawal.");
    const message = result.data?.message || "Withdrawal started — the transfer leaves within minutes.";
    if (status) status.textContent = message;
    toast("Withdrawal started", message);
    events.emit(EVENTS.ESCROW_CHANGED, { orderId: "", state: "released", amount: available });
    await window.refreshVendorWallet();
  } catch (error) {
    if (status) status.textContent = error.message;
    // The identity gate is the one failure with an obvious next step.
    if (/verify your identity|save the bank account/i.test(error.message || "")) {
      window.goToDashboard?.("wallet");
    }
  }
  return false;
};

// ---------------------------------------------------------------------------
// Header badges
// ---------------------------------------------------------------------------

async function refreshBadges() {
  const bellBadge = el("header-bell-badge");
  const messageBadge = el("header-messages-badge");
  if (!state.user) {
    bellBadge?.classList.add("hidden");
    messageBadge?.classList.add("hidden");
    return;
  }
  try {
    const { unreadCount = 0, unreadChats = 0 } = await escrow("listNotifications");
    state.notifications = { unreadCount, unreadChats };
    if (bellBadge) {
      bellBadge.textContent = unreadCount > 9 ? "9+" : String(unreadCount);
      bellBadge.classList.toggle("hidden", unreadCount === 0);
    }
    if (messageBadge) {
      messageBadge.textContent = unreadChats > 9 ? "9+" : String(unreadChats);
      messageBadge.classList.toggle("hidden", unreadChats === 0);
    }
  } catch (error) {
    bellBadge?.classList.add("hidden");
    messageBadge?.classList.add("hidden");
  }
}

window.refreshEscrowBadges = refreshBadges;
window.paymentProviderReady = paymentProviderReady;

const PAGE_TITLES = {
  listings: "Marketplace | SwiftFind HQ",
  messages: "Messages | SwiftFind HQ",
  notifications: "Notifications | SwiftFind HQ",
  admin: "Escrow command centre | SwiftFind HQ"
};

// ---------------------------------------------------------------------------
// Router entry point, called by owner.js for every marketplace deep link
// ---------------------------------------------------------------------------

window.renderMarketplaceRoute = async (route) => {
  state.route = route;
  clearInterval(chatTimer);
  const name = String(route?.name || "");
  const param = String(route?.param || "");
  switch (name) {
    case "listings":
      showPage("listings");
      await renderListings();
      break;
    case "product":
      showPage("product");
      await renderProduct(param);
      break;
    case "vendor":
      showPage("vendor");
      await renderVendor(param);
      break;
    case "messages":
      showPage("messages");
      await renderMessages();
      break;
    case "chat":
      showPage("chat");
      await renderChat(param);
      break;
    case "checkout":
      showPage("checkout");
      await renderCheckout(param);
      break;
    case "order":
      showPage("order");
      await renderOrder(param);
      break;
    case "notifications":
      showPage("notifications");
      await renderNotifications();
      break;
    case "admin":
      showPage("admin");
      await renderAdmin();
      break;
    default:
      navigate("/listings");
      return;
  }
  // Re-assert after the renderer resolves: the tab title is also part of the
  // page, and a route change must never leave the previous page's title behind.
  if (PAGE_TITLES[name]) document.title = PAGE_TITLES[name];
  refreshBadges();
};

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function boot() {
  const auth = authInstance();
  if (auth) {
    onAuthStateChanged(auth, user => {
      const changed = state.user?.uid !== user?.uid;
      state.user = user;
      refreshBadges();
      if (changed && state.route && window.marketplaceActive()) {
        window.renderMarketplaceRoute(state.route);
      }
    });
  }
  window.addEventListener("popstate", () => {
    if (window.location.pathname === "/") mountHomeListings();
    refreshBadges();
  });
  // owner.js parses the deep link before this module exists on a cold load.
  if (window.sfPendingMarketplaceRoute) {
    window.renderMarketplaceRoute(window.sfPendingMarketplaceRoute);
  }
  mountHomeListings();
  refreshBadges();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}

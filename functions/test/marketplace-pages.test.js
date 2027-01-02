// The escrow marketplace ships as dedicated pages: one route, one section in
// index.html, one renderer in marketplace.js, and a back control that works.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const readRepoFile = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

const index = readRepoFile("index.html");
const owner = readRepoFile("owner.js");
const marketplace = readRepoFile("marketplace.js");
const escrowSql = readRepoFile("supabase/escrow.sql");
const schema = readRepoFile("supabase/schema.sql");

const ROUTES = ["listings", "product", "vendor", "messages", "chat", "checkout", "order", "notifications", "admin"];

test("every escrow page is a full page with its own section and renderer", () => {
  for (const route of ROUTES) {
    const section = new RegExp(`<main id="view-${route}" class="mkt-page hidden`);
    assert.match(index, section, `index.html needs a #view-${route} page`);
    assert.match(marketplace, new RegExp(`case "${route}":`), `marketplace.js needs a ${route} renderer`);
    assert.match(marketplace, new RegExp(`showPage\\("${route}"\\)|case "${route}":[\\s\\S]{0,80}showPage\\("${route}"\\)`),
      `${route} must paint its own page`);
  }
});

test("the router parses every marketplace route before the directory rules", () => {
  const routes = readRepoFile("services/routes.mjs");
  assert.match(routes, /export function parseMarketplaceRoute\(rawSegments = \[\]\) \{/);
  for (const head of ["listings", "notifications", "admin", "messages", "checkout", "order", "vendor", "product"]) {
    assert.match(routes, new RegExp(`head === "${head}"`), `parseMarketplaceRoute must handle /${head}`);
  }
  const parse = /function parseRoute\(pathname = "\/", search = ""\) \{([\s\S]*?)\n  \}/.exec(routes);
  assert.ok(parse, "parseRoute moved; update this test");
  const mktAt = parse[1].indexOf("parseMarketplaceRoute(splitPath(pathname))");
  const cityAt = parse[1].indexOf("segments[0]");
  assert.ok(mktAt > -1 && cityAt > -1 && mktAt < cityAt, "marketplace routes win over the city fallback");
  // classifyRoute sends a marketplace route to its own renderer, never to the grid.
  assert.match(routes, /if \(route\.mkt\) return "marketplace";/);
  assert.match(owner, /if \(kind === "marketplace"\) \{\n    renderMarketplaceRoute\(\{ route, gen \}\);/);
  assert.match(owner, /window\.renderMarketplaceRoute\?\.\(route\.mkt\)/);
});

test("marketplace ids survive the path normaliser", () => {
  // chat and order ids mix case; lowercasing the path would break every link
  assert.match(owner, /!parseMarketplaceRoute\(segments\) && pathname !== pathname\.toLowerCase\(\)/);
  const normalize = /function normalizeDirectoryPath\(\) \{([\s\S]*?)\n\}/.exec(owner);
  assert.ok(normalize, "normalizeDirectoryPath moved; update this test");
  assert.match(normalize[1], /parseMarketplaceRoute\(segments\)/);
});

test("a marketplace page cannot be painted underneath the directory or the dashboard", () => {
  assert.match(owner, /const marketplaceOpen = window\.marketplaceActive\?\.\(\) === true;/);
  assert.match(owner, /Boolean\(hidden\) \|\| otherViewOpen \|\| marketplaceOpen/);
  assert.match(owner, /\["feed", "post-product", "auth", "dashboard", "review"(?:, "claim")?\]\.some/);
  assert.match(owner, /window\.showView = \(v\) => \{\n  window\.closeMarketplaceViews\?\.\(\);/);
  assert.match(marketplace, /window\.closeMarketplaceViews = \(\) => \{/);
});

test("no escrow flow hides behind a modal or a dead link", () => {
  const start = index.indexOf("<!-- ===================== ESCROW MARKETPLACE PAGES");
  const end = index.indexOf('<section id="view-review"', start);
  const block = index.slice(start, end === -1 ? index.length : end);
  assert.ok(block.length > 1000, "the marketplace page block is present");
  assert.doesNotMatch(block, /href="#"/, "no dead href=# in the marketplace pages");
  assert.doesNotMatch(block, /onclick="open[A-Za-z]*Modal/, "marketplace pages open real pages, not modals");
  assert.match(block, /href="\/listings"/);
  assert.match(block, /href="\/messages"/);
  // every page offers a working way back
  assert.match(block, /marketplaceBack\(\)/);
  assert.match(marketplace, /window\.marketplaceBack = \(event\) => \{/);
  assert.match(marketplace, /window\.history\.back\(\)/);
});

test("the product and storefront pages never print a phone number", () => {
  const productRenderer = /async function renderProduct\(productId\) \{([\s\S]*?)\n\}/.exec(marketplace);
  assert.ok(productRenderer, "renderProduct moved; update this test");
  assert.doesNotMatch(productRenderer[1], /wa\.me|tel:|whatsapp/i, "contact unlocks on the order page only");
  const card = /function productCard\(product\) \{([\s\S]*?)\n\}/.exec(marketplace);
  assert.ok(card, "productCard moved; update this test");
  assert.doesNotMatch(card[1], /wa\.me|tel:|whatsapp|phone/i);
  // the only place a number is rendered is the gated order contact card
  assert.match(marketplace, /function contactCard\(order\) \{\n  if \(!order\.contactUnlocked\) \{/);
  assert.match(marketplace, /href="tel:\$\{escapeHtml\(phone\)\}"/);
});

test("the escrow gateway owns every write and no helper is callable by a browser", () => {
  assert.match(escrowSql, /create or replace function public\.escrow_gateway\(/);
  for (const action of [
    "createOrder", "submitDispatch", "confirmRelease", "reportDispute",
    "startChat", "sendMessage", "wallet", "savePayoutAccount", "requestWithdrawal",
    "listNotifications", "markNotificationsRead", "adminOverview", "adminResolve"
  ]) {
    assert.match(escrowSql, new RegExp(`v_action (?:=|in) [^\\n]*'${action}'`), `gateway must implement ${action}`);
  }
  assert.match(escrowSql, /grant execute on function public\.escrow_gateway\(text, jsonb, text\) to anon, authenticated;/);
  for (const helper of ["escrow_firebase_user(text)", "escrow_actor(text)", "escrow_notify(text, text, text, text, text)"]) {
    assert.match(escrowSql, new RegExp(`revoke all on function public\\.${helper.replace(/[()]/g, "\\$&").replace(/, /g, ", ")} from public, anon, authenticated;`),
      `${helper} must stay internal`);
  }
  // the escrow tables stay service-role only, so the publishable key reads nothing
  for (const table of ["orders", "chats", "chat_messages", "app_notifications", "vendor_payout_accounts", "payout_requests"]) {
    assert.match(schema, new RegExp(`alter table public\\.${table} enable row level security;`), `${table} must enable RLS`);
  }
  assert.match(schema, /create policy %I on public\.%I for all using \(public\.is_admin\(\)\) with check \(public\.is_admin\(\)\)/);
});

test("money and roles are decided on the server, never in the browser", () => {
  // the browser may display the fee, but createOrder recomputes it in Postgres
  assert.match(marketplace, /escrowTotals/);
  assert.match(readRepoFile("services/payments.mjs"), /export const ESCROW_FEE_RATE = 0\.05;/);
  assert.match(escrowSql, /v_fee := round\(v_price \* 0\.05\);/);
  assert.doesNotMatch(escrowSql, /p_payload->>'fee'|p_payload->>'total'/, "the client cannot name the price");
  for (const guard of [
    "Only the buyer can release these funds.",
    "Only the vendor can dispatch this order.",
    "Only the buyer can report an issue.",
    "Admins only.",
    "This vendor cannot take escrow payments yet."
  ]) {
    assert.ok(escrowSql.includes(guard), `gateway must enforce: ${guard}`);
  }
});

test("the chat blocks contact details until an order is funded", () => {
  assert.match(escrowSql, /v_body ~ '\[0-9\]\{7,\}'/);
  assert.match(escrowSql, /whats \?app\|telegram\|call me\|bank \?transfer/);
  assert.match(escrowSql, /Phone numbers and payment handles are blocked until this order is funded in escrow/);
  assert.match(marketplace, /Messages containing contact details are blocked automatically/);
});

test("proof photos are validated and capped inside the gateway", () => {
  assert.match(escrowSql, /if left\(v_photo #>> '\{\}', 11\) <> 'data:image\/' then/);
  assert.match(escrowSql, /if length\(v_photo #>> '\{\}'\) > 1600000 then/);
  assert.match(escrowSql, /Upload at least one pre-shipment photo/);
  assert.match(escrowSql, /Upload a photo of the waybill or dispatch receipt/);
  assert.match(marketplace, /async function compressImage\(file\) \{/);
});

test("the dashboard wallet, notifications and admin console are reachable pages", () => {
  assert.match(index, /<section id="dashboard-escrow"/);
  assert.match(index, /id="wallet-available"/);
  assert.match(index, /onsubmit="event\.preventDefault\(\); savePayoutAccount\(\)"/);
  assert.match(owner, /window\.refreshVendorWallet\?\.\(\);/);
  assert.match(index, /<a id="header-bell" href="\/notifications"/);
  assert.match(index, /<a id="header-messages" href="\/messages"/);
  assert.match(marketplace, /window\.refreshEscrowBadges = refreshBadges;/);
  assert.match(index, /<a href="\/admin"|<main id="view-admin"/);
});

test("/login and /register are real routes that reuse the auth view", () => {
  const routes = readRepoFile("services/routes.mjs");
  assert.match(routes, /export function isAuthPath\(pathname = "\/"\) \{/);
  assert.match(routes, /return clean === "\/login" \|\| clean === "\/register";/);
  assert.match(routes, /if \(isAuthPath\(path\)\) return "auth";/);
  assert.match(owner, /function renderAuthRoute\(\{ path \}\) \{/);
  assert.match(owner, /window\.openAuth\?\.\(isAuthPath\(path\) && path\.toLowerCase\(\)\.includes\("register"\)\)/);
  // /dashboard and its five sections are one route family, so a vendor can
  // bookmark /dashboard/wallet and land on that panel.
  assert.match(routes, /if \(isDashboardPath\(path\)\) return "dashboard";/);
  assert.match(routes, /export function dashboardSectionFromPath\(pathname = "\/"\) \{/);
  assert.match(owner, /window\.goToDashboard = \(section = "overview"\) => \{/);
  assert.match(owner, /window\.applyDashboardSection = /);
});

test("every inline handler a marketplace page renders is defined", () => {
  // confirmGoodsReceived was rendered but never defined, so the release button
  // silently did nothing. Any handler in markup must exist as a global.
  const files = ["index.html", "marketplace.js", "owner.js"].map(readRepoFile);
  const referenced = new Set();
  for (const source of files) {
    for (const match of source.matchAll(/on(?:click|change|input|submit)="(?:event\.preventDefault\(\);\s*)?([A-Za-z_$][\w$]*)\(/g)) {
      referenced.add(match[1]);
    }
    for (const match of source.matchAll(/on(?:click|change|input|submit)="return ([A-Za-z_$][\w$]*)\(/g)) {
      referenced.add(match[1]);
    }
  }
  const defined = new Set();
  for (const source of files) {
    for (const match of source.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) defined.add(match[1]);
    for (const match of source.matchAll(/function ([A-Za-z_$][\w$]*)\s*\(/g)) defined.add(match[1]);
  }
  const builtins = new Set(["event", "this", "return", "if"]);
  const missing = [...referenced].filter(name => !defined.has(name) && !builtins.has(name));
  assert.deepEqual(missing, [], `inline handlers with no definition: ${missing.join(", ")}`);
});

test("releasing money needs a second tap and never a browser dialog", () => {
  assert.match(marketplace, /window\.confirmGoodsReceived = async \(orderId\) => \{/);
  assert.match(marketplace, /button\.dataset\.armed !== "1"/);
  assert.match(marketplace, /Tap again to release the money/);
  assert.match(marketplace, /await escrow\("confirmRelease", \{ orderId \}\);/);
  const release = /window\.confirmGoodsReceived = async[\s\S]*?\n\};/.exec(marketplace)?.[0] || "";
  assert.ok(release.length > 100, "confirmGoodsReceived is implemented");
  assert.doesNotMatch(release, /window\.confirm\(/, "the release path must not depend on a native dialog");
});

test("a dispute needs a reason and at least one photo before it is filed", () => {
  assert.match(marketplace, /window\.submitOrderIssue = async \(orderId\) => \{/);
  assert.match(marketplace, /reason\.length < 10/);
  assert.match(marketplace, /if \(!state\.disputePhotos\.length\)/);
  assert.match(marketplace, /await escrow\("reportDispute", \{ orderId, reason, photos: state\.disputePhotos \}\);/);
  assert.match(marketplace, /window\.toggleDisputeForm = \(\) => \{/);
});

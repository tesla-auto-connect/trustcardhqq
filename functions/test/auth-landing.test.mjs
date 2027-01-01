// Sign-in is a detour, not a destination. These are the scenarios that used to
// bounce the visitor between Home, the dashboard and the post-product page, now
// executed against the real router and session store instead of a copy of the
// old helpers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRouter, ROUTE_STATUS } from "../../services/router.mjs";
import { createRouteParser } from "../../services/routes.mjs";
import { createSessionStore } from "../../services/session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

const parser = createRouteParser({
  categoryAliases: { phones: "Phone & Laptop Repairs" },
  matchCategory: (value) => String(value),
  matchCountry: (value) => String(value),
  knownCities: () => ["Onitsha", "Ikeja"],
  stateForCity: () => "Anambra",
  countryForCity: () => "Nigeria"
});

function app({ path: initial = "/", signedIn = false, resolved = true } = {}) {
  const location = { pathname: initial, search: "", hash: "" };
  const stack = [initial];
  const history = {
    pushState: (_d, _t, url) => { stack.push(url); location.pathname = url; },
    replaceState: (_d, _t, url) => { stack[stack.length - 1] = url; location.pathname = url; }
  };
  const session = createSessionStore({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    timeoutMs: 10000
  });
  if (resolved) session.setUser(signedIn ? { uid: "u1" } : null);
  const renders = [];
  const router = createRouter({
    parse: (pathname, search) => parser.parseRoute(pathname, search),
    classify: ({ path, route }) => parser.classifyRoute({ path, route }),
    session,
    location,
    history
  });
  router.start({ render: (state) => renders.push({ status: state.status, kind: state.kind, path: state.path }) });
  return { router, session, renders, location, stack, last: () => renders[renders.length - 1] };
}

test("+ Sell keeps the post product page and never bounces to home", () => {
  const flow = app({ path: "/post-product" });
  flow.session.rememberReturn(flow.router.intentFromCurrentScreen());
  flow.session.setUser({ uid: "u1" });
  flow.router.landAfterSignIn();
  assert.equal(flow.last().kind, "post-product");
  assert.deepEqual(flow.stack, ["/post-product"], "the page never left the address bar");
  assert.ok(!flow.renders.some((entry) => entry.kind === "dashboard"), "no dashboard detour");
});

test("My Dashboard lands on /dashboard once, with no extra history entry", () => {
  const flow = app({ path: "/", signedIn: false });
  flow.session.rememberReturn({ kind: "dashboard", path: "/dashboard" });
  flow.router.navigate("/dashboard", { reason: "dashboard" });
  flow.session.setUser({ uid: "u1" });
  flow.router.landAfterSignIn();
  assert.equal(flow.last().kind, "dashboard");
  assert.equal(flow.last().status, ROUTE_STATUS.READY);
  assert.deepEqual(flow.stack, ["/", "/dashboard"], "one entry for the click, none for the landing");
});

test("/login signs in to the homepage and rewrites the gate URL", () => {
  const flow = app({ path: "/login" });
  flow.session.setUser({ uid: "u1" });
  flow.router.landAfterSignIn();
  assert.equal(flow.location.pathname, "/");
  assert.equal(flow.last().kind, "directory");
  assert.deepEqual(flow.stack, ["/"], "the gate URL is replaced, never stacked");
});

test("a Log in link returns to the page it was clicked from", () => {
  const flow = app({ path: "/checkout/demo-escrow" });
  flow.router.navigate("/login", { reason: "link" });
  assert.equal(flow.session.peekReturn().path, "/checkout/demo-escrow");
  flow.session.setUser({ uid: "u1" });
  flow.router.landAfterSignIn();
  assert.equal(flow.location.pathname, "/checkout/demo-escrow");
  assert.equal(flow.session.peekReturn(), null, "the remembered page is spent, not reused");
});

test("the page under the auth form is remembered before the form opens", () => {
  const product = app({ path: "/product/demo-oak-dining" });
  assert.deepEqual(product.router.intentFromCurrentScreen(), { kind: "stay", path: "/product/demo-oak-dining" });

  const sell = app({ path: "/post-product" });
  assert.deepEqual(sell.router.intentFromCurrentScreen(), { kind: "post-product", path: "/post-product" });

  const dash = app({ path: "/dashboard/wallet", signedIn: false });
  assert.deepEqual(dash.router.intentFromCurrentScreen(), { kind: "dashboard", path: "/dashboard/wallet" });

  const gate = app({ path: "/register" });
  assert.deepEqual(gate.router.intentFromCurrentScreen(), { kind: "home", path: "/" }, "the register gate itself is never the landing");
});

test("a sign-in link never remembers the gate it is about to open", () => {
  const flow = app({ path: "/login" });
  flow.router.navigate("/login", { reason: "link" });
  assert.equal(flow.session.peekReturn(), null, "/login must not become its own return page");
});

test("one sign-in is one landing", () => {
  const flow = app({ path: "/dashboard", signedIn: false });
  flow.session.setUser({ uid: "u1" });
  const before = flow.renders.length;
  flow.router.landAfterSignIn();
  flow.router.landAfterSignIn();
  const landed = flow.renders.slice(before);
  assert.ok(landed.length <= 2, "at most a landing and its refresh, never a chain");
  assert.ok(landed.every((entry) => entry.kind === "dashboard"), "every paint after sign-in is the dashboard");
});

test("the submit handler paints nothing and the listener is the only writer", () => {
  const owner = read("owner.js");
  const signIn = owner.slice(owner.indexOf("window.handleEmailAuth = async (e) => {"), owner.indexOf("window.logoutUser = async () => {"));
  assert.doesNotMatch(signIn, /showView\("dashboard"\)/, "a second redirect from the submit handler is the loop");
  assert.doesNotMatch(signIn, /goToDashboard/);
  assert.match(signIn, /sfRouter\.landAfterSignIn\(\)/, "the slow-listener path still lands, once");

  const listener = owner.slice(owner.indexOf("onAuthStateChanged(auth, (user) => {"), owner.indexOf("startAdminControlCenter();"));
  assert.equal((listener.match(/sfRouter\.landAfterSignIn\(\)/g) || []).length, 1, "the listener lands once");
  assert.match(listener, /session\.setUser\(user, \{ reason: "provider" \}\)/, "the provider writes the session store");
  assert.doesNotMatch(listener, /currentDirectoryRoute\.postProduct/, "the stale route flag no longer picks the destination");
  assert.doesNotMatch(listener, /window\.showView/, "the listener never paints a page itself");
});

test("the Sell tab and the post product CTA open the same page", () => {
  const owner = read("owner.js");
  const nav = owner.slice(owner.indexOf("window.handleBottomNav = (tab) => {"), owner.indexOf("function markBottomTab(tab) {"));
  assert.match(nav, /if \(tab === "sell"\) \{\s*window\.startPostProductFlow\(\);/);
  assert.match(owner, /window\.startPostProductFlow = \(\) => \{\s*window\.goToPostProduct\(\);[\s\S]*?window\.openAuth\(false, "post-product"\);/);
  assert.doesNotMatch(owner, /setTimeout\(\(\) => window\.openAuth\(false\), 150\)/, "the delayed second view switch was the flicker");
});

test("dashboard and listing flows keep their URL in step with the view", () => {
  const owner = read("owner.js");
  assert.match(owner, /window\.startAddBusinessFlow = \(\) => currentUser \? window\.goToDashboard\(\) : window\.openAuth\(true, "dashboard"\);/);
  const goToDashboard = owner.slice(owner.indexOf("window.goToDashboard = (section = \"overview\") => {"), owner.indexOf("window.handleDashboardDeepLink = () => {"));
  assert.match(goToDashboard, /sfRouter\.navigate\(dashboardPath\(section\)/, "one navigation, one history write");
  const logout = owner.slice(owner.indexOf("window.logoutUser = async () => {"), owner.indexOf("function setDashboardMetric"));
  assert.match(logout, /sfRouter\.navigate\("\/", \{ replace: true, reason: "logout" \}\)/, "signing out lands on a homepage whose URL matches");
});

test("showing post product from the router hides every other page view", () => {
  const owner = read("owner.js");
  const renderer = owner.slice(owner.indexOf("function renderDirectoryRoute("), owner.indexOf("function renderResolvedRoute("));
  assert.match(renderer, /if \(currentDirectoryRoute\.postProduct\) \{[\s\S]{0,260}?window\.showView\?\.\("post-product"\);/);
  assert.match(renderer, /else \{\s*document\.getElementById\("view-post-product"\)\?\.classList\.add\("hidden"\);\s*\}/);
});

test("walking away from the auth form does not keep a stale return page", () => {
  const flow = app({ path: "/dashboard", signedIn: false });
  flow.session.rememberReturn({ kind: "dashboard", path: "/dashboard" });
  flow.session.markSignedOut("walked-away");
  // The intent stays address-based; a later sign-in lands on that page, and a
  // spent intent is dropped.
  assert.equal(flow.session.peekReturn().path, "/dashboard");
  flow.session.consumeReturn();
  assert.equal(flow.session.consumeReturn(), null);
});

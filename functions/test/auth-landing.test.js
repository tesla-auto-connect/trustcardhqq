const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

// The landing helpers live between the auth-return constant and the Firebase
// listener, which is the only caller that matters for the redirect loop.
function landingSource() {
  const owner = read("owner.js");
  const start = owner.indexOf("const AUTH_RETURN_VIEWS = [");
  const end = owner.indexOf("function initializeFirebaseAuth() {", start);
  assert.ok(start > 0 && end > start, "the auth landing helpers moved; update this test");
  return owner.slice(start, end);
}

function makeElement(hidden) {
  const classes = new Set(hidden ? ["hidden"] : []);
  return {
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      }
    },
    textContent: "",
    scrollIntoView() {},
    focus() {},
    setAttribute() {},
    removeAttribute() {}
  };
}

// A page view set plus the tiny slice of the browser the helpers touch. Every
// navigation is recorded so a test can count how many times the screen moved.
function harness({ path: initialPath = "/", visible = [], remembered = null } = {}) {
  const elements = new Map(
    ["home", "auth", "dashboard", "feed", "post-product", "review"].map(view => [`view-${view}`, makeElement(!visible.includes(view))])
  );
  const document = {
    title: "",
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => []
  };
  const location = { pathname: initialPath, search: "" };
  const calls = { showView: [], routing: 0, replaces: [], pushes: [], rendered: 0 };
  const state = { currentDirectoryRoute: { postProduct: false, reviewSlug: "", productSlug: "" }, authReturnTarget: remembered };

  const window = {
    location,
    history: {
      replaceState: (data, title, url) => {
        calls.replaces.push(url);
        const [pathname, search = ""] = String(url).split("?");
        location.pathname = pathname;
        location.search = search ? `?${search}` : "";
      },
      pushState: (data, title, url) => {
        calls.pushes.push(url);
        const [pathname, search = ""] = String(url).split("?");
        location.pathname = pathname;
        location.search = search ? `?${search}` : "";
      }
    },
    showView: (view) => {
      calls.showView.push(view);
      elements.forEach((element, id) => element.classList.add("hidden"));
      elements.get(`view-${view}`)?.classList.remove("hidden");
    },
    goToDashboard: (section) => {
      calls.showView.push("dashboard");
      if (location.pathname !== "/dashboard") window.history.pushState({}, "", "/dashboard");
      elements.forEach((element) => element.classList.add("hidden"));
      elements.get("view-dashboard")?.classList.remove("hidden");
      return section;
    }
  };
  window.window = window;

  const factory = new Function(
    "window",
    "document",
    "currentDirectoryRoute",
    "dashboardSectionFromPath",
    "initializeDirectoryRouting",
    "renderPostProductPage",
    "POST_PRODUCT_TITLE",
    "state",
    `let authReturnTarget = state.authReturnTarget;
     let lastLandedUid = "";
     ${landingSource()}
     return {
       authReturnFromScreen,
       resolveAuthReturn,
       rememberAuthReturn,
       landAfterAuth,
       authSurfaceVisible,
       normalizeAuthView,
       get target() { return authReturnTarget; },
       set target(value) { authReturnTarget = value; },
       get lastLandedUid() { return lastLandedUid; },
       set lastLandedUid(value) { lastLandedUid = value; }
     };`
  );

  const api = factory(
    window,
    document,
    state.currentDirectoryRoute,
    (value) => {
      const clean = String(value || "").toLowerCase().replace(/\/+$/, "");
      const match = clean.match(/^\/dashboard\/([a-z-]+)$/);
      return match ? match[1] : "overview";
    },
    () => {
      calls.routing += 1;
      // The real router paints the route it is served; for "/" that is home.
      if (location.pathname === "/") {
        elements.forEach((element) => element.classList.add("hidden"));
        elements.get("view-home")?.classList.remove("hidden");
      }
    },
    () => { calls.rendered += 1; },
    "Post a Product Free | SwiftFind HQ",
    state
  );

  return { api, calls, elements, location, showViewCalls: () => calls.showView, state };
}

test("+ Sell keeps the post product page and never bounces to home", () => {
  const { api, calls, location, elements } = harness({ path: "/post-product", visible: ["auth"] });
  api.landAfterAuth();
  assert.deepEqual(calls.showView, ["post-product"], "one transition, to the post product page");
  assert.equal(location.pathname, "/post-product");
  assert.deepEqual(calls.replaces, [], "the URL already named the page");
  assert.equal(calls.rendered, 1, "the form is rendered once");
  assert.equal(elements.get("view-home").classList.contains("hidden"), true, "home stays hidden");
});

test("My Dashboard lands on /dashboard once, with no extra history entry", () => {
  const { api, calls, location, elements } = harness({ path: "/dashboard", visible: ["auth"] });
  api.landAfterAuth();
  assert.deepEqual(calls.showView, ["dashboard"]);
  assert.deepEqual(calls.pushes, [], "a second /dashboard entry would give a broken Back button");
  assert.equal(location.pathname, "/dashboard");
  assert.equal(elements.get("view-home").classList.contains("hidden"), true);
});

test("/login signs in to the homepage and rewrites the gate URL", () => {
  const { api, calls, location, elements } = harness({ path: "/login", visible: ["auth"] });
  api.landAfterAuth();
  assert.deepEqual(calls.replaces, ["/"], "the /login gate must not stay in the address bar");
  assert.equal(location.pathname, "/");
  assert.equal(calls.routing, 1, "a single routing pass paints home");
  assert.equal(calls.showView.length, 0, "the routing pass owns the paint, not a second showView");
  assert.equal(elements.get("view-home").classList.contains("hidden"), false);
  assert.equal(elements.get("view-auth").classList.contains("hidden"), true);
});

test("a Log in link returns to the page it was clicked from", () => {
  const { api, calls, location } = harness({
    path: "/login",
    visible: ["auth"],
    remembered: { view: "stay", path: "/checkout/demo-escrow" }
  });
  api.landAfterAuth();
  assert.deepEqual(calls.replaces, ["/checkout/demo-escrow"]);
  assert.equal(location.pathname, "/checkout/demo-escrow");
  assert.equal(calls.routing, 1);
  assert.equal(api.target, null, "the remembered page is spent, not reused");
});

test("the remembered page beats the auth gate path, an explicit intent beats both", () => {
  const { api } = harness({ path: "/login", visible: ["auth"], remembered: { view: "stay", path: "/listings" } });
  assert.deepEqual(api.resolveAuthReturn(null), { view: "stay", path: "/listings" });
  assert.deepEqual(api.resolveAuthReturn("post-product"), { view: "post-product" });
  assert.deepEqual(api.resolveAuthReturn("dashboard"), { view: "dashboard" });
  assert.deepEqual(api.resolveAuthReturn("nonsense"), { view: "stay", path: "/listings" }, "an unknown intent falls back");
});

test("the page under the auth form is remembered before the form opens", () => {
  const product = harness({ path: "/product/demo-oak-dining", visible: ["product"] });
  assert.deepEqual(product.api.authReturnFromScreen(), { view: "stay", path: "/product/demo-oak-dining" });
  product.api.rememberAuthReturn();
  assert.deepEqual(product.api.target, { view: "stay", path: "/product/demo-oak-dining" });

  const dash = harness({ path: "/", visible: ["dashboard"] });
  assert.deepEqual(dash.api.authReturnFromScreen(), { view: "dashboard" }, "a dashboard shown at / is a dashboard intent");

  const sell = harness({ path: "/", visible: ["post-product"] });
  assert.deepEqual(sell.api.authReturnFromScreen(), { view: "post-product" });

  const login = harness({ path: "/register", visible: ["auth"] });
  assert.deepEqual(login.api.authReturnFromScreen(), { view: "home" }, "the register gate itself is never the landing");
});

test("a sign-in link never remembers the gate it is about to open", () => {
  const gate = harness({ path: "/login", visible: ["auth"] });
  gate.api.rememberAuthReturn();
  assert.equal(gate.api.target, null, "/login must not become its own return page");
});

test("one sign-in is one landing: a repeated auth event does not move the screen twice", () => {
  const { api, calls } = harness({ path: "/post-product", visible: ["auth"] });
  api.landAfterAuth();
  assert.equal(calls.showView.length, 1);
  // The listener only lands while the auth surface is visible; once it is gone
  // a repeat event routes the dashboard deep link instead.
  assert.equal(api.authSurfaceVisible(), false);
});

test("the submit handler no longer navigates and the listener is the only writer", () => {
  const owner = read("owner.js");
  const signIn = owner.slice(owner.indexOf("window.handleEmailAuth = async (e) => {"), owner.indexOf("window.logoutUser = async () => {"));
  assert.doesNotMatch(signIn, /showView\("dashboard"\)/, "a second redirect from the submit handler is the loop");
  assert.doesNotMatch(signIn, /goToDashboard/);
  assert.match(signIn, /if \(authSurfaceVisible\(\)\) landAfterAuth\(\);/, "a slow listener must not strand the visitor");

  const listener = owner.slice(owner.indexOf("onAuthStateChanged(auth, (user) => {"), owner.indexOf("startAdminControlCenter();"));
  assert.equal((listener.match(/landAfterAuth\(\)/g) || []).length, 1, "the listener lands once");
  assert.match(listener, /justSignedIn && authSurfaceVisible\(\)/, "a signed-in reload must not redirect");
  assert.doesNotMatch(listener, /currentDirectoryRoute\.postProduct/, "the stale route flag no longer picks the destination");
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
  assert.match(goToDashboard, /if \(window\.location\.pathname !== path\) \{/, "an equal path must not push a duplicate history entry");
  const logout = owner.slice(owner.indexOf("window.logoutUser = async () => {"), owner.indexOf("function setDashboardMetric"));
  assert.match(logout, /landOnRoute\("\/"\)/, "signing out lands on a homepage whose URL matches");
});

test("showing post product from the router hides every other page view", () => {
  const owner = read("owner.js");
  const router = owner.slice(owner.indexOf("function initializeDirectoryRouting() {"), owner.indexOf("window.handleDirectoryFilterChange = async () => {"));
  assert.match(router, /if \(currentDirectoryRoute\.postProduct\) \{[\s\S]{0,260}?window\.showView\?\.\("post-product"\);/);
  assert.match(router, /else document\.getElementById\("view-post-product"\)\?\.classList\.remove\("hidden"\);/);
});

test("walking away from the auth form forgets the pending return page", () => {
  const owner = read("owner.js");
  const showView = owner.slice(owner.indexOf("window.showView = (v) => {"), owner.indexOf("window.openGuideManual"));
  assert.match(showView, /if \(v !== "auth" && !currentUser\) authReturnTarget = null;/);
  const openAuth = owner.slice(owner.indexOf("window.openAuth = (signup = true, intent = null) => {"), owner.indexOf("window.sendPasswordReset"));
  assert.match(openAuth, /authReturnTarget = resolveAuthReturn\(intent\);/, "openAuth records the destination before the gate opens");
  assert.ok(
    openAuth.indexOf("resolveAuthReturn(intent)") < openAuth.indexOf('window.showView("auth")'),
    "the page must be read while it is still on screen"
  );
});

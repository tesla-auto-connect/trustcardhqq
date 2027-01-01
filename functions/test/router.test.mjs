import test from "node:test";
import assert from "node:assert/strict";
import { createRouter, defaultGuard, GUARD, ROUTE_STATUS } from "../../services/router.mjs";
import { createRouteParser } from "../../services/routes.mjs";
import { createSessionStore } from "../../services/session.mjs";

const parser = createRouteParser({
  categoryAliases: { phones: "Phone & Laptop Repairs" },
  matchCategory: (value) => (String(value).toLowerCase() === "phones" ? "Phone & Laptop Repairs" : ""),
  matchCountry: (value) => (String(value).toLowerCase() === "ghana" ? "Ghana" : ""),
  knownCities: () => ["Onitsha", "Ikeja"],
  stateForCity: () => "Anambra",
  countryForCity: () => "Nigeria"
});

// A tiny browser: one location, a real history stack and a listener list, so a
// test can assert exactly how many entries a journey created.
function harness({ path = "/", signedIn = false, resolved = true, intent = null } = {}) {
  const location = { pathname: path, search: "", hash: "" };
  const stack = [path];
  let cursor = 0;
  const history = {
    pushState(_data, _title, url) {
      stack.splice(cursor + 1);
      stack.push(url);
      cursor = stack.length - 1;
      apply(url);
    },
    replaceState(_data, _title, url) {
      stack[cursor] = url;
      apply(url);
    }
  };
  function apply(url) {
    const [pathname, search = ""] = String(url).split("?");
    location.pathname = pathname || "/";
    location.search = search ? `?${search}` : "";
  }

  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const session = createSessionStore({ storage, timeoutMs: 10000 });
  if (resolved) session.setUser(signedIn ? { uid: "u1", email: "v@example.com" } : null);
  if (intent) session.rememberReturn(intent);

  const renders = [];
  const router = createRouter({
    parse: (pathname, search) => parser.parseRoute(pathname, search),
    classify: ({ path: targetPath, route }) => parser.classifyRoute({ path: targetPath, route }),
    session,
    location,
    history
  });
  router.start({ render: (state) => renders.push({ ...state, path: location.pathname }) });

  return {
    router,
    session,
    renders,
    location,
    history,
    stack: () => stack.slice(),
    cursor: () => cursor,
    lastRender: () => renders[renders.length - 1],
    views: () => renders.map((entry) => `${entry.status}:${entry.kind}`)
  };
}

test("a protected page waits for the provider instead of bouncing", async () => {
  const app = harness({ path: "/dashboard", resolved: false });
  // Boot rendered pending and did not touch history.
  assert.equal(app.lastRender().status, ROUTE_STATUS.PENDING);
  assert.equal(app.stack().length, 1, "no redirect was written while the session was unknown");
  assert.equal(app.location.pathname, "/dashboard");

  app.session.setUser({ uid: "u1" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(app.lastRender().status, ROUTE_STATUS.READY);
  assert.equal(app.lastRender().kind, "dashboard");
  assert.deepEqual(app.stack(), ["/dashboard"], "landing on the dashboard is not a new history entry");
});

test("a signed-out visitor on /dashboard gets the gate, and the URL keeps the section", () => {
  const app = harness({ path: "/dashboard/wallet", signedIn: false });
  assert.equal(app.lastRender().status, ROUTE_STATUS.GATE);
  assert.equal(app.lastRender().decision.gate, "auth");
  assert.equal(app.location.pathname, "/dashboard/wallet", "sign-in must return to the requested panel");
  assert.deepEqual(app.stack(), ["/dashboard/wallet"]);
});

test("signing in from the gate returns to the requested dashboard section, once", () => {
  const app = harness({ path: "/dashboard/wallet", signedIn: false });
  app.session.rememberReturn({ kind: "dashboard", path: "/dashboard/wallet" });
  app.session.setUser({ uid: "u1" });
  app.router.landAfterSignIn();
  assert.equal(app.lastRender().status, ROUTE_STATUS.READY);
  assert.equal(app.lastRender().kind, "dashboard");
  assert.deepEqual(app.stack(), ["/dashboard/wallet"], "a replace, not a second entry");
});

test("the + Sell journey: gate on /post-product, then the same page signed in", () => {
  const app = harness({ path: "/post-product", signedIn: false });
  assert.equal(app.lastRender().kind, "post-product");
  assert.equal(app.lastRender().status, ROUTE_STATUS.READY, "the post product page is public; its gate is on the page");

  // The visitor signs in from the form's "Sign in free" button.
  app.session.rememberReturn(app.router.intentFromCurrentScreen());
  app.session.setUser({ uid: "u1" });
  app.router.landAfterSignIn();
  assert.equal(app.lastRender().kind, "post-product");
  assert.deepEqual(app.stack(), ["/post-product"], "the page never left the address bar");
  assert.deepEqual(app.views(), ["ready:post-product", "ready:post-product"]);
});

test("a link to /login remembers the page it was clicked from", () => {
  const app = harness({ path: "/checkout/demo-escrow" });
  app.router.navigate("/login", { reason: "link" });
  assert.equal(app.lastRender().kind, "auth");
  assert.equal(app.session.peekReturn().path, "/checkout/demo-escrow");

  app.session.setUser({ uid: "u1" });
  app.router.landAfterSignIn();
  assert.equal(app.location.pathname, "/checkout/demo-escrow");
  assert.equal(app.session.peekReturn(), null, "the intent is spent");
});

test("a bare /login sign-in lands on the homepage", () => {
  const app = harness({ path: "/login", signedIn: false });
  app.session.setUser({ uid: "u1" });
  app.router.landAfterSignIn();
  assert.equal(app.location.pathname, "/");
  assert.deepEqual(app.stack(), ["/"], "the gate URL is replaced, not stacked");
});

test("navigating to the page already on screen never stacks a history entry", () => {
  const app = harness({ path: "/dashboard", signedIn: true });
  const before = app.stack().length;
  app.router.navigate("/dashboard", { reason: "dashboard" });
  app.router.navigate("/dashboard/", { reason: "dashboard" });
  assert.equal(app.stack().length, before, "two clicks on My Dashboard must not add two Back steps");
  assert.equal(app.lastRender().kind, "dashboard");
});

test("Back and forward dispatch without writing history", () => {
  const app = harness({ path: "/", signedIn: true });
  app.router.navigate("/dashboard", { reason: "dashboard" });
  assert.deepEqual(app.stack(), ["/", "/dashboard"]);
  // Simulate Back: the browser restores the URL, then fires popstate.
  app.location.pathname = "/";
  app.router.refresh({ reason: "pop" });
  assert.deepEqual(app.stack(), ["/", "/dashboard"], "a popstate never pushes or replaces");
  assert.equal(app.lastRender().kind, "directory");
});

test("a render that redirects in a circle is broken by the safe fallback", () => {
  const renders = [];
  const location = { pathname: "/", search: "", hash: "" };
  const stack = ["/"];
  const history = {
    pushState: (_d, _t, url) => { stack.push(url); location.pathname = url; },
    replaceState: (_d, _t, url) => { stack[stack.length - 1] = url; location.pathname = url; }
  };
  const session = createSessionStore({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, timeoutMs: 10000 });
  session.setUser({ uid: "u1" });
  const router = createRouter({
    parse: (pathname, search) => parser.parseRoute(pathname, search),
    classify: ({ path, route }) => parser.classifyRoute({ path, route }),
    session,
    location,
    history,
    loopLimit: 3
  });
  router.start({
    render: (state) => {
      renders.push(state.status);
      // The classic bug: a render that keeps sending the visitor home.
      if (state.path === "/verify") router.navigate("/", { reason: "render-redirect" });
      else if (state.path === "/" && state.status !== ROUTE_STATUS.FALLBACK) router.navigate("/verify", { reason: "render-redirect" });
    }
  });
  const statuses = renders;
  assert.ok(statuses.includes(ROUTE_STATUS.FALLBACK), `the loop must be broken, saw ${statuses.join(",")}`);
  assert.ok(renders.length < 20, "the cycle terminates instead of spinning");
  assert.equal(location.pathname, "/", "the visitor ends on the safe fallback");
});

test("a stale render can tell it no longer owns the screen", () => {
  const app = harness({ path: "/", signedIn: true });
  const firstGeneration = app.router.generation();
  app.router.navigate("/listings", { reason: "link" });
  assert.equal(app.router.isCurrent(firstGeneration), false);
  assert.equal(app.router.isCurrent(app.router.generation()), true);
});

test("the guard decision is pure and explicit", () => {
  const resolving = createSessionStore({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, timeoutMs: 10000 });
  assert.equal(defaultGuard({ kind: "dashboard", session: resolving }).status, GUARD.PENDING);
  resolving.setUser(null);
  assert.equal(defaultGuard({ kind: "dashboard", session: resolving }).status, GUARD.GATE);
  resolving.setUser({ uid: "u1" });
  assert.equal(defaultGuard({ kind: "dashboard", session: resolving }).status, GUARD.ALLOW);
  assert.equal(defaultGuard({ kind: "directory", session: resolving }).status, GUARD.ALLOW, "public pages never wait");
});

test("assets are not app routes", () => {
  const app = harness({ path: "/" });
  assert.equal(app.router.isAppPath("/listings"), true);
  assert.equal(app.router.isAppPath("/business/acme?id=1"), true);
  assert.equal(app.router.isAppPath("/owner.js"), false);
  assert.equal(app.router.isAppPath("/data/listings.json"), false);
  assert.equal(app.router.isAppPath("https://example.com/x"), false);
  assert.equal(app.router.isAppPath("//cdn.example.com/x"), false);
});

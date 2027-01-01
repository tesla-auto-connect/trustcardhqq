import test from "node:test";
import assert from "node:assert/strict";
import { createRouter, ROUTE_STATUS, renderKeyOf, sessionSignature } from "../../services/router.mjs";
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

// A browser stand-in that records every history write, so a test can prove a
// journey produced no extra entries.
function harness({ path = "/", signedIn = false, resolved = true } = {}) {
  const location = { pathname: path, search: "", hash: "" };
  const stack = [path];
  let cursor = 0;
  const writes = [];
  const history = {
    pushState(_data, _title, url) {
      writes.push(`push:${url}`);
      stack.splice(cursor + 1);
      stack.push(url);
      cursor = stack.length - 1;
      apply(url);
    },
    replaceState(_data, _title, url) {
      writes.push(`replace:${url}`);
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

  const renders = [];
  let prepares = 0;
  const router = createRouter({
    parse: (pathname, search) => parser.parseRoute(pathname, search),
    classify: ({ path: target, route }) => parser.classifyRoute({ path: target, route }),
    prepare: () => { prepares += 1; },
    session,
    location,
    history
  });
  router.start({ render: (state) => renders.push({ status: state.status, kind: state.kind, path: state.path, reused: state.reused }) });

  return {
    router,
    session,
    location,
    renders,
    writes: () => writes.slice(),
    prepares: () => prepares,
    stack: () => stack.slice(),
    lastRender: () => renders[renders.length - 1]
  };
}

test("a session signature only changes when the permission level changes", () => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const resolving = createSessionStore({ storage, timeoutMs: 10000 });
  assert.equal(sessionSignature(resolving), "unknown");
  resolving.setUser(null);
  assert.equal(sessionSignature(resolving), "anon");
  resolving.setUser({ uid: "u1" });
  assert.equal(sessionSignature(resolving), "u1");
  // Same user again: the key must not move, or every hydration repaints.
  const before = renderKeyOf({ path: "/dashboard", kind: "dashboard", status: ROUTE_STATUS.READY, session: resolving });
  resolving.setUser({ uid: "u1", displayName: "Changed" });
  assert.equal(renderKeyOf({ path: "/dashboard", kind: "dashboard", status: ROUTE_STATUS.READY, session: resolving }), before);
});

test("clicking the page you are already on renders once and writes no history", () => {
  const app = harness({ path: "/dashboard", signedIn: true });
  const afterBoot = app.renders.length;
  const writesBefore = app.writes().length;

  app.router.navigate("/dashboard", { reason: "dashboard" });
  app.router.navigate("/dashboard/", { reason: "dashboard" });
  app.router.navigate("/dashboard/wallet", { reason: "dashboard" });
  app.router.navigate("/dashboard/wallet", { reason: "dashboard" });

  assert.equal(app.renders.length, afterBoot + 1, "only the real section change repaints");
  assert.equal(app.writes().length, writesBefore + 1, "only the real section change writes history");
  assert.equal(app.lastRender().path, "/dashboard/wallet");
});

test("an auth hydration that changes nothing does not repaint or write history", () => {
  const app = harness({ path: "/", signedIn: true });
  const rendersBefore = app.renders.length;
  const writesBefore = app.writes().length;

  // The provider re-emits the same user (token refresh, tab wake-up, focus).
  app.session.setUser({ uid: "u1", email: "v@example.com" });
  app.router.refresh({ reason: "session-refresh" });
  app.router.refresh({ reason: "session-refresh" });
  app.router.refresh({ reason: "pop" });

  assert.equal(app.renders.length, rendersBefore, "no repaint without a permission change");
  assert.equal(app.writes().length, writesBefore, "no history churn");
});

test("a real sign-in and a real sign-out both repaint exactly once", async () => {
  const app = harness({ path: "/dashboard", resolved: false });
  assert.equal(app.lastRender().status, ROUTE_STATUS.PENDING);

  app.session.setUser({ uid: "u1" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const afterSignIn = app.renders.length;
  assert.equal(app.lastRender().status, ROUTE_STATUS.READY);
  assert.equal(app.lastRender().kind, "dashboard");

  // The same user again must not add a render.
  app.session.setUser({ uid: "u1" });
  app.router.refresh({ reason: "session-refresh" });
  assert.equal(app.renders.length, afterSignIn);

  app.session.setUser(null);
  app.router.refresh({ reason: "signed-out" });
  assert.equal(app.renders.length, afterSignIn + 1, "a sign-out repaints the gate");
  assert.equal(app.lastRender().status, ROUTE_STATUS.GATE);
});

test("a caller can still force a repaint of the same screen", () => {
  const app = harness({ path: "/", signedIn: true });
  const before = app.renders.length;
  app.router.refresh({ reason: "recovery-retry", force: true });
  assert.equal(app.renders.length, before + 1);
});

test("dashboard → home → post-product → dashboard keeps one entry per page", () => {
  const app = harness({ path: "/", signedIn: true });
  app.router.navigate("/dashboard", { reason: "dashboard" });
  app.router.navigate("/", { reason: "link" });
  app.router.navigate("/post-product", { reason: "link" });
  app.router.navigate("/dashboard/products", { reason: "dashboard" });

  assert.deepEqual(app.stack(), ["/", "/dashboard", "/", "/post-product", "/dashboard/products"]);
  const kinds = app.renders.map((entry) => entry.kind);
  assert.deepEqual(kinds, ["directory", "dashboard", "directory", "post-product", "dashboard"]);
  assert.equal(app.location.pathname, "/dashboard/products");
  // One paint per real navigation: a revisit is allowed, a double paint of the
  // same screen is not.
  const keys = app.renders.map((entry) => `${entry.path}|${entry.kind}`);
  keys.slice(1).forEach((key, index) => {
    assert.notEqual(key, keys[index], `the same screen painted twice in a row: ${keys.join(", ")}`);
  });
});

test("a deduped dispatch still reports the current state", () => {
  const app = harness({ path: "/post-product", signedIn: true });
  const state = app.router.navigate("/post-product", { reason: "link" });
  assert.equal(state.reused, true, "the state says it was an in-place update");
  assert.equal(app.router.current().reused, true);
  assert.equal(app.router.current().path, "/post-product");
  assert.ok(app.router.stats().renders >= 1);
});

test("prepare does not run twice for a same-path dispatch", () => {
  const app = harness({ path: "/", signedIn: true });
  const before = app.prepares();
  app.router.navigate("/", { reason: "link" });
  assert.equal(app.prepares(), before, "the URL was not re-settled under the visitor");
});

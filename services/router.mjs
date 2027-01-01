// The one navigation controller. Every entry point that used to re-render the
// app (boot, popstate, link clicks, "open dashboard", auth landing, logout)
// funnels through here, so there is exactly one decision, one history write and
// one render per navigation.
//
// Guarantees:
//   1. A guard never decides before the session is resolved — it reports
//      `pending` and the router re-dispatches when the provider answers.
//   2. Navigating to the URL already on screen never pushes a second history
//      entry; it re-renders in place.
//   3. A render that redirects back to where it came from is detected and
//      broken with a safe fallback instead of looping forever.
//   4. Every render receives a generation token, so a slow async render can
//      check `router.isCurrent(gen)` and drop its stale result.

import { normalizePath, isAuthPath } from "./routes.mjs";
import { EVENTS } from "./events.mjs";

export const GUARD = Object.freeze({ ALLOW: "allow", PENDING: "pending", GATE: "gate" });
export const ROUTE_STATUS = Object.freeze({ READY: "ready", PENDING: "pending", GATE: "gate", FALLBACK: "fallback" });

// Only the pages that need a signed-in user wait for the provider. Public pages
// paint immediately while the session resolves.
export const PROTECTED_KINDS = Object.freeze(["dashboard", "admin"]);

export function defaultGuard({ kind, session = null }) {
  if (!PROTECTED_KINDS.includes(kind)) return { status: GUARD.ALLOW };
  if (!session || !session.isResolved()) {
    return { status: GUARD.PENDING, reason: "session-resolving" };
  }
  if (!session.isSignedIn()) return { status: GUARD.GATE, gate: "auth", reason: "signed-out" };
  return { status: GUARD.ALLOW };
}

function browserLocation() {
  if (typeof window === "undefined") return { pathname: "/", search: "", hash: "" };
  return window.location;
}

function browserHistory() {
  if (typeof window === "undefined") return null;
  return window.history;
}

export function createRouter({
  parse,
  classify,
  prepare = null,
  session = null,
  guard = defaultGuard,
  history = browserHistory(),
  location = browserLocation(),
  logger = null,
  events = null,
  now = () => Date.now(),
  loopWindowMs = 1500,
  loopLimit = 4,
  fallbackPath = "/"
} = {}) {
  if (typeof parse !== "function") throw new TypeError("createRouter needs a parse function");
  if (typeof classify !== "function") throw new TypeError("createRouter needs a classify function");

  let renderFn = null;
  let started = false;
  let generation = 0;
  let state = null;
  let awaitingSession = false;
  let lastPendingPath = "";
  let trail = [];
  let popHandler = null;
  const observers = new Set();

  const pathNow = () => {
    const loc = location || browserLocation();
    return `${loc.pathname || "/"}${loc.search || ""}`;
  };

  function link(path) {
    return normalizePath(path);
  }

  function notify(event, payload) {
    for (const observer of Array.from(observers)) {
      try {
        observer({ type: event, ...payload });
      } catch (error) {
        logger?.warn("router.observer_failed", { message: error?.message || String(error) });
      }
    }
    events?.emit(event, payload);
  }

  function writeHistory(path, { replace = false, reason = "navigate" } = {}) {
    const target = link(path);
    if (pathNow() === target) return false;
    const method = replace ? "replaceState" : "pushState";
    try {
      (history || browserHistory())[method]({ sfRoute: true, reason }, "", target);
      return true;
    } catch (error) {
      logger?.error("router.history_failed", { reason, path: target, message: error?.message || String(error) });
      return false;
    }
  }

  // Records why each dispatch happened. When the same path is dispatched too
  // often inside the window we are in a redirect cycle, not in a real journey.
  function noteTrail(path, reason) {
    const at = now();
    trail.push({ path, reason, at });
    trail = trail.filter((entry) => at - entry.at <= loopWindowMs);
    return trail.filter((entry) => entry.path === path).length;
  }

  function resolveState(reason) {
    const path = pathNow();
    const route = parse(path, (location || browserLocation()).search || "");
    const kind = classify({ path, route });
    return { path, route, kind, reason };
  }

  function dispatch({ reason = "dispatch" } = {}) {
    if (!started) return null;
    generation += 1;
    const gen = generation;

    if (typeof prepare === "function") {
      try {
        prepare();
      } catch (error) {
        logger?.error("router.prepare_failed", { message: error?.message || String(error) });
      }
    }

    const next = resolveState(reason);
    const hits = noteTrail(next.path, reason);
    if (hits > loopLimit) {
      // Safe fallback: stop following the redirect and paint the home route.
      logger?.error("router.loop_broken", { path: next.path, reason, hits, windowMs: loopWindowMs });
      notify(EVENTS.ROUTE_LOOP_BREAK, { path: next.path, reason, hits });
      trail = [];
      if (next.path !== fallbackPath) writeHistory(fallbackPath, { replace: true, reason: "loop-break" });
      const fallback = resolveState("loop-break");
      state = { ...fallback, generation: gen, status: ROUTE_STATUS.FALLBACK, hits };
      notify(EVENTS.ROUTE_FALLBACK, { path: fallback.path });
      renderFn?.(state, routerApi);
      return state;
    }

    const decision = guard({ kind: next.kind, route: next.route, path: next.path, session }) || { status: GUARD.ALLOW };

    if (decision.status === GUARD.PENDING) {
      state = { ...next, generation: gen, status: ROUTE_STATUS.PENDING, decision };
      if (lastPendingPath !== next.path) {
        lastPendingPath = next.path;
        notify(EVENTS.ROUTE_PENDING, { path: next.path, kind: next.kind });
        renderFn?.(state, routerApi);
      }
      if (session && !awaitingSession) {
        awaitingSession = true;
        session.waitUntilResolved().then(() => {
          awaitingSession = false;
          if (started) dispatch({ reason: "session-resolved" });
        });
      }
      return state;
    }

    lastPendingPath = "";
    if (decision.status === GUARD.GATE) {
      state = { ...next, generation: gen, status: ROUTE_STATUS.GATE, decision };
      notify(EVENTS.ROUTE_GATED, { path: next.path, kind: next.kind, gate: decision.gate });
      renderFn?.(state, routerApi);
      return state;
    }

    state = { ...next, generation: gen, status: ROUTE_STATUS.READY, decision };
    notify(EVENTS.ROUTE_CHANGED, { path: next.path, kind: next.kind, reason });
    renderFn?.(state, routerApi);
    return state;
  }

  // Opens a page. The auth pages remember where the visitor came from *before*
  // the form is shown, which is what a finished sign-in returns to.
  function navigate(path, { replace = false, reason = "navigate" } = {}) {
    const target = link(path);
    const targetKind = classify({ path: target, route: parse(target, "") });
    if (targetKind === "auth" && !isAuthPath(pathNow())) {
      session?.rememberReturn?.({ kind: "stay", path: pathNow() });
    }
    const wrote = writeHistory(target, { replace, reason });
    if (!wrote && pathNow() === target) {
      // Same page: re-render it, but never stack a duplicate history entry.
      return dispatch({ reason: `${reason}:same-path` });
    }
    return dispatch({ reason });
  }

  function landAfterSignIn() {
    const intent = session?.consumeReturn?.() || null;
    const here = pathNow();
    let target = intent?.path || here;
    if (!intent) {
      // No remembered page: a sign-in started on the gate itself lands home.
      target = isAuthPath(here) ? "/" : here;
    } else if (intent.kind === "home") {
      target = "/";
    }
    if (isAuthPath(target)) target = "/";
    if (link(target) === link(here)) return dispatch({ reason: "sign-in" });
    return navigate(target, { replace: true, reason: "sign-in" });
  }

  function intentFromCurrentScreen() {
    const here = pathNow();
    const kind = state?.kind || resolveState("intent").kind;
    const path = state?.path || here;
    if (kind === "post-product") return { kind: "post-product", path: "/post-product" };
    if (kind === "dashboard") return { kind: "dashboard", path };
    if (kind === "auth") return { kind: "home", path: "/" };
    return { kind: "stay", path };
  }

  function isAppPath(path) {
    const raw = String(path || "").trim();
    if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("://")) return false;
    const clean = link(raw);
    const pathname = clean.split("?")[0];
    if (!pathname.startsWith("/") || pathname.startsWith("//")) return false;
    if (/\.[a-z0-9]{2,5}$/i.test(pathname)) return false; // assets, feeds, html
    return true;
  }

  const routerApi = {
    start({ render } = {}) {
      if (typeof render !== "function") throw new TypeError("router.start needs a render function");
      renderFn = render;
      if (started) return dispatch({ reason: "restart" });
      started = true;
      if (typeof window !== "undefined" && window.addEventListener) {
        popHandler = () => dispatch({ reason: "pop" });
        window.addEventListener("popstate", popHandler);
      }
      return dispatch({ reason: "boot" });
    },
    stop() {
      started = false;
      if (popHandler && typeof window !== "undefined") window.removeEventListener("popstate", popHandler);
      popHandler = null;
      renderFn = null;
    },
    navigate,
    refresh: ({ reason = "refresh" } = {}) => dispatch({ reason }),
    dispatch,
    landAfterSignIn,
    intentFromCurrentScreen,
    isAppPath,
    isCurrent: (gen) => gen === generation,
    current: () => state,
    path: pathNow,
    generation: () => generation,
    subscribe(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },
    isStarted: () => started
  };

  return routerApi;
}

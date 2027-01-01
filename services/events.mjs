// A tiny, synchronous event bus. Core actions publish domain events here so
// analytics, notifications, the job queue and future AI/agent integrations can
// subscribe without editing the code that produced the event.
//
// Handlers are isolated: a throwing subscriber is logged and the remaining
// subscribers still run, so one broken integration cannot take down a flow.

export const EVENTS = Object.freeze({
  SESSION_RESOLVING: "session.resolving",
  SESSION_READY: "session.ready",
  SESSION_CHANGED: "session.changed",
  SIGNED_IN: "session.signed_in",
  SIGNED_OUT: "session.signed_out",
  ROUTE_CHANGED: "route.changed",
  ROUTE_PENDING: "route.pending",
  ROUTE_GATED: "route.gated",
  ROUTE_LOOP_BREAK: "route.loop_break",
  ROUTE_FALLBACK: "route.fallback",
  DIRECTORY_LOADED: "directory.loaded",
  DIRECTORY_FAILED: "directory.failed",
  PRODUCTS_LOADED: "products.loaded",
  PRODUCT_CREATED: "product.created",
  CLAIM_SUBMITTED: "claim.submitted",
  LEAD_LOGGED: "lead.logged",
  ESCROW_CHANGED: "escrow.changed",
  WALLET_UPDATED: "wallet.updated",
  HEALTH_CHECKED: "health.checked",
  BOUNDARY_CAUGHT: "boundary.caught",
  BOUNDARY_RECOVERED: "boundary.recovered",
  HEALTH_CHECK: "health.check",
  JOB_STARTED: "job.started",
  JOB_FINISHED: "job.finished",
  JOB_FAILED: "job.failed",
  ERROR_CAPTURED: "error.captured",
  VALIDATION_FAILED: "validation.failed"
});

export function createEventBus({ logger = null, maxListeners = 60 } = {}) {
  const handlers = new Map();

  function listenersFor(type) {
    const set = handlers.get(type);
    return set ? Array.from(set) : [];
  }

  function add(type, handler, { once = false } = {}) {
    if (typeof handler !== "function") throw new TypeError("event handler must be a function");
    const entry = { handler, once };
    const set = handlers.get(type) || new Set();
    if (set.size >= maxListeners) {
      logger?.warn("event.listener_limit", { type, maxListeners });
    }
    set.add(entry);
    handlers.set(type, set);
    return () => remove(type, entry);
  }

  function remove(type, entry) {
    const set = handlers.get(type);
    if (!set) return false;
    const removed = set.delete(entry);
    if (!set.size) handlers.delete(type);
    return removed;
  }

  function emit(type, payload = {}) {
    const typeListeners = listenersFor(type);
    const wildcard = listenersFor("*");
    if (!typeListeners.length && !wildcard.length) return 0;
    let delivered = 0;
    const deliver = (entry, entryType) => {
      if (entry.once) remove(entryType, entry);
      try {
        entry.handler({ type, payload, at: Date.now() });
        delivered += 1;
      } catch (error) {
        logger?.error("event.handler_failed", { type, message: error?.message || String(error) });
      }
    };
    typeListeners.forEach((entry) => deliver(entry, type));
    wildcard.forEach((entry) => deliver(entry, "*"));
    return delivered;
  }

  return {
    on: (type, handler) => add(type, handler),
    once: (type, handler) => add(type, handler, { once: true }),
    off: (type, handler) => {
      const set = handlers.get(type);
      if (!set) return false;
      let removed = false;
      for (const entry of Array.from(set)) {
        if (entry.handler === handler) removed = remove(type, entry) || removed;
      }
      return removed;
    },
    emit,
    listeners: (type) => listenersFor(type).map((entry) => entry.handler),
    count: (type) => listenersFor(type).length,
    clear: (type) => {
      if (type) handlers.delete(type);
      else handlers.clear();
    }
  };
}

export const events = createEventBus({ logger: null });

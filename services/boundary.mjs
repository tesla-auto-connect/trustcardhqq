// Fault isolation: one place that catches a broken render or a failed data
// call, logs it through the shared logger and returns something the UI can
// paint. The point is that a bad listing or a dead network never leaves a blank
// screen and never turns into a redirect loop.
//
//   * `guard()` wraps a synchronous render (the router's render callback).
//   * `guardAsync()` wraps a data call and returns a fallback value.
//   * `createBoundary()` adds recovery state: a route that throws twice in a
//     row is marked degraded and the caller is told to paint the recovery card.

import { EVENTS } from "./events.mjs";

export const BOUNDARY_KINDS = Object.freeze({ RENDER: "render", DATA: "data", JOB: "job" });

export function describeError(error) {
  if (!error) return { name: "Error", message: "Unknown error" };
  if (typeof error === "string") return { name: "Error", message: error };
  return {
    name: String(error.name || "Error"),
    message: String(error.message || error),
    code: String(error.code || error.status || "")
  };
}

export function createBoundary({
  logger = null,
  events = null,
  now = () => Date.now(),
  notify = null,
  failureThreshold = 2,
  cooldownMs = 5000
} = {}) {
  const failures = new Map();
  const stats = { caught: 0, recovered: 0 };

  function recordFailure(scope, info) {
    const entry = failures.get(scope) || { count: 0, firstAt: 0, lastAt: 0, lastMessage: "" };
    const at = now();
    if (!entry.firstAt || at - entry.firstAt > cooldownMs) {
      entry.count = 0;
      entry.firstAt = at;
    }
    entry.count += 1;
    entry.lastAt = at;
    entry.lastMessage = info.message;
    failures.set(scope, entry);
    return entry;
  }

  function handle(kind, scope, error, extra = {}) {
    stats.caught += 1;
    const info = describeError(error);
    const entry = recordFailure(scope, info);
    logger?.error(`boundary.${kind}`, { scope, ...info, count: entry.count, ...extra });
    events?.emit(EVENTS.BOUNDARY_CAUGHT, { kind, scope, message: info.message, count: entry.count });
    if (entry.count >= failureThreshold) {
      notify?.(scope, info);
      return { ok: false, degraded: true, error: info, count: entry.count };
    }
    return { ok: false, degraded: false, error: info, count: entry.count };
  }

  function clear(scope) {
    if (failures.delete(scope)) stats.recovered += 1;
    events?.emit(EVENTS.BOUNDARY_RECOVERED, { scope });
  }

  // The router's render callback goes through here. Returning `undefined` lets
  // the caller paint its recovery card; the route itself is unchanged, so the
  // guard cannot bounce the visitor into a loop.
  function guard(scope, fn, { fallback = null } = {}) {
    try {
      const value = fn();
      clear(scope);
      return { ok: true, value, degraded: false };
    } catch (error) {
      const result = handle(BOUNDARY_KINDS.RENDER, scope, error);
      if (typeof fallback === "function") {
        try {
          fallback(result.error);
        } catch (nested) {
          logger?.error("boundary.fallback_failed", { scope, message: describeError(nested).message });
        }
      }
      return { ...result, value: fallback };
    }
  }

  async function guardAsync(scope, fn, { fallback = null } = {}) {
    try {
      const value = await fn();
      clear(scope);
      return { ok: true, value, degraded: false };
    } catch (error) {
      const result = handle(BOUNDARY_KINDS.DATA, scope, error);
      return { ...result, value: fallback };
    }
  }

  return {
    guard,
    guardAsync,
    handle,
    clear,
    state: (scope) => failures.get(scope) || null,
    degraded: (scope) => (failures.get(scope)?.count || 0) >= failureThreshold,
    stats: () => ({ ...stats, scopes: failures.size })
  };
}

// The card a broken route paints instead of nothing. Plain text, no images, and
// a single retry action so the visitor is never stuck.
export function recoveryMarkup({ title = "This page could not load", detail = "", action = "Try again" } = {}) {
  const safeTitle = String(title).replace(/[<>&]/g, "");
  const safeDetail = String(detail).replace(/[<>&]/g, "");
  return `<div class="sf-recovery" role="alert" data-sf-recovery>
    <h2 class="sf-recovery-title">${safeTitle}</h2>
    <p class="sf-recovery-detail">${safeDetail || "Something went wrong on our side. Your account and listings are safe."}</p>
    <button type="button" class="sf-recovery-retry" data-sf-recovery-retry>${action}</button>
  </div>`;
}

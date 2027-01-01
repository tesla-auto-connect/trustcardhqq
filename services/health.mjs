// Internal health diagnostics.
//
// `checkHealth()` answers one question — "can this page still do its job?" — from
// the parts that are already in memory: the router's state, the auth session, the
// event bus and the shared log. The two network probes are optional and injected,
// so the same call works in a browser, in a Node test and in a build script.

import { EVENTS } from "./events.mjs";

export const HEALTH_STATUS = Object.freeze({ OK: "ok", DEGRADED: "degraded", FAIL: "fail" });

const DEFAULT_TIMEOUT_MS = 4000;

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const handle = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(handle);
        resolve(value);
      },
      (error) => {
        clearTimeout(handle);
        reject(error);
      }
    );
  });
}

function check(name, fn) {
  try {
    const result = fn();
    return { name, ...(result || { status: HEALTH_STATUS.OK }) };
  } catch (error) {
    return { name, status: HEALTH_STATUS.FAIL, detail: String(error?.message || error) };
  }
}

export async function checkHealth({
  router = null,
  session = null,
  events = null,
  logger = null,
  supabase = null,
  auth = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => Date.now()
} = {}) {
  const checks = [];

  checks.push(check("router", () => {
    if (!router) return { status: HEALTH_STATUS.FAIL, detail: "router not wired" };
    const state = router.current?.() || null;
    const started = router.isStarted?.() === true;
    if (!started) return { status: HEALTH_STATUS.DEGRADED, detail: "router has not started" };
    if (!state) return { status: HEALTH_STATUS.DEGRADED, detail: "no dispatch yet" };
    if (state.status === "pending") return { status: HEALTH_STATUS.DEGRADED, detail: `waiting on session for ${state.path}` };
    return { status: HEALTH_STATUS.OK, detail: `${state.kind} · ${state.path}` };
  }));

  checks.push(check("session", () => {
    if (!session) return { status: HEALTH_STATUS.DEGRADED, detail: "session store not wired" };
    if (!session.isResolved?.()) return { status: HEALTH_STATUS.DEGRADED, detail: "auth provider has not answered yet" };
    return { status: HEALTH_STATUS.OK, detail: session.isSignedIn?.() ? "signed in" : "signed out" };
  }));

  checks.push(check("events", () => {
    if (!events || typeof events.emit !== "function") return { status: HEALTH_STATUS.FAIL, detail: "event bus missing" };
    return { status: HEALTH_STATUS.OK, detail: "bus ready" };
  }));

  checks.push(check("log", () => {
    if (!logger) return { status: HEALTH_STATUS.DEGRADED, detail: "logger not wired" };
    const recent = logger.recent?.(40) || [];
    const errors = recent.filter((record) => record.level === "error");
    if (!recent.length) return { status: HEALTH_STATUS.OK, detail: "no records yet" };
    if (errors.length >= 5) return { status: HEALTH_STATUS.DEGRADED, detail: `${errors.length} errors in the last ${recent.length} records` };
    return { status: HEALTH_STATUS.OK, detail: `${recent.length} records, ${errors.length} errors` };
  }));

  if (typeof supabase === "function") {
    const started = now();
    try {
      await withTimeout(supabase(), timeoutMs, "supabase probe");
      checks.push({ name: "supabase", status: HEALTH_STATUS.OK, detail: `${now() - started}ms` });
    } catch (error) {
      checks.push({ name: "supabase", status: HEALTH_STATUS.FAIL, detail: String(error?.message || error) });
    }
  }

  if (typeof auth === "function") {
    try {
      const value = await withTimeout(auth(), timeoutMs, "auth probe");
      checks.push({ name: "auth", status: HEALTH_STATUS.OK, detail: String(value ?? "ready") });
    } catch (error) {
      checks.push({ name: "auth", status: HEALTH_STATUS.FAIL, detail: String(error?.message || error) });
    }
  }

  const failures = checks.filter((item) => item.status === HEALTH_STATUS.FAIL);
  const degraded = checks.filter((item) => item.status === HEALTH_STATUS.DEGRADED);
  const status = failures.length ? HEALTH_STATUS.FAIL : degraded.length ? HEALTH_STATUS.DEGRADED : HEALTH_STATUS.OK;
  const report = { status, checks, at: new Date(now()).toISOString() };
  logger?.info?.("health.checked", { status, failed: failures.map((item) => item.name) });
  events?.emit?.(EVENTS.HEALTH_CHECKED, { status, failed: failures.map((item) => item.name) });
  return report;
}

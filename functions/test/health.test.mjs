import test from "node:test";
import assert from "node:assert/strict";
import { EVENTS, createEventBus } from "../../services/events.mjs";
import { HEALTH_STATUS, checkHealth } from "../../services/health.mjs";
import { createSessionStore } from "../../services/session.mjs";

function routerStub(over) {
  return {
    isStarted: () => true,
    current: () => ({ kind: "directory", path: "/onitsha", status: "ready" }),
    ...over
  };
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
}

test("a wired app reports ok", async () => {
  const session = createSessionStore({ storage: memoryStorage() });
  session.hydrate();
  session.markSignedOut("test");
  const report = await checkHealth({
    router: routerStub(),
    session,
    events: createEventBus(),
    logger: { recent: () => [], info: () => {} }
  });
  assert.equal(report.status, HEALTH_STATUS.OK);
  assert.deepEqual(report.checks.map((item) => item.name), ["router", "session", "events", "log"]);
  assert.match(report.checks[0].detail, /onitsha/);
});

test("an unresolved session is degraded, not failed", async () => {
  const session = createSessionStore({ storage: memoryStorage() });
  session.hydrate();
  const report = await checkHealth({ router: routerStub(), session, events: createEventBus() });
  assert.equal(report.status, HEALTH_STATUS.DEGRADED);
  assert.equal(report.checks.find((item) => item.name === "session").status, HEALTH_STATUS.DEGRADED);
});

test("a pending route is reported as waiting on the session", async () => {
  const report = await checkHealth({
    router: routerStub({ current: () => ({ kind: "dashboard", path: "/dashboard", status: "pending" }) })
  });
  const router = report.checks.find((item) => item.name === "router");
  assert.equal(router.status, HEALTH_STATUS.DEGRADED);
  assert.match(router.detail, /waiting on session/);
});

test("a missing router or event bus is a failure", async () => {
  const report = await checkHealth({ events: null });
  assert.equal(report.status, HEALTH_STATUS.FAIL);
  assert.equal(report.checks.find((item) => item.name === "router").status, HEALTH_STATUS.FAIL);
  assert.equal(report.checks.find((item) => item.name === "events").status, HEALTH_STATUS.FAIL);
});

test("a run of errors in the log degrades the report", async () => {
  const records = Array.from({ length: 6 }, () => ({ level: "error", event: "boom" }));
  const session = createSessionStore({ storage: memoryStorage() });
  session.hydrate();
  session.markSignedOut("test");
  const report = await checkHealth({
    router: routerStub(),
    session,
    events: createEventBus(),
    logger: { recent: () => records, info: () => {} }
  });
  assert.equal(report.status, HEALTH_STATUS.DEGRADED);
  assert.match(report.checks.find((item) => item.name === "log").detail, /6 errors/);
});

test("the supabase probe passes and fails without throwing", async () => {
  const healthy = await checkHealth({ router: routerStub(), supabase: async () => ({ rows: [] }) });
  assert.equal(healthy.checks.find((item) => item.name === "supabase").status, HEALTH_STATUS.OK);

  const broken = await checkHealth({ router: routerStub(), supabase: async () => { throw new Error("timeout"); } });
  assert.equal(broken.status, HEALTH_STATUS.FAIL);
  assert.equal(broken.checks.find((item) => item.name === "supabase").detail, "timeout");
});

test("a probe that never answers is cut off by the timeout", async () => {
  const report = await checkHealth({
    router: routerStub(),
    supabase: () => new Promise(() => {}),
    timeoutMs: 20
  });
  const probe = report.checks.find((item) => item.name === "supabase");
  assert.equal(probe.status, HEALTH_STATUS.FAIL);
  assert.match(probe.detail, /timed out/);
});

test("the report is published on the bus", async () => {
  const bus = createEventBus();
  const session = createSessionStore({ storage: memoryStorage() });
  session.hydrate();
  session.markSignedOut("test");
  const seen = [];
  bus.on(EVENTS.HEALTH_CHECKED, ({ payload }) => seen.push(payload));
  await checkHealth({ router: routerStub(), session, events: bus, logger: { info: () => {}, recent: () => [] } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status, HEALTH_STATUS.OK);
});

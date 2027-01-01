import test from "node:test";
import assert from "node:assert/strict";
import { EVENTS, createEventBus } from "../../services/events.mjs";
import { JOB_STATUS, createCorePipelines, createPipelineEngine } from "../../services/pipelines.mjs";

function harness(overrides = {}) {
  const bus = createEventBus();
  const engine = createPipelineEngine({ events: bus, now: overrides.now || (() => Date.now()) });
  const calls = { feed: [], index: [], audit: [], wallet: [], catalogue: [] };
  const pipelines = createCorePipelines({
    engine,
    audit: (event, data) => calls.audit.push({ event, data }),
    refreshFeed: (payload) => calls.feed.push(payload),
    syncSearchIndex: (payload) => calls.index.push(payload),
    refreshWallet: (payload) => calls.wallet.push(payload),
    catalogue: (payload) => calls.catalogue.push(payload),
    ...overrides.pipelines
  });
  return { bus, engine, pipelines, calls };
}

// The engine dispatches through a microtask so the emitter is never delayed.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a posted product refreshes the feed, the search index and the audit trail", async () => {
  const { bus, calls } = harness();
  bus.emit(EVENTS.PRODUCT_CREATED, { id: "prod-1", businessId: "biz-1" });
  await settle();
  assert.equal(calls.feed.length, 1);
  assert.equal(calls.index.length, 1);
  assert.equal(calls.audit.filter((entry) => entry.event === "product.created").length, 1);
  assert.equal(calls.feed[0].productId, "prod-1");
});

test("a sign-in syncs the wallet and writes one audit line", async () => {
  const { bus, calls } = harness();
  bus.emit(EVENTS.SIGNED_IN, { uid: "uid-1", reason: "provider" });
  await settle();
  assert.equal(calls.wallet.length, 1);
  assert.equal(calls.wallet[0].reason, "session");
  assert.equal(calls.audit[0].event, "session.changed");
  assert.equal(calls.audit[0].data.uid, "uid-1");
});

test("only a directory route warms the catalogue", async () => {
  const { bus, calls } = harness();
  bus.emit(EVENTS.ROUTE_CHANGED, { path: "/dashboard", kind: "dashboard" });
  await settle();
  assert.equal(calls.catalogue.length, 0, "a dashboard visit must not warm the catalogue");

  bus.emit(EVENTS.ROUTE_CHANGED, { path: "/onitsha", kind: "directory" });
  await settle();
  assert.equal(calls.catalogue.length, 1);
  assert.equal(calls.catalogue[0].path, "/onitsha");
});

test("an escrow transition re-reads the wallet", async () => {
  const { bus, calls } = harness();
  bus.emit(EVENTS.ESCROW_CHANGED, { orderId: "ord-1", state: "released" });
  await settle();
  assert.equal(calls.wallet.length, 1);
  assert.equal(calls.wallet[0].reason, "escrow");
  assert.equal(calls.audit[0].event, "escrow.changed");
  assert.equal(calls.audit[0].data.orderId, "ord-1");
});

test("a failing job is isolated and reported", async () => {
  const bus = createEventBus();
  const failures = [];
  bus.on(EVENTS.JOB_FAILED, ({ payload }) => failures.push(payload));
  const engine = createPipelineEngine({
    events: bus,
    logger: { error: () => {} }
  });
  let ran = 0;
  engine.register({ name: "broken", on: EVENTS.SIGNED_IN, run: async () => { throw new Error("boom"); } });
  engine.register({ name: "healthy", on: EVENTS.SIGNED_IN, run: async () => { ran += 1; } });

  bus.emit(EVENTS.SIGNED_IN, { uid: "u" });
  await settle();
  assert.equal(ran, 1, "the healthy workflow still ran");
  assert.equal(failures.length, 1);
  assert.equal(failures[0].job, "broken");
  assert.equal(engine.stats().failed, 1);
  assert.equal(engine.stats().done, 1);
});

test("a cooldown stops a burst of filter changes from hammering the cache", async () => {
  const { bus, engine, calls } = harness();
  for (let i = 0; i < 5; i += 1) bus.emit(EVENTS.ROUTE_CHANGED, { path: `/city-${i}`, kind: "directory" });
  await settle();
  assert.equal(calls.catalogue.length, 1, "one warm per cooldown window");
  assert.equal(engine.stats().skipped, 4, "the other four are recorded as skipped");
});

test("the job lifecycle is published on the bus", async () => {
  const bus = createEventBus();
  const seen = [];
  bus.on(EVENTS.JOB_STARTED, () => seen.push("started"));
  bus.on(EVENTS.JOB_FINISHED, () => seen.push("finished"));
  const engine = createPipelineEngine({ events: bus });
  engine.register({ name: "noop", on: EVENTS.CLAIM_SUBMITTED, run: async () => {} });
  bus.emit(EVENTS.CLAIM_SUBMITTED, { businessId: "biz-1" });
  await settle();
  assert.deepEqual(seen, ["started", "finished"]);
  assert.equal(engine.history()[0].status, JOB_STATUS.DONE);
});

test("a workflow can be run directly and reports its status", async () => {
  const { engine } = harness();
  const done = await engine.run("product.published", { id: "p1" });
  assert.equal(done.status, JOB_STATUS.DONE);
  const unknown = await engine.run("nope", {});
  assert.equal(unknown.status, JOB_STATUS.SKIPPED);
  assert.equal(unknown.reason, "unknown_workflow");
});

test("stop() unsubscribes every workflow", async () => {
  const { bus, pipelines, calls } = harness();
  pipelines.stop();
  bus.emit(EVENTS.PRODUCT_CREATED, { id: "p1" });
  await settle();
  assert.equal(calls.feed.length, 0);
});

test("registering without a handler is a programming error", () => {
  const engine = createPipelineEngine({ events: createEventBus() });
  assert.throws(() => engine.register({ name: "x" }), /run function/);
  assert.throws(() => createPipelineEngine({}), /event bus/);
});

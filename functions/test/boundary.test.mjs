import test from "node:test";
import assert from "node:assert/strict";
import { EVENTS, createEventBus } from "../../services/events.mjs";
import { createBoundary, describeError, recoveryMarkup } from "../../services/boundary.mjs";

function harness() {
  const bus = createEventBus();
  const records = [];
  const notices = [];
  const boundary = createBoundary({
    events: bus,
    logger: { error: (event, data) => records.push({ event, data }), warn: () => {} },
    notify: (scope, info) => notices.push({ scope, info })
  });
  return { bus, boundary, records, notices };
}

test("a render that works is reported as ok", () => {
  const { boundary } = harness();
  const result = boundary.guard("route", () => "painted");
  assert.deepEqual(result, { ok: true, value: "painted", degraded: false });
});

test("a throwing render is caught, logged and published", () => {
  const { bus, boundary, records } = harness();
  const events = [];
  bus.on(EVENTS.BOUNDARY_CAUGHT, ({ payload }) => events.push(payload));
  const result = boundary.guard("route", () => {
    throw new Error("bad listing");
  });
  assert.equal(result.ok, false);
  assert.equal(result.degraded, false, "one failure is not yet a broken route");
  assert.equal(result.error.message, "bad listing");
  assert.equal(records[0].event, "boundary.render");
  assert.equal(events[0].scope, "route");
});

test("the second failure in a row marks the route degraded and notifies", () => {
  const { boundary, notices } = harness();
  boundary.guard("route", () => { throw new Error("again"); });
  const second = boundary.guard("route", () => { throw new Error("again"); });
  assert.equal(second.degraded, true);
  assert.equal(notices.length, 1, "the recovery card is shown once");
  assert.equal(boundary.degraded("route"), true);
});

test("a successful render clears the failure count", () => {
  const { boundary, notices } = harness();
  boundary.guard("route", () => { throw new Error("once"); });
  boundary.guard("route", () => "ok");
  const third = boundary.guard("route", () => { throw new Error("once"); });
  assert.equal(third.degraded, false, "the counter restarted after the good render");
  assert.equal(notices.length, 0);
  assert.equal(boundary.stats().recovered, 1);
});

test("the fallback painter runs with the error, and a broken fallback cannot escape", () => {
  const { boundary } = harness();
  const seen = [];
  boundary.guard("route", () => { throw new Error("first"); }, { fallback: (error) => seen.push(error.message) });
  assert.deepEqual(seen, ["first"]);
  const nested = boundary.guard("route", () => { throw new Error("second"); }, {
    fallback: () => { throw new Error("fallback broke"); }
  });
  assert.equal(nested.ok, false, "a throwing fallback is still contained");
});

test("an async data call returns the fallback instead of rejecting", async () => {
  const { boundary } = harness();
  const ok = await boundary.guardAsync("catalogue", async () => 42);
  assert.equal(ok.value, 42);
  const failed = await boundary.guardAsync("catalogue", async () => { throw new Error("network"); }, { fallback: [] });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.value, []);
});

test("describeError survives strings, codes and nulls", () => {
  assert.deepEqual(describeError("plain"), { name: "Error", message: "plain" });
  const withCode = describeError(Object.assign(new Error("nope"), { code: "permission-denied" }));
  assert.equal(withCode.code, "permission-denied");
  assert.equal(describeError(null).message, "Unknown error");
});

test("the recovery markup is plain text with one retry action", () => {
  const markup = recoveryMarkup({ title: "Could not load <script>", detail: "try later" });
  assert.match(markup, /data-sf-recovery/);
  assert.match(markup, /data-sf-recovery-retry/);
  assert.doesNotMatch(markup, /<script>/, "the title is stripped of markup");
  assert.match(markup, /Your account and listings are safe|try later/);
});

test("clear() resets one scope without touching the others", () => {
  const { boundary } = harness();
  boundary.guard("a", () => { throw new Error("a"); });
  boundary.guard("b", () => { throw new Error("b"); });
  boundary.clear("a");
  assert.equal(boundary.state("a"), null);
  assert.equal(boundary.state("b").count, 1);
});

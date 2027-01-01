import test from "node:test";
import assert from "node:assert/strict";
import { SESSION_STATUS, createSessionStore } from "../../services/session.mjs";

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
}

test("a fresh session is resolving, never signed in", () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000 });
  assert.equal(session.status(), SESSION_STATUS.RESOLVING);
  assert.equal(session.isResolved(), false);
  assert.equal(session.isSignedIn(), false, "no guard may treat 'unknown' as 'signed out'");
});

test("the provider resolves the session once and notifies every subscriber", () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000 });
  const seen = [];
  session.subscribe((state) => seen.push(state.signedIn));
  session.setUser({ uid: "u1", email: "vendor@example.com" });
  assert.equal(session.isResolved(), true);
  assert.equal(session.isSignedIn(), true);
  assert.equal(session.user().uid, "u1");
  assert.deepEqual(session.snapshot(), { uid: "u1", email: "vendor@example.com", displayName: "", isAnonymous: false });
  assert.deepEqual(seen, [true]);

  session.markSignedOut();
  assert.equal(session.isSignedIn(), false);
  assert.equal(session.user(), null);
  assert.deepEqual(seen, [true, false]);
});

test("the persisted hint survives a reload without pretending to be signed in", () => {
  const storage = fakeStorage();
  const first = createSessionStore({ storage, timeoutMs: 10000 });
  first.setUser({ uid: "u1", email: "vendor@example.com" });

  const reloaded = createSessionStore({ storage, timeoutMs: 10000 });
  const hint = reloaded.hydrate();
  assert.equal(hint.uid, "u1");
  assert.equal(reloaded.isSignedIn(), false, "the hint is a paint hint, not a session");
  assert.equal(reloaded.isResolved(), false, "guards still wait for the provider");

  reloaded.markSignedOut();
  assert.equal(storage.data.has("swiftfind_session_hint_v1"), false, "a signed-out visit drops the hint");
});

test("a provider that never answers falls back to signed out instead of hanging", async () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 20 });
  const settled = await session.waitUntilResolved(20);
  assert.equal(settled.status, SESSION_STATUS.READY);
  assert.equal(session.isSignedIn(), false);
  assert.equal(session.lastReason(), "timeout", "the provider timeout is the mechanism that keeps the app usable");
});

test("waitUntilResolved resolves immediately once the provider has answered", async () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000 });
  session.setUser({ uid: "u2" });
  const state = await session.waitUntilResolved(5000);
  assert.equal(state.signedIn, true);
});

test("a return intent is remembered once and consumed once", () => {
  let clock = 1000;
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000, now: () => clock });
  session.rememberReturn({ kind: "post-product", path: "/post-product" });
  assert.deepEqual(session.peekReturn().path, "/post-product");
  assert.deepEqual(session.consumeReturn(), { kind: "post-product", path: "/post-product", at: 1000 });
  assert.equal(session.consumeReturn(), null, "the second sign-in must not reuse a spent target");
});

test("a stale return intent expires", () => {
  let clock = 1000;
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000, now: () => clock });
  session.rememberReturn({ kind: "stay", path: "/checkout/demo-escrow" });
  clock += 31 * 60 * 1000;
  assert.equal(session.peekReturn(), null);
  assert.equal(session.consumeReturn(), null);
});

test("an empty intent clears the remembered page", () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000 });
  session.rememberReturn({ kind: "stay", path: "/listings" });
  session.rememberReturn({ kind: "stay", path: "" });
  assert.equal(session.peekReturn(), null);
});

test("a broken storage backend never breaks the session", () => {
  const hostile = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("quota"); },
    removeItem() { throw new Error("blocked"); }
  };
  const session = createSessionStore({ storage: hostile, timeoutMs: 10000 });
  assert.equal(session.hydrate(), null);
  assert.doesNotThrow(() => session.setUser({ uid: "u3" }));
  assert.equal(session.isSignedIn(), true);
});

test("listener errors are contained", () => {
  const session = createSessionStore({ storage: fakeStorage(), timeoutMs: 10000 });
  let reached = false;
  session.subscribe(() => { throw new Error("subscriber bug"); });
  session.subscribe(() => { reached = true; });
  assert.doesNotThrow(() => session.setUser({ uid: "u4" }));
  assert.equal(reached, true, "one broken subscriber must not stop the others");
});

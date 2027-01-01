// The single source of truth for who is signed in and whether that is even
// known yet. Every guard, view and service reads the session through this store
// instead of keeping its own `currentUser` copy, which is what let the router
// and the auth listener disagree and bounce the visitor between pages.
//
// Two separate concerns, deliberately not mixed:
//
//   status  "resolving" | "ready"  — can a guard safely decide yet?
//   user    provider user or null  — who is signed in once resolved.
//
// The persisted snapshot is only a paint hint (chrome, avatars). It never makes
// `isSignedIn()` true: until the provider answers, guards wait.

import { EVENTS } from "./events.mjs";

export const SESSION_STATUS = Object.freeze({ RESOLVING: "resolving", READY: "ready" });
export const SESSION_HINT_KEY = "swiftfind_session_hint_v1";
export const RETURN_INTENT_TTL_MS = 30 * 60 * 1000;

function safeStorage(read) {
  try {
    return read();
  } catch {
    return null;
  }
}

export function defaultStorage() {
  if (typeof window === "undefined") return null;
  return safeStorage(() => window.localStorage);
}

function snapshotOf(user) {
  if (!user) return null;
  return {
    uid: String(user.uid || ""),
    email: String(user.email || ""),
    displayName: String(user.displayName || ""),
    isAnonymous: user.isAnonymous === true
  };
}

export function createSessionStore({
  storage = defaultStorage(),
  events = null,
  logger = null,
  now = () => Date.now(),
  hintKey = SESSION_HINT_KEY,
  timeoutMs = 8000
} = {}) {
  let status = SESSION_STATUS.RESOLVING;
  let user = null;
  let snapshot = null;
  let hint = null;
  let returnIntent = null;
  let lastReason = "boot";
  const listeners = new Set();
  const waiters = new Set();
  let timeoutHandle = null;
  let timeoutArmed = false;

  function readHint() {
    if (!storage) return null;
    try {
      const raw = storage.getItem(hintKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !parsed.uid) return null;
      return { uid: String(parsed.uid), email: String(parsed.email || ""), at: Number(parsed.at) || 0 };
    } catch {
      return null;
    }
  }

  function persistHint(nextSnapshot) {
    if (!storage) return;
    try {
      if (nextSnapshot?.uid) storage.setItem(hintKey, JSON.stringify({ ...nextSnapshot, at: now() }));
      else storage.removeItem(hintKey);
    } catch {
      // Private mode or a full quota: the hint is optional, never fatal.
    }
  }

  function emitChange(reason) {
    const state = store.get();
    for (const listener of Array.from(listeners)) {
      try {
        listener(state);
      } catch (error) {
        logger?.error("session.listener_failed", { reason, message: error?.message || String(error) });
      }
    }
    events?.emit(EVENTS.SESSION_CHANGED, { status, signedIn: Boolean(user), reason, uid: snapshot?.uid || "" });
  }

  function settle(reason) {
    if (status === SESSION_STATUS.READY) return;
    status = SESSION_STATUS.READY;
    lastReason = reason;
    clearTimeout(timeoutHandle);
    timeoutHandle = null;
    for (const waiter of Array.from(waiters)) {
      try {
        waiter(store.get());
      } catch (error) {
        logger?.error("session.waiter_failed", { message: error?.message || String(error) });
      }
    }
    waiters.clear();
    events?.emit(EVENTS.SESSION_READY, { signedIn: Boolean(user), reason });
  }

  // If the provider never answers (blocked network, third-party storage
  // disabled) the app must still become usable. After the timeout the visitor is
  // treated as signed out and the router takes its safe fallback.
  function armTimeout() {
    if (timeoutArmed || typeof setTimeout !== "function") return;
    timeoutArmed = true;
    timeoutHandle = setTimeout(() => {
      if (status === SESSION_STATUS.READY) return;
      logger?.warn("session.resolve_timeout", { timeoutMs });
      settle("timeout");
      emitChange("timeout");
    }, timeoutMs);
  }

  const store = {
    status: () => status,
    isResolved: () => status === SESSION_STATUS.READY,
    isSignedIn: () => status === SESSION_STATUS.READY && Boolean(user),
    user: () => user,
    snapshot: () => snapshot,
    hint: () => hint,
    returnIntent: () => returnIntent,
    lastReason: () => lastReason,
    get: () => ({ status, user, snapshot, signedIn: Boolean(user) && status === SESSION_STATUS.READY }),

    // Called once, before any provider work starts: the hint lets the first
    // paint avoid flashing a signed-out header for a known visitor.
    hydrate() {
      hint = readHint();
      armTimeout();
      return hint;
    },

    setUser(nextUser, { reason = "provider" } = {}) {
      const previousUid = user?.uid || "";
      user = nextUser || null;
      snapshot = snapshotOf(user);
      persistHint(snapshot);
      const wasResolved = status === SESSION_STATUS.READY;
      settle(reason);
      emitChange(reason);
      if (snapshot?.uid && snapshot.uid !== previousUid) {
        events?.emit(EVENTS.SIGNED_IN, { uid: snapshot.uid, reason });
      } else if (!snapshot && (previousUid || wasResolved)) {
        events?.emit(EVENTS.SIGNED_OUT, { uid: previousUid, reason });
      }
      return store.get();
    },

    // Providers that answer "signed out" without a user object.
    markSignedOut(reason = "provider") {
      return store.setUser(null, { reason });
    },

    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("session listener must be a function");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    waitUntilResolved(ms = timeoutMs) {
      if (status === SESSION_STATUS.READY) return Promise.resolve(store.get());
      armTimeout();
      return new Promise((resolve) => {
        const handle = setTimeout(() => {
          waiters.delete(waiter);
          if (!store.isResolved()) {
            logger?.warn("session.wait_timeout", { ms });
            settle("wait-timeout");
          }
          resolve(store.get());
        }, Math.max(250, ms));
        const waiter = (state) => {
          clearTimeout(handle);
          resolve(state);
        };
        waiters.add(waiter);
      });
    },

    // Where a finished sign-in should land. Recorded before the auth form opens
    // and consumed exactly once by the router.
    rememberReturn(intent) {
      const path = String(intent?.path || "").trim();
      const kind = String(intent?.kind || "").trim();
      if (!path) {
        returnIntent = null;
        return null;
      }
      returnIntent = { kind, path, at: now() };
      return returnIntent;
    },

    peekReturn() {
      if (!returnIntent) return null;
      if (now() - returnIntent.at > RETURN_INTENT_TTL_MS) {
        returnIntent = null;
        return null;
      }
      return returnIntent;
    },

    consumeReturn() {
      const intent = store.peekReturn();
      returnIntent = null;
      return intent;
    },

    clearReturn() {
      returnIntent = null;
    },

    // Test and recovery hook: force a definitive answer.
    forceResolve(nextUser = null, reason = "forced") {
      return store.setUser(nextUser, { reason });
    },

    armTimeout
  };

  if (events) events.emit(EVENTS.SESSION_RESOLVING, { timeoutMs });
  return store;
}

// Event-driven pipelines: the compounding part of the system.
//
// Core actions publish domain events (sign-in, a posted product, a filter
// change, an escrow transition) and the workflows below react on their own, so
// the catalogue cache, the search index, the audit trail and the wallet stay in
// step without any screen remembering to refresh them.
//
// Every workflow is isolated: one throwing job logs `job.failed` and never
// blocks the others or the action that published the event.

import { EVENTS } from "./events.mjs";

export const JOB_STATUS = Object.freeze({ QUEUED: "queued", RUNNING: "running", DONE: "done", FAILED: "failed", SKIPPED: "skipped" });

export function createPipelineEngine({
  events,
  logger = null,
  now = () => Date.now(),
  onRecord = null
} = {}) {
  if (!events || typeof events.emit !== "function") throw new TypeError("createPipelineEngine needs the event bus");

  const workflows = new Map();
  const lastRun = new Map();
  const history = [];
  const subscriptions = [];
  const counters = { runs: 0, done: 0, failed: 0, skipped: 0 };

  function record(entry) {
    history.push(entry);
    if (history.length > 100) history.shift();
    onRecord?.(entry);
    return entry;
  }

  async function run(name, payload = {}, meta = {}) {
    const workflow = workflows.get(name);
    if (!workflow) return record({ name, status: JOB_STATUS.SKIPPED, reason: "unknown_workflow", at: now() });
    const at = now();
    const previous = lastRun.get(name) || 0;
    if (workflow.cooldownMs && at - previous < workflow.cooldownMs) {
      counters.skipped += 1;
      return record({ name, status: JOB_STATUS.SKIPPED, reason: "cooldown", at });
    }
    if (typeof workflow.when === "function" && !workflow.when(payload, meta)) {
      counters.skipped += 1;
      return record({ name, status: JOB_STATUS.SKIPPED, reason: "filtered", at });
    }
    lastRun.set(name, at);
    counters.runs += 1;
    events.emit(EVENTS.JOB_STARTED, { job: name, event: meta.type || "" });
    const started = now();
    try {
      await workflow.run(payload, meta);
      counters.done += 1;
      events.emit(EVENTS.JOB_FINISHED, { job: name, ms: now() - started });
      return record({ name, status: JOB_STATUS.DONE, ms: now() - started, at });
    } catch (error) {
      counters.failed += 1;
      logger?.error("pipeline.failed", { job: name, event: meta.type || "", message: error?.message || String(error) });
      events.emit(EVENTS.JOB_FAILED, { job: name, error: String(error?.message || error) });
      return record({ name, status: JOB_STATUS.FAILED, error: String(error?.message || error), at });
    }
  }

  function register({ name, on, run: handler, when = null, cooldownMs = 0 }) {
    if (!name) throw new TypeError("a workflow needs a name");
    if (typeof handler !== "function") throw new TypeError(`workflow ${name} needs a run function`);
    const definition = { name, on: Array.isArray(on) ? on : [on], run: handler, when, cooldownMs };
    workflows.set(name, definition);
    for (const type of definition.on) {
      subscriptions.push(events.on(type, (envelope) => {
        // Fire and forget: a workflow must never delay the action that emitted.
        Promise.resolve().then(() => run(name, envelope?.payload || {}, { type, at: envelope?.at }));
      }));
    }
    return definition;
  }

  return {
    register,
    run,
    names: () => [...workflows.keys()],
    history: (limit = 20) => history.slice(-limit),
    stats: () => ({ ...counters, workflows: workflows.size }),
    stop() {
      subscriptions.splice(0).forEach((off) => off());
    }
  };
}

// The workflows the app ships with. Each one is a thin adapter over a callback
// the caller provides, so the engine stays free of DOM and network knowledge.
export function createCorePipelines({
  engine,
  catalogue = null,
  refreshFeed = null,
  syncSearchIndex = null,
  audit = null,
  refreshWallet = null,
  warmRoute = null,
  generateCatalogue = null,
  logger = null
} = {}) {
  if (!engine) throw new TypeError("createCorePipelines needs a pipeline engine");
  const registered = [];

  const add = (definition) => {
    try {
      registered.push(engine.register(definition));
    } catch (error) {
      logger?.error("pipeline.register_failed", { job: definition?.name, message: error?.message || String(error) });
    }
  };

  // A new account or a fresh sign-in: re-read what that user can see and write
  // the audit line once, so support can answer "who changed what, when".
  add({
    name: "session.sync",
    on: [EVENTS.SIGNED_IN, EVENTS.SIGNED_OUT],
    cooldownMs: 500,
    run: async (payload) => {
      audit?.("session.changed", { uid: payload?.uid || "", reason: payload?.reason || "" });
      if (refreshWallet) await refreshWallet({ reason: "session" });
    }
  });

  // A posted product changes the feed, the search index and the audit trail.
  add({
    name: "product.published",
    on: [EVENTS.PRODUCT_CREATED],
    cooldownMs: 250,
    run: async (payload) => {
      if (refreshFeed) await refreshFeed({ reason: "product", productId: payload?.id || "" });
      if (syncSearchIndex) await syncSearchIndex({ reason: "product", productId: payload?.id || "" });
      audit?.("product.created", { id: payload?.id || "", businessId: payload?.businessId || "" });
    }
  });

  // A city/category page was opened: keep the next hop instant by warming the
  // catalogue cache for the route the visitor is on.
  add({
    name: "catalogue.warm",
    on: [EVENTS.ROUTE_CHANGED],
    cooldownMs: 400,
    when: (payload) => payload?.kind === "directory",
    run: async (payload) => {
      if (catalogue) await catalogue({ path: payload?.path || "/" });
      if (warmRoute) await warmRoute({ path: payload?.path || "/" });
    }
  });

  // The directory page landed (or failed): an audit line and, on failure, one
  // cache invalidation so the next visit retries instead of serving a bad page.
  add({
    name: "directory.refresh",
    on: [EVENTS.DIRECTORY_FAILED],
    cooldownMs: 2000,
    run: async (payload) => {
      audit?.("directory.failed", { message: payload?.message || "" });
      if (refreshFeed) await refreshFeed({ reason: "directory-failed" });
    }
  });

  // Escrow money moved: the wallet panel is stale the moment this fires.
  add({
    name: "wallet.sync",
    on: [EVENTS.ESCROW_CHANGED],
    cooldownMs: 250,
    run: async (payload) => {
      audit?.("escrow.changed", { orderId: payload?.orderId || "", state: payload?.state || "" });
      if (refreshWallet) await refreshWallet({ reason: "escrow" });
    }
  });

  // A shop that just signed in gets its category catalogue written, so a vendor
  // never opens an empty shelf. The generator keys every row to the shop, so a
  // second run writes nothing.
  add({
    name: "catalog.generate",
    on: [EVENTS.SIGNED_IN],
    cooldownMs: 30000,
    when: (payload) => Boolean(payload?.uid),
    run: async (payload) => {
      if (!generateCatalogue) return;
      const result = await generateCatalogue({ uid: payload.uid, reason: "sign-in" });
      audit?.("catalog.generated", {
        uid: payload.uid,
        created: Number(result?.created) || 0,
        removed: Number(result?.removed) || 0
      });
    }
  });

  add({
    name: "claim.audit",
    on: [EVENTS.CLAIM_SUBMITTED],
    run: async (payload) => {
      audit?.("claim.submitted", { businessId: payload?.businessId || "" });
    }
  });

  return {
    workflows: registered.map((definition) => definition.name),
    stop: () => engine.stop()
  };
}

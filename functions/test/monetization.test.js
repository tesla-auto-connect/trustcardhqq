const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = (name) => fs.readFileSync(path.join(repoRoot, name), "utf8");

const schema = read("supabase/schema.sql");
const edge = read("supabase/functions/db/index.ts");
const owner = read("owner.js");
const dbLayer = read("supabase/db.js");
const indexHtml = read("index.html");

// The plan helpers are pure, so they are lifted out of owner.js and run here
// against the same code the dashboard and the buyer router use.
function sourceOf(name) {
  const start = owner.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} must exist in owner.js`);
  let depth = 0;
  let index = owner.indexOf("{", start);
  for (; index < owner.length; index += 1) {
    if (owner[index] === "{") depth += 1;
    else if (owner[index] === "}") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return owner.slice(start, index + 1);
}

// Slice a top-level `const NAME = …;` declaration, counting brackets so a
// nested object literal does not end it early.
const constOf = (name) => {
  const start = owner.indexOf(`const ${name} =`);
  assert.ok(start >= 0, `${name} must exist in owner.js`);
  let depth = 0;
  for (let index = start; index < owner.length; index += 1) {
    const char = owner[index];
    if (char === "{" || char === "(" || char === "[") depth += 1;
    else if (char === "}" || char === ")" || char === "]") depth -= 1;
    else if (char === ";" && depth === 0) return owner.slice(start, index + 1);
  }
  throw new Error(`${name} is not terminated`);
};

const planSource = [
  constOf("PLAN_TIERS"),
  constOf("FREE_MONTHLY_LEAD_CREDITS"),
  constOf("PLAN_PRICING"),
  sourceOf("stableHash"),
  sourceOf("ledgerMillis"),
  sourceOf("businessPlanTier"),
  sourceOf("planLabelFor"),
  sourceOf("businessLeadCredits"),
  sourceOf("leadTrackingRef"),
  sourceOf("planRenewalLabel")
].join("\n");

const plan = new Function(`${planSource}\nreturn {
  PLAN_TIERS, FREE_MONTHLY_LEAD_CREDITS, PLAN_PRICING,
  businessPlanTier, planLabelFor, businessLeadCredits, leadTrackingRef, planRenewalLabel
};`)();

test("the plan tier falls back to free for anything unknown", () => {
  assert.equal(plan.businessPlanTier({}), "free");
  assert.equal(plan.businessPlanTier({ planTier: "TOP_VERIFIED" }), "top_verified");
  assert.equal(plan.businessPlanTier({ plan_tier: "enterprise" }), "enterprise");
  assert.equal(plan.businessPlanTier({ planTier: "platinum" }), "free");
  assert.equal(plan.planLabelFor("top_verified"), "★ Top Verified");
  assert.equal(plan.planLabelFor("free"), "Free");
});

test("lead credits are read from either shape and never go negative", () => {
  assert.equal(plan.businessLeadCredits({ leadCreditsBalance: 3 }), 3);
  assert.equal(plan.businessLeadCredits({ lead_credits_balance: "2" }), 2);
  assert.equal(plan.businessLeadCredits({ leadCreditsBalance: -4 }), 0);
  assert.equal(plan.businessLeadCredits({}), null);
  assert.equal(plan.FREE_MONTHLY_LEAD_CREDITS, 3);
});

test("the tracking ref is short, stable and shop-specific", () => {
  const ref = plan.leadTrackingRef({ id: "osm-node-123" });
  assert.match(ref, /^SF-[0-9A-Z]{5}$/);
  assert.equal(ref, plan.leadTrackingRef({ id: "osm-node-123" }));
  assert.notEqual(ref, plan.leadTrackingRef({ id: "osm-node-456" }));
});

test("a paid plan reports how long it has left", () => {
  const now = Date.parse("2026-12-30T00:00:00Z");
  const inNineDays = now + 9 * 24 * 60 * 60 * 1000;
  assert.equal(plan.planRenewalLabel({ subscriptionExpiresAtMs: inNineDays }, now), "renews in 9 days");
  assert.equal(plan.planRenewalLabel({ subscriptionExpiresAtMs: now - 1000 }, now), "lapsed");
  assert.equal(plan.planRenewalLabel({}, now), "");
});

test("the schema carries the plan, lead and subscription tables", () => {
  for (const table of ["lead_events", "missed_leads", "subscriptions", "payment_events"]) {
    assert.match(schema, new RegExp(`create table if not exists public\\.${table} \\(`), `${table} is missing`);
  }
  for (const column of ["plan_tier", "subscription_expires_at", "lead_credits_balance", "missed_leads_count"]) {
    assert.match(schema, new RegExp(`add column if not exists ${column}`), `${column} is missing`);
  }
  assert.match(schema, /check \(plan_tier in \('free', 'top_verified', 'enterprise'\)\)/);
});

test("the plan columns win over the document, so a client cannot self-upgrade", () => {
  assert.match(schema, /create trigger businesses_sync_plan_state\s+before insert or update on public\.businesses/);
  const triggerBody = schema.slice(schema.indexOf("function public.businesses_sync_plan_state"));
  assert.match(triggerBody, /'planTier', new\.plan_tier/);
  assert.match(triggerBody, /'leadCreditsBalance', new\.lead_credits_balance/);
  // Owners may only write profile fields, and the plan fields are not among them.
  const ownerFields = edge.slice(edge.indexOf("const OWNER_PROFILE_FIELDS"));
  const ownerList = ownerFields.slice(0, ownerFields.indexOf("]);"));
  for (const field of ["planTier", "leadCreditsBalance", "subscriptionExpiresAtMs", "missedLeadsCount"]) {
    assert.ok(!ownerList.includes(`"${field}"`), `${field} must stay admin-only`);
  }
});

test("the automation RPCs exist and the cron jobs are scheduled", () => {
  for (const fn of ["consume_lead_credit", "log_missed_lead", "grant_plan", "downgrade_expired_plans",
    "queue_renewal_reminders", "reset_monthly_lead_credits", "platform_funnel_metrics"]) {
    assert.match(schema, new RegExp(`create or replace function public\\.${fn}\\(`), `${fn} is missing`);
  }
  assert.match(schema, /cron\.schedule\('swiftfind-renewal-reminders'/);
  assert.match(schema, /cron\.schedule\('swiftfind-expire-plans'/);
  assert.match(schema, /cron\.schedule\('swiftfind-monthly-credits'/);
  // A plain Postgres without pg_cron must still accept the paste.
  assert.match(schema, /exception when others then\s+raise notice 'pg_cron unavailable/);
});

test("a lapsed paid plan keeps the free listing and the badge", () => {
  const downgrade = schema.slice(schema.indexOf("function public.downgrade_expired_plans"));
  const body = downgrade.slice(0, downgrade.indexOf("$$;"));
  assert.match(body, /set plan_tier = 'free'/);
  assert.match(body, /'isTopVerified', false/);
  assert.ok(!/'verified', false/.test(body), "Tier 1 verification must survive a plan expiry");
  assert.match(body, /update public\.subscriptions/);
});

test("the payment reference makes a plan grant idempotent", () => {
  const grant = schema.slice(schema.indexOf("function public.grant_plan"));
  const body = grant.slice(0, grant.indexOf("$$;"));
  assert.match(body, /exists \(select 1 from public\.payment_events where id = p_reference\)/);
  assert.match(body, /insert into public\.payment_events/);
});

test("the Edge Function knows the new tables and keeps them closed", () => {
  assert.match(edge, /"lead_events", "missed_leads", "subscriptions", "payment_events"/);
  assert.match(edge, /const PUBLIC_INSERT = new Set\(\[[\s\S]*"lead_events"/);
  assert.match(edge, /function isLeadEvent\(payload/);
  assert.match(edge, /case "lead_events":\s+if \(op\.type !== "set"\)/);
  assert.match(edge, /case "subscriptions":\s+return payload\.ownerUid === user\.uid/);
});

test("the client spends a credit before it queues a broadcast alert", () => {
  const submit = owner.slice(owner.indexOf("window.submitBuyerRequest"));
  const creditsAt = submit.indexOf("consumeLeadCredit(");
  const batchAt = submit.indexOf("const batch = writeBatch(db);");
  assert.ok(creditsAt > 0, "the router must charge credits");
  assert.ok(batchAt > creditsAt, "credits are charged before the notifications are queued");
  assert.match(submit, /logMissedLead\(vendor\.id/);
  assert.match(submit, /alerted\.forEach\(vendor =>/);
});

test("a contact tap records an attributed lead event", () => {
  assert.match(owner, /function recordLeadEvent\(businessId, leadType/);
  assert.match(owner, /insertLeadEvent\(\{/);
  assert.match(dbLayer, /export async function insertLeadEvent\(/);
  assert.match(dbLayer, /supabase\.from\("lead_events"\)\.insert/);
  assert.match(owner, /trackingRef: leadTrackingRef\(business\)/);
  assert.match(owner, /\(ref \$\{leadTrackingRef\(business\)\}\)/);
  const track = owner.slice(owner.indexOf("function trackContactClick"));
  assert.match(track.slice(0, 600), /recordLeadEvent\(businessId, type/);
});

test("db.js exposes the RPCs the client calls", () => {
  for (const [helper, rpc] of [
    ["consumeLeadCredit", "consume_lead_credit"],
    ["logMissedLead", "log_missed_lead"],
    ["fetchFunnelMetrics", "platform_funnel_metrics"]
  ]) {
    assert.match(dbLayer, new RegExp(`export async function ${helper}\\(`));
    assert.match(dbLayer, new RegExp(`supabase\\.rpc\\("${rpc}"`));
  }
});

test("the dashboard and the admin centre render the new numbers", () => {
  assert.match(owner, /function renderOwnerPlanCard\(listing\)/);
  assert.match(owner, /renderOwnerPlanCard\(initialListing\)/);
  assert.match(owner, /function renderAdminFunnel\(\)/);
  assert.match(owner, /fetchFunnelMetrics\(\)/);
  for (const id of ["owner-plan-badge", "owner-plan-summary", "owner-plan-missed", "admin-funnel-mrr", "admin-funnel-paid"]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `${id} is missing from index.html`);
  }
});

test("the paid plan is sold on Paystack's hosted page, with no card form in the app", () => {
  assert.match(owner, /const PAYSTACK_SUBSCRIPTION_LINK = "https:\/\/paystack\.shop\/pay\/uk-kek6qc1";/);
  const upgrade = owner.slice(owner.indexOf("window.startPlanUpgrade"));
  assert.match(upgrade.slice(0, 700), /window\.open\(PAYSTACK_SUBSCRIPTION_LINK/);
  // No card fields, no secret key and no SDK in the directory module.
  assert.doesNotMatch(owner, /card-number|cardNumber|cvv|sk_live_/i);
  assert.doesNotMatch(indexHtml, /js\.paystack\.co/);
});

test("the public copy keeps listing and verification free", () => {
  assert.match(indexHtml, /Basic listing and Tier 1 Verification are always free/);
  assert.match(indexHtml, /A paid upgrade never grants the Verified badge/);
});

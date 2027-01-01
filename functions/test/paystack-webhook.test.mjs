import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  SUBSCRIPTION_EVENTS,
  chargeDecision,
  eventIdOf,
  hmacSha512Hex,
  koboFromNaira,
  orderIdFrom,
  parsePayload,
  signaturesMatch,
  subscriptionDecision,
  verifySignature
} from "../../supabase/functions/paystack-webhook/paystack.mjs";

const SECRET = "sk_test_local_only_never_a_real_key";
const sign = (body) => createHmac("sha512", SECRET).update(body).digest("hex");

const chargeEvent = (overrides = {}) => ({
  event: "charge.success",
  data: {
    id: 4099260516,
    status: "success",
    reference: "ord_abc123",
    amount: 1050000,
    currency: "NGN",
    channel: "card",
    metadata: { order_id: "ord_abc123", product_id: "prod_9", vendor_id: "biz_4" },
    customer: { email: "Buyer@Example.com" },
    ...overrides
  }
});

test("a body signed with the secret key passes", async () => {
  const body = JSON.stringify(chargeEvent());
  assert.equal(await verifySignature(body, sign(body), SECRET), true);
});

test("the same HMAC is produced by Web Crypto and node:crypto", async () => {
  const body = JSON.stringify({ event: "charge.success", data: { id: 1 } });
  assert.equal(await hmacSha512Hex(SECRET, body), sign(body));
});

test("a tampered body, a wrong secret or a missing header is rejected", async () => {
  const body = JSON.stringify(chargeEvent());
  const signature = sign(body);
  const tampered = body.replace("1050000", "100");
  assert.equal(await verifySignature(tampered, signature, SECRET), false);
  assert.equal(await verifySignature(body, signature, "another_secret"), false);
  assert.equal(await verifySignature(body, "", SECRET), false);
  assert.equal(await verifySignature(body, null, SECRET), false);
  assert.equal(await verifySignature("", signature, SECRET), false);
  assert.equal(await verifySignature(body, signature, ""), false);
});

test("signature comparison is length-safe and case-insensitive", () => {
  assert.equal(signaturesMatch("abc123", "ABC123"), true);
  assert.equal(signaturesMatch("abc123", "abc124"), false);
  assert.equal(signaturesMatch("abc", "abcd"), false);
  assert.equal(signaturesMatch("", ""), false);
});

test("a valid charge for the right amount funds the order", () => {
  const decision = chargeDecision(chargeEvent(), { expectedKobo: 1050000, orderId: "ord_abc123" });
  assert.equal(decision.ok, true);
  assert.deepEqual(decision.issues, []);
  assert.equal(decision.orderId, "ord_abc123");
  assert.equal(decision.reference, "ord_abc123");
  assert.equal(decision.amountKobo, 1050000);
  assert.equal(decision.currency, "NGN");
  assert.equal(decision.customerEmail, "buyer@example.com");
});

test("a charge in another currency, or for another amount, is refused", () => {
  const usd = chargeDecision(chargeEvent({ currency: "USD" }), { expectedKobo: 1050000, orderId: "ord_abc123" });
  assert.equal(usd.ok, false);
  assert.ok(usd.issues.includes("currency_unsupported"));

  const short = chargeDecision(chargeEvent({ amount: 100 }), { expectedKobo: 1050000, orderId: "ord_abc123" });
  assert.equal(short.ok, false);
  assert.ok(short.issues.includes("amount_mismatch"));

  const fractional = chargeDecision(chargeEvent({ amount: 1050000.5 }), { expectedKobo: 1050000 });
  assert.equal(fractional.ok, false);
  assert.ok(fractional.issues.includes("amount_invalid"));
});

test("an unpaid, failed or unrelated event never funds an order", () => {
  assert.ok(chargeDecision(chargeEvent({ status: "failed" }), { expectedKobo: 1050000 })
    .issues.includes("charge_not_successful"));
  assert.ok(chargeDecision({ event: "charge.failed", data: { status: "failed" } }, {})
    .issues.includes("event_unsupported"));
  assert.ok(chargeDecision({ event: "charge.success", data: { status: "success", amount: 100, currency: "NGN" } }, {})
    .issues.includes("reference_missing"));
  assert.ok(chargeDecision(chargeEvent({ metadata: { order_id: "ord_other" } }), { orderId: "ord_abc123" })
    .issues.includes("order_mismatch"));
});

test("the order id comes from the metadata, then the reference", () => {
  assert.equal(orderIdFrom(chargeEvent()), "ord_abc123");
  assert.equal(orderIdFrom({ data: { reference: "ord_ref" } }), "ord_ref");
  assert.equal(orderIdFrom({}), "");
});

test("every event has a stable id so a retry cannot double-fund", () => {
  assert.equal(eventIdOf(chargeEvent()), "charge.success:4099260516");
  assert.equal(eventIdOf(chargeEvent()), eventIdOf(chargeEvent()));
  assert.equal(eventIdOf({ event: "subscription.create", data: { subscription_code: "SUB_x" } }), "subscription.create:SUB_x");
});

test("subscription events map onto the statuses the dashboard reads", () => {
  assert.equal(SUBSCRIPTION_EVENTS["subscription.create"], "active");
  assert.equal(SUBSCRIPTION_EVENTS["invoice.payment_failed"], "past_due");
  assert.equal(SUBSCRIPTION_EVENTS["subscription.disable"], "cancelled");

  const created = subscriptionDecision({
    event: "subscription.create",
    data: {
      subscription_code: "SUB_1",
      customer: { email: "Vendor@Example.com" },
      plan: { name: "Top Verified", amount: 500000, currency: "NGN" },
      next_payment_date: "2027-01-30T05:00:00.000Z"
    }
  });
  assert.equal(created.status, "active");
  assert.equal(created.email, "vendor@example.com");
  assert.equal(created.reference, "SUB_1");
  assert.equal(created.plan, "Top Verified");
  assert.equal(created.amount, 500000);
  assert.equal(created.periodEndMs, Date.parse("2027-01-30T05:00:00.000Z"));

  const failed = subscriptionDecision({ event: "invoice.payment_failed", data: { customer: { email: "v@e.co" } } });
  assert.equal(failed.status, "past_due");
  const disabled = subscriptionDecision({ event: "subscription.disable", data: { customer: { email: "v@e.co" } } });
  assert.equal(disabled.status, "cancelled");
  assert.equal(subscriptionDecision({ event: "transfer.success", data: {} }), null);
});

test("a broken payload is a refusal, not a crash", () => {
  assert.equal(parsePayload("{not json"), null);
  assert.equal(parsePayload(""), null);
  assert.deepEqual(parsePayload('{"event":"charge.success"}'), { event: "charge.success" });
  assert.equal(koboFromNaira(10500), 1050000);
  assert.equal(koboFromNaira("nope"), 0);
});

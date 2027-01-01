import test from "node:test";
import assert from "node:assert/strict";
import {
  ESCROW_FEE_RATE,
  ESCROW_PAID_STATUSES,
  PAYSTACK_CURRENCY,
  PAYSTACK_INLINE_SRC,
  PAYSTACK_PUBLIC_KEY,
  PAYSTACK_SUBSCRIPTION_URL,
  buildInlineConfig,
  escrowTotals,
  fromKobo,
  isPaidStatus,
  paymentStatusMessage,
  paystackMetadata,
  simulatedPaymentsEnabled,
  toKobo,
  validateInlineConfig
} from "../../services/payments.mjs";

test("the live Paystack configuration is wired exactly as issued", () => {
  assert.equal(PAYSTACK_PUBLIC_KEY, "pk_live_506911fdf192d219ddd8ef73eb30a3133c45dfe8");
  assert.equal(PAYSTACK_SUBSCRIPTION_URL, "https://paystack.shop/pay/uk-kek6qc1");
  assert.equal(PAYSTACK_INLINE_SRC, "https://js.paystack.co/v1/inline.js");
  assert.equal(PAYSTACK_CURRENCY, "NGN");
  assert.equal(ESCROW_FEE_RATE, 0.05);
});

test("a public key is never a secret key", () => {
  assert.match(PAYSTACK_PUBLIC_KEY, /^pk_live_/);
  assert.doesNotMatch(PAYSTACK_PUBLIC_KEY, /^sk_/);
});

test("naira becomes whole kobo", () => {
  assert.equal(toKobo(1000), 100000);
  assert.equal(toKobo(5250.5), 525050);
  assert.equal(toKobo(0.01), 1);
  assert.equal(toKobo("2500"), 250000);
  assert.equal(toKobo(-5), 0);
  assert.equal(toKobo("not a price"), 0);
  assert.equal(fromKobo(525050), 5250.5);
});

test("the escrow total is the price plus the 5% fee, in kobo", () => {
  assert.deepEqual(escrowTotals(10000), { price: 10000, fee: 500, total: 10500, amountKobo: 1050000 });
  assert.deepEqual(escrowTotals(999), { price: 999, fee: 50, total: 1049, amountKobo: 104900 });
  assert.deepEqual(escrowTotals(0), { price: 0, fee: 0, total: 0, amountKobo: 0 });
});

test("the popup is pre-filled with the order, the exact amount and the metadata", () => {
  const config = buildInlineConfig({
    orderId: "ord_abc123",
    email: "buyer@example.com",
    amountNaira: 10500,
    productId: "prod_9",
    vendorId: "biz_4"
  });
  assert.equal(config.key, PAYSTACK_PUBLIC_KEY);
  assert.equal(config.email, "buyer@example.com");
  assert.equal(config.amount, 1050000);
  assert.equal(config.currency, "NGN");
  assert.equal(config.ref, "ord_abc123");
  assert.deepEqual(config.metadata, { order_id: "ord_abc123", product_id: "prod_9", vendor_id: "biz_4" });
});

test("the server's kobo figure wins over a recomputed one", () => {
  const config = buildInlineConfig({ orderId: "ord_1", email: "a@b.co", amountNaira: 1, amountKobo: 250000 });
  assert.equal(config.amount, 250000);
});

test("a config Paystack would reject is caught before the popup opens", () => {
  assert.deepEqual(validateInlineConfig(buildInlineConfig({
    orderId: "ord_1", email: "a@b.co", amountNaira: 1000
  })), { ok: true, issues: [] });
  assert.deepEqual(
    validateInlineConfig({ key: PAYSTACK_PUBLIC_KEY, email: "", amount: 1000, currency: "NGN", ref: "x" }).issues,
    ["email_missing"]
  );
  assert.ok(validateInlineConfig({ key: PAYSTACK_PUBLIC_KEY, email: "a@b.co", amount: 10.5, currency: "NGN", ref: "x" })
    .issues.includes("amount_invalid"));
  assert.ok(validateInlineConfig({ key: PAYSTACK_PUBLIC_KEY, email: "a@b.co", amount: 100, currency: "USD", ref: "x" })
    .issues.includes("currency_unsupported"));
  assert.ok(validateInlineConfig({ key: "pk_test_x", email: "a@b.co", amount: 100, currency: "NGN", ref: "" })
    .issues.includes("reference_missing"));
});

test("simulated escrow is a local-only, explicitly enabled option", () => {
  assert.equal(simulatedPaymentsEnabled({ hostname: "swiftfindhq.com.ng" }), false);
  assert.equal(simulatedPaymentsEnabled({ hostname: "swiftfindhq.com.ng", search: "?simulate=1" }), false);
  assert.equal(simulatedPaymentsEnabled({ hostname: "localhost" }), false);
  assert.equal(simulatedPaymentsEnabled({ hostname: "localhost", search: "?simulate=1" }), true);
  assert.equal(simulatedPaymentsEnabled({ hostname: "127.0.0.1", search: "?simulate=true" }), true);
  assert.equal(simulatedPaymentsEnabled({ hostname: "127.0.0.1", storedFlag: "on" }), true);
  assert.equal(simulatedPaymentsEnabled({ hostname: "127.0.0.1", storedFlag: "off" }), false);
});

test("an order waiting for money is not a funded order", () => {
  assert.equal(isPaidStatus("AWAITING_PAYMENT"), false);
  assert.equal(isPaidStatus("FUNDS_HELD_IN_ESCROW"), true);
  assert.equal(isPaidStatus("DISPUTED"), true);
  assert.equal(isPaidStatus(""), false);
  assert.ok(!ESCROW_PAID_STATUSES.includes("AWAITING_PAYMENT"));
  assert.match(paymentStatusMessage("AWAITING_PAYMENT"), /Paystack/);
  assert.match(paymentStatusMessage("FUNDS_HELD_IN_ESCROW"), /held in escrow/);
});

test("metadata always carries the three ids the webhook needs", () => {
  assert.deepEqual(paystackMetadata({ orderId: "o", productId: "p", vendorId: "v" }), {
    order_id: "o", product_id: "p", vendor_id: "v"
  });
  assert.deepEqual(paystackMetadata({}), { order_id: "", product_id: "", vendor_id: "" });
});

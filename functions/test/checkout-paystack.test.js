const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

const marketplace = read("marketplace.js");
const index = read("index.html");
const owner = read("owner.js");
const escrowSql = read("supabase/escrow.sql");
const webhookFn = read("supabase/functions/paystack-webhook/index.ts");
const webhookRules = read("supabase/functions/paystack-webhook/paystack.mjs");
const supabaseConfig = read("supabase/config.toml");
const payments = read("services/payments.mjs");

function block(source, startIndex, endIndex) {
  return source.slice(startIndex, endIndex);
}

test("the checkout offers Paystack and nothing else in production", () => {
  assert.doesNotMatch(marketplace, /flutterwave/i, "Flutterwave must be gone from the checkout");
  assert.doesNotMatch(index, /flutterwave/i);
  assert.match(marketplace, /value="paystack" checked/, "Paystack is the pre-selected method");
  assert.match(marketplace, /Pay \$\{money\(total\)\} into escrow/);
  // The simulated option is rendered only inside the dev flag branch.
  const guard = marketplace.indexOf("${simulation ?");
  const simulatedLabel = marketplace.indexOf("Simulated escrow payment");
  const branchEnd = marketplace.indexOf("`}", guard);
  assert.ok(guard > 0 && simulatedLabel > guard && simulatedLabel < branchEnd, "the testing option is behind the dev flag");
  assert.equal(marketplace.indexOf("Simulated escrow payment", simulatedLabel + 1), -1, "the testing option is rendered once");
  assert.match(marketplace, /simulatedPaymentsEnabled\(\{/);
});

test("the popup is opened with the live key, the order and the exact kobo amount", () => {
  const pay = marketplace.slice(marketplace.indexOf("window.payWithEscrow = async"));
  assert.match(pay, /escrow\("createOrder", \{ productId, paymentProvider: provider \}\)/);
  assert.match(pay, /amountKobo: order\.amountKobo/, "the server's total is what is charged");
  assert.match(pay, /orderId: order\.orderId/);
  assert.match(pay, /loadPaystackInline\(\)/);
  assert.match(pay, /\.setup\(config\)\.openIframe\(\)/);
  assert.match(marketplace, /import \{[^}]*PAYSTACK_INLINE_SRC[^}]*\} from "\/services\/payments\.mjs"/s);
  assert.match(payments, /PAYSTACK_PUBLIC_KEY = "pk_live_506911fdf192d219ddd8ef73eb30a3133c45dfe8"/);
  assert.match(payments, /PAYSTACK_INLINE_SRC = "https:\/\/js\.paystack\.co\/v1\/inline\.js"/);
});

test("closing the popup never funds the order", () => {
  const pay = marketplace.slice(marketplace.indexOf("window.payWithEscrow = async"));
  const closeStart = pay.indexOf("onClose:");
  const closeBlock = block(pay, closeStart, pay.indexOf("});", closeStart));
  assert.match(closeBlock, /Nothing was charged/);
  assert.doesNotMatch(closeBlock, /navigate\(/, "a closed modal must not move the buyer to a paid order");
  assert.doesNotMatch(closeBlock, /escrow\("(confirmPayment|markPaid|createOrder)/);
});

test("paid comes from the server, after Paystack verifies the charge", () => {
  const pay = marketplace.slice(marketplace.indexOf("window.payWithEscrow = async"));
  assert.match(pay, /confirmPaystackPayment\(order\.orderId/);
  const confirm = marketplace.slice(
    marketplace.indexOf("async function confirmPaystackPayment"),
    marketplace.indexOf("async function waitForEscrowFunding")
  );
  assert.match(confirm, /action: "verify"/);
  assert.match(confirm, /firebaseToken: token/);
  assert.match(confirm, /PAYSTACK_VERIFY_URL/);
  assert.doesNotMatch(confirm, /status: "FUNDS_HELD_IN_ESCROW"/, "the browser never writes the paid status");
  // The gateway's only path to FUNDS_HELD_IN_ESCROW for a Paystack order is the
  // server-side mark-paid function.
  assert.match(escrowSql, /create or replace function public\.escrow_mark_paid\(/);
  assert.match(escrowSql, /'status', 'FUNDS_HELD_IN_ESCROW',\s*\n\s*'paymentProvider', 'paystack',/);
  assert.match(escrowSql, /where id = p_order_id and status = 'AWAITING_PAYMENT'/);
});

test("a new Paystack order starts unpaid and simulated orders are gated", () => {
  const create = escrowSql.slice(
    escrowSql.indexOf("if v_action = 'createOrder' then"),
    escrowSql.indexOf("if v_action = 'listOrders' then")
  );
  assert.match(create, /'status', case when v_provider = 'simulated' then 'FUNDS_HELD_IN_ESCROW' else 'AWAITING_PAYMENT' end/);
  assert.match(create, /'amountKobo', round\(v_total \* 100\)/);
  assert.match(create, /current_setting\('app\.allow_simulated_payments', true\)/);
  assert.match(create, /raise exception 'Simulated payments are disabled\.'/);
  assert.match(create, /'paymentReference', case/, "the client cannot choose its own reference");
  assert.doesNotMatch(create, /coalesce\(nullif\(v_payload->>'paymentReference'/, "a browser-supplied reference is ignored");
  // A funded Paystack order is the only one that tells the vendor money arrived.
  const notifyAtCreate = create.indexOf("'Escrow payment received'");
  assert.ok(notifyAtCreate > create.indexOf("if v_provider = 'simulated' then"), "vendor notice waits for the charge");
});

test("the webhook verifies the signature before it reads anything", () => {
  assert.match(webhookFn, /Deno\.env\.get\("PAYSTACK_SECRET_KEY"\)/);
  assert.match(webhookFn, /request\.headers\.get\("x-paystack-signature"\)/);
  assert.match(webhookFn, /await verifySignature\(rawBody, signature, PAYSTACK_SECRET_KEY\)/);
  assert.match(webhookFn, /return json\(\{ error: "Invalid signature\." \}, 401\)/);
  const verifyCall = webhookFn.indexOf("verifySignature(rawBody");
  const parseCall = webhookFn.indexOf("parsePayload(rawBody)", verifyCall);
  assert.ok(verifyCall > 0 && parseCall > verifyCall, "the body is parsed only after the signature check");
  // No secret key material anywhere in the function or its rules.
  for (const source of [webhookFn, webhookRules, payments, marketplace, index]) {
    assert.doesNotMatch(source, /sk_live_[A-Za-z0-9]{10,}/);
    assert.doesNotMatch(source, /sk_test_[A-Za-z0-9]{10,}/);
  }
});

test("charge.success and the three subscription events are handled", () => {
  assert.match(webhookFn, /type === "charge\.success"/);
  assert.match(webhookFn, /escrow_mark_paid/);
  assert.match(webhookFn, /escrow_apply_subscription_event/);
  for (const event of ["subscription.create", "invoice.payment_failed", "subscription.disable"]) {
    assert.match(webhookRules, new RegExp(`"${event.replace(/\./g, "\\.")}":`), `${event} must map to a status`);
  }
  assert.match(webhookFn, /p_email: decision\.email/);
  assert.match(webhookFn, /chargeDecision\(event, \{ expectedKobo: expectedKobo\(order\), orderId \}\)/);
});

test("the webhook function is registered and its entry points are explicit", () => {
  assert.match(supabaseConfig, /\[functions\.paystack-webhook\]\s*\nverify_jwt = false/);
  assert.match(webhookFn, /action: "verify"/);
  assert.match(webhookFn, /verifyWithPaystack/);
  assert.match(webhookFn, /https:\/\/api\.paystack\.co\/transaction\/verify/);
  assert.match(webhookFn, /Authorization: `Bearer \$\{PAYSTACK_SECRET_KEY\}`/);
});

test("no charge is taken while the server cannot verify it", () => {
  const pay = marketplace.slice(marketplace.indexOf("window.payWithEscrow = async"));
  const guard = pay.indexOf("await paymentProviderReady()");
  const create = pay.indexOf('escrow("createOrder"');
  assert.ok(guard > 0 && create > guard, "the provider check runs before the order is created");
  assert.match(pay.slice(guard, guard + 400), /Nothing was charged/);
  const status = marketplace.slice(marketplace.indexOf("async function paymentProviderReady"), marketplace.indexOf("async function waitForEscrowFunding"));
  assert.match(status, /action: "status"/);
  assert.match(status, /data\?\.configured === true/);
  assert.match(webhookFn, /action \|\| ""\) === "status"/);
  assert.match(webhookFn, /configured: Boolean\(PAYSTACK_SECRET_KEY\)/);
});

test("the subscription CTA opens the Paystack shop link", () => {
  assert.match(owner, /https:\/\/paystack\.shop\/pay\/uk-kek6qc1/);
  const upgrade = owner.slice(owner.indexOf("window.startPlanUpgrade"));
  assert.match(upgrade.slice(0, 800), /window\.open\(PAYSTACK_SUBSCRIPTION_LINK/);
  assert.doesNotMatch(index, /js\.paystack\.co/, "the inline SDK is loaded on demand, never in the shell");
});

test("a vendor is never sent to pay before the plan can be granted", () => {
  const upgrade = owner.slice(owner.indexOf("window.startPlanUpgrade"), owner.indexOf("window.startPlanUpgrade") + 800);
  const gate = upgrade.indexOf("await window.paymentProviderReady?.()");
  const open = upgrade.indexOf("window.open(PAYSTACK_SUBSCRIPTION_LINK");
  assert.ok(gate > 0 && open > gate, "the readiness probe runs before the hosted page opens");
  assert.match(upgrade.slice(gate, gate + 300), /Nothing was charged/);
  assert.match(marketplace, /window\.paymentProviderReady = paymentProviderReady;/);
});

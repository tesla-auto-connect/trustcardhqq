// Payment domain: the Paystack public configuration, the kobo maths and the
// rules that decide which payment methods a visitor may see.
//
// The public key is publishable and safe in the browser bundle. The secret key
// never appears here: only the Supabase Edge Function reads it from its own
// environment, so a leaked bundle cannot charge, refund or verify anything.

export const PAYSTACK_PUBLIC_KEY = "pk_live_506911fdf192d219ddd8ef73eb30a3133c45dfe8";
export const PAYSTACK_INLINE_SRC = "https://js.paystack.co/v1/inline.js";
export const PAYSTACK_SUBSCRIPTION_URL = "https://paystack.shop/pay/uk-kek6qc1";
export const PAYSTACK_CURRENCY = "NGN";
export const ESCROW_FEE_RATE = 0.05;

// Order statuses the checkout treats as "money is held". `AWAITING_PAYMENT` is
// deliberately absent: an order is only funded after Paystack confirms it.
export const ESCROW_PAID_STATUSES = Object.freeze([
  "FUNDS_HELD_IN_ESCROW",
  "DISPATCHED_IN_TRANSIT",
  "COMPLETED_RELEASED",
  "DISPUTED",
  "REFUNDED"
]);

export function isPaidStatus(status) {
  return ESCROW_PAID_STATUSES.includes(String(status || "").trim().toUpperCase());
}

// Paystack charges in the minor unit. Naira in, kobo out, integers only.
export function toKobo(naira) {
  const amount = Number(naira);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 100);
}

export function fromKobo(kobo) {
  const amount = Number(kobo);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount) / 100;
}

// The checkout strip and the server must agree on the total. The server is the
// source of truth (createOrder returns it); this is the preview and the test
// oracle for the same arithmetic.
export function escrowTotals(priceNaira) {
  const price = Math.round(Number(priceNaira) || 0);
  const fee = Math.round(price * ESCROW_FEE_RATE);
  const total = price + fee;
  return { price, fee, total, amountKobo: toKobo(total) };
}

export function paystackMetadata({ orderId, productId, vendorId }) {
  return {
    order_id: String(orderId || ""),
    product_id: String(productId || ""),
    vendor_id: String(vendorId || "")
  };
}

// PaystackPop.setup() configuration. `ref` is the order id, so the webhook can
// match a charge to an order without trusting the browser.
export function buildInlineConfig({ orderId, email, amountNaira, amountKobo = null, productId, vendorId, onSuccess, onClose }) {
  const amount = amountKobo == null ? toKobo(amountNaira) : Math.round(Number(amountKobo));
  return {
    key: PAYSTACK_PUBLIC_KEY,
    email: String(email || "").trim(),
    amount,
    currency: PAYSTACK_CURRENCY,
    ref: String(orderId || ""),
    metadata: paystackMetadata({ orderId, productId, vendorId }),
    callback: onSuccess,
    onClose
  };
}

// A usable config is one Paystack will accept: an email, a positive integer
// amount and a reference.
export function validateInlineConfig(config) {
  const issues = [];
  if (!String(config?.key || "").startsWith("pk_")) issues.push("public_key_missing");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(config?.email || ""))) issues.push("email_missing");
  if (!Number.isInteger(config?.amount) || config.amount <= 0) issues.push("amount_invalid");
  if (!String(config?.ref || "")) issues.push("reference_missing");
  if (String(config?.currency || "") !== PAYSTACK_CURRENCY) issues.push("currency_unsupported");
  return { ok: issues.length === 0, issues };
}

const DEV_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

// The simulated escrow button exists for local development only. It needs both
// a local host and an explicit opt-in (?simulate=1 or a stored flag), so a
// production visitor never sees a "testing" payment option.
export function simulatedPaymentsEnabled({ hostname = "", search = "", storedFlag = "" } = {}) {
  if (!DEV_HOSTS.has(String(hostname || "").toLowerCase())) return false;
  const requested = new URLSearchParams(String(search || "").replace(/^\?/, "")).get("simulate");
  return requested === "1" || requested === "true" || String(storedFlag || "") === "on";
}

// One place that decides what the buyer is told while a payment is confirmed.
export function paymentStatusMessage(status) {
  const clean = String(status || "").toUpperCase();
  if (clean === "AWAITING_PAYMENT") return "Waiting for Paystack to confirm your payment…";
  if (isPaidStatus(clean)) return "Payment confirmed — funds are held in escrow.";
  return "";
}

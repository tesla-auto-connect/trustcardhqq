// Paystack webhook rules, kept free of Deno APIs so the same file runs inside
// the Edge Function and inside the node:test suite.
//
// Nothing here touches the network or the database: `index.ts` reads the
// request, calls these pure functions, and only then writes.

const encoder = new TextEncoder();

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Paystack signs the raw request body with HMAC-SHA512 and the secret key.
export async function hmacSha512Hex(secret, body) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(String(body)));
  return toHex(signature);
}

// Constant-time hex comparison: a signature check must not leak how many bytes
// matched through its timing.
export function signaturesMatch(expected, received) {
  const a = String(expected || "").toLowerCase();
  const b = String(received || "").toLowerCase();
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

export async function verifySignature(rawBody, signatureHeader, secret) {
  if (!secret) return false;
  if (!signatureHeader) return false;
  if (typeof rawBody !== "string" || rawBody.length === 0) return false;
  const expected = await hmacSha512Hex(secret, rawBody);
  return signaturesMatch(expected, signatureHeader);
}

export function koboFromNaira(naira) {
  const amount = Number(naira);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 100);
}

export function parsePayload(rawBody) {
  try {
    const parsed = JSON.parse(String(rawBody || ""));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (error) {
    return null;
  }
}

// Paystack's own event id, used to make every handler idempotent.
export function eventIdOf(event) {
  const id = String(event?.data?.id ?? event?.id ?? "");
  const type = String(event?.event || "event");
  const reference = String(event?.data?.reference ?? event?.data?.subscription_code ?? "");
  return `${type}:${id || reference}`;
}

export function orderIdFrom(event) {
  const data = event?.data || {};
  return String(data?.metadata?.order_id || data?.reference || "");
}

// `charge.success` may only fund an order when the money is real, in Naira and
// exactly the amount the order asked for. Anything else is refused and logged,
// never "fixed up".
export function chargeDecision(event, { expectedKobo = 0, orderId = "" } = {}) {
  const data = event?.data || {};
  const issues = [];
  if (String(event?.event || "") !== "charge.success") issues.push("event_unsupported");
  if (String(data.status || "") !== "success") issues.push("charge_not_successful");
  if (String(data.currency || "").toUpperCase() !== "NGN") issues.push("currency_unsupported");
  const amount = Number(data.amount);
  if (!Number.isInteger(amount) || amount <= 0) issues.push("amount_invalid");
  if (Number.isInteger(amount) && Number.isInteger(expectedKobo) && expectedKobo > 0 && amount !== expectedKobo) {
    issues.push("amount_mismatch");
  }
  const metadataOrder = String(data?.metadata?.order_id || "");
  if (metadataOrder && orderId && metadataOrder !== orderId) issues.push("order_mismatch");
  const reference = String(data.reference || "");
  if (!reference) issues.push("reference_missing");
  return {
    ok: issues.length === 0,
    issues,
    orderId: orderId || metadataOrder || reference,
    reference,
    amountKobo: Number.isInteger(amount) ? amount : 0,
    currency: String(data.currency || "").toUpperCase(),
    channel: String(data.channel || ""),
    customerEmail: String(data?.customer?.email || "").toLowerCase()
  };
}

// Subscription lifecycle mapped onto the statuses the dashboard reads.
export const SUBSCRIPTION_EVENTS = Object.freeze({
  "subscription.create": "active",
  "invoice.payment_failed": "past_due",
  "subscription.disable": "cancelled",
  "subscription.not_renew": "cancelled"
});

export function subscriptionDecision(event) {
  const type = String(event?.event || "");
  const status = SUBSCRIPTION_EVENTS[type];
  if (!status) return null;
  const data = event?.data || {};
  const email = String(data?.customer?.email || "").toLowerCase();
  const reference = String(data?.subscription_code || data?.subscription?.subscription_code || data?.plan?.plan_code || "");
  const plan = String(data?.plan?.name || data?.plan?.plan_code || "");
  const amount = Number(data?.plan?.amount ?? data?.amount ?? 0);
  const periodEnd = Date.parse(String(data?.next_payment_date || "")) || 0;
  return {
    event: type,
    status,
    email,
    reference,
    plan,
    amount: Number.isFinite(amount) ? amount : 0,
    currency: String(data?.plan?.currency || data?.currency || "NGN").toUpperCase(),
    periodEndMs: Number.isFinite(periodEnd) ? periodEnd : 0,
    subscriptionCode: String(data?.subscription_code || data?.subscription?.subscription_code || ""),
    emailToken: String(data?.email_token || "")
  };
}

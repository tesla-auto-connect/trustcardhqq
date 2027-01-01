// Supabase Edge Function: Paystack webhook and payment confirmation.
//
// Deploy with:
//   supabase functions deploy paystack-webhook --project-ref smrympbavogsjzauzudq --no-verify-jwt
// Secrets:
//   PAYSTACK_SECRET_KEY  (required, never committed — set with `supabase secrets set`)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (injected by Supabase)
//
// Two entry points share one secret:
//   1. Paystack calls this URL with an `x-paystack-signature` header. The raw
//      body is verified with HMAC-SHA512 before anything is read.
//   2. The checkout page calls it with `{ action: "verify", orderId, reference,
//      firebaseToken }` after the Paystack popup closes. The Firebase token
//      proves who is asking and Paystack's verify API proves the money moved.
//
// Both paths end in `escrow_mark_paid`, which only moves an order out of
// AWAITING_PAYMENT once, so a webhook retry, a second tab or a replayed
// callback can never fund an order twice.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  chargeDecision,
  eventIdOf,
  parsePayload,
  subscriptionDecision,
  verifySignature
} from "./paystack.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY") || "";
const FIREBASE_API_KEY = Deno.env.get("FIREBASE_API_KEY") || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-firebase-token, x-paystack-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function log(message: string, detail: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ fn: "paystack-webhook", message, ...detail }));
}

async function verifyFirebaseToken(token: string): Promise<{ uid: string; email: string } | null> {
  if (!token) return null;
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token })
    }
  );
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  const account = payload?.users?.[0];
  if (!account?.localId) return null;
  return { uid: String(account.localId), email: String(account.email || "") };
}

async function loadOrder(orderId: string) {
  const { data, error } = await service
    .from("orders")
    .select("id,data,status")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(`order lookup failed: ${error.message}`);
  return data;
}

function expectedKobo(order: { data?: Record<string, unknown> } | null) {
  const total = Number(order?.data?.total ?? 0);
  return Number.isFinite(total) ? Math.round(total * 100) : 0;
}

async function markPaid(orderId: string, reference: string, amountKobo: number, source: string, eventId: string, payload: unknown) {
  const { data, error } = await service.rpc("escrow_mark_paid", {
    p_order_id: orderId,
    p_reference: reference,
    p_amount_kobo: amountKobo,
    p_source: source,
    p_event_id: eventId,
    p_payload: payload ?? {}
  });
  if (error) throw new Error(`escrow_mark_paid failed: ${error.message}`);
  return data;
}

async function applySubscription(decision: ReturnType<typeof subscriptionDecision>, eventId: string, payload: unknown) {
  if (!decision) return { ok: false, reason: "event_ignored" };
  if (!decision.email) return { ok: false, reason: "email_missing" };
  const { data, error } = await service.rpc("escrow_apply_subscription_event", {
    p_provider: "paystack",
    p_event: decision.event,
    p_email: decision.email,
    p_status: decision.status,
    p_reference: decision.reference,
    p_plan: decision.plan,
    p_amount_kobo: Math.round(Number(decision.amount) || 0),
    p_currency: decision.currency,
    p_period_end_ms: decision.periodEndMs,
    p_event_id: eventId,
    p_payload: payload ?? {}
  });
  if (error) throw new Error(`escrow_apply_subscription_event failed: ${error.message}`);
  return data;
}

// Paystack's own verify endpoint is the authority for the browser path: the
// callback arguments alone are attacker-controlled.
async function verifyWithPaystack(reference: string) {
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: {
      Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json"
    }
  });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  return payload?.status ? payload.data : null;
}

async function handleCharge(event: Record<string, unknown>, source: string) {
  const orderId = String((event?.data as Record<string, any>)?.metadata?.order_id || (event?.data as Record<string, any>)?.reference || "");
  if (!orderId) return { ok: false, reason: "order_missing" };
  const order = await loadOrder(orderId);
  if (!order) {
    log("charge for unknown order", { orderId });
    return { ok: false, reason: "order_not_found" };
  }
  if (order.status && order.status !== "AWAITING_PAYMENT" && order.status !== "FUNDS_HELD_IN_ESCROW") {
    log("charge ignored, order not awaiting payment", { orderId, status: order.status });
    return { ok: false, reason: "order_not_payable" };
  }
  const decision = chargeDecision(event, { expectedKobo: expectedKobo(order), orderId });
  if (!decision.ok) {
    log("charge refused", { orderId, issues: decision.issues });
    return { ok: false, reason: "charge_refused", issues: decision.issues };
  }
  const result = await markPaid(orderId, decision.reference, decision.amountKobo, source, eventIdOf(event), event);
  log("order funded", { orderId, reference: decision.reference, source });
  return { ok: true, orderId, result };
}

// transfer.success / transfer.failed / transfer.reversed come back from Paystack
// for the payouts this platform sends. `payout_mark_transfer` is idempotent, so a
// retried webhook cannot flip a paid transfer or pay twice.
async function handleTransfer(event: Record<string, unknown>) {
  const type = String(event?.event || "");
  const data = (event?.data || {}) as Record<string, any>;
  const reference = String(data?.reference || "");
  if (!reference) return { ok: false, reason: "reference_missing" };
  const statuses: Record<string, string> = {
    "transfer.success": "success",
    "transfer.failed": "failed",
    "transfer.reversed": "reversed"
  };
  const status = statuses[type];
  if (!status) return { ok: true, ignored: type };
  const { data: result, error } = await service.rpc("payout_mark_transfer", {
    p_reference: reference,
    p_status: status,
    p_transfer_code: String(data?.transfer_code || "") || null,
    p_reason: status === "success" ? null : String(data?.reason || data?.failures?.[0]?.reason || ""),
    p_payload: { webhook: type }
  });
  if (error) throw new Error(`payout_mark_transfer failed: ${error.message}`);
  log("transfer event", { reference, status });
  return { ok: true, reference, status, result };
}

async function handleEvent(event: Record<string, unknown>) {
  const type = String(event?.event || "");
  const data = (event?.data || {}) as Record<string, any>;

  if (type === "charge.success") {
    // A plan charge carries `plan` and no escrow order id: it belongs to the
    // subscription, not to an order.
    if (data?.plan && !data?.metadata?.order_id) {
      return applySubscription(subscriptionDecision({ event: "subscription.create", data }), eventIdOf(event), event);
    }
    return handleCharge(event, "webhook");
  }

  if (type.startsWith("subscription.") || type.startsWith("invoice.")) {
    const decision = subscriptionDecision(event);
    if (!decision) {
      log("subscription event ignored", { type });
      return { ok: true, ignored: type };
    }
    return applySubscription(decision, eventIdOf(event), event);
  }

  // Transfer events close the loop on a payout the engine already sent.
  if (type.startsWith("transfer.")) return handleTransfer(event);

  log("event ignored", { type });
  return { ok: true, ignored: type };
}

async function handleVerifyRequest(body: Record<string, any>) {
  const orderId = String(body.orderId || "");
  const reference = String(body.reference || orderId);
  if (!orderId) return json({ error: "orderId is required." }, 400);

  const actor = await verifyFirebaseToken(String(body.firebaseToken || ""));
  if (!actor) return json({ error: "Sign in to confirm this payment." }, 401);

  const order = await loadOrder(orderId);
  if (!order) return json({ error: "Order not found." }, 404);
  const orderData = (order.data || {}) as Record<string, any>;
  if (String(orderData.buyerUid || "") !== actor.uid) {
    return json({ error: "Order not found." }, 404);
  }
  if (order.status === "FUNDS_HELD_IN_ESCROW") {
    return json({ ok: true, status: "FUNDS_HELD_IN_ESCROW", alreadyPaid: true });
  }
  if (order.status !== "AWAITING_PAYMENT") {
    return json({ ok: false, status: order.status, reason: "order_not_payable" }, 409);
  }

  const transaction = await verifyWithPaystack(reference);
  if (!transaction) return json({ ok: false, status: "AWAITING_PAYMENT", reason: "transaction_not_found" }, 409);
  if (String(transaction.status || "") !== "success") {
    return json({ ok: false, status: "AWAITING_PAYMENT", reason: "transaction_pending" }, 409);
  }

  const decision = chargeDecision(
    {
      event: "charge.success",
      data: {
        id: transaction.id,
        status: transaction.status,
        currency: transaction.currency,
        amount: transaction.amount,
        reference: transaction.reference,
        channel: transaction.channel,
        metadata: transaction.metadata,
        customer: transaction.customer
      }
    },
    { expectedKobo: expectedKobo(order), orderId }
  );
  if (!decision.ok) {
    log("verify refused", { orderId, issues: decision.issues });
    return json({ ok: false, status: "AWAITING_PAYMENT", reason: "charge_refused", issues: decision.issues }, 409);
  }

  const result = await markPaid(orderId, decision.reference, decision.amountKobo, "checkout", `verify:${decision.reference}`, transaction);
  return json({ ok: true, status: "FUNDS_HELD_IN_ESCROW", result });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature");

  // The checkout asks this before it opens the popup: a charge must never be
  // taken while the webhook has no key to verify it with.
  if (!signature && String(parsePayload(rawBody)?.action || "") === "status") {
    return json({ provider: "paystack", configured: Boolean(PAYSTACK_SECRET_KEY) });
  }

  if (!PAYSTACK_SECRET_KEY) {
    log("PAYSTACK_SECRET_KEY is not configured");
    return json({ error: "Payment provider is not configured." }, 503);
  }

  if (signature) {
    const valid = await verifySignature(rawBody, signature, PAYSTACK_SECRET_KEY);
    if (!valid) {
      log("signature rejected", { length: rawBody.length });
      return json({ error: "Invalid signature." }, 401);
    }
    const event = parsePayload(rawBody);
    if (!event) return json({ error: "Invalid payload." }, 400);
    try {
      const result = await handleEvent(event);
      return json({ received: true, ...result });
    } catch (error) {
      // A 500 makes Paystack retry, which is what we want after a database
      // failure; the handler is idempotent, so a retry is always safe.
      log("webhook failed", { message: error instanceof Error ? error.message : String(error) });
      return json({ error: "Webhook could not be processed." }, 500);
    }
  }

  const body = parsePayload(rawBody) as Record<string, any> | null;
  if (!body) return json({ error: "Invalid payload." }, 400);
  if (String(body.action || "") === "verify") {
    try {
      return await handleVerifyRequest(body);
    } catch (error) {
      log("verify failed", { message: error instanceof Error ? error.message : String(error) });
      return json({ error: "Payment could not be confirmed yet." }, 500);
    }
  }

  return json({ error: "Unsupported request." }, 400);
});

// Supabase Edge Function: the hands-free payout engine.
//
// Deploy with:
//   supabase functions deploy paystack-payout --project-ref smrympbavogsjzauzudq --no-verify-jwt
// Secrets (never in the browser bundle):
//   PAYSTACK_SECRET_KEY  — resolves accounts, creates recipients, sends transfers
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — injected by Supabase
//
// Actions
//   status         no auth   → { configured, ready } so the UI can gate itself
//   banks          seller    → the Nigerian bank list with Paystack codes
//   resolveAccount seller    → GET /bank/resolve, then POST /transferrecipient
//   payout         seller    → queue the released order and send the transfer
//   withdraw       seller    → queue the available balance and send the transfer
//   payoutStatus   seller    → the transfer ledger for the wallet page
//   sweep          service   → drain the queue (called by pg_cron)
//
// Money never moves on the browser's word alone: the database decides which
// orders are released and which transfers are owed, and this function only
// sends what `payout_claim_next` hands it.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  isPayoutAction,
  matchBank,
  normaliseAccountNumber,
  payoutMessage,
  recipientRequest,
  resolveAccountRequest,
  transferReferenceFor,
  transferRequest,
  validatePayoutAccount
} from "./payout.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY") || "";
const FIREBASE_API_KEY = Deno.env.get("FIREBASE_API_KEY") || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-firebase-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function log(message: string, detail: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ fn: "paystack-payout", message, ...detail }));
}

async function verifyFirebaseToken(token: string): Promise<{ uid: string; email: string } | null> {
  if (!token) return null;
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) }
  );
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  const account = payload?.users?.[0];
  if (!account?.localId) return null;
  return { uid: String(account.localId), email: String(account.email || "") };
}

async function paystack(path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.paystack.co${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok && body?.status === true, status: response.status, body, data: body?.data, message: String(body?.message || "") };
}

let bankCache: { at: number; banks: Array<{ name: string; code: string }> } | null = null;

async function bankList() {
  if (bankCache && Date.now() - bankCache.at < 6 * 60 * 60 * 1000) return bankCache.banks;
  const result = await paystack("/bank?country=nigeria&currency=NGN&perPage=100");
  if (!result.ok) throw new Error(result.message || "Could not load the bank list.");
  const banks = (Array.isArray(result.data) ? result.data : [])
    .map((bank: Record<string, unknown>) => ({ name: String(bank?.name || ""), code: String(bank?.code || "") }))
    .filter(bank => bank.name && bank.code);
  bankCache = { at: Date.now(), banks };
  return banks;
}

// One queued row in, one Paystack transfer out. The row is already claimed
// (`processing`), so a crash here leaves a visible record instead of a double
// payment: the retry path is `payout_mark_transfer(..., 'failed')` then a requeue.
async function sendQueuedTransfer(claimed: Record<string, any>) {
  const reference = transferReferenceFor(claimed.reference, claimed.attempts);
  let request;
  try {
    request = transferRequest({
      amountKobo: claimed.amountKobo,
      recipientCode: claimed.recipientCode,
      reference,
      reason: claimed.orderId ? `SwiftFind escrow payout ${claimed.orderId}` : "SwiftFind balance payout"
    });
  } catch (error) {
    await service.rpc("payout_mark_transfer", {
      p_reference: claimed.reference,
      p_status: "failed",
      p_transfer_code: null,
      p_reason: String((error as Error)?.message || error),
      p_payload: { transferReference: reference }
    });
    return { ok: false, reference: claimed.reference, status: "failed", reason: String((error as Error)?.message || error) };
  }

  const response = await paystack(request.path, {
    method: request.method,
    body: JSON.stringify(request.body)
  });
  const accepted = response.ok;
  const paystackStatus = String(response.data?.status || "").toLowerCase();
  const settled = accepted && paystackStatus === "success";

  await service.rpc("payout_mark_transfer", {
    p_reference: claimed.reference,
    p_status: settled ? "success" : accepted ? "processing" : "failed",
    p_transfer_code: accepted ? String(response.data?.transfer_code || "") || null : null,
    p_reason: accepted ? null : String(response.message || `Paystack HTTP ${response.status}`),
    p_payload: {
      transferReference: reference,
      paystackStatus,
      paystackMessage: String(response.message || "")
    }
  });

  return {
    ok: accepted,
    reference: claimed.reference,
    status: settled ? "success" : accepted ? "processing" : "failed",
    reason: accepted ? "" : String(response.message || `Paystack HTTP ${response.status}`)
  };
}

async function drainQueue({ uid = null, limit = 10 }: { uid?: string | null; limit?: number } = {}) {
  const results: Array<Record<string, unknown>> = [];
  for (let index = 0; index < limit; index += 1) {
    const { data, error } = await service.rpc("payout_claim_next", { p_uid: uid });
    if (error) {
      log("claim_failed", { message: error.message });
      break;
    }
    if (!data?.ok) break;
    const outcome = await sendQueuedTransfer(data);
    results.push(outcome);
    if (!outcome.ok) break;
  }
  return results;
}

function bearer(req: Request) {
  const header = req.headers.get("authorization") || "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  let payload: Record<string, any> = {};
  try {
    payload = await req.json();
  } catch {
    payload = {};
  }
  const action = String(payload?.action || "status");
  if (!isPayoutAction(action)) return json({ ok: false, error: `unknown action ${action}` }, 400);

  const configured = Boolean(PAYSTACK_SECRET_KEY);
  if (action === "status") {
    return json({ ok: true, configured, ready: configured, provider: "paystack", action });
  }
  if (!configured) {
    return json({ ok: false, configured: false, error: "PAYSTACK_SECRET_KEY is not set" }, 503);
  }

  const token = String(payload?.firebaseToken || req.headers.get("x-firebase-token") || "");
  // The cron job cannot hold the service role key, so it proves itself with
  // the token in public.payout_sweep_token. A real service role call still works.
  let systemCall = Boolean(SERVICE_ROLE_KEY) && (bearer(req) === SERVICE_ROLE_KEY || req.headers.get("apikey") === SERVICE_ROLE_KEY);
  if (!systemCall) {
    const presented = String(req.headers.get("x-sweep-token") || payload?.sweepToken || "");
    if (presented) {
      const { data } = await service.from("payout_sweep_token").select("token").eq("id", 1).maybeSingle();
      systemCall = Boolean(data?.token) && presented === String(data.token);
    }
  }
  const user = await verifyFirebaseToken(token);

  if (action === "sweep") {
    if (!systemCall) return json({ ok: false, error: "sweep needs the platform token" }, 403);
    const results = await drainQueue({ limit: Number(payload?.limit) || 20 });
    return json({ ok: true, processed: results.length, results });
  }

  if (!user) return json({ ok: false, error: "Sign in to manage payouts." }, 401);

  if (action === "banks") {
    try {
      return json({ ok: true, banks: await bankList() });
    } catch (error) {
      return json({ ok: false, error: String((error as Error)?.message || error) }, 502);
    }
  }

  if (action === "resolveAccount") {
    const accountNumber = normaliseAccountNumber(payload?.accountNumber);
    const check = validatePayoutAccount({ bankCode: payload?.bankCode, bankName: payload?.bankName, accountNumber });
    if (!check.ok) return json({ ok: false, reason: check.issues[0], error: "Enter your bank and a 10-digit account number." }, 400);
    let bank;
    try {
      bank = matchBank(await bankList(), { bankCode: payload?.bankCode, bankName: payload?.bankName });
    } catch (error) {
      return json({ ok: false, reason: "banks_unavailable", error: String((error as Error)?.message || error) }, 502);
    }
    if (!bank) return json({ ok: false, reason: "bank_unknown", error: "Choose your bank from the list." }, 400);

    const resolveRequest = resolveAccountRequest({ bankCode: bank.code, accountNumber });
    const resolved = await paystack(resolveRequest.path, { method: resolveRequest.method });
    if (!resolved.ok) {
      log("resolve_failed", { status: resolved.status, message: resolved.message });
      return json({ ok: false, reason: "account_not_found", error: resolved.message || "Paystack could not verify that account." }, 422);
    }
    const accountName = String(resolved.data?.account_name || "").trim();
    if (!accountName) return json({ ok: false, reason: "account_not_found", error: "Paystack returned no account name." }, 422);

    const recipient = await paystack("/transferrecipient", {
      method: "POST",
      body: JSON.stringify(recipientRequest({ accountName, accountNumber, bankCode: bank.code }))
    });
    let recipientCode = String(recipient.data?.recipient_code || "");
    if (!recipientCode) {
      // A duplicate recipient is not a failure: reuse the one already stored for
      // this seller when it points at the same account.
      const { data: existing } = await service.rpc("payout_account_for", { p_uid: user.uid });
      const stored = existing?.account || {};
      if (existing?.ok && String(stored.accountNumber || "") === accountNumber) {
        recipientCode = String(existing.recipientCode || "");
      }
    }
    if (!recipientCode) {
      log("recipient_failed", { message: recipient.message });
      return json({ ok: false, reason: "recipient_failed", error: recipient.message || "Paystack could not create the transfer recipient." }, 502);
    }

    const { data: saved, error: saveError } = await service.rpc("payout_save_recipient", {
      p_uid: user.uid,
      p_bank_code: bank.code,
      p_bank_name: bank.name,
      p_account_number: accountNumber,
      p_account_name: accountName,
      p_recipient_code: recipientCode
    });
    if (saveError) return json({ ok: false, error: saveError.message }, 500);

    log("account_verified", { uid: user.uid, bank: bank.code, recipient: recipientCode });
    return json({
      ok: true,
      accountName,
      bankName: bank.name,
      bankCode: bank.code,
      accountNumber,
      recipientCode,
      message: `Verified: ${accountName}. Payouts now go straight to this account.`,
      saved
    });
  }

  if (action === "payoutStatus") {
    const [{ data: summary }, { data: account }] = await Promise.all([
      service.rpc("payout_summary", { p_uid: user.uid }),
      service.rpc("payout_account_for", { p_uid: user.uid })
    ]);
    return json({ ok: true, configured, summary: summary || {}, account: account || {} });
  }

  if (action === "payout") {
    const orderId = String(payload?.orderId || "").trim();
    if (!orderId) return json({ ok: false, error: "Which order?" }, 400);
    const { data: order } = await service.from("orders").select("id,seller_uid,buyer_uid,status").eq("id", orderId).maybeSingle();
    if (!order) return json({ ok: false, error: "Order not found." }, 404);
    // The buyer's "Confirm delivery" tap is the trigger, so the buyer may start
    // the payout. The vendor may start it too; nobody else may.
    const parties = [String(order.seller_uid || ""), String(order.buyer_uid || "")];
    if (!parties.includes(user.uid)) return json({ ok: false, error: "Only the buyer or the vendor can release this payout." }, 403);

    const { data: queued, error } = await service.rpc("payout_queue_order", { p_order_id: orderId });
    if (error) return json({ ok: false, error: error.message }, 500);
    if (!queued?.ok) {
      return json({ ok: false, reason: queued?.reason || "not_payable", error: "This order cannot be paid out yet." }, 409);
    }
    const results = await drainQueue({ uid: user.uid, limit: 3 });
    const latest = results.find(result => result.reference === queued.reference) || results[0] || null;
    return json({
      ok: Boolean(latest?.ok) || queued.duplicate === true,
      status: latest?.status || queued.status || "queued",
      message: payoutMessage(latest || queued),
      reference: queued.reference
    });
  }

  if (action === "withdraw") {
    const { data: kyc } = await service.from("seller_kyc").select("data").eq("id", user.uid).maybeSingle();
    if (String((kyc?.data || {})?.kyc_status || "") !== "verified") {
      return json({ ok: false, error: "Verify your identity (NIN, name and selfie) before withdrawing to a bank account." }, 403);
    }
    const amount = payload?.amount == null ? null : Number(payload.amount);
    const { data: queued, error } = await service.rpc("payout_queue_balance", {
      p_uid: user.uid,
      p_amount: Number.isFinite(amount) ? amount : null
    });
    if (error) return json({ ok: false, error: error.message }, 500);
    if (!queued?.ok) return json({ ok: false, reason: queued?.reason || "not_payable", error: "There is nothing to withdraw yet." }, 409);
    const results = await drainQueue({ uid: user.uid, limit: 3 });
    const latest = results[0] || null;
    return json({
      ok: Boolean(latest?.ok),
      status: latest?.status || "queued",
      amount: queued.amount,
      message: payoutMessage(latest || queued)
    });
  }

  return json({ ok: false, error: `unknown action ${action}` }, 400);
});

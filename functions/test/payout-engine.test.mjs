import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PAYOUT_ACTIONS,
  isPayoutAction,
  isValidAccountNumber,
  matchBank,
  nextTransferStatus,
  normaliseAccountNumber,
  payoutMessage,
  recipientRequest,
  resolveAccountRequest,
  transferReferenceFor,
  transferRequest,
  validatePayoutAccount
} from "../../supabase/functions/paystack-payout/payout.mjs";
import {
  canPayOut,
  isPayoutSettled,
  payoutAmount,
  payoutBlockedReason,
  payoutKobo,
  payoutLabel,
  payoutTotals,
  platformFee
} from "../../services/escrow.mjs";
import { hmacSha512Hex, verifySignature } from "../../supabase/functions/paystack-webhook/paystack.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const PAYOUTS_SQL = read("supabase/payouts.sql");
const ESCROW_SQL = read("supabase/escrow.sql");
const PAYOUT_FN = read("supabase/functions/paystack-payout/index.ts");
const WEBHOOK_FN = read("supabase/functions/paystack-webhook/index.ts");

const BANKS = [
  { name: "Access Bank", code: "044" },
  { name: "Guaranty Trust Bank", code: "058" },
  { name: "Zenith Bank", code: "057" },
  { name: "Opay", code: "999992" }
];

test("a payout account is a real NUBAN: ten digits, never leading zero", () => {
  assert.equal(normaliseAccountNumber("0123 456 789"), "0123456789");
  assert.equal(isValidAccountNumber("0123456789"), false, "a NUBAN never starts with zero");
  assert.equal(isValidAccountNumber("1234567890"), true);
  assert.equal(isValidAccountNumber("123456789"), false);
  assert.equal(isValidAccountNumber("12345678901"), false);
  assert.deepEqual(validatePayoutAccount({ bankName: "GTBank", accountNumber: "1234567890" }).issues, []);
  assert.deepEqual(validatePayoutAccount({ accountNumber: "12345" }).issues, ["bank_missing", "account_number_invalid"]);
});

test("the bank list resolves the name a vendor typed to a Paystack code", () => {
  assert.deepEqual(matchBank(BANKS, { bankName: "GTBank" }), { code: "058", name: "Guaranty Trust Bank", matched: true });
  assert.deepEqual(matchBank(BANKS, { bankCode: "057" }), { code: "057", name: "Zenith Bank", matched: true });
  assert.equal(matchBank(BANKS, { bankName: "Bank of Nowhere" }), null);
  assert.equal(matchBank(BANKS, { bankCode: "123" }), null);
  assert.equal(matchBank(BANKS, {}), null);
});

test("the transfer carries the product price in kobo and nothing else", () => {
  const order = { price: 200000, fee: 10000, total: 210000, status: "COMPLETED_RELEASED" };
  assert.equal(payoutAmount(order), 200000);
  assert.equal(payoutKobo(order), 20000000);
  assert.equal(platformFee(order), 10000);
  const request = transferRequest({ amountKobo: payoutKobo(order), recipientCode: "RCP_1", reference: "swiftfind-order-1" });
  assert.equal(request.path, "/transfer");
  assert.equal(request.body.amount, 20000000);
  assert.equal(request.body.amount, 20000000);
  assert.equal(request.body.source, "balance");
  assert.equal(request.body.recipient, "RCP_1");
  assert.equal(request.body.currency, "NGN");
  assert.ok(!JSON.stringify(request.body).includes("21000000"), "the buyer's total never reaches the vendor");
  assert.throws(() => transferRequest({ amountKobo: 0, recipientCode: "RCP_1", reference: "r" }));
  assert.throws(() => transferRequest({ amountKobo: 100, recipientCode: "", reference: "r" }));
  assert.throws(() => transferRequest({ amountKobo: 100, recipientCode: "RCP_1", reference: "" }));
});

test("an account is resolved and a recipient created before any money moves", () => {
  const resolve = resolveAccountRequest({ bankCode: "058", accountNumber: "1234567890" });
  assert.equal(resolve.path, "/bank/resolve?bank_code=058&account_number=1234567890");
  const recipient = recipientRequest({ accountName: "Adaeze Obi", accountNumber: "1234567890", bankCode: "058" });
  assert.equal(recipient.path, "/transferrecipient");
  assert.deepEqual(recipient.body, {
    type: "nuban",
    name: "Adaeze Obi",
    account_number: "1234567890",
    bank_code: "058",
    currency: "NGN"
  });
});

test("a transfer only moves forward, and a retry gets its own reference", () => {
  assert.equal(nextTransferStatus("queued", "processing"), "processing");
  assert.equal(nextTransferStatus("processing", "success"), "success");
  assert.equal(nextTransferStatus("processing", "failed"), "failed");
  assert.equal(nextTransferStatus("failed", "queued"), "queued");
  assert.equal(nextTransferStatus("success", "failed"), null, "a paid transfer can never be walked back");
  assert.equal(nextTransferStatus("success", "success"), "success");
  assert.equal(nextTransferStatus("queued", "success"), null, "a queued row cannot skip the send");
  assert.equal(transferReferenceFor("swiftfind-order-1", 1), "swiftfind-order-1");
  assert.equal(transferReferenceFor("swiftfind-order-1", 3), "swiftfind-order-1-r3");
  assert.equal(payoutMessage({ status: "processing" }), "Paystack accepted the transfer — your bank will credit you shortly.");
  assert.match(payoutMessage({ status: "failed", reason: "Insufficient balance" }), /Insufficient balance/);
  assert.ok(PAYOUT_ACTIONS.includes("sweep"));
  assert.equal(isPayoutAction("delete-everything"), false);
});

test("an order is only payable once it is released and never while disputed", () => {
  assert.equal(payoutBlockedReason({ status: "FUNDS_HELD_IN_ESCROW" }), "order_not_released");
  assert.equal(payoutBlockedReason({ status: "DISPATCHED_IN_TRANSIT" }), "order_not_released");
  assert.equal(payoutBlockedReason({ status: "COMPLETED_RELEASED", dispute: { reason: "damaged" } }), "dispute_open");
  assert.equal(payoutBlockedReason({ status: "COMPLETED_RELEASED", payoutStatus: "paid" }), "already_paid");
  assert.equal(canPayOut({ status: "COMPLETED_RELEASED" }), true);
  assert.equal(isPayoutSettled("success"), true);
  assert.equal(isPayoutSettled("processing"), false);
  assert.equal(payoutLabel("success"), "Paid to your bank");
  assert.equal(payoutLabel("weird"), "Not paid yet");
});

test("the ledger separates money that is out from money that is on its way", () => {
  const totals = payoutTotals([
    { status: "success", amount: 200000 },
    { status: "processing", amount: 50000 },
    { status: "queued", amount: 25000 },
    { status: "failed", amount: 10000 }
  ]);
  assert.equal(totals.paid, 200000);
  assert.equal(totals.inFlight, 75000);
  assert.equal(totals.failed, 10000);
  assert.equal(totals.count, 4);
});

test("the database refuses to pay an unreleased or disputed order", () => {
  const queue = PAYOUTS_SQL.slice(PAYOUTS_SQL.indexOf("create or replace function public.payout_queue_order"));
  const body = queue.slice(0, queue.indexOf("create or replace function public.payout_queue_balance"));
  assert.match(body, /if v_order\.status <> 'COMPLETED_RELEASED' then/);
  assert.match(body, /jsonb_typeof\(v_order\.data -> 'dispute'\) = 'object'/);
  assert.match(body, /pg_advisory_xact_lock/);
  assert.match(body, /where order_id = p_order_id and status in \('queued', 'processing', 'success'\)/);
  assert.match(body, /'swiftfind-' \|\| p_order_id/);
});

test("the release sweep skips disputes and queues the payout it releases", () => {
  const start = PAYOUTS_SQL.indexOf("create or replace function public.escrow_auto_release");
  const body = PAYOUTS_SQL.slice(start, PAYOUTS_SQL.indexOf("-- --------------------------------------------------------------- permissions", start));
  assert.match(body, /jsonb_typeof\(o\.data -> 'dispute'\) is distinct from 'object'/);
  assert.match(body, /'releasedBy', 'inspection_window'/);
  assert.match(body, /v_queue := public\.payout_queue_order\(v_order\.id\)/);
  assert.match(body, /make_interval\(hours => p_hours\)/);
});

test("the money functions are service-role only", () => {
  ["payout_queue_order", "payout_queue_balance", "payout_claim_next", "payout_mark_transfer", "payout_save_recipient", "escrow_auto_release"]
    .forEach((fn) => {
      assert.match(PAYOUTS_SQL, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated`), `${fn} must be revoked`);
      assert.match(PAYOUTS_SQL, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to service_role`), `${fn} must be granted to service_role`);
    });
  assert.match(PAYOUTS_SQL, /alter table public\.payout_transfers enable row level security/);
  assert.doesNotMatch(PAYOUTS_SQL, /create policy[^;]*payout_transfers/i, "the ledger is not readable by the browser");
});

test("confirming delivery releases and queues the payout in one step", () => {
  const start = ESCROW_SQL.indexOf("if v_action = 'confirmRelease' then");
  const body = ESCROW_SQL.slice(start, start + 6000);
  assert.match(body, /perform public\.payout_queue_order\(v_order ->> 'id'\)/);
  assert.match(ESCROW_SQL, /v_payout := public\.payout_summary\(v_uid\)/);
  assert.match(ESCROW_SQL, /'available', coalesce\(\(v_payout ->> 'available'\)::numeric, 0\)/);
  assert.match(ESCROW_SQL, /v_queue := public\.payout_queue_balance\(v_uid, v_amount\)/);
  assert.match(ESCROW_SQL, /'payoutStatus', coalesce\(p_order->>'payoutStatus', ''\)/);
});

test("the payout function holds the secret and never leaks it", () => {
  assert.match(PAYOUT_FN, /Deno\.env\.get\("PAYSTACK_SECRET_KEY"\)/);
  assert.doesNotMatch(PAYOUT_FN, /sk_live_|sk_test_/, "no key may be committed");
  assert.doesNotMatch(PAYOUT_FN, /PAYSTACK_SECRET_KEY\s*=\s*"sk_/);
  assert.match(PAYOUT_FN, /if \(!systemCall\) return json\(\{ ok: false, error: "sweep needs the platform token" \}, 403\)/);
  assert.match(PAYOUT_FN, /service\.from\("payout_sweep_token"\)/, "the sweep token is read server-side");
  assert.match(PAYOUT_FN, /service\.rpc\("payout_claim_next"/);
  assert.match(PAYOUT_FN, /service\.rpc\("payout_mark_transfer"/);
  assert.match(PAYOUT_FN, /seller_kyc/, "withdrawals keep the identity gate");
  assert.match(PAYOUT_FN, /parties\.includes\(user\.uid\)/, "only the buyer or the vendor may start a payout");
});

test("the webhook verifies the signature before it trusts a transfer event", async () => {
  const secret = "sk_test_payout_secret";
  const body = JSON.stringify({ event: "transfer.success", data: { reference: "swiftfind-order-1", transfer_code: "TRF_1" } });
  const signature = await hmacSha512Hex(secret, body);
  assert.equal(await verifySignature(body, signature, secret), true);
  assert.equal(await verifySignature(body, signature, "sk_test_other"), false);
  assert.equal(await verifySignature(`${body} `, signature, secret), false);
  assert.equal(await verifySignature(body, "", secret), false);
  assert.match(WEBHOOK_FN, /if \(type\.startsWith\("transfer\."\)\) return handleTransfer\(event\)/);
  assert.match(WEBHOOK_FN, /"transfer\.success": "success"/);
  assert.match(WEBHOOK_FN, /"transfer\.failed": "failed"/);
  assert.match(WEBHOOK_FN, /"transfer\.reversed": "reversed"/);
});

test("the browser asks the engine and never marks a transfer paid itself", () => {
  const marketplace = read("marketplace.js");
  assert.match(marketplace, /const PAYSTACK_PAYOUT_URL = `\$\{SUPABASE_URL\.replace\(\/\\\/\$\/, ""\)\}\/functions\/v1\/paystack-payout`;/);
  assert.match(marketplace, /async function releaseAndPayVendor\(orderId\)/);
  assert.match(marketplace, /await escrow\("confirmRelease", \{ orderId \}\);\s*\n\s*const payout = await payoutCall\("payout", \{ orderId \}\);/);
  assert.match(marketplace, /const result = await payoutCall\("withdraw", \{ amount: available \}\)/);
  assert.match(marketplace, /payoutCall\("resolveAccount", \{ bankName, accountNumber \}\)/);
  assert.doesNotMatch(marketplace, /transfer_code/, "the browser never writes a transfer code");
});

test("released orders that were never queued are backfilled", () => {
  const start = PAYOUTS_SQL.indexOf("create or replace function public.payout_backfill");
  assert.ok(start > 0);
  const body = PAYOUTS_SQL.slice(start, PAYOUTS_SQL.indexOf("-- --------------------------------------------------------------- permissions", start));
  assert.match(body, /where o\.status = 'COMPLETED_RELEASED'/);
  assert.match(body, /jsonb_typeof\(o\.data -> 'dispute'\) is distinct from 'object'/);
  assert.match(body, /not exists \(\s*select 1 from public\.payout_transfers/);
  assert.match(body, /v_result := public\.payout_queue_order\(v_order\.id\)/);
  assert.match(PAYOUTS_SQL, /v_queue := public\.payout_backfill\(50\)/, "the release sweep backfills as it goes");
});

test("the cron jobs run the engine without an admin", () => {
  assert.match(PAYOUTS_SQL, /cron\.schedule\('swiftfind-auto-release', '\*\/15 \* \* \* \*', 'select public\.escrow_auto_release\(\);'\)/);
  assert.match(PAYOUTS_SQL, /cron\.schedule\('swiftfind-payout-sweep', '\*\/15 \* \* \* \*'/);
  assert.match(PAYOUTS_SQL, /'x-sweep-token', \(select token from public\.payout_sweep_token where id = 1\)/);
  assert.match(PAYOUTS_SQL, /alter table public\.payout_sweep_token enable row level security/);
  assert.doesNotMatch(PAYOUTS_SQL, /sb_secret_|eyJhbGciOi/, "no service-role secret in the schedule");
});

// Escrow domain: the order state machine, the wallet maths and the withdrawal
// gate. The gateway (marketplace.js `escrow()`) and the database own the money;
// this module owns the rules the UI must agree with, so a "funded" order cannot
// be rendered as "released" and a zero balance cannot request a payout.

import { validateWallet } from "./contracts.mjs";

// Ordered lifecycle. `funded` is the only state where the vendor may see the
// buyer's number, and `released`/`refunded` are terminal.
export const ESCROW_STATES = Object.freeze([
  "draft",
  "awaiting_payment",
  "funded",
  "dispatched",
  "delivered",
  "released",
  "disputed",
  "refunded",
  "cancelled"
]);

export const TERMINAL_ESCROW_STATES = Object.freeze(["released", "refunded", "cancelled"]);

const TRANSITIONS = Object.freeze({
  draft: ["awaiting_payment", "cancelled"],
  awaiting_payment: ["funded", "cancelled"],
  funded: ["dispatched", "disputed", "refunded"],
  dispatched: ["delivered", "disputed"],
  delivered: ["released", "disputed"],
  disputed: ["released", "refunded"],
  released: [],
  refunded: [],
  cancelled: []
});

export const ESCROW_LABELS = Object.freeze({
  draft: "Draft",
  awaiting_payment: "Awaiting payment",
  funded: "Funded — money held",
  dispatched: "Dispatched",
  delivered: "Delivered — inspect the item",
  released: "Released to the vendor",
  disputed: "Disputed — funds frozen",
  refunded: "Refunded to the buyer",
  cancelled: "Cancelled"
});

export function normaliseEscrowState(value) {
  const clean = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ESCROW_STATES.includes(clean) ? clean : "draft";
}

export function canTransition(from, to) {
  const state = normaliseEscrowState(from);
  const next = normaliseEscrowState(to);
  return (TRANSITIONS[state] || []).includes(next);
}

// Returns the next state or null when the move is not allowed. A caller that
// gets null must keep the current state rather than guessing.
export function nextEscrowState(from, to) {
  return canTransition(from, to) ? normaliseEscrowState(to) : null;
}

export function isTerminal(state) {
  return TERMINAL_ESCROW_STATES.includes(normaliseEscrowState(state));
}

// The vendor only sees the buyer's number once the money is actually held.
export function contactSharingAllowed(state) {
  const clean = normaliseEscrowState(state);
  return clean === "funded" || clean === "dispatched" || clean === "delivered";
}

export function escrowLabel(state) {
  return ESCROW_LABELS[normaliseEscrowState(state)] || ESCROW_LABELS.draft;
}

export function money(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "₦0";
  return `₦${Math.round(amount).toLocaleString("en-NG")}`;
}

// The wallet panel reads one summary object instead of four ad-hoc lookups.
export function walletSummary(raw) {
  const { value } = validateWallet(raw);
  const available = value.available;
  const pending = value.pending;
  return {
    available,
    pending,
    held: value.held,
    withdrawn: value.withdrawn,
    disputed: value.disputed,
    currency: value.currency,
    payoutAccount: value.payoutAccount,
    availableLabel: money(available),
    pendingLabel: money(pending),
    heldLabel: money(value.held),
    total: Math.round((available + pending + value.held) * 100) / 100
  };
}

// A payout needs a positive available balance, a saved account and a matching
// confirmation amount. Returns { ok, reason } so the button can explain itself.
export function canWithdraw(wallet, { amount = null } = {}) {
  const summary = walletSummary(wallet);
  if (!(summary.available > 0)) return { ok: false, reason: "no_available_balance", amount: 0 };
  const requested = amount == null ? summary.available : Number(amount);
  if (!Number.isFinite(requested) || requested <= 0) return { ok: false, reason: "amount_invalid", amount: 0 };
  if (requested > summary.available) return { ok: false, reason: "amount_exceeds_available", amount: requested };
  const account = summary.payoutAccount;
  if (!account || !account.bankName || !account.accountNumber || !account.accountName) {
    return { ok: false, reason: "payout_account_missing", amount: requested };
  }
  return { ok: true, reason: "", amount: Math.round(requested * 100) / 100 };
}

// ---------------------------------------------------------------------------
// Payouts
//
// The transfer ledger is the only record of money that left escrow. These rules
// are the ones the UI and the tests share: an order can only be paid once it is
// released, a dispute blocks the payout outright, and the vendor receives the
// product price while the platform keeps the escrow fee.
// ---------------------------------------------------------------------------

export const PAYOUT_STATUSES = Object.freeze(["queued", "processing", "success", "failed", "reversed"]);
export const PAYOUT_PENDING_STATUSES = Object.freeze(["queued", "processing"]);

export const PAYOUT_LABELS = Object.freeze({
  queued: "Queued for payout",
  processing: "Transfer sent to your bank",
  success: "Paid to your bank",
  failed: "Payout failed — retrying",
  reversed: "Payout reversed"
});

export function payoutLabel(status) {
  return PAYOUT_LABELS[String(status || "").toLowerCase()] || "Not paid yet";
}

export function isPayoutSettled(status) {
  return String(status || "").toLowerCase() === "success";
}

// Why an order cannot be paid, or null when it can. `released` is the buyer's
// confirmation (or the closed inspection window); a dispute always wins.
export function payoutBlockedReason(order = {}) {
  const status = String(order?.status || "").toUpperCase();
  if (order?.dispute && typeof order.dispute === "object") return "dispute_open";
  if (status !== "COMPLETED_RELEASED") return "order_not_released";
  // The database writes "paid" once the transfer lands; the ledger uses
  // "success". Both mean the vendor has the money.
  const payout = String(order?.payoutStatus || "").toLowerCase();
  if (payout === "paid" || payout === "success") return "already_paid";
  return null;
}

export function canPayOut(order = {}) {
  return payoutBlockedReason(order) === null;
}

// What the vendor is owed: the product price, never the fee. Rounding matches
// the kobo conversion the transfer uses.
export function payoutAmount(order = {}) {
  const price = Number(order?.price ?? order?.priceAmount ?? 0);
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Math.round(price * 100) / 100;
}

export function payoutKobo(order = {}) {
  return Math.round(payoutAmount(order) * 100);
}

// The platform's cut for one order: the 5% escrow fee that stays in the
// SwiftFind Paystack balance because it is never transferred.
export function platformFee(order = {}) {
  const fee = Number(order?.fee ?? order?.feeAmount ?? 0);
  return Number.isFinite(fee) && fee > 0 ? Math.round(fee * 100) / 100 : 0;
}

export function payoutTotals(transfers = []) {
  const rows = Array.isArray(transfers) ? transfers : [];
  const sum = (statuses) => rows
    .filter(row => statuses.includes(String(row?.status || "").toLowerCase()))
    .reduce((total, row) => total + (Number(row?.amount) || 0), 0);
  return {
    paid: Math.round(sum(["success"]) * 100) / 100,
    inFlight: Math.round(sum(PAYOUT_PENDING_STATUSES) * 100) / 100,
    failed: Math.round(sum(["failed", "reversed"]) * 100) / 100,
    count: rows.length
  };
}

// A cart/order total with the platform's rounding, used by the checkout strip.
export function orderTotal(items = []) {
  const rows = Array.isArray(items) ? items : [];
  return rows.reduce((sum, item) => {
    const price = Number(item?.price);
    const quantity = Number(item?.quantity ?? 1);
    if (!Number.isFinite(price) || !Number.isFinite(quantity) || price < 0 || quantity <= 0) return sum;
    return sum + price * quantity;
  }, 0);
}

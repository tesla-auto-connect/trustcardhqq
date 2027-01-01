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

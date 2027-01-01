import test from "node:test";
import assert from "node:assert/strict";
import {
  ESCROW_STATES,
  TERMINAL_ESCROW_STATES,
  canTransition,
  canWithdraw,
  contactSharingAllowed,
  escrowLabel,
  isTerminal,
  money,
  nextEscrowState,
  normaliseEscrowState,
  orderTotal,
  walletSummary
} from "../../services/escrow.mjs";

const ACCOUNT = { bankName: "GTB", accountNumber: "0123456789", accountName: "Ada Obi" };

test("the lifecycle only moves forward through allowed edges", () => {
  assert.equal(nextEscrowState("awaiting_payment", "funded"), "funded");
  assert.equal(nextEscrowState("funded", "dispatched"), "dispatched");
  assert.equal(nextEscrowState("dispatched", "delivered"), "delivered");
  assert.equal(nextEscrowState("delivered", "released"), "released");
  assert.equal(nextEscrowState("disputed", "refunded"), "refunded");
});

test("an illegal move returns null instead of guessing", () => {
  assert.equal(nextEscrowState("funded", "released"), null, "money cannot skip delivery");
  assert.equal(nextEscrowState("released", "disputed"), null, "a released order is closed");
  assert.equal(nextEscrowState("cancelled", "funded"), null);
  assert.equal(canTransition("draft", "delivered"), false);
});

test("an unknown state reads as draft rather than as funded", () => {
  assert.equal(normaliseEscrowState("FUNDED"), "funded");
  assert.equal(normaliseEscrowState("awaiting payment"), "awaiting_payment");
  assert.equal(normaliseEscrowState("nonsense"), "draft");
  assert.equal(normaliseEscrowState(""), "draft");
});

test("the terminal states are exactly the closed ones", () => {
  assert.deepEqual([...TERMINAL_ESCROW_STATES].sort(), ["cancelled", "refunded", "released"]);
  for (const state of ESCROW_STATES) {
    assert.equal(isTerminal(state), TERMINAL_ESCROW_STATES.includes(state), state);
  }
});

test("the buyer's number is only shared once the money is held", () => {
  assert.equal(contactSharingAllowed("awaiting_payment"), false);
  assert.equal(contactSharingAllowed("funded"), true);
  assert.equal(contactSharingAllowed("dispatched"), true);
  assert.equal(contactSharingAllowed("released"), false);
});

test("every state has a label", () => {
  for (const state of ESCROW_STATES) {
    assert.ok(escrowLabel(state).length > 2, state);
  }
  assert.match(escrowLabel("funded"), /held/);
});

test("money formats without NaN and clamps negatives for display", () => {
  assert.equal(money(320000), "₦320,000");
  assert.equal(money("1500.4"), "₦1,500");
  assert.equal(money(undefined), "₦0");
  assert.equal(money("abc"), "₦0");
});

test("the wallet summary adds up what the panel shows", () => {
  const summary = walletSummary({ available: 1500, pending: 500, held: 250, withdrawn: 100, disputed: 25, payoutAccount: ACCOUNT });
  assert.equal(summary.available, 1500);
  assert.equal(summary.availableLabel, "₦1,500");
  assert.equal(summary.pendingLabel, "₦500");
  assert.equal(summary.heldLabel, "₦250");
  assert.equal(summary.disputed, 25);
  assert.equal(summary.total, 2250);
  assert.equal(summary.payoutAccount.bankName, "GTB");
});

test("a payout needs a balance, a saved account and a sane amount", () => {
  assert.deepEqual(canWithdraw({ available: 0 }), { ok: false, reason: "no_available_balance", amount: 0 });
  assert.equal(canWithdraw({ available: 100 }).reason, "payout_account_missing");
  assert.equal(canWithdraw({ available: 100, payoutAccount: ACCOUNT }, { amount: 500 }).reason, "amount_exceeds_available");
  assert.equal(canWithdraw({ available: 100, payoutAccount: ACCOUNT }, { amount: -1 }).reason, "amount_invalid");
  assert.deepEqual(canWithdraw({ available: 100, payoutAccount: ACCOUNT }), { ok: true, reason: "", amount: 100 });
  assert.deepEqual(canWithdraw({ available: 100, payoutAccount: ACCOUNT }, { amount: 40 }), { ok: true, reason: "", amount: 40 });
});

test("an order total skips broken rows", () => {
  assert.equal(orderTotal([{ price: 100, quantity: 2 }, { price: "50" }, { price: "abc" }, null]), 250);
  assert.equal(orderTotal([]), 0);
  assert.equal(orderTotal(null), 0);
});

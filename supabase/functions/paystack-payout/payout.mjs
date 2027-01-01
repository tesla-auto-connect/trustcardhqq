// Payout rules, kept free of Deno APIs so the Edge Function and the node:test
// suite run the same file.
//
// Nothing here touches the network or the database. `index.ts` reads the
// request, asks these functions what it may do, and only then writes.

// Forward-only. A transfer that succeeded can never be moved back, and a failed
// one may only return to the queue for a retry.
export const TRANSFER_FLOW = Object.freeze({
  queued: ["processing", "failed"],
  processing: ["success", "failed", "reversed"],
  failed: ["queued"],
  success: [],
  reversed: []
});

export function nextTransferStatus(current, incoming) {
  const from = String(current || "").toLowerCase();
  const to = String(incoming || "").toLowerCase();
  if (from === to) return from;
  return (TRANSFER_FLOW[from] || []).includes(to) ? to : null;
}

export function normaliseAccountNumber(value) {
  return String(value || "").replace(/\D/g, "");
}

// A Nigerian NUBAN is exactly ten digits and must not start with zero.
export function isValidAccountNumber(value) {
  const digits = normaliseAccountNumber(value);
  return /^[1-9][0-9]{9}$/.test(digits);
}

// Nigerian banks are known by nicknames ("GTBank", "UBA", "First Bank") that are
// not substrings of their Paystack names, so the common ones are mapped first.
export const BANK_ALIASES = Object.freeze({
  gtbank: "058",
  gtb: "058",
  "guaranty trust": "058",
  "guaranty trust bank": "058",
  uba: "033",
  "united bank for africa": "033",
  "first bank": "011",
  firstbank: "011",
  access: "044",
  "access bank": "044",
  zenith: "057",
  "zenith bank": "057",
  opay: "999992",
  moniepoint: "50515",
  moniepointmfb: "50515",
  palmpay: "999991",
  kuda: "50211",
  "kuda bank": "50211",
  sterbank: "232",
  "stanbic ibtc": "221",
  stanbic: "221",
  union: "032",
  "union bank": "032",
  wema: "035",
  "wema bank": "035",
  fidelity: "070",
  "fidelity bank": "070",
  polaris: "076",
  "polaris bank": "076",
  fcmb: "214",
  ecobank: "050",
  "unity bank": "215",
  jaiz: "301",
  "keystone bank": "082",
  providus: "101",
  "providus bank": "101",
  "heritage bank": "030",
  "suntrust bank": "100"
});

// Paystack resolves a bank by its code. A vendor types the bank name, so the
// name is matched against the live bank list before anything is called.
export function matchBank(banks, { bankCode = "", bankName = "" } = {}) {
  const list = Array.isArray(banks) ? banks : [];
  const byCodeOf = (value) => {
    const found = list.find(bank => String(bank?.code || "") === String(value));
    return found ? { code: String(found.code), name: String(found.name || ""), matched: true } : null;
  };
  const code = String(bankCode || "").trim();
  if (code) return byCodeOf(code);

  const needle = String(bankName || "").trim().toLowerCase();
  if (!needle) return null;
  const exact = list.find(bank => String(bank?.name || "").trim().toLowerCase() === needle);
  if (exact) return { code: String(exact.code), name: String(exact.name || ""), matched: true };
  const loose = list.find(bank => String(bank?.name || "").toLowerCase().includes(needle));
  if (loose) return { code: String(loose.code), name: String(loose.name || ""), matched: true };

  const aliasCode = BANK_ALIASES[needle] || BANK_ALIASES[needle.replace(/\s+/g, " ")];
  if (!aliasCode) return null;
  const known = byCodeOf(aliasCode);
  return known || { code: aliasCode, name: String(bankName || "").trim(), matched: true };
}

export function validatePayoutAccount({ bankCode = "", accountNumber = "", bankName = "" } = {}) {
  const issues = [];
  if (!String(bankCode || "").trim() && !String(bankName || "").trim()) issues.push("bank_missing");
  if (!isValidAccountNumber(accountNumber)) issues.push("account_number_invalid");
  return { ok: issues.length === 0, issues, accountNumber: normaliseAccountNumber(accountNumber) };
}

// GET /bank/resolve — returns the path so the caller keeps one base URL.
export function resolveAccountRequest({ bankCode, accountNumber }) {
  const params = new URLSearchParams({
    bank_code: String(bankCode || ""),
    account_number: normaliseAccountNumber(accountNumber)
  });
  return { path: `/bank/resolve?${params.toString()}`, method: "GET" };
}

// POST /transferrecipient — one recipient per verified account, reused for
// every transfer so a vendor is never re-verified per order.
export function recipientRequest({ accountName, accountNumber, bankCode }) {
  return {
    path: "/transferrecipient",
    method: "POST",
    body: {
      type: "nuban",
      name: String(accountName || "").trim(),
      account_number: normaliseAccountNumber(accountNumber),
      bank_code: String(bankCode || "").trim(),
      currency: "NGN"
    }
  };
}

// POST /transfer. `amount` is kobo and must be the full product price: the 5%
// escrow fee never leaves the platform balance.
export function transferRequest({ amountKobo, recipientCode, reference, reason = "" }) {
  const amount = Math.round(Number(amountKobo));
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("transfer amount must be a positive integer in kobo");
  if (!String(recipientCode || "").trim()) throw new Error("a transfer needs a recipient code");
  if (!String(reference || "").trim()) throw new Error("a transfer needs a reference");
  return {
    path: "/transfer",
    method: "POST",
    body: {
      source: "balance",
      amount,
      recipient: String(recipientCode),
      reference: String(reference),
      currency: "NGN",
      reason: String(reason || "SwiftFind escrow payout").slice(0, 120)
    }
  };
}

// Paystack refuses a duplicate reference, so a retry needs its own. The row
// keeps the base reference and records the one that was actually sent.
export function transferReferenceFor(baseReference, attempts = 1) {
  const base = String(baseReference || "").trim();
  const count = Math.max(1, Number(attempts) || 1);
  return count > 1 ? `${base}-r${count}` : base;
}

// What the browser is told about a payout it just asked for.
export function payoutMessage(result = {}) {
  const status = String(result?.status || "").toLowerCase();
  if (status === "success") return "Your money has been sent to your bank.";
  if (status === "processing") return "Paystack accepted the transfer — your bank will credit you shortly.";
  if (status === "queued") return "Your payout is queued and leaves within minutes.";
  if (status === "failed") return result?.reason || "Paystack could not send this payout. Your money is still held in escrow.";
  return "Payout requested.";
}

export const PAYOUT_ACTIONS = Object.freeze([
  "status",
  "banks",
  "resolveAccount",
  "payout",
  "withdraw",
  "sweep",
  "payoutStatus"
]);

export function isPayoutAction(value) {
  return PAYOUT_ACTIONS.includes(String(value || ""));
}

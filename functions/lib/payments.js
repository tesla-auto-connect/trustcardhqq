class PaymentError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
  }
}

function readSecret(env = process.env, key = "PAYSTACK_SECRET_KEY") {
  const value = env?.[key];
  return typeof value === "string" ? value.trim() : "";
}

async function paystackRequest({ secret, path, method = "GET", body, fetchImpl } = {}) {
  if (!secret) throw new PaymentError("missing_secret", "PAYSTACK_SECRET_KEY is not configured.");
  const doFetch = fetchImpl || globalThis.fetch;
  const options = {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json"
    }
  };
  if (body !== undefined) options.body = JSON.stringify(body);
  let response;
  try {
    response = await doFetch(`https://api.paystack.co${path}`, options);
  } catch (error) {
    throw new PaymentError("network_error", `Could not reach Paystack: ${error.message}`);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.status === false) {
    throw new PaymentError("paystack_rejected", payload.message || `Paystack returned HTTP ${response.status}.`);
  }
  return payload.data;
}

async function resolveBankAccount({ provider = "paystack", bankCode, accountNumber, env = process.env, fetchImpl } = {}) {
  const bank = String(bankCode || "").trim();
  const account = String(accountNumber || "").replace(/\D/g, "");
  if (!/^\d{3,6}$/.test(bank) || !/^\d{10}$/.test(account)) {
    throw new PaymentError("invalid_account", "Enter a valid 10-digit account number and bank.");
  }
  if (String(provider).toLowerCase() === "flutterwave") {
    const secret = readSecret(env, "FLUTTERWAVE_SECRET_KEY");
    if (!secret) throw new PaymentError("missing_secret", "FLUTTERWAVE_SECRET_KEY is not configured.");
    const doFetch = fetchImpl || globalThis.fetch;
    let response;
    try {
      response = await doFetch("https://api.flutterwave.com/v3/accounts/resolve", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ account_number: account, account_bank: bank })
      });
    } catch (error) {
      throw new PaymentError("network_error", `Could not reach Flutterwave: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    const name = payload?.data?.account_name;
    if (!response.ok || payload.status !== "success" || !name) {
      throw new PaymentError("bank_rejected", payload.message || "Flutterwave could not resolve that account.");
    }
    return { accountNumber: account, bankCode: bank, accountName: String(name).trim() };
  }

  const secret = readSecret(env);
  const data = await paystackRequest({
    secret,
    path: `/bank/resolve?account_number=${encodeURIComponent(account)}&bank_code=${encodeURIComponent(bank)}`,
    fetchImpl
  });
  const name = data?.account_name;
  if (!name) throw new PaymentError("bank_rejected", "Paystack could not resolve that account name.");
  return { accountNumber: account, bankCode: bank, accountName: String(name).trim() };
}

async function createTransferRecipient({ secret, name, accountNumber, bankCode, fetchImpl } = {}) {
  const data = await paystackRequest({
    secret,
    path: "/transferrecipient",
    method: "POST",
    body: {
      type: "nuban",
      name,
      account_number: accountNumber,
      bank_code: bankCode,
      currency: "NGN"
    },
    fetchImpl
  });
  if (!data?.recipient_code) throw new PaymentError("recipient_failed", "Paystack did not return a transfer recipient.");
  return data;
}

async function initiateTransfer({ secret, amountKobo, recipientCode, reason, reference, fetchImpl } = {}) {
  const amount = Math.round(Number(amountKobo));
  if (!Number.isInteger(amount) || amount <= 0) throw new PaymentError("invalid_amount", "Transfer amount must be positive.");
  return paystackRequest({
    secret,
    path: "/transfer",
    method: "POST",
    body: {
      source: "balance",
      amount,
      recipient: recipientCode,
      reason: reason || "Swift Find escrow payout",
      reference
    },
    fetchImpl
  });
}

module.exports = {
  PaymentError,
  readSecret,
  paystackRequest,
  resolveBankAccount,
  createTransferRecipient,
  initiateTransfer
};

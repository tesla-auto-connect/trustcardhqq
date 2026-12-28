const { sanitizeNigerianPhone } = require("./phone");

const TERMII_BASE_URL = "https://api.termii.com";

class OtpError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OtpError";
    this.code = code;
  }
}

async function sendTermiiOtp({ phone, apiKey, senderId = "SwiftFind", fetchImpl } = {}) {
  const to = sanitizeNigerianPhone(phone);
  if (!to) throw new OtpError("invalid_phone", "Enter a valid Nigerian mobile number.");
  if (!apiKey) throw new OtpError("missing_key", "TERMII_API_KEY is not configured.");
  const doFetch = fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await doFetch(`${TERMII_BASE_URL}/api/sms/otp/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        message_type: "NUMERIC",
        to,
        from: senderId,
        channel: "generic",
        pin_attempts: 3,
        pin_time_to_live: 10,
        pin_length: 6
      })
    });
  } catch (error) {
    throw new OtpError("network_error", `Could not reach Termii: ${error.message}`);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.pinId) {
    throw new OtpError("send_failed", payload.message || "Termii could not send the OTP.");
  }
  return { pinId: String(payload.pinId), phone: to };
}

async function verifyTermiiOtp({ pinId, code, apiKey, fetchImpl } = {}) {
  if (!pinId) throw new OtpError("missing_pin_id", "Request an OTP first.");
  if (!/^\d{6}$/.test(String(code || ""))) throw new OtpError("invalid_code", "Enter the 6-digit code.");
  if (!apiKey) throw new OtpError("missing_key", "TERMII_API_KEY is not configured.");
  const doFetch = fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await doFetch(`${TERMII_BASE_URL}/api/sms/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey, pin_id: pinId, pin: String(code) })
    });
  } catch (error) {
    throw new OtpError("network_error", `Could not reach Termii: ${error.message}`);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.verified !== true) {
    throw new OtpError("verify_failed", payload.message || "That OTP is invalid or expired.");
  }
  return { verified: true };
}

module.exports = {
  OtpError,
  sendTermiiOtp,
  verifyTermiiOtp
};

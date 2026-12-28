// Nigerian mobile number normalization shared by the API and the client.
// Imported numbers (OpenStreetMap, Google Places) often carry "+234 803...",
// "2340...", or several numbers separated by ; / , - all of which break wa.me.

const NIGERIAN_MOBILE_PREFIXES = ["23470", "23480", "23481", "23490", "23491"];

function stripPhoneFormatting(value) {
  return String(value ?? "").replace(/[\s+\-()]/g, "");
}

function isValidNigerianMobile(value) {
  const candidate = String(value ?? "");
  return /^\d{13}$/.test(candidate)
    && NIGERIAN_MOBILE_PREFIXES.some(prefix => candidate.startsWith(prefix));
}

function normalizeSinglePhone(value) {
  let digits = stripPhoneFormatting(value);
  if (!/^\d+$/.test(digits)) return "";
  if (digits.startsWith("2340")) {
    // 23408012345678 -> 2348012345678 (extra zero after the country code)
    digits = `234${digits.slice(4)}`;
  } else if (digits.startsWith("0")) {
    digits = `234${digits.slice(1)}`;
  }
  return isValidNigerianMobile(digits) ? digits : "";
}

function sanitizeNigerianPhone(rawPhone) {
  const candidates = String(rawPhone ?? "").split(/[;/,]/);
  for (const candidate of candidates) {
    const sanitized = normalizeSinglePhone(candidate);
    if (sanitized) return sanitized;
  }
  return "";
}

function phoneCandidates(rawPhone) {
  return String(rawPhone ?? "")
    .split(/[;/,]/)
    .map(candidate => normalizeSinglePhone(candidate))
    .filter(Boolean);
}

module.exports = {
  NIGERIAN_MOBILE_PREFIXES,
  isValidNigerianMobile,
  sanitizeNigerianPhone,
  phoneCandidates,
  stripPhoneFormatting
};

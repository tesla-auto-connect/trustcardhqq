// Nigerian phone normalization shared by the importer, the Edge Function and
// the client. Imported numbers (OpenStreetMap, Google Places) often carry
// "+234 803...", "2340...", landline area codes, or several numbers separated
// by ; / , - all of which break wa.me and tel: links.

const NIGERIAN_MOBILE_PREFIXES = ["23470", "23480", "23481", "23490", "23491"];
const ANY_NUMBER_PATTERN = /^234[1-9]\d{7,9}$/;

function stripPhoneFormatting(value) {
  return String(value ?? "").replace(/[\s+\-().]/g, "");
}

// 234-803-123-4567, +234 803..., 2340803... (double zero) and 0803... all
// collapse to 2348031234567. Landlines keep their area code: 01-456-7890
// becomes 23414567890.
function normalizeSingleNumber(value) {
  let digits = stripPhoneFormatting(value);
  if (!/^\d+$/.test(digits)) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("2340") && digits.length >= 14) {
    digits = `234${digits.slice(4)}`;
  } else if (digits.startsWith("0")) {
    digits = `234${digits.slice(1)}`;
  }
  return isValidNigerianNumber(digits) ? digits : "";
}

function isValidNigerianNumber(value) {
  return ANY_NUMBER_PATTERN.test(String(value ?? ""));
}

function isValidNigerianMobile(value) {
  const candidate = String(value ?? "");
  return /^\d{13}$/.test(candidate)
    && NIGERIAN_MOBILE_PREFIXES.some(prefix => candidate.startsWith(prefix));
}

function numberSupportsWhatsApp(value) {
  return isValidNigerianMobile(value);
}

function sanitizeNigerianNumber(rawPhone) {
  const candidates = String(rawPhone ?? "").split(/[;/,]/);
  for (const candidate of candidates) {
    const sanitized = normalizeSingleNumber(candidate);
    if (sanitized) return sanitized;
  }
  return "";
}

function sanitizeNigerianPhone(rawPhone) {
  const candidates = String(rawPhone ?? "").split(/[;/,]/);
  for (const candidate of candidates) {
    const sanitized = normalizeSingleNumber(candidate);
    if (isValidNigerianMobile(sanitized)) return sanitized;
  }
  return "";
}

function phoneCandidates(rawPhone) {
  return String(rawPhone ?? "")
    .split(/[;/,]/)
    .map(candidate => normalizeSingleNumber(candidate))
    .filter(isValidNigerianMobile);
}

module.exports = {
  NIGERIAN_MOBILE_PREFIXES,
  isValidNigerianNumber,
  isValidNigerianMobile,
  numberSupportsWhatsApp,
  normalizeSingleNumber,
  sanitizeNigerianNumber,
  sanitizeNigerianPhone,
  phoneCandidates,
  stripPhoneFormatting
};

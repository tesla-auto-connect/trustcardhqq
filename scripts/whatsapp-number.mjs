// One source of truth for "can this number receive WhatsApp?".
//
// A shop only gets a green "Chat on WhatsApp" button when its number is a
// mobile for its own country. Landlines (Lagos 01-…, Onitsha 046-…, Accra
// 030-…), toll-free lines (0700/0800), short codes and unknown formats fall
// back to the royal blue "Call Business" action.
//
// The same table lives in public.number_supports_whatsapp() in
// supabase/schema.sql, and functions/test/whatsapp-audit.test.js keeps the two
// in step. Numbers are international: 2348031234567, 233201234567.

// cc: country calling code, lengths: allowed national-number lengths,
// mobile: leading digits of a mobile national number, blocked: toll-free or
// service prefixes that look like mobiles but cannot chat.
export const MOBILE_RULES = [
  { cc: "234", lengths: [10], mobile: ["70", "80", "81", "90", "91"], blocked: ["700", "800"] },
  { cc: "233", lengths: [9], mobile: ["20", "23", "24", "25", "26", "27", "28", "29", "50", "53", "54", "55", "56", "57", "59"] },
  { cc: "244", lengths: [9], mobile: ["9"] },
  { cc: "237", lengths: [9], mobile: ["5", "6"] },
  { cc: "243", lengths: [9], mobile: ["8", "9"] },
  { cc: "242", lengths: [9], mobile: ["0", "5", "6"] },
  { cc: "250", lengths: [9], mobile: ["7"] },
  { cc: "20", lengths: [10], mobile: ["10", "11", "12", "15"] },
  { cc: "213", lengths: [9], mobile: ["5", "6", "7"] },
  { cc: "224", lengths: [9], mobile: ["6"] },
  { cc: "225", lengths: [8, 10], mobile: ["0", "5", "7"] },
  { cc: "229", lengths: [8, 10], mobile: ["0", "9"] },
  { cc: "226", lengths: [8], mobile: ["5", "6", "7"] },
  { cc: "235", lengths: [8], mobile: ["6", "9"] },
  { cc: "267", lengths: [8], mobile: ["7"] },
  { cc: "257", lengths: [8], mobile: ["6", "7"] },
  { cc: "220", lengths: [7], mobile: ["2", "3", "5", "6", "7", "9"] },
  { cc: "251", lengths: [9], mobile: ["7", "9"] },
  { cc: "240", lengths: [9], mobile: ["2", "3", "5"] },
  { cc: "238", lengths: [7], mobile: ["5", "9"] },
  { cc: "291", lengths: [7], mobile: ["7"] },
  { cc: "269", lengths: [7], mobile: ["3", "4", "7"] },
  { cc: "253", lengths: [8], mobile: ["7"] },
  { cc: "241", lengths: [8], mobile: ["6", "7"] },
  { cc: "254", lengths: [9], mobile: ["1", "7"] },
  { cc: "27", lengths: [9], mobile: ["6", "7", "8"] },
  { cc: "255", lengths: [9], mobile: ["6", "7"] },
  { cc: "256", lengths: [9], mobile: ["3", "7"] },
  { cc: "260", lengths: [9], mobile: ["5", "7", "9"] },
  { cc: "263", lengths: [9], mobile: ["7"] },
  { cc: "258", lengths: [9], mobile: ["8"] },
  { cc: "221", lengths: [9], mobile: ["7"] },
  { cc: "223", lengths: [8], mobile: ["6", "7", "8", "9"] },
  { cc: "227", lengths: [8], mobile: ["8", "9"] },
  { cc: "228", lengths: [8], mobile: ["7", "9"] },
  { cc: "232", lengths: [8], mobile: ["2", "3", "4", "5", "6", "7", "8", "9"], blocked: ["22"] },
  { cc: "231", lengths: [8], mobile: ["5", "7", "8"] },
  { cc: "265", lengths: [9], mobile: ["3", "8", "9"] },
  { cc: "264", lengths: [9], mobile: ["6", "8"] },
  { cc: "266", lengths: [8], mobile: ["5", "6"] },
  { cc: "268", lengths: [8], mobile: ["6", "7"] },
  { cc: "261", lengths: [9], mobile: ["3"] },
  { cc: "230", lengths: [8], mobile: ["5"] },
  { cc: "222", lengths: [8], mobile: ["2", "4"] },
  { cc: "245", lengths: [9], mobile: ["6", "9"] },
  { cc: "239", lengths: [7], mobile: ["9"] },
  { cc: "249", lengths: [9], mobile: ["1", "9"] },
  { cc: "211", lengths: [9], mobile: ["9"] },
  { cc: "216", lengths: [8], mobile: ["2", "5", "9"] },
  { cc: "218", lengths: [9], mobile: ["9"] },
  { cc: "212", lengths: [9], mobile: ["6", "7"] }
];

export const WHATSAPP_BLOCKED_STATUSES = ["not_working", "inactive", "unverified", "reported_not_working"];

const NIGERIAN_LOCAL_MOBILE = /^0(70|80|81|90|91)\d{8}$/;

export function phoneDigits(raw) {
  return String(raw ?? "").replace(/\D/g, "");
}

// 00-prefixed, 2340-typo and local 0803… forms all collapse to international
// digits. Anything that is not a recognisable mobile stays untouched.
export function normalizePhoneNumber(raw) {
  let digits = phoneDigits(raw);
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^2340\d{10,11}$/.test(digits)) digits = `234${digits.slice(4)}`;
  else if (NIGERIAN_LOCAL_MOBILE.test(digits)) digits = `234${digits.slice(1)}`;
  return digits;
}

export function ruleForNumber(digits) {
  const value = String(digits || "");
  let best = null;
  for (const rule of MOBILE_RULES) {
    if (value.length > rule.cc.length && value.startsWith(rule.cc)) {
      if (!best || rule.cc.length > best.cc.length) best = rule;
    }
  }
  return best;
}

// Returns the international digits when the number is a WhatsApp-capable
// mobile, otherwise "".
export function whatsAppMobileNumber(raw) {
  const digits = normalizePhoneNumber(raw);
  if (!digits) return "";
  const rule = ruleForNumber(digits);
  if (!rule) return "";
  const national = digits.slice(rule.cc.length);
  if (!rule.lengths.includes(national.length)) return "";
  if (!rule.mobile.some(prefix => national.startsWith(prefix))) return "";
  if ((rule.blocked || []).some(prefix => national.startsWith(prefix))) return "";
  return digits;
}

// Landline and mobile both work for a phone call, so `tel:` accepts anything a
// dialler can use: at least 7 digits and no letters.
export function callablePhoneNumber(raw) {
  const digits = normalizePhoneNumber(raw);
  return digits.length >= 7 && digits.length <= 15 ? digits : "";
}

export function whatsAppStatusBlocksChat(status) {
  return WHATSAPP_BLOCKED_STATUSES.includes(String(status || "").toLowerCase());
}

// The single decision the cards, the detail sheet and the buyer-request router
// share: a number to chat with, or "" so the caller renders "Call Business".
// A mobile number alone is not enough. The importer only validates Nigerian
// mobiles, so a foreign listing chats once its owner saves the number (which
// sets hasWhatsApp: true); until then the safe action is a phone call.
export function whatsAppNumberForListing(business) {
  if (!business) return "";
  if (business.hasWhatsApp === false) return "";
  if (whatsAppStatusBlocksChat(business.whatsappStatus)) return "";
  for (const candidate of [business.whatsappNumber, business.whatsapp, business.phone]) {
    const number = whatsAppMobileNumber(candidate || "");
    if (!number) continue;
    if (business.hasWhatsApp === true) return number;
    if (number.startsWith("234")) return number;
  }
  return "";
}

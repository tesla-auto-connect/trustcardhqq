// African phone-number rules shared by the browser bundle and the importer.
//
// A number is accepted only when it is a plausible *mobile* number in E.164
// form for one of the 54 African dialling codes. Mobile prefixes are listed
// where they are stable; the rest fall back to the national-number length
// range, which still rejects short codes, landline-length typos and numbers
// from outside the continent.
//
// Every listing must carry both a phone and a WhatsApp number, and both must
// pass this check, so `wa.me` links never point at a landline.

const DIAL_CODES = [
  { dial: "20", iso: "EG", country: "Egypt", nsn: [9, 10], mobile: /^1[0125]\d{8}$/ },
  { dial: "27", iso: "ZA", country: "South Africa", nsn: [9, 9], mobile: /^[6-8]\d{8}$/ },
  { dial: "211", iso: "SS", country: "South Sudan", nsn: [9, 9], mobile: null },
  { dial: "212", iso: "MA", country: "Morocco", nsn: [9, 9], mobile: /^[5-7]\d{8}$/ },
  { dial: "213", iso: "DZ", country: "Algeria", nsn: [9, 9], mobile: /^[5-7]\d{8}$/ },
  { dial: "216", iso: "TN", country: "Tunisia", nsn: [8, 8], mobile: /^[2459]\d{7}$/ },
  { dial: "218", iso: "LY", country: "Libya", nsn: [9, 9], mobile: /^9[1-6]\d{7}$/ },
  { dial: "220", iso: "GM", country: "Gambia", nsn: [7, 7], mobile: /^[3-9]\d{6}$/ },
  { dial: "221", iso: "SN", country: "Senegal", nsn: [9, 9], mobile: /^7[05678]\d{7}$/ },
  { dial: "222", iso: "MR", country: "Mauritania", nsn: [8, 8], mobile: /^[234]\d{7}$/ },
  { dial: "223", iso: "ML", country: "Mali", nsn: [8, 8], mobile: /^[6-9]\d{7}$/ },
  { dial: "224", iso: "GN", country: "Guinea", nsn: [8, 9], mobile: null },
  { dial: "225", iso: "CI", country: "Cote d'Ivoire", nsn: [8, 10], mobile: /^0[157]\d{8}$|^[157]\d{7}$/ },
  { dial: "226", iso: "BF", country: "Burkina Faso", nsn: [8, 8], mobile: /^[5-7]\d{7}$/ },
  { dial: "227", iso: "NE", country: "Niger", nsn: [8, 8], mobile: /^[89]\d{7}$/ },
  { dial: "228", iso: "TG", country: "Togo", nsn: [8, 8], mobile: /^[79]\d{7}$/ },
  { dial: "229", iso: "BJ", country: "Benin", nsn: [8, 10], mobile: /^0?9\d{7}$|^01\d{8}$/ },
  { dial: "230", iso: "MU", country: "Mauritius", nsn: [8, 8], mobile: /^5\d{7}$/ },
  { dial: "231", iso: "LR", country: "Liberia", nsn: [8, 9], mobile: null },
  { dial: "232", iso: "SL", country: "Sierra Leone", nsn: [8, 8], mobile: /^[2378]\d{7}$/ },
  { dial: "233", iso: "GH", country: "Ghana", nsn: [9, 9], mobile: /^[235]\d{8}$/ },
  { dial: "234", iso: "NG", country: "Nigeria", nsn: [10, 10], mobile: /^[789][01]\d{8}$/ },
  { dial: "235", iso: "TD", country: "Chad", nsn: [8, 8], mobile: /^[69]\d{7}$/ },
  { dial: "236", iso: "CF", country: "Central African Republic", nsn: [8, 8], mobile: null },
  { dial: "237", iso: "CM", country: "Cameroon", nsn: [9, 9], mobile: /^[26]\d{8}$/ },
  { dial: "238", iso: "CV", country: "Cabo Verde", nsn: [7, 7], mobile: /^[59]\d{6}$/ },
  { dial: "239", iso: "ST", country: "Sao Tome and Principe", nsn: [7, 7], mobile: null },
  { dial: "240", iso: "GQ", country: "Equatorial Guinea", nsn: [9, 9], mobile: null },
  { dial: "241", iso: "GA", country: "Gabon", nsn: [8, 8], mobile: /^[67]\d{7}$/ },
  { dial: "242", iso: "CG", country: "Congo", nsn: [9, 9], mobile: /^[06]\d{8}$/ },
  { dial: "243", iso: "CD", country: "DR Congo", nsn: [9, 9], mobile: /^[89]\d{8}$/ },
  { dial: "244", iso: "AO", country: "Angola", nsn: [9, 9], mobile: /^9[1-9]\d{7}$/ },
  { dial: "245", iso: "GW", country: "Guinea-Bissau", nsn: [7, 9], mobile: null },
  { dial: "248", iso: "SC", country: "Seychelles", nsn: [7, 7], mobile: null },
  { dial: "249", iso: "SD", country: "Sudan", nsn: [9, 9], mobile: /^9\d{8}$/ },
  { dial: "250", iso: "RW", country: "Rwanda", nsn: [9, 9], mobile: /^[27]\d{8}$/ },
  { dial: "251", iso: "ET", country: "Ethiopia", nsn: [9, 9], mobile: /^[79]\d{8}$/ },
  { dial: "252", iso: "SO", country: "Somalia", nsn: [8, 9], mobile: /^[67]\d{7,8}$/ },
  { dial: "253", iso: "DJ", country: "Djibouti", nsn: [8, 8], mobile: /^7[67]\d{6}$/ },
  { dial: "254", iso: "KE", country: "Kenya", nsn: [9, 9], mobile: /^[17]\d{8}$/ },
  { dial: "255", iso: "TZ", country: "Tanzania", nsn: [9, 9], mobile: /^[67]\d{8}$/ },
  { dial: "256", iso: "UG", country: "Uganda", nsn: [9, 9], mobile: /^[37]\d{8}$/ },
  { dial: "257", iso: "BI", country: "Burundi", nsn: [8, 8], mobile: /^[67]\d{7}$/ },
  { dial: "258", iso: "MZ", country: "Mozambique", nsn: [9, 9], mobile: /^[28]\d{8}$/ },
  { dial: "260", iso: "ZM", country: "Zambia", nsn: [9, 9], mobile: /^[79]\d{8}$/ },
  { dial: "261", iso: "MG", country: "Madagascar", nsn: [9, 9], mobile: /^[23]\d{8}$/ },
  { dial: "263", iso: "ZW", country: "Zimbabwe", nsn: [9, 9], mobile: /^7\d{8}$/ },
  { dial: "264", iso: "NA", country: "Namibia", nsn: [9, 9], mobile: /^[68]\d{8}$/ },
  { dial: "265", iso: "MW", country: "Malawi", nsn: [9, 9], mobile: /^[89]\d{8}$/ },
  { dial: "266", iso: "LS", country: "Lesotho", nsn: [8, 8], mobile: /^[56]\d{7}$/ },
  { dial: "267", iso: "BW", country: "Botswana", nsn: [8, 8], mobile: /^[67]\d{7}$/ },
  { dial: "268", iso: "SZ", country: "Eswatini", nsn: [8, 8], mobile: /^[67]\d{7}$/ },
  { dial: "269", iso: "KM", country: "Comoros", nsn: [7, 7], mobile: null },
  { dial: "291", iso: "ER", country: "Eritrea", nsn: [7, 7], mobile: /^[17]\d{6}$/ }
];

export const AFRICA_DIAL_CODES = DIAL_CODES;

const BY_DIAL = new Map(DIAL_CODES.map((item) => [item.dial, item]));
const BY_ISO = new Map(DIAL_CODES.map((item) => [item.iso, item]));

const MAX_E164_DIGITS = 15;

export function dialEntryFor(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  return BY_ISO.get(raw.toUpperCase()) || BY_DIAL.get(raw) || null;
}

function dialFor(value) {
  return dialEntryFor(value)?.dial || "";
}

function splitOnDial(digits) {
  // Longest dial code wins so 211/212/... are not read as 21.
  for (const length of [3, 2]) {
    const candidate = digits.slice(0, length);
    const entry = BY_DIAL.get(candidate);
    if (entry) return { entry, nsn: digits.slice(length) };
  }
  return null;
}

function matchesEntry(entry, nsn) {
  const [min, max] = entry.nsn;
  if (nsn.length < min || nsn.length > max) return false;
  if (!/^\d+$/.test(nsn)) return false;
  if (entry.mobile && !entry.mobile.test(nsn)) return false;
  return true;
}

/**
 * Normalises one phone number to E.164 digits (no "+") for an African mobile.
 * `options.country` / `options.dial` supply the context needed to expand a
 * local number such as 0803 123 4567.
 * Returns "" when the value is not a valid African mobile number.
 */
export function normalizeAfricanPhone(raw, options = {}) {
  const contextDial = dialFor(options.country) || dialFor(options.dial) || "";
  const candidates = String(raw || "").split(/[;/,|]/);
  for (const candidate of candidates) {
    let text = candidate.trim();
    if (!text) continue;
    if (/^00/.test(text)) text = text.slice(2);
    let digits = text.replace(/[^\d]/g, "");
    if (!digits) continue;

    // Local trunk prefix: 08031234567 or 0244123456.
    if (digits.startsWith("0") && contextDial) {
      const local = contextDial + digits.replace(/^0+/, "");
      if (local.length <= MAX_E164_DIGITS) digits = local;
    } else if (digits.startsWith(contextDial) && contextDial && !text.startsWith("+")) {
      // Already in international form without the plus.
    }

    const split = splitOnDial(digits);
    if (!split) continue;
    if (digits.length > MAX_E164_DIGITS) continue;
    if (!matchesEntry(split.entry, split.nsn)) continue;
    return digits;
  }
  return "";
}

export function isAfricanMobile(value, options = {}) {
  return normalizeAfricanPhone(value, options) !== "";
}

export function phoneCountry(value, options = {}) {
  const digits = normalizeAfricanPhone(value, options);
  if (!digits) return null;
  const split = splitOnDial(digits);
  return split ? { country: split.entry.country, iso: split.entry.iso, dial: split.entry.dial } : null;
}

export function whatsappUrlFor(digits, message = "") {
  const number = String(digits || "").replace(/\D/g, "");
  if (!number) return "";
  const text = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${number}${text}`;
}

export function maskAfricanPhone(digits) {
  const value = String(digits || "");
  if (value.length < 6) return value;
  return `${value.slice(0, value.length - 4)}****`;
}

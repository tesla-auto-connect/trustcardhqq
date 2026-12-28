const { createHash } = require("node:crypto");

const MIN_SELLER_AGE = 17;
const FACE_MATCH_THRESHOLD = 80;
const UNDERAGE_MESSAGE = "Registration denied: Sellers on Swift Find must be at least 17 years old.";

const KYC_STATUS = Object.freeze({
  UNVERIFIED: "unverified",
  VERIFIED: "verified",
  REJECTED_UNDERAGE: "rejected_underage",
  REJECTED_MISMATCH: "rejected_mismatch"
});

const TRUST_STATUS = Object.freeze({
  PROBATION: "probation",
  VERIFIED: "verified",
  SUSPENDED: "suspended"
});

class KycProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "KycProviderError";
    this.code = code;
  }
}

function sanitizeNin(value) {
  return String(value ?? "").replace(/\D/g, "");
}

function isValidNin(value) {
  return /^\d{11}$/.test(sanitizeNin(value));
}

function fakeNinReason(value) {
  const nin = sanitizeNin(value);
  if (!/^\d{11}$/.test(nin)) return "Enter a valid 11-digit NIN.";
  if (nin.startsWith("0")) return "A Nigerian NIN cannot start with 0.";
  const digits = nin.split("").map(Number);
  if (new Set(nin).size < 5) return "That NIN uses too few unique digits.";
  if (digits.every(digit => digit === digits[0])) return "Repeated-digit NINs are not accepted.";
  const ascending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1] + 1) % 10);
  const descending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1] + 9) % 10);
  if (ascending || descending) return "Sequential NIN patterns are not accepted.";
  return "";
}

function assertPlausibleNin(value) {
  const reason = fakeNinReason(value);
  if (reason) throw new KycProviderError("fake_nin", reason);
  return sanitizeNin(value);
}

function hashNin(nin, salt) {
  const cleanNin = sanitizeNin(nin);
  if (cleanNin.length !== 11) throw new KycProviderError("invalid_nin", "Enter a valid 11-digit NIN.");
  if (!salt) throw new KycProviderError("missing_salt", "NIN_HASH_SALT is not configured.");
  return createHash("sha256").update(`${salt}:${cleanNin}`).digest("hex");
}

function parseDateOfBirth(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let year;
  let month;
  let day;
  let match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (!match) return null;
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

function calculateAge(dateOfBirth, now = new Date()) {
  const dob = parseDateOfBirth(dateOfBirth);
  if (!dob) return null;
  const today = now instanceof Date ? now : new Date(now);
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const monthDelta = today.getUTCMonth() - dob.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && today.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age;
}

function isAdult(dateOfBirth, now = new Date(), minimumAge = MIN_SELLER_AGE) {
  const age = calculateAge(dateOfBirth, now);
  return age !== null && age >= minimumAge;
}

function normalizeFaceScore(value) {
  const score = Number(value);
  if (!Number.isFinite(score) || score < 0) return 0;
  const percent = score > 0 && score <= 1 ? score * 100 : score;
  return Math.round(Math.min(percent, 100) * 100) / 100;
}

function faceMatchPasses(score, threshold = FACE_MATCH_THRESHOLD) {
  return normalizeFaceScore(score) >= threshold;
}

const NAME_HONORIFICS = new Set([
  "mr", "mrs", "miss", "ms", "dr", "prof", "chief", "engr", "alhaji", "hajiya", "sir", "madam"
]);

function nameTokens(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, " ")
    .split(/\s+/)
    .filter(token => token && !NAME_HONORIFICS.has(token));
}

function namesMatch(verifiedName, accountName) {
  const left = nameTokens(verifiedName);
  const right = nameTokens(accountName);
  if (!left.length || !right.length) return false;
  if (left.join(" ") === right.join(" ")) return true;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (shorter.length < 2) return false;
  return shorter.every(token => longer.includes(token));
}

function normalizeKycEntity(entity = {}) {
  const fullName = [entity.firstname ?? entity.firstName, entity.middlename ?? entity.middleName, entity.lastname ?? entity.surname ?? entity.lastName]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    fullName,
    dateOfBirth: entity.dob ?? entity.date_of_birth ?? entity.dateOfBirth ?? "",
    photo: entity.photo ?? entity.image ?? entity.photograph ?? "",
    gender: entity.gender ?? ""
  };
}

function extractFaceScore(payload = {}) {
  const entity = payload.entity || payload.data || payload;
  return normalizeFaceScore(
    entity.confidence
    ?? entity.confidenceScore
    ?? entity.score
    ?? entity.match
    ?? entity.similarity
    ?? 0
  );
}

async function verifyNinWithProvider({ nin, selfieImage, config = {}, fetchImpl } = {}) {
  const cleanNin = sanitizeNin(nin);
  if (!isValidNin(cleanNin)) throw new KycProviderError("invalid_nin", "Enter a valid 11-digit NIN.");
  if (!selfieImage) throw new KycProviderError("missing_selfie", "Upload a live selfie to match against your NIN record.");
  const provider = String(config.provider || "dojah").toLowerCase();
  if (provider !== "dojah") throw new KycProviderError("unsupported_provider", `KYC provider "${provider}" is not supported.`);
  if (!config.appId || !config.apiKey) {
    throw new KycProviderError("missing_credentials", "KYC_APP_ID and KYC_API_KEY are not configured.");
  }
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") throw new KycProviderError("provider_unavailable", "No HTTP client is available.");
  const baseUrl = String(config.baseUrl || "https://api.dojah.io").replace(/\/+$/, "");
  const headers = {
    "AppId": config.appId,
    "Authorization": config.apiKey,
    "Content-Type": "application/json"
  };

  let response;
  try {
    response = await doFetch(`${baseUrl}/api/v1/kyc/nin?nin=${encodeURIComponent(cleanNin)}`, { method: "GET", headers });
  } catch (error) {
    throw new KycProviderError("provider_unavailable", `Could not reach ${provider}: ${error.message}`);
  }
  if (!response || !response.ok) {
    throw new KycProviderError("provider_rejected", `The ${provider} NIN lookup failed.`);
  }
  const payload = await response.json();
  const identity = normalizeKycEntity(payload.entity || payload.data || payload);
  if (!identity.fullName || !identity.dateOfBirth) {
    throw new KycProviderError("invalid_identity", "NIMC could not return a name and date of birth for that NIN.");
  }
  if (!identity.photo) {
    throw new KycProviderError("missing_reference_photo", "NIMC has no photo on file for that NIN, so face match cannot run.");
  }

  let faceScore = 0;
  try {
    const faceResponse = await doFetch(`${baseUrl}/api/v1/kyc/face/compare`, {
      method: "POST",
      headers,
      body: JSON.stringify({ image1: selfieImage, image2: identity.photo })
    });
    if (faceResponse && faceResponse.ok) {
      faceScore = extractFaceScore(await faceResponse.json());
    }
  } catch (error) {
    throw new KycProviderError("provider_unavailable", `Face match failed: ${error.message}`);
  }

  return {
    ok: true,
    nin: cleanNin,
    fullName: identity.fullName,
    dateOfBirth: identity.dateOfBirth,
    photo: identity.photo,
    faceMatchScore: faceScore,
    faceMatchPassed: faceMatchPasses(faceScore)
  };
}

module.exports = {
  MIN_SELLER_AGE,
  FACE_MATCH_THRESHOLD,
  UNDERAGE_MESSAGE,
  KYC_STATUS,
  TRUST_STATUS,
  KycProviderError,
  sanitizeNin,
  isValidNin,
  fakeNinReason,
  assertPlausibleNin,
  hashNin,
  parseDateOfBirth,
  calculateAge,
  isAdult,
  normalizeFaceScore,
  faceMatchPasses,
  namesMatch,
  nameTokens,
  normalizeKycEntity,
  extractFaceScore,
  verifyNinWithProvider
};

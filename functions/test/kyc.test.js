const test = require("node:test");
const assert = require("node:assert/strict");
const {
  hashNin,
  fakeNinReason,
  assertPlausibleNin,
  calculateAge,
  isAdult,
  namesMatch,
  normalizeFaceScore,
  faceMatchPasses,
  parseDateOfBirth,
  verifyNinWithProvider,
  KycProviderError,
  UNDERAGE_MESSAGE
} = require("../lib/kyc");

test("NIN hashes are salted sha-256 and never reversible", () => {
  const hash = hashNin("12345678901", "pepper");
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, hashNin("12345678901", "pepper"));
  assert.notEqual(hash, hashNin("12345678901", "other-salt"));
  assert.ok(!hash.includes("12345678901"));
});

test("hashing requires an 11-digit NIN and a salt", () => {
  assert.throws(() => hashNin("12345", "salt"), KycProviderError);
  assert.throws(() => hashNin("12345678901", ""), KycProviderError);
});

test("fake NIN patterns are rejected before NIMC lookup", () => {
  assert.match(fakeNinReason("01234567890"), /cannot start with 0/);
  assert.match(fakeNinReason("11111111111"), /too few unique digits|Repeated/);
  assert.match(fakeNinReason("12345678901"), /Sequential/);
  assert.match(fakeNinReason("98765432109"), /Sequential/);
  assert.equal(fakeNinReason("58492017364"), "");
  assert.equal(assertPlausibleNin("58492017364"), "58492017364");
  assert.throws(() => assertPlausibleNin("12345678901"), KycProviderError);
});

test("age is calculated exactly as of today", () => {
  const now = new Date("2026-12-28T00:00:00Z");
  assert.equal(calculateAge("2009-12-28", now), 17);
  assert.equal(calculateAge("2009-12-29", now), 16);
  assert.equal(calculateAge("1990-05-14", now), 36);
  assert.equal(calculateAge("14/05/1990", now), 36);
  assert.equal(calculateAge("not-a-date", now), null);
});

test("the 17+ gate rejects underage sellers", () => {
  const now = new Date("2026-12-28T00:00:00Z");
  assert.equal(isAdult("2009-12-28", now), true);
  assert.equal(isAdult("2009-12-29", now), false);
  assert.match(UNDERAGE_MESSAGE, /at least 17 years old/);
});

test("date of birth parsing rejects impossible dates", () => {
  assert.equal(parseDateOfBirth("2001-02-30"), null);
  assert.equal(parseDateOfBirth("2001-02-28") instanceof Date, true);
});

test("face match uses an 80 percent threshold", () => {
  assert.equal(normalizeFaceScore(0.85), 85);
  assert.equal(normalizeFaceScore(85), 85);
  assert.equal(faceMatchPasses(80), true);
  assert.equal(faceMatchPasses(79.99), false);
  assert.equal(faceMatchPasses(0.8), true);
});

test("bank account names must match the NIN verified name", () => {
  assert.equal(namesMatch("Adaeze Obi Nwosu", "NWOSU ADAEZE OBI"), true);
  assert.equal(namesMatch("Adaeze Obi", "ADAEZE OBI"), true);
  assert.equal(namesMatch("Adaeze Obi Nwosu", "Chinedu Nwosu"), false);
  assert.equal(namesMatch("Adaeze", "Adaeze Obi"), false);
  assert.equal(namesMatch("Mr Adaeze Obi", "adaeze obi"), true);
});

test("provider NIN lookup returns identity and face score", async () => {
  const responses = [
    {
      ok: true,
      json: async () => ({
        entity: {
          firstname: "Ada",
          lastname: "Obi",
          dob: "1995-04-12",
          photo: "data:image/jpeg;base64,AAAA"
        }
      })
    },
    { ok: true, json: async () => ({ entity: { confidence: 92.5 } }) }
  ];
  const result = await verifyNinWithProvider({
    nin: "12345678901",
    selfieImage: "data:image/jpeg;base64,BBBB",
    config: { provider: "dojah", appId: "app", apiKey: "key" },
    fetchImpl: async () => responses.shift()
  });
  assert.equal(result.fullName, "Ada Obi");
  assert.equal(result.faceMatchScore, 92.5);
  assert.equal(result.faceMatchPassed, true);
});

test("provider mismatch below 80 percent fails the face gate", async () => {
  const responses = [
    { ok: true, json: async () => ({ entity: { firstname: "Ada", lastname: "Obi", dob: "1995-04-12", photo: "x" } }) },
    { ok: true, json: async () => ({ entity: { confidence: 61 } }) }
  ];
  const result = await verifyNinWithProvider({
    nin: "12345678901",
    selfieImage: "selfie",
    config: { provider: "dojah", appId: "app", apiKey: "key" },
    fetchImpl: async () => responses.shift()
  });
  assert.equal(result.faceMatchPassed, false);
});

test("provider failures surface a typed error", async () => {
  await assert.rejects(() => verifyNinWithProvider({
    nin: "12345678901",
    selfieImage: "selfie",
    config: { provider: "dojah", appId: "app", apiKey: "key" },
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}) })
  }), KycProviderError);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sanitizeNigerianPhone,
  isValidNigerianMobile,
  phoneCandidates
} = require("../lib/phone");

test("sanitizeNigerianPhone converts local numbers to 234 format", () => {
  assert.equal(sanitizeNigerianPhone("08012345678"), "2348012345678");
  assert.equal(sanitizeNigerianPhone("07012345678"), "2347012345678");
  assert.equal(sanitizeNigerianPhone("09012345678"), "2349012345678");
  assert.equal(sanitizeNigerianPhone("09112345678"), "2349112345678");
});

test("sanitizeNigerianPhone strips formatting characters", () => {
  assert.equal(sanitizeNigerianPhone("+234 803 123 4567"), "2348031234567");
  assert.equal(sanitizeNigerianPhone("(0803) 123-4567"), "2348031234567");
  assert.equal(sanitizeNigerianPhone("234-803-123-4567"), "2348031234567");
});

test("sanitizeNigerianPhone repairs the 2340 double-zero typo", () => {
  assert.equal(sanitizeNigerianPhone("23408012345678"), "2348012345678");
});

test("sanitizeNigerianPhone takes the first valid mobile from a list", () => {
  assert.equal(sanitizeNigerianPhone("014567890; 0812 345 6789"), "2348123456789");
  assert.equal(sanitizeNigerianPhone("014567890 / 0901 234 5678"), "2349012345678");
  assert.equal(sanitizeNigerianPhone("+234 802 111 2222, +234 803 999 8888"), "2348021112222");
});

test("sanitizeNigerianPhone rejects landlines, short numbers, and empty input", () => {
  assert.equal(sanitizeNigerianPhone("014567890"), "");
  assert.equal(sanitizeNigerianPhone("0801234"), "");
  assert.equal(sanitizeNigerianPhone("+1 415 555 2671"), "");
  assert.equal(sanitizeNigerianPhone(""), "");
  assert.equal(sanitizeNigerianPhone(null), "");
});

test("isValidNigerianMobile enforces 13 digits and mobile prefixes", () => {
  assert.equal(isValidNigerianMobile("2348012345678"), true);
  assert.equal(isValidNigerianMobile("2347012345678"), true);
  assert.equal(isValidNigerianMobile("2348112345678"), true);
  assert.equal(isValidNigerianMobile("2349012345678"), true);
  assert.equal(isValidNigerianMobile("2349112345678"), true);
  assert.equal(isValidNigerianMobile("2346012345678"), false);
  assert.equal(isValidNigerianMobile("234801234567"), false);
});

test("phoneCandidates returns every valid mobile in a list", () => {
  assert.deepEqual(phoneCandidates("08031234567; 0703 123 4567"), ["2348031234567", "2347031234567"]);
});

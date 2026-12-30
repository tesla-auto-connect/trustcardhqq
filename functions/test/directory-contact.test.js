const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const ownerSource = fs.readFileSync(path.join(repoRoot, "owner.js"), "utf8");

// Pull the pure helpers straight out of owner.js so the tests exercise the code
// the browser runs, not a copy of it.
function sourceOf(name) {
  const start = ownerSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} must exist in owner.js`);
  let depth = 0;
  let index = ownerSource.indexOf("{", start);
  for (; index < ownerSource.length; index += 1) {
    if (ownerSource[index] === "{") depth += 1;
    else if (ownerSource[index] === "}") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return ownerSource.slice(start, index + 1);
}

const names = [
  "normalizeLeadKey",
  "cityNameMatches",
  "sanitizeInternationalPhone",
  "numberSupportsWhatsApp",
  "listingPhone",
  "listingWhatsAppNumber",
  "listingHasWhatsApp",
  "listingTelUrl",
  "listingWhatsAppUrl",
  "stableHash",
  "leadTrackingRef"
];
const whatsappModule = require(path.join(repoRoot, "scripts", "whatsapp-number.mjs"));
const helpers = new Function(
  "whatsAppMobileNumber",
  "whatsAppStatusBlocksChat",
  "callablePhoneNumber",
  `${names.map(sourceOf).join("\n")}\nreturn { ${names.join(", ")} };`
)(whatsappModule.whatsAppMobileNumber, whatsappModule.whatsAppStatusBlocksChat, whatsappModule.callablePhoneNumber);

test("landlines survive normalisation so phone-only shops stay contactable", () => {
  assert.equal(helpers.sanitizeInternationalPhone("014567890"), "23414567890");
  assert.equal(helpers.sanitizeInternationalPhone("01 456 7890"), "23414567890");
  assert.equal(helpers.sanitizeInternationalPhone("0803 123 4567"), "2348031234567");
  assert.equal(helpers.sanitizeInternationalPhone("+234 803 123 4567"), "2348031234567");
  assert.equal(helpers.sanitizeInternationalPhone("+1 415 555 2671"), "14155552671");
  assert.equal(helpers.sanitizeInternationalPhone(""), "");
});

test("only WhatsApp-capable numbers get a WhatsApp action", () => {
  assert.equal(helpers.numberSupportsWhatsApp("2348031234567"), true);
  assert.equal(helpers.numberSupportsWhatsApp("2347012345678"), true);
  assert.equal(helpers.numberSupportsWhatsApp("23414567890"), false);
  assert.equal(helpers.numberSupportsWhatsApp("254712345678"), true);

  const landline = { name: "Onitsha Traders", phone: "23414567890", whatsapp: "", hasWhatsApp: false };
  assert.equal(helpers.listingWhatsAppNumber(landline), "");
  assert.equal(helpers.listingWhatsAppUrl(landline), "");
  assert.equal(helpers.listingTelUrl(landline), "tel:+23414567890");

  const mobile = { name: "Phone Hub", phone: "2348031234567" };
  assert.equal(helpers.listingWhatsAppNumber(mobile), "2348031234567");
  assert.match(helpers.listingWhatsAppUrl(mobile), /^https:\/\/wa\.me\/2348031234567\?text=/);
  assert.equal(helpers.listingTelUrl(mobile), "tel:+2348031234567");

  // An explicit importer flag always wins over a mobile-looking number.
  assert.equal(helpers.listingWhatsAppNumber({ whatsapp: "2348031234567", hasWhatsApp: false }), "");
  assert.equal(helpers.listingWhatsAppNumber({ whatsappNumber: "2349031234567" }), "2349031234567");
  assert.equal(helpers.listingWhatsAppNumber({}), "");
});

test("city matching ignores case, commas and 'North' suffixes", () => {
  assert.equal(helpers.cityNameMatches("Nnewi", "nnewi"), true);
  assert.equal(helpers.cityNameMatches("Nnewi, Anambra", "Nnewi"), true);
  assert.equal(helpers.cityNameMatches("Nnewi North", "Nnewi"), true);
  assert.equal(helpers.cityNameMatches("nnewi", "Nnewi, Anambra"), true);
  assert.equal(helpers.cityNameMatches("Abakaliki", "Aba"), false);
  assert.equal(helpers.cityNameMatches("Lagos", "Nnewi"), false);
  assert.equal(helpers.cityNameMatches("", "Nnewi"), false);
  assert.equal(helpers.cityNameMatches("Nnewi", ""), true);
});

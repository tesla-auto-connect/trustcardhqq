const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start > 0, `${startMarker} moved; update this test`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} moved; update this test`);
  return source.slice(start, end);
}

// The seeding helpers live in owner.js, which cannot be imported in Node, so the
// pure ones are lifted out and run against the real geo table.
async function seedToolkit() {
  const owner = read("owner.js");
  const { stateForCity } = await import(pathToFileURL(path.join(repoRoot, "scripts", "nigeria_geo.mjs")).href);
  const categories = new Function(`${sliceBetween(owner, "const CATEGORIES = [", "];") }];\nreturn CATEGORIES;`)();
  const pieces = [
    sliceBetween(owner, "function directorySlug(value) {", "function businessSlugFor("),
    sliceBetween(owner, "function sanitizeInternationalPhone(rawPhone) {", "function numberSupportsWhatsApp("),
    sliceBetween(owner, "function matchDirectoryCategory(slug) {", "// GitHub Pages serves 404.html for deep links"),
    sliceBetween(owner, "function parseCsvText(text) {", "function renderSeedCsvPreview("),
    sliceBetween(owner, "function seedInviteLink(draft) {", "function seedRowStatusClass(row) {")
  ].join("\n");
  const inviteOrigin = /const SEED_INVITE_ORIGIN = "([^"]+)";/.exec(owner)[1];
  const factory = new Function(
    "CATEGORIES", "CATEGORY_ROUTE_ALIASES", "CATEGORY_STRIP", "CATEGORY_GROUP_PREFIX", "stateForCity", "SEED_INVITE_ORIGIN",
    `${pieces}
    return { parseCsvText, seedCsvHeaderIndex, seedCsvDraft, seedPhoneIsUsable, seedBusinessRecord, seedInviteLink, seedInviteMessage, matchDirectoryCategory };`
  );
  return factory(categories, {}, [], "group-", stateForCity, inviteOrigin);
}

test("a quoted spreadsheet row survives commas, quotes and CRLF", async () => {
  const { parseCsvText } = await seedToolkit();
  const csv = '\uFEFFname,category,city,phone,description\r\n"Mama Ngozi Kitchen","Restaurants & Food",Onitsha,08031234567,"Rice, beans ""special""\r\nand stew"\r\n';
  const table = parseCsvText(csv);
  assert.equal(table.length, 2);
  assert.deepEqual(table[0], ["name", "category", "city", "phone", "description"]);
  assert.equal(table[1][0], "Mama Ngozi Kitchen");
  assert.equal(table[1][4], 'Rice, beans "special"\r\nand stew');
});

test("a CSV row becomes a free probation listing with a WhatsApp number", async () => {
  const { parseCsvText, seedCsvHeaderIndex, seedCsvDraft, seedBusinessRecord } = await seedToolkit();
  const table = parseCsvText('name,category,city,state,phone\n"Mama Ngozi Kitchen","Restaurants & Food",Onitsha,,08031234567\n');
  const header = seedCsvHeaderIndex(table[0]);
  const draft = seedCsvDraft(table[1], header, 2);
  assert.deepEqual(draft.problems, []);
  assert.equal(draft.phone, "2348031234567");
  assert.equal(draft.whatsapp, "2348031234567");
  assert.equal(draft.state, "Anambra", "the state is filled from the city table");

  const record = seedBusinessRecord(draft);
  assert.equal(record.id, "seed-2348031234567");
  assert.equal(record.slug, "mama-ngozi-kitchen");
  assert.equal(record.data.trust_status, "probation");
  assert.equal(record.data.published, true);
  assert.equal(record.data.ownerUid, "");
  assert.equal(record.data.isTopVerified, false);
  assert.equal(record.data.verified, false);
  assert.equal(record.data.source, "admin_csv");
  assert.equal(record.data.hasWhatsApp, true);
  assert.match(record.data.description, /Mama Ngozi Kitchen is listed in the Restaurants & Food category in Onitsha/);
  for (const key of ["price", "fee", "amount", "payment_reference", "escrow"]) {
    assert.equal(record.data[key], undefined, `seeding never adds a ${key}`);
  }
});

test("a row without a usable mobile number or a real category is refused", async () => {
  const { parseCsvText, seedCsvHeaderIndex, seedCsvDraft, seedPhoneIsUsable } = await seedToolkit();
  const table = parseCsvText([
    "name,category,city,phone",
    '"No Phone Shop","Restaurants & Food",Onitsha,',
    '"Landline Only","Restaurants & Food",Onitsha,014567890',
    '"Wrong Category","Shoe Shining",Onitsha,08031234567',
    '"Short Name","Restaurants & Food",Onitsha,08031234567'
  ].join("\n"));
  const header = seedCsvHeaderIndex(table[0]);
  const noPhone = seedCsvDraft(table[1], header, 2);
  assert.match(noPhone.problems.join(" "), /a phone or WhatsApp number is required/);
  const landline = seedCsvDraft(table[2], header, 3);
  assert.match(landline.problems.join(" "), /is not a usable mobile number/);
  const category = seedCsvDraft(table[3], header, 4);
  assert.match(category.problems.join(" "), /is not one of the directory categories/);
  const good = seedCsvDraft(table[4], header, 5);
  assert.deepEqual(good.problems, []);
  assert.equal(seedPhoneIsUsable("23480312345"), false, "a 12-digit number is not a Nigerian mobile");
  assert.equal(seedPhoneIsUsable("2348031234567"), true);
  assert.equal(seedPhoneIsUsable("233241234567"), true, "Ghanaian mobiles still import");
});

test("the invitation points at the free claim flow for the seeded slug", async () => {
  const { parseCsvText, seedCsvHeaderIndex, seedCsvDraft, seedInviteLink, seedInviteMessage } = await seedToolkit();
  const table = parseCsvText('name,category,city,phone\n"Twins Comm Tech","Solar & Inverter Sales",Nnewi,08031234567\n');
  const draft = seedCsvDraft(table[1], seedCsvHeaderIndex(table[0]), 2);
  const link = seedInviteLink(draft);
  assert.equal(link, "https://swiftfindhq.com.ng/business/twins-comm-tech?claim=1");
  assert.match(seedInviteMessage(draft), /free on SwiftFind HQ/);
  assert.match(seedInviteMessage(draft), /free Verified badge/);
  assert.ok(!/pay|fee|₦/i.test(seedInviteMessage(draft)), "the invitation never asks for money");
});

test("the admin panel offers the CSV upload, a template and the claim invitations", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /id="admin-seed-panel"/);
  assert.match(index, /<input id="admin-seed-file" type="file" accept="\.csv,text\/csv" class="sr-only" onchange="handleSeedCsvFile\(event\)" \/>/);
  assert.match(index, /id="admin-seed-preview"/);
  assert.match(index, /id="admin-seed-import" type="button" onclick="importSeedCsv\(\)" disabled/);
  assert.match(index, /id="admin-seed-results"/);
  assert.match(index, /onclick="downloadSeedCsvTemplate\(\)"/);
  assert.match(owner, /window\.handleSeedCsvFile = async \(event\) => \{\n  if \(!isAuthorizedAdmin\(currentUser\)\) return;/);
  assert.match(owner, /window\.importSeedCsv = async \(\) => \{\n  if \(!isAuthorizedAdmin\(currentUser\)\) return;/);
  assert.match(owner, /const batch = writeBatch\(\);/);
  assert.match(owner, /batch\.set\(doc\(db, "businesses", record\.id\), record\.data\);/);
  assert.match(owner, /window\.copyAllSeedInvites = async \(\) => \{/);
});

test("a phone already in the directory cannot create a twin listing", () => {
  const owner = read("owner.js");
  const checker = sliceBetween(owner, "async function markSeedCsvDuplicates() {", "window.handleSeedCsvFile");
  assert.match(checker, /where\("phone", "in", chunk\)/, "the whole table is checked in one chunked query per 40 numbers");
  assert.match(checker, /listed\.set\(String\(record\.phone \|\| ""\), record\.name \|\| docSnap\.id\)/);
  assert.match(checker, /else if \(seen\.has\(phone\)\) row\.duplicate = `line \$\{seen\.get\(phone\)\} in this file`;/);
  assert.match(owner, /const ready = seedCsvRows\.filter\(row => !row\.problems\.length && !row\.duplicate\);/);
});

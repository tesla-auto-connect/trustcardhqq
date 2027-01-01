const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..", "..");
const read = file => fs.readFileSync(path.join(repoRoot, file), "utf8");
const {
  whatsAppMobileNumber,
  whatsAppNumberForListing,
  whatsAppStatusBlocksChat,
  callablePhoneNumber
} = require(path.join(repoRoot, "scripts", "whatsapp-number.mjs"));

test("landlines, toll-free lines and short codes cannot chat", () => {
  assert.equal(whatsAppMobileNumber("23414567890"), "", "Lagos 01-… landline");
  assert.equal(whatsAppMobileNumber("23442312345"), "", "Onitsha 046-… landline");
  assert.equal(whatsAppMobileNumber("23442345678"), "", "042-… landline");
  assert.equal(whatsAppMobileNumber("07001234567"), "", "0700 toll-free");
  assert.equal(whatsAppMobileNumber("08001234567"), "", "0800 toll-free");
  assert.equal(whatsAppMobileNumber("0800 123 4567"), "", "0800 toll-free with spaces");
  assert.equal(whatsAppMobileNumber("12345"), "", "short code");
  assert.equal(whatsAppMobileNumber(""), "");
  assert.equal(whatsAppMobileNumber(null), "");
  assert.equal(whatsAppMobileNumber("233302123456"), "", "Accra 030-… landline");
  assert.equal(whatsAppMobileNumber("237212345678"), "", "Douala landline");

  // A call still reaches every one of them.
  assert.equal(callablePhoneNumber("23414567890"), "23414567890");
  assert.equal(callablePhoneNumber("014567890"), "014567890");
  assert.equal(callablePhoneNumber("12345"), "");
});

test("mobiles for their own country can chat", () => {
  for (const number of [
    "2348031234567",
    "2347012345678",
    "2348112345678",
    "2349012345678",
    "2349112345678",
    "08031234567",
    "+234 803 123 4567",
    "233201234567",
    "233555505229",
    "254712345678",
    "213551673395",
    "201012345678"
  ]) {
    assert.ok(whatsAppMobileNumber(number), `${number} should chat`);
  }
});

test("a listing chats only when the number is trusted for WhatsApp", () => {
  const nigerian = { id: "a", phone: "2348031234567" };
  assert.equal(whatsAppNumberForListing(nigerian), "2348031234567");

  const ghanaUnverified = { id: "b", phone: "233555505229" };
  assert.equal(whatsAppNumberForListing(ghanaUnverified), "", "unverified foreign mobile calls");

  const ghanaOwnerSaved = { id: "c", phone: "233555505229", hasWhatsApp: true };
  assert.equal(whatsAppNumberForListing(ghanaOwnerSaved), "233555505229");

  assert.equal(whatsAppNumberForListing({ id: "d", phone: "2348031234567", hasWhatsApp: false }), "");
  assert.equal(whatsAppNumberForListing({ id: "e", phone: "2348031234567", whatsappStatus: "not_working" }), "");
  assert.equal(whatsAppNumberForListing({ id: "f", phone: "2348031234567", whatsappStatus: "reported_not_working" }), "");
  assert.equal(whatsAppNumberForListing({ id: "g", phone: "23414567890", hasWhatsApp: true }), "", "a flag cannot make a landline chat");
  assert.equal(whatsAppNumberForListing({ id: "h" }), "");
  assert.equal(whatsAppStatusBlocksChat("NOT_WORKING"), true);
  assert.equal(whatsAppStatusBlocksChat("active"), false);
});

test("the shipped feed carries no landline, toll-free or unverified chat button", () => {
  const feed = JSON.parse(read("data/listings.json"));
  const listings = Array.isArray(feed) ? feed : feed.listings || [];
  assert.ok(listings.length > 1400, "the static feed is the full directory");
  let chat = 0;
  for (const listing of listings) {
    const number = whatsAppNumberForListing(listing);
    if (listing.hasWhatsApp) {
      chat += 1;
      assert.ok(number, `${listing.id} claims WhatsApp without a usable number`);
      assert.equal(listing.whatsapp, number, `${listing.id} stores the chat number it advertises`);
      assert.match(number, /^234/, `${listing.id} is only trusted because Nigeria validates mobiles`);
    } else {
      assert.equal(number, "", `${listing.id} keeps a chat number while flagged off`);
      assert.equal(listing.whatsapp, "", `${listing.id} must not advertise a chat number`);
    }
  }
  assert.ok(chat > 300, "the verified Nigerian mobiles keep their chat button");
});

test("the SQL rule table matches the JavaScript table", () => {
  const sql = read("supabase/schema.sql");
  const rows = [...sql.matchAll(/\('(\d{1,3})', '\{([\d,]+)\}', '\{([\d,]+)\}', '\{([\d,]*)\}'\)/g)];
  assert.ok(rows.length > 40, "every supported country is seeded");
  const parsed = rows.map(([, cc, lengths, mobile, blocked]) => ({
    cc,
    lengths: lengths.split(",").filter(Boolean).map(Number),
    mobile: mobile.split(",").filter(Boolean),
    blocked: blocked.split(",").filter(Boolean)
  }));
  const { MOBILE_RULES } = require(path.join(repoRoot, "scripts", "whatsapp-number.mjs"));
  assert.deepEqual(parsed, MOBILE_RULES.map(rule => ({ ...rule, blocked: rule.blocked || [] })));
});

test("the generated column and the report RPC back the browser rule", () => {
  const sql = read("supabase/schema.sql");
  assert.match(sql, /create or replace function public\.number_supports_whatsapp\(raw text\)/);
  assert.match(sql, /create or replace function public\.listing_has_whatsapp\(doc jsonb\)/);
  assert.match(sql, /has_whatsapp boolean generated always as \(\s*public\.listing_has_whatsapp\(data\)\s*\) stored/);
  assert.match(sql, /lower\(coalesce\(doc->>'whatsappStatus', ''\)\) in \('not_working', 'inactive', 'unverified', 'reported_not_working'\)/);
  assert.match(sql, /create or replace function public\.report_whatsapp_not_working\(p_business_id text, p_reporter text\)/);
  assert.match(sql, /security definer/);
  assert.match(sql, /grant execute on function public\.report_whatsapp_not_working\(text, text\) to anon, authenticated;/);
  assert.match(sql, /alter table public\.whatsapp_reports enable row level security;/);
});

test("the browser writes and reads the flag through one audited path", () => {
  const owner = read("owner.js");
  const dbLayer = read("supabase/db.js");
  assert.match(owner, /import \{ whatsAppMobileNumber, whatsAppStatusBlocksChat, callablePhoneNumber \} from "\/scripts\/whatsapp-number\.mjs\?v=1";/);
  assert.match(owner, /function numberSupportsWhatsApp\(number\) \{\s*return Boolean\(whatsAppMobileNumber\(number\)\);/);
  assert.match(owner, /if \(whatsAppStatusBlocksChat\(business\?\.whatsappStatus\)\) return "";/);
  assert.match(owner, /const WHATSAPP_REPORTER_KEY = "swiftfind_whatsapp_reporter";/);
  assert.match(owner, /window\.setShopWhatsAppWorking = async \(businessId, working\) => \{/);
  assert.match(owner, /window\.reportShopWhatsApp = async \(businessId\) => \{/);
  assert.match(owner, /whatsappStatus: working \? "active" : "not_working"/);
  assert.match(owner, /data-whatsapp-admin="\$\{canChat \? "off" : "on"\}"/);
  assert.match(owner, /data-whatsapp-report="true"/);
  assert.doesNotMatch(owner, /isAdmin\(/, "owner.js guards admin work with isAuthorizedAdmin(currentUser)");
  assert.match(owner, /if \(isAuthorizedAdmin\(currentUser\)\) \{\s*return `<button type="button" data-whatsapp-admin/);
  assert.match(dbLayer, /export async function reportWhatsAppNotWorking\(businessId, reporter = ""\)/);
  assert.match(dbLayer, /supabase\.rpc\("report_whatsapp_not_working"/);
});

test("every surface renders the shared contact action, never its own link", () => {
  const owner = read("owner.js");
  // Directory cards open an escrow chat and checkout; the WhatsApp link is the
  // detail-sheet action, so the card never prints the seller's number.
  assert.match(owner, /const contactAction = escrowCardActions\(b\);/);
  assert.match(owner, /const contactAction = listingContactActionHtml\(business, "card"\);/);
  assert.match(owner, /listingContactActionHtml\(business, "compact", \{ whatsappHref: href \}\)/);
  const actionStart = owner.indexOf("function listingContactActionHtml(");
  const action = owner.slice(actionStart, owner.indexOf("\n}\n", actionStart) + 3);
  assert.doesNotMatch(action, /wa\.me/, "the shared action links through listingWhatsAppUrl");
  assert.match(owner, /function listingTelUrl\(business\) \{\s*const phone = listingPhone\(business\) \|\| callablePhoneNumber/);
});

test("the legacy renderer follows the same rule", () => {
  const app = read("app.js");
  assert.match(app, /if \(\["not_working", "inactive", "unverified", "reported_not_working"\]\.includes\(status\)\) return "";/);
  assert.doesNotMatch(app, /if \(!digits\.startsWith\("234"\)\) \{\s*if \(digits\.length >= 8\) return digits;/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  bool,
  httpUrl,
  integer,
  money,
  phone,
  slug,
  text,
  timestampMillis,
  validateBusiness,
  validateBusinessList,
  validateDirectoryFilters,
  validateProduct,
  validateSessionUser,
  validateSlug,
  validateWallet
} from "../../services/contracts.mjs";

test("a directory row keeps its identity and gets safe defaults", () => {
  const { ok, value, issues } = validateBusiness({
    id: "abc",
    name: "  Ada Textiles  ",
    city: "Onitsha",
    phone: "0803 123 4567",
    trust_status: "verified",
    rating_average: "4.5"
  });
  assert.equal(ok, true);
  assert.deepEqual(issues, []);
  assert.equal(value.name, "Ada Textiles", "the name is trimmed");
  assert.equal(value.slug, "ada-textiles", "the slug is derived when missing");
  assert.equal(value.phone, "2348031234567", "the phone is normalised to 13 digits");
  assert.equal(value.trustStatus, "verified");
  assert.equal(value.ratingAverage, 4.5);
});

test("a row without a name is rejected instead of rendered blank", () => {
  const checked = validateBusiness({ id: "abc", name: "   " });
  assert.equal(checked.ok, false);
  assert.deepEqual(checked.issues, ["business_missing_name"]);
  assert.equal(checked.value, null);

  const notObject = validateBusiness("a string");
  assert.equal(notObject.ok, false);
  assert.deepEqual(notObject.issues, ["business_not_object"]);
});

test("a static feed row keeps a static: id so claim can resolve it", () => {
  const { value } = validateBusiness({ name: "Mama Ngozi Foods", hub: "Aba" });
  assert.equal(value.id, "static:mama-ngozi-foods");
  assert.equal(value.static, true);
  assert.equal(value.city, "Aba", "the hub fills the city for a static row");
});

test("validateBusinessList drops the bad rows and keeps the good ones", () => {
  const { ok, value, issues } = validateBusinessList([
    { id: "1", name: "One" },
    { id: "2" },
    { id: "3", name: "Three" }
  ]);
  assert.equal(ok, false, "the rejected row is reported");
  assert.equal(value.length, 2);
  assert.deepEqual(value.map((row) => row.name), ["One", "Three"]);
  assert.deepEqual(issues, ["business_missing_name"]);
  assert.deepEqual(validateBusinessList(null).value, []);
});

test("a product is rejected for every missing field the feed needs", () => {
  const { ok, issues } = validateProduct({ title: "x", price: "abc" });
  assert.equal(ok, false);
  for (const issue of ["product_title_too_short", "product_description_too_short", "product_price_invalid", "product_missing_image", "product_missing_business", "product_missing_seller"]) {
    assert.ok(issues.includes(issue), `expected ${issue} in ${issues.join(",")}`);
  }
});

test("a complete product is normalised for the feed", () => {
  const { ok, value } = validateProduct({
    title: "Oak dining set",
    description: "Six seater, solid oak, delivered in Lagos.",
    price: "320000",
    category: "Furniture",
    condition: "Brand New",
    image_url: "/photos/oak.jpg",
    business_id: "biz-1",
    sellerUid: "uid-1",
    business_name: "Ada Textiles",
    location: "Victoria Island",
    contact_whatsapp: "08031234567"
  });
  assert.equal(ok, true);
  assert.equal(value.price, 320000);
  assert.equal(value.currency, "NGN");
  assert.equal(value.image, "/photos/oak.jpg");
  assert.equal(value.contactWhatsApp, "2348031234567");
  assert.equal(value.status, "active");
});

test("an unsupported condition falls back instead of failing the write", () => {
  const { value } = validateProduct({
    title: "Solar inverter",
    description: "3.5kVA with 200Ah battery, used for a year.",
    price: 545000,
    condition: "Slightly used",
    image_url: "https://cdn.example.com/x.jpg",
    business_id: "biz-1",
    sellerUid: "uid-1"
  });
  assert.equal(value.condition, "Brand New");
});

test("a wallet with a negative balance is reported but still returns a shape", () => {
  const { ok, value, issues } = validateWallet({ available: -5, pending: 10, disputed: 2 });
  assert.equal(ok, false);
  assert.deepEqual(issues, ["wallet_negative_balance"]);
  assert.equal(value.available, 0, "the negative balance is clamped for display");
  assert.equal(value.disputed, 2);
  assert.equal(validateWallet(null).value.available, 0, "a missing wallet reads as zero");
});

test("a payout account is sanitised to digits", () => {
  const { value } = validateWallet({ available: 100, payoutAccount: { bankName: "GTB", accountNumber: "0123-456-789", accountName: "Ada" } });
  assert.equal(value.payoutAccount.accountNumber, "0123456789");
});

test("directory filters are capped and defaulted", () => {
  const { value } = validateDirectoryFilters({ search: "  shoes ", pageSize: 5000, offset: -3, categories: ["A", "", "B"] });
  assert.equal(value.search, "shoes");
  assert.equal(value.pageSize, 100, "page size is capped");
  assert.equal(value.offset, 0);
  assert.deepEqual(value.categories, ["A", "B"]);
  assert.deepEqual(validateDirectoryFilters(null).value.pageSize, 24);
});

test("slugs survive URL round-trips", () => {
  assert.equal(validateSlug("Onitsha").value, "onitsha");
  assert.equal(validateSlug("Port Harcourt!").value, "port-harcourt");
  assert.equal(validateSlug("", { allowEmpty: false }).ok, false);
  assert.equal(validateSlug("!!!").value, "", "an unusable slug degrades to empty, never to garbage");
});

test("a session user without a uid is rejected", () => {
  assert.equal(validateSessionUser(null).ok, false);
  assert.equal(validateSessionUser({ email: "a@b.c" }).ok, false);
  const { ok, value } = validateSessionUser({ uid: "uid-1", email: "ada@example.com", displayName: "Ada" });
  assert.equal(ok, true);
  assert.equal(value.uid, "uid-1");
});

test("scalar helpers never return NaN", () => {
  assert.equal(integer("12.9"), 12);
  assert.equal(integer("abc"), 0);
  assert.equal(money("15.555"), 15.56);
  assert.equal(money(-4), 0);
  assert.equal(text("  a  b  "), "a b");
  assert.equal(slug("  A B!  "), "a-b");
  assert.equal(bool("YES"), true);
  assert.equal(bool(0), false);
  assert.equal(httpUrl("javascript:alert(1)"), "", "only http(s) and root-relative paths survive");
  assert.equal(httpUrl("/photos/a.jpg"), "/photos/a.jpg");
  assert.equal(phone("+234 803 123 4567"), "2348031234567");
  assert.equal(phone("12345"), "");
});

test("a cached Firestore Timestamp is read as millis", () => {
  assert.equal(timestampMillis({ seconds: 1700000000, nanoseconds: 500000000 }), 1700000000500);
  assert.equal(timestampMillis({ toMillis: () => 42 }), 42);
  assert.equal(timestampMillis(new Date("2026-01-01T00:00:00.000Z")), 1767225600000);
  assert.equal(timestampMillis("not a date"), 0);
});

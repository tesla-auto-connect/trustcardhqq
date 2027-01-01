import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PRICE_NGN,
  MIN_PRICE_NGN,
  buildProductDraft,
  expiryMillis,
  listingRejectionMessage,
  productCardModel,
  validateDraft,
  validateListing
} from "../../services/marketplace.mjs";

const VALID = {
  title: "Oak dining set",
  description: "Six seater solid oak table with six chairs, delivered in Lagos.",
  price: 320000,
  category: "Furniture",
  condition: "Brand New",
  image: "/photos/oak.jpg",
  businessId: "biz-1",
  businessName: "Ada Textiles",
  businessAddress: "12 Awka Road, Onitsha",
  businessTrustStatus: "verified",
  sellerUid: "uid-1"
};

test("a clean listing has no reasons against it", () => {
  assert.deepEqual(validateListing({ title: "Oak dining set", description: "Solid oak, six seats", price: 320000 }), []);
});

test("off-platform payment, links and phone numbers are blocked", () => {
  assert.ok(validateListing({ title: "Pay outside escrow", description: "ok", price: 5000 }).includes("off_platform_payment"));
  assert.ok(validateListing({ title: "Set", description: "see https://x.example", price: 5000 }).includes("external_link"));
  assert.ok(validateListing({ title: "Set", description: "call 08031234567", price: 5000 }).includes("phone_number"));
  assert.ok(validateListing({ title: "Set", description: "pay me directly", price: 5000 }).includes("off_platform_payment"));
});

test("the price floor and ceiling are enforced", () => {
  assert.ok(validateListing({ title: "Set", description: "ok", price: MIN_PRICE_NGN - 1 }).includes("price_below_minimum"));
  assert.ok(validateListing({ title: "Set", description: "ok", price: MAX_PRICE_NGN + 1 }).includes("price_outlier"));
  assert.deepEqual(validateListing({ title: "Set", description: "ok", price: MIN_PRICE_NGN }), []);
});

test("each rejection has a message a seller can act on", () => {
  assert.match(listingRejectionMessage(["price_below_minimum"]), /₦1,000/);
  assert.match(listingRejectionMessage(["price_outlier"]), /outside the allowed/);
  assert.match(listingRejectionMessage(["image_missing"]), /photo/);
  assert.match(listingRejectionMessage(["condition_unsupported"]), /condition/);
  assert.match(listingRejectionMessage(["off_platform_payment"]), /off-platform/);
});

test("the draft carries the item's own location and WhatsApp", () => {
  const draft = buildProductDraft({ ...VALID, location: "Victoria Island", whatsapp: "2348031234567" });
  assert.equal(draft.location, "Victoria Island");
  assert.equal(draft.contact_whatsapp, "2348031234567");
  assert.equal(draft.business_city, "Victoria Island");
  assert.equal(draft.business_name, "Ada Textiles");
  assert.equal(draft.status, "active");
  assert.deepEqual(draft.image_urls, ["/photos/oak.jpg"]);
  assert.deepEqual(draft.image_hashes, []);
  assert.equal(draft.in_stock, true);
  assert.deepEqual(draft.moderation_reasons, []);
});

test("an unknown trust status degrades to probation, never to verified", () => {
  assert.equal(buildProductDraft({ ...VALID, businessTrustStatus: "gold" }).business_trust_status, "probation");
  assert.equal(buildProductDraft({ ...VALID, businessTrustStatus: undefined }).business_trust_status, "probation");
  assert.equal(buildProductDraft({ ...VALID, businessTrustStatus: "suspended" }).business_trust_status, "suspended");
});

test("a draft expires 30 days after it is built", () => {
  const now = Date.UTC(2026, 0, 1);
  assert.equal(buildProductDraft({ ...VALID, now }).expires_at, expiryMillis(now));
  assert.equal(expiryMillis(now) - now, 30 * 24 * 60 * 60 * 1000);
});

test("validateDraft refuses an incomplete row before the write", () => {
  const missing = validateDraft(buildProductDraft({ ...VALID, sellerUid: "", image: "" }));
  assert.equal(missing.ok, false);
  assert.ok(missing.issues.includes("product_missing_seller"));
  assert.ok(missing.issues.includes("product_missing_image"));

  const good = validateDraft(buildProductDraft(VALID));
  assert.equal(good.ok, true, good.issues.join(","));
});

test("the card model never trusts the row it is given", () => {
  const model = productCardModel({
    title: "Solar inverter",
    description: "3.5kVA with a 200Ah battery.",
    price: "545000",
    condition: "Used",
    image_url: "https://cdn.example.com/inv.jpg",
    business_id: "biz-9",
    business_name: "Power Hub",
    location: "Lagos",
    contact_whatsapp: "08031234567",
    sellerUid: "uid-9"
  });
  assert.equal(model.price, 545000);
  assert.equal(model.image, "https://cdn.example.com/inv.jpg");
  assert.equal(model.whatsapp, "2348031234567");
  assert.equal(model.businessName, "Power Hub");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  haversineMeters,
  isWithinRadius,
  phonesConflict,
  extractPlacePhone,
  extractPlaceLocation,
  googleMapsSearchUrl
} = require("../lib/google");

test("haversine distance is measured in metres", () => {
  const shop = { latitude: 6.5244, longitude: 3.3792 };
  const nearby = { latitude: 6.5264, longitude: 3.3792 };
  const distance = haversineMeters(shop, nearby);
  assert.ok(distance > 200 && distance < 230);
  assert.equal(isWithinRadius(shop, nearby, 500), true);
});

test("claims outside 500 metres fail the GPS gate", () => {
  const shop = { latitude: 6.5244, longitude: 3.3792 };
  const farAway = { latitude: 6.6000, longitude: 3.3792 };
  assert.equal(isWithinRadius(shop, farAway, 500), false);
  assert.equal(haversineMeters(shop, null), null);
});

test("Google official phone conflicts are detected after sanitizing", () => {
  assert.equal(phonesConflict("+234 803 123 4567", "08031234567"), false);
  assert.equal(phonesConflict("0803 123 4567", "0804 123 4567"), true);
  assert.equal(phonesConflict("", "08031234567"), false);
});

test("place phone and location parsing handles Google Places shapes", () => {
  assert.equal(extractPlacePhone({ internationalPhoneNumber: "+234 812 345 6789" }), "2348123456789");
  assert.equal(extractPlacePhone({ nationalPhoneNumber: "0803 123 4567" }), "2348031234567");
  assert.deepEqual(extractPlaceLocation({ location: { latitude: 6.5, longitude: 3.3 } }), { latitude: 6.5, longitude: 3.3 });
  assert.equal(extractPlaceLocation({}), null);
});

test("Google Maps search URL encodes the address", () => {
  const url = googleMapsSearchUrl({ address: "Shop 14, Nkwo Nnewi", city: "Nnewi" });
  assert.equal(url, "https://www.google.com/maps/search/?api=1&query=Shop%2014%2C%20Nkwo%20Nnewi%2C%20Nnewi");
});

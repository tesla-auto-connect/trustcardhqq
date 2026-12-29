// Shared listing copy for the nightly importers. Kept dependency-free so the
// CommonJS and ESM scripts generate the same 60–90 word local descriptions.

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function hashIndex(value, length) {
  let hash = 0;
  for (const char of String(value || "")) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return length ? hash % length : 0;
}

function buildListingDescription({ name, category, city, state, country, address, phone }) {
  const business = clean(name).slice(0, 50) || "This business";
  const type = clean(category).toLowerCase() || "local business";
  const town = clean(city) || clean(state) || "the local area";
  const region = clean(state) && clean(state) !== town ? `, ${clean(state)}` : "";
  const nation = clean(country) || "Nigeria";
  const location = `${town}${region}, ${nation}`;
  const rawAddress = clean(address).slice(0, 40);
  const base = rawAddress.length > 4 ? ` near ${rawAddress}` : ` in ${town}`;
  const contact = clean(phone)
    ? "Buyers can message or call the shop on WhatsApp for prices, stock, opening hours, delivery and custom orders."
    : "Buyers can use the profile to ask about prices, stock, opening hours and delivery.";
  const variants = [
    `${business} is listed in the ${type} category in ${location}, based${base}. ${contact} Its free SwiftFind profile helps nearby buyers find and contact the business directly, and the owner can claim it to update WhatsApp, Instagram, photos and opening hours. This Africa-wide listing is part of a growing local business directory built for shoppers in ${town} and across ${nation}.`,
    `${business} serves ${location} as a ${type}, operating${base}. ${contact} The free SwiftFind listing gives the shop a searchable local page with a direct contact route, and owners can claim it to correct their WhatsApp number, social handles, description and photos. Buyers in ${town} can check the shop before travelling, calling or ordering through the Africa-wide directory.`,
    `Shoppers looking for ${type} in ${location} can find ${business}, located${base}. ${contact} This free SwiftFind profile keeps the shop visible to local buyers and lets the owner claim it to update contact details, Instagram, opening hours and photos. The listing is part of an Africa-wide directory that connects customers in ${town} directly with nearby businesses, without a middleman.`
  ];
  let description = variants[hashIndex(`${business}|${location}|${type}`, variants.length)];
  let words = description.split(/\s+/).filter(Boolean);
  if (words.length > 90) {
    description = `${words.slice(0, 90).join(" ").replace(/[\s,;:.!?-]+$/, "")}.`;
  } else if (words.length < 60) {
    description = `${description.replace(/\s+$/, "")} Contact details and opening hours are available on the free SwiftFind profile.`;
  }
  return description;
}

module.exports = { buildListingDescription };

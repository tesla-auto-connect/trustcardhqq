const SITE_ORIGIN = "https://swiftfindhq.com.ng";
const DIRECTORY_CITIES = ["Lagos", "Abuja", "Onitsha", "Nnewi", "Awka", "Enugu", "Worldwide"];
const AFRICA_COUNTRIES = [
  "Algeria", "Angola", "Benin", "Botswana", "Burkina Faso", "Burundi",
  "Cabo Verde", "Cameroon", "Central African Republic", "Chad", "Comoros",
  "Congo", "Cote d'Ivoire", "DR Congo", "Djibouti", "Egypt", "Equatorial Guinea",
  "Eritrea", "Eswatini", "Ethiopia", "Gabon", "Gambia", "Ghana", "Guinea",
  "Guinea-Bissau", "Kenya", "Lesotho", "Liberia", "Libya", "Madagascar",
  "Malawi", "Mali", "Mauritania", "Mauritius", "Morocco", "Mozambique",
  "Namibia", "Niger", "Nigeria", "Rwanda", "Sao Tome and Principe", "Senegal",
  "Seychelles", "Sierra Leone", "Somalia", "South Africa", "South Sudan",
  "Sudan", "Tanzania", "Togo", "Tunisia", "Uganda", "Zambia", "Zimbabwe"
];
const DIRECTORY_CATEGORIES = [
  "Auto Spare Parts & Accessories", "Auto Mechanic & Rewire", "Electricals & Solar Installation",
  "Building Materials & Plumbing", "Phone & Laptop Repairs", "Electronics & Gadgets", "Fashion Designer & Tailor",
  "Hair Salon & Barbing", "Catering & Event Planning", "Restaurants & Food", "Welding & Metal Fabrication",
  "Carpentry & Furniture Making", "Aluminum & Glass Works", "POP & Interior Decoration",
  "Logistics, Dispatch & Haulage", "Generator Repair & Servicing", "AC & Refrigerator Technician",
  "Printing Press & Branding", "POS & Mobile Money Agent", "Pharmacy & Patent Medicine",
  "Supermarket & Provisions", "Agro-Allied & Poultry", "Real Estate & Property Agent",
  "Graphic Design & Web Development", "Photography & Videography", "Makeup Artist & Gele",
  "Shoe Making & Leather Works", "Laundry & Dry Cleaning", "Car Wash & Detailing",
  "Vulcanizer & Tire Alignment", "Solar & Inverter Sales", "Security & CCTV Installation",
  "Borehole Drilling & Water Treatment", "Tiles & Marble Installation"
];

function directorySlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function toIsoDate(value) {
  if (!value) return "";
  const millis = typeof value.toMillis === "function"
    ? value.toMillis()
    : typeof value.toDate === "function"
      ? value.toDate().getTime()
      : value instanceof Date
        ? value.getTime()
        : Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : "";
}

function buildSitemapEntries(businesses = []) {
  const entries = new Map();
  const addEntry = (loc, lastmod) => {
    const existing = entries.get(loc);
    if (!existing || (lastmod && lastmod > existing.lastmod)) {
      entries.set(loc, { loc: `${SITE_ORIGIN}${loc}`, lastmod: lastmod || "" });
    }
  };
  addEntry("/");

  const countries = new Set(AFRICA_COUNTRIES.map(directorySlug));
  const categories = new Set(DIRECTORY_CATEGORIES.map(directorySlug));
  const pairs = new Set();
  const usedSlugs = new Set();
  const published = businesses
    .map((business) => ({ id: business.id, data: business }))
    .filter(({ data }) => data && data.published !== false &&
      typeof data.name === "string" && data.name.trim());

  for (const { id, data } of published) {
    const lastmod = toIsoDate(data.updatedAt || data.createdAt);
    const city = String(data.hub || data.city || "").trim();
    const category = String(data.category || "").trim();
    const country = String(data.country || "").trim() || "Nigeria";
    const countrySlug = directorySlug(country);
    const citySlug = directorySlug(city);
    const categorySlug = directorySlug(category);
    if (countrySlug) countries.add(countrySlug);
    if (categorySlug) categories.add(categorySlug);
    if (citySlug && categorySlug) pairs.add(`/${citySlug}/${categorySlug}`);
    if (countrySlug) {
      addEntry(`/country/${countrySlug}`, lastmod);
      if (citySlug) addEntry(`/country/${countrySlug}/${citySlug}`, lastmod);
      if (categorySlug) addEntry(`/country/${countrySlug}/category/${categorySlug}`, lastmod);
      if (citySlug && categorySlug) addEntry(`/country/${countrySlug}/${citySlug}/${categorySlug}`, lastmod);
    }

    const businessSlug = directorySlug(data.name) || "profile";
    const cleanPath = `/business/${businessSlug}`;
    if (usedSlugs.has(businessSlug)) {
      if (id) addEntry(`${cleanPath}?id=${encodeURIComponent(id)}`, lastmod);
    } else {
      usedSlugs.add(businessSlug);
      addEntry(cleanPath, lastmod);
    }
  }

  for (const country of countries) addEntry(`/country/${country}`);
  for (const city of DIRECTORY_CITIES.map(directorySlug)) addEntry(`/${city}`);
  for (const category of categories) addEntry(`/category/${category}`);
  for (const pair of pairs) addEntry(pair);

  return [...entries.values()].sort((a, b) => a.loc.localeCompare(b.loc));
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;"
  })[character]);
}

function buildSitemapXml(businesses = []) {
  const entries = buildSitemapEntries(businesses);
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    entries.map((entry) => {
      const lastmod = entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : "";
      return `  <url><loc>${escapeXml(entry.loc)}</loc>${lastmod}</url>`;
    }).join("\n") +
    `\n</urlset>\n`;
}

module.exports = {
  SITE_ORIGIN,
  AFRICA_COUNTRIES,
  directorySlug,
  buildSitemapEntries,
  buildSitemapXml
};

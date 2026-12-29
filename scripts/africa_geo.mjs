// Shared African country dictionary for the directory routes, sitemap generator
// and outreach filters. Names match the imported Firestore `country` values.

export const AFRICA_COUNTRIES = [
  { name: "Algeria", iso2: "DZ" },
  { name: "Angola", iso2: "AO" },
  { name: "Benin", iso2: "BJ" },
  { name: "Botswana", iso2: "BW" },
  { name: "Burkina Faso", iso2: "BF" },
  { name: "Burundi", iso2: "BI" },
  { name: "Cabo Verde", iso2: "CV", aliases: ["Cape Verde"] },
  { name: "Cameroon", iso2: "CM" },
  { name: "Central African Republic", iso2: "CF" },
  { name: "Chad", iso2: "TD" },
  { name: "Comoros", iso2: "KM" },
  { name: "Congo", iso2: "CG", aliases: ["Republic of the Congo"] },
  { name: "Cote d'Ivoire", iso2: "CI", aliases: ["Côte d'Ivoire", "Ivory Coast"] },
  { name: "DR Congo", iso2: "CD", aliases: ["Democratic Republic of the Congo", "DRC"] },
  { name: "Djibouti", iso2: "DJ" },
  { name: "Egypt", iso2: "EG" },
  { name: "Equatorial Guinea", iso2: "GQ" },
  { name: "Eritrea", iso2: "ER" },
  { name: "Eswatini", iso2: "SZ", aliases: ["Swaziland"] },
  { name: "Ethiopia", iso2: "ET" },
  { name: "Gabon", iso2: "GA" },
  { name: "Gambia", iso2: "GM" },
  { name: "Ghana", iso2: "GH" },
  { name: "Guinea", iso2: "GN" },
  { name: "Guinea-Bissau", iso2: "GW" },
  { name: "Kenya", iso2: "KE" },
  { name: "Lesotho", iso2: "LS" },
  { name: "Liberia", iso2: "LR" },
  { name: "Libya", iso2: "LY" },
  { name: "Madagascar", iso2: "MG" },
  { name: "Malawi", iso2: "MW" },
  { name: "Mali", iso2: "ML" },
  { name: "Mauritania", iso2: "MR" },
  { name: "Mauritius", iso2: "MU" },
  { name: "Morocco", iso2: "MA" },
  { name: "Mozambique", iso2: "MZ" },
  { name: "Namibia", iso2: "NA" },
  { name: "Niger", iso2: "NE" },
  { name: "Nigeria", iso2: "NG" },
  { name: "Rwanda", iso2: "RW" },
  { name: "Sao Tome and Principe", iso2: "ST" },
  { name: "Senegal", iso2: "SN" },
  { name: "Seychelles", iso2: "SC" },
  { name: "Sierra Leone", iso2: "SL" },
  { name: "Somalia", iso2: "SO" },
  { name: "South Africa", iso2: "ZA" },
  { name: "South Sudan", iso2: "SS" },
  { name: "Sudan", iso2: "SD" },
  { name: "Tanzania", iso2: "TZ" },
  { name: "Togo", iso2: "TG" },
  { name: "Tunisia", iso2: "TN" },
  { name: "Uganda", iso2: "UG" },
  { name: "Zambia", iso2: "ZM" },
  { name: "Zimbabwe", iso2: "ZW" }
];

function normalizeCountryName(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function findAfricaCountry(value) {
  const target = normalizeCountryName(value);
  if (!target) return null;
  return AFRICA_COUNTRIES.find((country) =>
    normalizeCountryName(country.name) === target ||
    normalizeCountryName(country.iso2) === target ||
    (country.aliases || []).some((alias) => normalizeCountryName(alias) === target)
  ) || null;
}

export function countryName(value) {
  return findAfricaCountry(value)?.name || String(value || "").trim() || "Nigeria";
}

export function countryIso2(value) {
  return findAfricaCountry(value)?.iso2 || "";
}

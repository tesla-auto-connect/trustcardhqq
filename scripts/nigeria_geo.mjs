// Shared Nigerian geography: 36 states + FCT with the commercial cities that the
// directory, the scarcity banner and the OSM importer must agree on.
// Served as a static module to the browser and imported by Node scripts.

export const NIGERIA_STATES = [
  { name: "Abia", iso: "NG-AB", cities: [
    { name: "Aba", lat: 5.117, lon: 7.367 },
    { name: "Umuahia", lat: 5.525, lon: 7.494 },
    { name: "Ohafia", lat: 5.617, lon: 7.833 },
    { name: "Arochukwu", lat: 5.383, lon: 7.917 }
  ] },
  { name: "Adamawa", iso: "NG-AD", cities: [
    { name: "Yola", lat: 9.203, lon: 12.495 },
    { name: "Mubi", lat: 10.267, lon: 13.267 },
    { name: "Numan", lat: 9.467, lon: 12.033 }
  ] },
  { name: "Akwa Ibom", iso: "NG-AK", cities: [
    { name: "Uyo", lat: 5.033, lon: 7.917 },
    { name: "Eket", lat: 4.650, lon: 7.933 },
    { name: "Ikot Ekpene", lat: 5.183, lon: 7.717 },
    { name: "Oron", lat: 4.817, lon: 8.233 }
  ] },
  { name: "Anambra", iso: "NG-AN", cities: [
    { name: "Onitsha", lat: 6.140, lon: 6.790 },
    { name: "Nnewi", lat: 6.010, lon: 6.917 },
    { name: "Awka", lat: 6.210, lon: 7.074 },
    { name: "Ekwulobia", lat: 6.033, lon: 7.083 },
    { name: "Ihiala", lat: 5.855, lon: 6.858 },
    { name: "Ogidi", lat: 6.140, lon: 6.860 },
    { name: "Obosi", lat: 6.100, lon: 6.850 }
  ] },
  { name: "Bauchi", iso: "NG-BA", cities: [
    { name: "Bauchi", lat: 10.310, lon: 9.844 },
    { name: "Azare", lat: 11.675, lon: 10.190 },
    { name: "Misau", lat: 11.317, lon: 10.467 }
  ] },
  { name: "Bayelsa", iso: "NG-BY", cities: [
    { name: "Yenagoa", lat: 4.925, lon: 6.264 },
    { name: "Ogbia", lat: 4.683, lon: 6.317 },
    { name: "Brass", lat: 4.317, lon: 6.233 }
  ] },
  { name: "Benue", iso: "NG-BE", cities: [
    { name: "Makurdi", lat: 7.733, lon: 8.517 },
    { name: "Gboko", lat: 7.317, lon: 9.000 },
    { name: "Otukpo", lat: 7.190, lon: 8.130 }
  ] },
  { name: "Borno", iso: "NG-BO", cities: [
    { name: "Maiduguri", lat: 11.833, lon: 13.150 },
    { name: "Biu", lat: 10.617, lon: 12.183 },
    { name: "Bama", lat: 11.517, lon: 13.683 }
  ] },
  { name: "Cross River", iso: "NG-CR", cities: [
    { name: "Calabar", lat: 4.950, lon: 8.325 },
    { name: "Ikom", lat: 5.967, lon: 8.717 },
    { name: "Ugep", lat: 5.800, lon: 8.083 },
    { name: "Ogoja", lat: 6.650, lon: 8.800 }
  ] },
  { name: "Delta", iso: "NG-DE", cities: [
    { name: "Asaba", lat: 6.198, lon: 6.727 },
    { name: "Warri", lat: 5.517, lon: 5.750 },
    { name: "Sapele", lat: 5.894, lon: 5.677 },
    { name: "Ughelli", lat: 5.489, lon: 5.994 },
    { name: "Agbor", lat: 6.253, lon: 6.194 }
  ] },
  { name: "Ebonyi", iso: "NG-EB", cities: [
    { name: "Abakaliki", lat: 6.325, lon: 8.114 },
    { name: "Afikpo", lat: 5.893, lon: 7.936 },
    { name: "Onueke", lat: 6.133, lon: 8.083 }
  ] },
  { name: "Edo", iso: "NG-ED", cities: [
    { name: "Benin City", lat: 6.335, lon: 5.625 },
    { name: "Auchi", lat: 7.067, lon: 6.267 },
    { name: "Ekpoma", lat: 6.750, lon: 6.133 },
    { name: "Uromi", lat: 6.700, lon: 6.333 }
  ] },
  { name: "Ekiti", iso: "NG-EK", cities: [
    { name: "Ado-Ekiti", lat: 7.621, lon: 5.221 },
    { name: "Ikere-Ekiti", lat: 7.497, lon: 5.230 },
    { name: "Ikole-Ekiti", lat: 7.800, lon: 5.517 }
  ] },
  { name: "Enugu", iso: "NG-EN", cities: [
    { name: "Enugu", lat: 6.441, lon: 7.498 },
    { name: "Nsukka", lat: 6.857, lon: 7.396 },
    { name: "Oji River", lat: 6.267, lon: 7.267 },
    { name: "Awgu", lat: 6.067, lon: 7.467 }
  ] },
  { name: "Federal Capital Territory", iso: "NG-FC", cities: [
    { name: "Abuja", lat: 9.057, lon: 7.495 },
    { name: "Gwagwalada", lat: 8.950, lon: 7.083 },
    { name: "Kuje", lat: 8.880, lon: 7.230 },
    { name: "Abaji", lat: 8.467, lon: 6.933 }
  ] },
  { name: "Gombe", iso: "NG-GO", cities: [
    { name: "Gombe", lat: 10.290, lon: 11.167 },
    { name: "Kaltungo", lat: 9.817, lon: 11.300 },
    { name: "Bajoga", lat: 10.850, lon: 11.433 }
  ] },
  { name: "Imo", iso: "NG-IM", cities: [
    { name: "Owerri", lat: 5.484, lon: 7.036 },
    { name: "Orlu", lat: 5.783, lon: 7.033 },
    { name: "Okigwe", lat: 5.833, lon: 7.350 },
    { name: "Mbaise", lat: 5.550, lon: 7.300 }
  ] },
  { name: "Jigawa", iso: "NG-JI", cities: [
    { name: "Dutse", lat: 11.756, lon: 9.339 },
    { name: "Hadejia", lat: 12.450, lon: 10.043 },
    { name: "Gumel", lat: 12.633, lon: 9.383 }
  ] },
  { name: "Kaduna", iso: "NG-KD", cities: [
    { name: "Kaduna", lat: 10.523, lon: 7.440 },
    { name: "Zaria", lat: 11.085, lon: 7.720 },
    { name: "Kafanchan", lat: 9.583, lon: 8.300 },
    { name: "Kagoro", lat: 9.600, lon: 8.383 }
  ] },
  { name: "Kano", iso: "NG-KN", cities: [
    { name: "Kano", lat: 12.000, lon: 8.517 },
    { name: "Wudil", lat: 11.800, lon: 8.850 },
    { name: "Gwarzo", lat: 11.917, lon: 7.933 }
  ] },
  { name: "Katsina", iso: "NG-KT", cities: [
    { name: "Katsina", lat: 12.990, lon: 7.601 },
    { name: "Daura", lat: 13.033, lon: 8.317 },
    { name: "Funtua", lat: 11.533, lon: 7.317 }
  ] },
  { name: "Kebbi", iso: "NG-KE", cities: [
    { name: "Birnin Kebbi", lat: 12.454, lon: 4.198 },
    { name: "Argungu", lat: 12.750, lon: 4.533 },
    { name: "Yauri", lat: 10.833, lon: 4.800 }
  ] },
  { name: "Kogi", iso: "NG-KO", cities: [
    { name: "Lokoja", lat: 7.802, lon: 6.733 },
    { name: "Okene", lat: 7.550, lon: 6.233 },
    { name: "Idah", lat: 7.100, lon: 6.733 },
    { name: "Kabba", lat: 7.828, lon: 6.073 }
  ] },
  { name: "Kwara", iso: "NG-KW", cities: [
    { name: "Ilorin", lat: 8.497, lon: 4.542 },
    { name: "Offa", lat: 8.150, lon: 4.717 },
    { name: "Omu-Aran", lat: 8.133, lon: 5.100 }
  ] },
  { name: "Lagos", iso: "NG-LA", cities: [
    { name: "Lagos", lat: 6.455, lon: 3.384 },
    { name: "Ikeja", lat: 6.596, lon: 3.342 },
    { name: "Lekki", lat: 6.447, lon: 3.472 },
    { name: "Victoria Island", lat: 6.428, lon: 3.421 },
    { name: "Surulere", lat: 6.500, lon: 3.350 },
    { name: "Yaba", lat: 6.509, lon: 3.371 },
    { name: "Alaba", lat: 6.464, lon: 3.290 },
    { name: "Ikorodu", lat: 6.617, lon: 3.510 },
    { name: "Epe", lat: 6.584, lon: 3.983 },
    { name: "Badagry", lat: 6.415, lon: 2.888 },
    { name: "Alimosho", lat: 6.610, lon: 3.250 }
  ] },
  { name: "Nasarawa", iso: "NG-NA", cities: [
    { name: "Lafia", lat: 8.493, lon: 8.515 },
    { name: "Keffi", lat: 8.847, lon: 7.873 },
    { name: "Akwanga", lat: 8.917, lon: 8.400 }
  ] },
  { name: "Niger", iso: "NG-NI", cities: [
    { name: "Minna", lat: 9.614, lon: 6.556 },
    { name: "Bida", lat: 9.083, lon: 6.017 },
    { name: "Suleja", lat: 9.180, lon: 7.180 },
    { name: "Kontagora", lat: 10.400, lon: 5.467 }
  ] },
  { name: "Ogun", iso: "NG-OG", cities: [
    { name: "Abeokuta", lat: 7.156, lon: 3.348 },
    { name: "Sagamu", lat: 6.700, lon: 3.350 },
    { name: "Ijebu-Ode", lat: 6.817, lon: 3.917 },
    { name: "Ota", lat: 6.680, lon: 3.233 },
    { name: "Ilaro", lat: 6.889, lon: 3.017 }
  ] },
  { name: "Ondo", iso: "NG-ON", cities: [
    { name: "Akure", lat: 7.257, lon: 5.194 },
    { name: "Ondo", lat: 7.100, lon: 4.833 },
    { name: "Owo", lat: 7.196, lon: 5.587 },
    { name: "Ikare", lat: 7.517, lon: 5.750 }
  ] },
  { name: "Osun", iso: "NG-OS", cities: [
    { name: "Osogbo", lat: 7.767, lon: 4.567 },
    { name: "Ile-Ife", lat: 7.483, lon: 4.567 },
    { name: "Ilesa", lat: 7.617, lon: 4.733 },
    { name: "Ede", lat: 7.733, lon: 4.433 }
  ] },
  { name: "Oyo", iso: "NG-OY", cities: [
    { name: "Ibadan", lat: 7.378, lon: 3.947 },
    { name: "Ogbomoso", lat: 8.133, lon: 4.250 },
    { name: "Oyo", lat: 7.850, lon: 3.933 },
    { name: "Iseyin", lat: 7.967, lon: 3.600 }
  ] },
  { name: "Plateau", iso: "NG-PL", cities: [
    { name: "Jos", lat: 9.896, lon: 8.858 },
    { name: "Bukuru", lat: 9.800, lon: 8.867 },
    { name: "Pankshin", lat: 9.333, lon: 9.433 },
    { name: "Shendam", lat: 8.883, lon: 9.533 }
  ] },
  { name: "Rivers", iso: "NG-RI", cities: [
    { name: "Port Harcourt", lat: 4.815, lon: 7.050 },
    { name: "Bonny", lat: 4.433, lon: 7.167 },
    { name: "Eleme", lat: 4.783, lon: 7.117 },
    { name: "Okrika", lat: 4.733, lon: 7.083 },
    { name: "Bori", lat: 4.667, lon: 7.367 }
  ] },
  { name: "Sokoto", iso: "NG-SO", cities: [
    { name: "Sokoto", lat: 13.063, lon: 5.239 },
    { name: "Tambuwal", lat: 12.400, lon: 4.650 },
    { name: "Ilela", lat: 13.233, lon: 5.100 }
  ] },
  { name: "Taraba", iso: "NG-TA", cities: [
    { name: "Jalingo", lat: 8.883, lon: 11.367 },
    { name: "Wukari", lat: 7.867, lon: 9.783 },
    { name: "Bali", lat: 7.850, lon: 10.967 }
  ] },
  { name: "Yobe", iso: "NG-YO", cities: [
    { name: "Damaturu", lat: 11.747, lon: 11.966 },
    { name: "Potiskum", lat: 11.717, lon: 11.067 },
    { name: "Gashua", lat: 12.867, lon: 11.050 }
  ] },
  { name: "Zamfara", iso: "NG-ZA", cities: [
    { name: "Gusau", lat: 12.163, lon: 6.664 },
    { name: "Kaura Namoda", lat: 12.600, lon: 6.583 },
    { name: "Talata Mafara", lat: 12.567, lon: 6.050 }
  ] }
];

// Commercial hubs that must never be mis-assigned when OSM omits addr:city.
export const HUB_ALIASES = {
  "onitsha": "Onitsha",
  "nnewi": "Nnewi",
  "awka": "Awka",
  "lagos island": "Lagos",
  "ikeja": "Ikeja",
  "abuja municipal": "Abuja",
  "amaechi": "Abuja",
  "garki": "Abuja",
  "wuse": "Abuja",
  "port harcourt": "Port Harcourt"
};

export const NIGERIA_CITIES = NIGERIA_STATES.flatMap((state) =>
  state.cities.map((city) => ({ ...city, state: state.name }))
);

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function findState(value) {
  const needle = slugify(value);
  if (!needle) return null;
  return NIGERIA_STATES.find((state) => slugify(state.name) === needle || slugify(state.iso) === needle) || null;
}

export function stateForCity(cityName) {
  const needle = slugify(cityName);
  const city = NIGERIA_CITIES.find((item) => slugify(item.name) === needle);
  return city ? city.state : "";
}

export function nearestCity(stateName, lat, lon) {
  const state = findState(stateName);
  if (!state || !Number.isFinite(lat) || !Number.isFinite(lon)) return "";
  let best = "";
  let bestDistance = Infinity;
  for (const city of state.cities) {
    const dLat = city.lat - lat;
    const dLon = (city.lon - lon) * Math.cos((lat * Math.PI) / 180);
    const distance = dLat * dLat + dLon * dLon;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = city.name;
    }
  }
  return best;
}

export function normalizeCity(stateName, rawCity) {
  const cleaned = String(rawCity || "").trim();
  if (cleaned) {
    const alias = HUB_ALIASES[slugify(cleaned)];
    if (alias) return alias;
    const known = NIGERIA_CITIES.find((city) => slugify(city.name) === slugify(cleaned));
    if (known) return known.name;
    return cleaned.replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const state = findState(stateName);
  return state ? state.cities[0].name : "";
}

export function googleMapsSearchUrl({ name, address, city, state }) {
  const query = [name, address, city, state, "Nigeria"].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// African geography shared by the directory UI, the importer and the rules
// tests: all 54 countries with their ITU dialling code and the commercial
// cities that get swept for listings. Coordinates are city centres; the
// importer builds a +/-0.09 degree bbox around each one.
//
// Nigeria keeps its 37-state structure in nigeria_geo.mjs, which the state
// filter and the escrow city list depend on, so it is imported here rather
// than duplicated.

import { NIGERIA_STATES } from "./nigeria_geo.mjs";

function country(name, code, dial, cities) {
  return {
    name,
    code,
    dial,
    cities: cities.map(([cityName, lat, lon]) => ({ name: cityName, lat, lon }))
  };
}

export const AFRICA_COUNTRIES = [
  country("Algeria", "DZ", "213", [
    ["Algiers", 36.753, 3.058], ["Oran", 35.697, -0.633], ["Constantine", 36.365, 6.615],
    ["Annaba", 36.9, 7.766], ["Setif", 36.189, 5.41]
  ]),
  country("Angola", "AO", "244", [
    ["Luanda", -8.839, 13.289], ["Huambo", -12.776, 15.739], ["Benguela", -12.576, 13.405],
    ["Lubango", -14.917, 13.492], ["Cabinda", -5.55, 12.2]
  ]),
  country("Benin", "BJ", "229", [
    ["Cotonou", 6.37, 2.391], ["Porto-Novo", 6.496, 2.628], ["Parakou", 9.337, 2.63],
    ["Abomey-Calavi", 6.449, 2.356], ["Bohicon", 7.178, 2.066]
  ]),
  country("Botswana", "BW", "267", [
    ["Gaborone", -24.628, 25.923], ["Francistown", -21.17, 27.507], ["Maun", -19.983, 23.418],
    ["Serowe", -22.387, 26.711]
  ]),
  country("Burkina Faso", "BF", "226", [
    ["Ouagadougou", 12.371, -1.52], ["Bobo-Dioulasso", 11.178, -4.297], ["Koudougou", 12.253, -2.362],
    ["Ouahigouya", 13.583, -2.421]
  ]),
  country("Burundi", "BI", "257", [
    ["Bujumbura", -3.382, 29.362], ["Gitega", -3.427, 29.925], ["Ngozi", -2.907, 29.831]
  ]),
  country("Cabo Verde", "CV", "238", [
    ["Praia", 14.933, -23.513], ["Mindelo", 16.886, -24.98], ["Santa Maria", 16.6, -22.905]
  ]),
  country("Cameroon", "CM", "237", [
    ["Douala", 4.051, 9.768], ["Yaounde", 3.848, 11.502], ["Bamenda", 5.963, 10.159],
    ["Bafoussam", 5.478, 10.418], ["Garoua", 9.301, 13.398], ["Limbe", 4.018, 9.195]
  ]),
  country("Central African Republic", "CF", "236", [
    ["Bangui", 4.394, 18.558], ["Bimbo", 4.256, 18.416], ["Berberati", 4.261, 15.792]
  ]),
  country("Chad", "TD", "235", [
    ["N'Djamena", 12.134, 15.055], ["Moundou", 8.566, 16.083], ["Sarh", 9.143, 18.392],
    ["Abeche", 13.829, 20.832]
  ]),
  country("Comoros", "KM", "269", [
    ["Moroni", -11.704, 43.24], ["Mutsamudu", -12.167, 44.399]
  ]),
  country("Congo", "CG", "242", [
    ["Brazzaville", -4.264, 15.283], ["Pointe-Noire", -4.779, 11.866], ["Dolisie", -4.199, 12.666]
  ]),
  country("DR Congo", "CD", "243", [
    ["Kinshasa", -4.322, 15.307], ["Lubumbashi", -11.665, 27.479], ["Mbuji-Mayi", -6.136, 23.59],
    ["Goma", -1.679, 29.222], ["Kisangani", 0.515, 25.191], ["Bukavu", -2.508, 28.86]
  ]),
  country("Cote d'Ivoire", "CI", "225", [
    ["Abidjan", 5.36, -4.008], ["Bouake", 7.69, -5.03], ["Yamoussoukro", 6.827, -5.29],
    ["San-Pedro", 4.749, -6.641], ["Daloa", 6.877, -6.45]
  ]),
  country("Djibouti", "DJ", "253", [
    ["Djibouti City", 11.589, 43.145], ["Ali Sabieh", 11.156, 42.712]
  ]),
  country("Egypt", "EG", "20", [
    ["Cairo", 30.044, 31.236], ["Alexandria", 31.2, 29.919], ["Giza", 30.013, 31.209],
    ["Port Said", 31.265, 32.302], ["Suez", 29.966, 32.55], ["Mansoura", 31.041, 31.38],
    ["Luxor", 25.687, 32.639], ["Aswan", 24.089, 32.899]
  ]),
  country("Equatorial Guinea", "GQ", "240", [
    ["Malabo", 3.752, 8.774], ["Bata", 1.864, 9.765]
  ]),
  country("Eritrea", "ER", "291", [
    ["Asmara", 15.338, 38.932], ["Keren", 15.778, 38.451], ["Massawa", 15.609, 39.45]
  ]),
  country("Eswatini", "SZ", "268", [
    ["Mbabane", -26.306, 31.142], ["Manzini", -26.499, 31.38]
  ]),
  country("Ethiopia", "ET", "251", [
    ["Addis Ababa", 9.025, 38.747], ["Dire Dawa", 9.593, 41.866], ["Mekelle", 13.497, 39.476],
    ["Gondar", 12.6, 37.467], ["Hawassa", 7.062, 38.476], ["Bahir Dar", 11.594, 37.391]
  ]),
  country("Gabon", "GA", "241", [
    ["Libreville", 0.416, 9.467], ["Port-Gentil", -0.719, 8.782], ["Franceville", -1.633, 13.583]
  ]),
  country("Gambia", "GM", "220", [
    ["Banjul", 13.454, -16.579], ["Serekunda", 13.438, -16.678], ["Brikama", 13.267, -16.65]
  ]),
  country("Ghana", "GH", "233", [
    ["Accra", 5.556, -0.197], ["Kumasi", 6.688, -1.624], ["Tamale", 9.404, -0.839],
    ["Sekondi-Takoradi", 4.899, -1.76], ["Cape Coast", 5.106, -1.246], ["Tema", 5.669, -0.017],
    ["Sunyani", 7.339, -2.327]
  ]),
  country("Guinea", "GN", "224", [
    ["Conakry", 9.641, -13.578], ["Kankan", 10.385, -9.306], ["Nzerekore", 7.756, -8.818],
    ["Kindia", 10.057, -12.865]
  ]),
  country("Guinea-Bissau", "GW", "245", [
    ["Bissau", 11.864, -15.598], ["Bafata", 12.167, -14.667]
  ]),
  country("Kenya", "KE", "254", [
    ["Nairobi", -1.292, 36.822], ["Mombasa", -4.043, 39.668], ["Kisumu", -0.092, 34.768],
    ["Nakuru", -0.303, 36.08], ["Eldoret", 0.514, 35.27], ["Thika", -1.033, 37.069]
  ]),
  country("Lesotho", "LS", "266", [
    ["Maseru", -29.315, 27.487], ["Teyateyaneng", -29.147, 27.743]
  ]),
  country("Liberia", "LR", "231", [
    ["Monrovia", 6.301, -10.797], ["Gbarnga", 6.995, -9.472], ["Buchanan", 5.881, -10.046]
  ]),
  country("Libya", "LY", "218", [
    ["Tripoli", 32.888, 13.191], ["Benghazi", 32.117, 20.069], ["Misrata", 32.375, 15.093],
    ["Sabha", 27.038, 14.428]
  ]),
  country("Madagascar", "MG", "261", [
    ["Antananarivo", -18.879, 47.508], ["Toamasina", -18.149, 49.402], ["Antsirabe", -19.866, 47.033],
    ["Mahajanga", -15.717, 46.317]
  ]),
  country("Malawi", "MW", "265", [
    ["Lilongwe", -13.962, 33.774], ["Blantyre", -15.787, 35.006], ["Mzuzu", -11.466, 34.021]
  ]),
  country("Mali", "ML", "223", [
    ["Bamako", 12.639, -8.003], ["Sikasso", 11.318, -5.666], ["Mopti", 14.484, -4.183],
    ["Segou", 13.431, -6.266]
  ]),
  country("Mauritania", "MR", "222", [
    ["Nouakchott", 18.079, -15.979], ["Nouadhibou", 20.931, -17.035]
  ]),
  country("Mauritius", "MU", "230", [
    ["Port Louis", -20.161, 57.499], ["Curepipe", -20.316, 57.526], ["Quatre Bornes", -20.265, 57.479]
  ]),
  country("Morocco", "MA", "212", [
    ["Casablanca", 33.573, -7.59], ["Rabat", 34.021, -6.836], ["Marrakesh", 31.63, -7.981],
    ["Fes", 34.033, -5.0], ["Tangier", 35.759, -5.834], ["Agadir", 30.428, -9.598]
  ]),
  country("Mozambique", "MZ", "258", [
    ["Maputo", -25.966, 32.565], ["Matola", -25.962, 32.459], ["Beira", -19.843, 34.839],
    ["Nampula", -15.116, 39.267]
  ]),
  country("Namibia", "NA", "264", [
    ["Windhoek", -22.56, 17.084], ["Walvis Bay", -22.957, 14.505], ["Swakopmund", -22.679, 14.526]
  ]),
  country("Niger", "NE", "227", [
    ["Niamey", 13.512, 2.112], ["Zinder", 13.807, 8.988], ["Maradi", 13.5, 7.102]
  ]),
  country("Nigeria", "NG", "234", NIGERIA_STATES.flatMap(state => state.cities.map(city => [city.name, city.lat, city.lon]))),
  country("Rwanda", "RW", "250", [
    ["Kigali", -1.944, 30.062], ["Huye", -2.597, 29.739], ["Gisenyi", -1.703, 29.256],
    ["Musanze", -1.5, 29.635]
  ]),
  country("Sao Tome and Principe", "ST", "239", [
    ["Sao Tome", 0.337, 6.731]
  ]),
  country("Senegal", "SN", "221", [
    ["Dakar", 14.717, -17.467], ["Touba", 14.85, -15.883], ["Thies", 14.789, -16.926],
    ["Saint-Louis", 16.032, -16.489], ["Kaolack", 14.152, -16.072]
  ]),
  country("Seychelles", "SC", "248", [
    ["Victoria", -4.62, 55.455]
  ]),
  country("Sierra Leone", "SL", "232", [
    ["Freetown", 8.484, -13.23], ["Bo", 7.965, -11.738], ["Kenema", 7.877, -11.19]
  ]),
  country("Somalia", "SO", "252", [
    ["Mogadishu", 2.046, 45.318], ["Hargeisa", 9.56, 44.065], ["Bosaso", 11.284, 49.182],
    ["Kismayo", -0.358, 42.545]
  ]),
  country("South Africa", "ZA", "27", [
    ["Johannesburg", -26.204, 28.047], ["Cape Town", -33.925, 18.424], ["Durban", -29.859, 31.021],
    ["Pretoria", -25.746, 28.188], ["Port Elizabeth", -33.961, 25.602], ["Bloemfontein", -29.121, 26.214],
    ["East London", -33.015, 27.905]
  ]),
  country("South Sudan", "SS", "211", [
    ["Juba", 4.859, 31.582], ["Wau", 7.701, 27.99], ["Malakal", 9.533, 31.656]
  ]),
  country("Sudan", "SD", "249", [
    ["Khartoum", 15.5, 32.559], ["Omdurman", 15.644, 32.478], ["Port Sudan", 19.616, 37.216],
    ["Nyala", 12.049, 24.88], ["Kassala", 15.451, 36.4]
  ]),
  country("Tanzania", "TZ", "255", [
    ["Dar es Salaam", -6.792, 39.208], ["Dodoma", -6.163, 35.752], ["Arusha", -3.367, 36.683],
    ["Mwanza", -2.517, 32.9], ["Zanzibar City", -6.165, 39.199], ["Mbeya", -8.9, 33.45]
  ]),
  country("Togo", "TG", "228", [
    ["Lome", 6.125, 1.222], ["Sokode", 8.983, 1.133], ["Kara", 9.551, 1.186]
  ]),
  country("Tunisia", "TN", "216", [
    ["Tunis", 36.806, 10.181], ["Sfax", 34.74, 10.76], ["Sousse", 35.825, 10.637],
    ["Kairouan", 35.678, 10.096]
  ]),
  country("Uganda", "UG", "256", [
    ["Kampala", 0.313, 32.582], ["Gulu", 2.775, 32.299], ["Mbarara", -0.607, 30.655],
    ["Jinja", 0.424, 33.204], ["Mbale", 1.08, 34.175]
  ]),
  country("Zambia", "ZM", "260", [
    ["Lusaka", -15.417, 28.283], ["Kitwe", -12.802, 28.213], ["Ndola", -12.959, 28.637],
    ["Livingstone", -17.857, 25.854]
  ]),
  country("Zimbabwe", "ZW", "263", [
    ["Harare", -17.829, 31.053], ["Bulawayo", -20.15, 28.58], ["Mutare", -18.971, 32.67],
    ["Gweru", -19.45, 29.817]
  ])
];

export const AFRICA_CITIES = AFRICA_COUNTRIES.flatMap((item) =>
  item.cities.map((city) => ({
    name: city.name,
    lat: city.lat,
    lon: city.lon,
    country: item.name,
    countryCode: item.code,
    dial: item.dial
  }))
);

const COUNTRY_BY_CODE = new Map(AFRICA_COUNTRIES.map((item) => [item.code, item]));
const COUNTRY_BY_NAME = new Map(AFRICA_COUNTRIES.map((item) => [item.name.toLowerCase(), item]));

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function findCountry(value) {
  const needle = String(value || "").trim();
  if (!needle) return null;
  return COUNTRY_BY_CODE.get(needle.toUpperCase())
    || COUNTRY_BY_NAME.get(needle.toLowerCase())
    || AFRICA_COUNTRIES.find((item) => slugify(item.name) === slugify(needle))
    || null;
}

export function countryForCity(cityName) {
  const needle = slugify(cityName);
  const city = AFRICA_CITIES.find((item) => slugify(item.name) === needle);
  return city ? city.country : "";
}

export function countryCodeForCity(cityName) {
  const needle = slugify(cityName);
  const city = AFRICA_CITIES.find((item) => slugify(item.name) === needle);
  return city ? city.countryCode : "";
}

export function citiesForCountry(countryName) {
  const item = findCountry(countryName);
  return item ? item.cities : [];
}

// Keeps the Google Maps deep link accurate now that the directory is no longer
// Nigeria-only: the country is taken from the listing, not hardcoded.
export function googleMapsSearchUrl({ name, address, city, state, country }) {
  const countryLabel = findCountry(country)?.name || country || "";
  const query = [name, address, city, state, countryLabel].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

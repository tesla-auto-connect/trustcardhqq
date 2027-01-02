// Category-matched product catalogue: the part that keeps a shop from going
// live empty.
//
// Every business belongs to a niche (auto parts, phones, solar, electronics,
// fashion, building materials, provisions, services). For each niche this file
// holds a small set of real items with a Nigerian price band. A deterministic
// seed — the shop id — picks four to six of them and lands each price inside its
// band, so the same shop always gets the same catalogue and a backfill is a
// no-op the second time it runs.
//
// Nothing here touches the network: the caller writes the rows.

import { PRODUCT_PHOTOS } from "../product-photos.js";

export const AI_CATALOG_SOURCE = "ai_catalog";
export const AI_CATALOG_MIN = 3;
export const AI_CATALOG_MAX = 4;
// A price is rounded to this step so a generated row never reads like a
// spreadsheet ("₦18,437").
export const PRICE_STEP_NGN = 500;

const NICHE_AUTO_PARTS = "auto_parts";
const NICHE_PHONES = "phones";
const NICHE_SOLAR = "solar";
const NICHE_ELECTRONICS = "electronics";
const NICHE_FASHION = "fashion";
const NICHE_BEAUTY = "beauty";
const NICHE_BUILDING = "building";
const NICHE_PROVISIONS = "provisions";
const NICHE_HEALTH = "health";
const NICHE_FOOD = "food";
const NICHE_AGRO = "agro";
const NICHE_PROPERTY = "property";
const NICHE_FURNITURE = "furniture";
const NICHE_HOSPITALITY = "hospitality";
const NICHE_SERVICES = "services";
const NICHE_GENERAL = "general";

// Order matters and the boundaries matter more: a loose /car/ turns a carpenter
// into a spare-parts dealer, and a loose /salon/ turns a haulage company into a
// salon. The first rule that matches the category, name and tags wins, so the
// narrow trades are listed before the broad ones.
export const NICHE_RULES = Object.freeze([
  { niche: NICHE_HEALTH, patterns: [/pharmac|patent medicine|hospital|clinic|medical|diagnos|\boptical\b|\bdental\b|laborator|\blab\b|health/i] },
  // A POS or mobile-money agent is a counter service, not a phone shop.
  { niche: NICHE_SERVICES, patterns: [/\bpos\b|mobile money|payment agent/i] },
  { niche: NICHE_FOOD, patterns: [/restaurant|\bfood\b|bakery|\bbuka\b|kitchen|caterer|catering|\bcafe\b|eatery|bar ?& ?lounge/i] },
  { niche: NICHE_BEAUTY, patterns: [/\bsalon\b|barber|\bbarb|hair ?dress|\bhair\b|braid|weavon|\bwig|locs\b|\bgele\b|make-?up|beauty|\bnails?\b|\bspa\b|cosmetic/i] },
  // "Auto Spare Parts & Accessories" is a parts shop, so the auto rule comes
  // before the phone rule and the phone rule names phones only.
  { niche: NICHE_AUTO_PARTS, patterns: [/\bauto\b|spare ?part|motor ?cycle|motorcycle|\bcar\b|\bcars\b|tyre|\btire\b|mechanic|panel beat|vehicle|vulcaniz|\bkeke\b|rewire|car wash/i] },
  { niche: NICHE_SOLAR, patterns: [/solar|inverter|renewable|power solution|battery/i] },
  { niche: NICHE_PHONES, patterns: [/\bphones?\b|\bmobile\b|smartphone|\biphone\b|\bipad\b|tablet/i] },
  { niche: NICHE_ELECTRONICS, patterns: [/electronic|\bgadget|laptop|computer|\btv\b|television|fridge|freezer|generator|appliance|gaming|air ?condition|\bac\b|refrigerat|home theatre|sound system/i] },
  { niche: NICHE_FASHION, patterns: [/fashion|tailor|cloth|boutique|ankara|shoe|leather|\bbags?\b|\bwear\b/i] },
  { niche: NICHE_FURNITURE, patterns: [/carpent|furniture|\bwood|joinery|upholster/i] },
  { niche: NICHE_BUILDING, patterns: [/building|material|cement|tile|plumb|paint|hardware|roofing|timber|\bpop\b|aluminum|glass|welding|metal|borehole|water treatment|drilling/i] },
  { niche: NICHE_AGRO, patterns: [/agro|farm|poultry|livestock|\bfeed\b|fertiliz|hatcher|fish(?:ery|ing)?\b/i] },
  { niche: NICHE_PROPERTY, patterns: [/real estate|property|\bland\b|shortlet|apartment|housing|\brent\b/i] },
  { niche: NICHE_HOSPITALITY, patterns: [/hotel|guest ?house|lodge|resort|suite|event cent/i] },
  { niche: NICHE_PROVISIONS, patterns: [/provision|supermarket|grocery|\brice\b|market|\bkiosk\b/i] },
  { niche: NICHE_SERVICES, patterns: [/repair|service|logistics|dispatch|haulage|printing|photograph|consult|install|graphic|web develop|branding|\bbank|financ|insurance|school|academy|education|laundry|dry clean|security|cctv/i] }
]);

// City price factors. Lagos and Abuja carry a premium, the South-East hubs a
// discount, everything else trades at par. A shop with no known city pays the
// national band.
export const CITY_FACTORS = Object.freeze({
  lagos: 1.08,
  "port harcourt": 1.04,
  abuja: 1.08,
  kano: 1,
  ibadan: 1,
  benin: 1,
  onitsha: 0.96,
  nnewi: 0.95,
  aba: 0.95,
  owerri: 0.97,
  enugu: 0.97,
  uyo: 0.97,
  jos: 0.98,
  kaduna: 0.98
});

// `photo` names a real picture of that exact item (see product-photos.js), so a
// generated row never falls back to a keyword guess or a blank card.
//
// `price` pins the shelf price of a flagship item at today's Nigerian retail
// figure (a 6-piece pot set at ₦54,500, an 18" rechargeable fan at ₦68,000).
// The band still bounds it for the price tests and for shops that draw the item
// without the anchor.
const template = (title, condition, [low, high], description, photo, price = 0) =>
  ({ title, condition, band: [low, high], description, photo, price });

// The appliance shelf an electronics or home-goods shop in Nnewi, Lagos or Port
// Harcourt actually stands on. Prices are today's retail figures, pinned so the
// card can say "Items from ₦54,500" and be right.
const APPLIANCE_TEMPLATES = [
  template('18" rechargeable standing fan', "Brand New", [55000, 85000], '18-inch rechargeable standing fan with a solar panel input, LED light and USB charging, runs about eight hours per charge.', "appliances", 68000),
  template('16" solar rechargeable standing fan', "Brand New", [45000, 72000], '16-inch solar rechargeable fan with a 30W panel, runs through the light outage and charges the shop phone.', "appliances", 58000),
  template("Floor-standing water dispenser with cabinet", "Brand New", [110000, 165000], "Hot and cold floor-standing water dispenser with a storage cabinet underneath, bottle sold separately.", "appliances", 145000),
  template("6-piece stainless steel cooking pot set", "Brand New", [42000, 62000], "Six-piece stainless steel cooking pot set with lids and a steamer insert, heavy-gauge base for daily use.", "appliances", 54500)
];

export const CATALOG_TEMPLATES = Object.freeze({
  [NICHE_AUTO_PARTS]: [
    template("Front brake pad set (Toyota Corolla 2009–2019)", "Brand New", [8500, 18000], "Genuine front brake pad set, fits Toyota Corolla 2009–2019. Fitted in-shop with a brake fluid top-up.", "carParts"),
    template("Shock absorber pair (Honda Accord)", "Brand New", [22000, 45000], "Gas shock absorber pair for Honda Accord. Sold per pair, fitting available on site.", "carParts"),
    template("Car battery 75Ah maintenance-free", "Brand New", [65000, 110000], "75Ah maintenance-free battery with 12-month warranty. Old battery accepted in part exchange.", "carParts"),
    template("Engine oil 5W-30 (5 litres)", "Brand New", [18000, 35000], "Fully synthetic 5W-30 engine oil, 5-litre pack. Oil filter and labour quoted separately.", "carParts"),
    template("Headlamp assembly (Toyota Highlander)", "UK Used", [25000, 60000], "Clean UK-used headlamp assembly, tested before dispatch. Left or right side available.", "carParts"),
    template("Side mirror with indicator (Lexus RX350)", "UK Used", [12000, 25000], "Complete side mirror with indicator, plug-and-play connector. Specify the side when ordering.", "carParts")
  ],
  [NICHE_PHONES]: [
    template("iPhone 11 64GB", "UK Used", [285000, 360000], "UK-used iPhone 11, 64GB, battery health above 85%. Comes with a charger and a 7-day check warranty.", "smartphone"),
    template("Tecno Camon 20 (256GB)", "Brand New", [185000, 240000], "Brand-new Tecno Camon 20, 8GB RAM, 256GB storage, sealed with a one-year warranty.", "smartphone"),
    template("Infinix Hot 30 (128GB)", "Brand New", [150000, 190000], "Brand-new Infinix Hot 30, 128GB storage, 5000mAh battery, sealed carton.", "smartphone"),
    template("20,000mAh power bank", "Brand New", [18000, 35000], "Fast-charging 20,000mAh power bank with USB-C and dual USB-A outputs.", "charger"),
    template("65W fast charger with cable", "Brand New", [5000, 12000], "65W GaN fast charger with a braided USB-C cable, works with most Android and iPhone models.", "charger"),
    template("Wireless earbuds with charging case", "Brand New", [15000, 45000], "Bluetooth 5.3 earbuds with a charging case and touch controls. Tested before dispatch.", "electronics")
  ],
  [NICHE_SOLAR]: [
    template("1.5kVA pure sine wave inverter", "Brand New", [180000, 260000], "1.5kVA pure sine wave inverter for a small home or shop. Installation quoted separately.", "solar"),
    template("200Ah deep-cycle battery", "Brand New", [250000, 340000], "200Ah deep-cycle tubular battery for inverter systems, with a 12-month warranty.", "solar"),
    template("200W monocrystalline solar panel", "Brand New", [45000, 70000], "200W monocrystalline panel with mounting brackets and MC4 connectors.", "solar"),
    template("1kVA hybrid inverter with MPPT", "Brand New", [320000, 450000], "1kVA hybrid inverter with a built-in MPPT controller. Runs lights, fans and a TV.", "solar"),
    template("Solar street light 100W", "Brand New", [55000, 90000], "100W all-in-one solar street light with motion sensor and remote.", "solar"),
    template("Solar installation and wiring kit", "Brand New", [35000, 60000], "Cables, breakers, changeover switch and mounting hardware for a small installation.", "solar")
  ],
  [NICHE_ELECTRONICS]: [
    ...APPLIANCE_TEMPLATES,
    template("HP EliteBook 840 G6 (i5, 16GB, 512GB SSD)", "UK Used", [420000, 650000], "UK-used HP EliteBook, Core i5, 16GB RAM, 512GB SSD. Battery and keyboard tested.", "laptop"),
    template("Dell Latitude 7490 (i7, 16GB, 512GB SSD)", "UK Used", [380000, 580000], "UK-used Dell Latitude 7490, Core i7, 16GB RAM, 512GB SSD, backlit keyboard.", "laptop"),
    template('43" smart television', "Brand New", [220000, 320000], 'Brand-new 43-inch smart TV, full HD, with a wall bracket and one-year warranty.', "electronics"),
    template("2.5kVA petrol generator", "Brand New", [280000, 420000], "2.5kVA petrol generator, key start, low fuel consumption. Serviced before delivery.", "generator"),
    template("Double-door refrigerator 350L", "Brand New", [260000, 420000], "350-litre double-door refrigerator, frost free, with a two-year compressor warranty.", "appliances"),
    template("Bluetooth soundbar 120W", "Brand New", [45000, 85000], "120W soundbar with HDMI ARC and Bluetooth, remote included.", "electronics")
  ],
  // A salon sells services, not boxes. These are the bookings a Port Harcourt or
  // Lagos salon actually quotes today, hair included.
  [NICHE_BEAUTY]: [
    template("Knotless braids (hair included)", "Repair Service", [18000, 32000], "Knotless braids with the hair included, small or medium size. Booked in the salon, four to five hours.", "beauty", 22000),
    template("Boho locs installation (hair included)", "Repair Service", [26000, 32000], "Boho locs installed with curly ends, hair and styling included in the price.", "beauty", 32000),
    template("Wig installation and styling", "Repair Service", [18000, 30000], "Wig installation with a melted hairline, styling and a light trim included.", "beauty", 25000),
    template("Frontal wig install with baby hairs", "Repair Service", [22000, 32000], "Frontal installation with baby hairs, glued down and styled for the week.", "beauty", 30000),
    template("Gel manicure and pedicure", "Repair Service", [12000, 18000], "Gel manicure and pedicure with cuticle care and a colour of your choice.", "beauty", 15000),
    template("Bridal makeup and gele", "Repair Service", [40000, 90000], "Bridal makeup, gele tying and a touch-up kit for the wedding day.", "beauty", 45000)
  ],
  [NICHE_FASHION]: [
    template("Ankara fabric — 6 yards", "Brand New", [12000, 25000], "Premium Ankara wax print, 6 yards, colourfast and suitable for a full outfit.", "fashion"),
    template("Senator wear (two-piece)", "Brand New", [35000, 85000], "Tailored two-piece senator wear in your size. Made to measure in 3–5 days.", "fashion"),
    template("Italian leather shoes", "Brand New", [25000, 60000], "Genuine leather shoes, sizes 40–46, with a shoe bag.", "shoes"),
    template("Designer handbag", "Brand New", [18000, 45000], "Structured handbag with a detachable strap and dust bag.", "bags"),
    template("Ready-to-wear gown", "Brand New", [22000, 65000], "Ready-to-wear gown in sizes 8–16. Alteration available in-shop.", "fashion"),
    template("Bridal gele and makeup package", "Repair Service", [40000, 120000], "Gele tying, bridal makeup and touch-up kit for the wedding day.", "beauty")
  ],
  [NICHE_BUILDING]: [
    template("Dangote cement 50kg", "Brand New", [9500, 12500], "50kg bag of Dangote cement. Bulk orders delivered within the city.", "building"),
    template("12mm reinforcement rod (12m)", "Brand New", [12000, 18000], "12mm reinforcement rod, 12-metre length, from a certified mill.", "building"),
    template("POP cement 25kg", "Brand New", [6500, 9500], "25kg plaster of Paris cement for ceiling and wall finishing.", "building"),
    template("Floor tiles (per square metre)", "Brand New", [6000, 12000], "Porcelain floor tiles, 60x60cm, priced per square metre.", "building"),
    template("Emulsion paint 20 litres", "Brand New", [38000, 55000], "20-litre premium emulsion paint, covers about 120 square metres per coat.", "building"),
    template("PVC ceiling board (per piece)", "Brand New", [3500, 7000], "PVC ceiling board, 25cm x 5.95m, with matching trunking.", "building")
  ],
  [NICHE_PROVISIONS]: [
    template("Rice 50kg (long grain)", "Brand New", [62000, 85000], "50kg bag of long-grain parboiled rice, destoned and sealed.", "groceries"),
    template("Beans 50kg (brown)", "Brand New", [75000, 95000], "50kg bag of brown beans, cleaned and hand-sorted.", "groceries"),
    template("Palm oil 25 litres", "Brand New", [45000, 65000], "25-litre keg of red palm oil, pressed locally and filtered.", "groceries"),
    template("Garri 50kg (white)", "Brand New", [30000, 45000], "50kg bag of white garri, sieved and ready for the market.", "groceries"),
    template("Vegetable oil 25 litres", "Brand New", [38000, 55000], "25-litre jerrycan of refined vegetable oil.", "groceries"),
    template("Tomato paste carton (100 sachets)", "Brand New", [18000, 30000], "Carton of 100 sachets of concentrated tomato paste.", "groceries")
  ],
  // A carpenter quotes timber and upholstery by the piece.
  [NICHE_FURNITURE]: [
    template("6-seater dining set (mahogany)", "Brand New", [280000, 650000], "Solid mahogany dining table with six upholstered chairs, finished in a matte lacquer.", "furniture", 380000),
    template("Executive office desk (1.6m)", "Brand New", [180000, 420000], "1.6-metre executive desk with a side return, cable tray and two pedestals.", "furniture", 240000),
    template("3-door wardrobe with mirror", "Brand New", [150000, 350000], "Three-door wardrobe with a full-length mirror, hanging rail and two drawers.", "furniture", 210000),
    template("Upholstered 3-seater sofa", "Brand New", [220000, 520000], "Three-seater sofa built on a hardwood frame with high-density foam and removable covers.", "furniture", 295000),
    template("Bed frame and headboard (4.5 x 6)", "Brand New", [160000, 380000], "4.5 by 6 bed frame with a padded headboard and a slatted base. Mattress sold separately.", "furniture", 220000),
    template("Kitchen cabinet (per linear metre)", "Brand New", [75000, 180000], "Kitchen cabinet per linear metre with soft-close hinges, handles and a worktop quote.", "furniture", 110000)
  ],
  // A chemist sells medicines and first-aid, not flyers.
  [NICHE_HEALTH]: [
    template("Malaria rapid test kit", "Brand New", [2500, 6000], "Single-use malaria rapid diagnostic test kit with the buffer and lancet included.", "pharmacy", 3500),
    template("Digital blood pressure monitor (upper arm)", "Brand New", [22000, 45000], "Upper-arm blood pressure monitor with a large display and two-user memory.", "pharmacy", 29500),
    template("Vitamin C 1000mg (100 tablets)", "Brand New", [4500, 9500], "Immune support tablets, 100-count bottle, with a long expiry date.", "pharmacy", 6500),
    template("Home first-aid kit", "Brand New", [8500, 18000], "First-aid kit with gauze, plasters, antiseptic, gloves and a scissors in a zip pouch.", "pharmacy", 12000),
    template("Digital thermometer (infrared)", "Brand New", [6000, 14000], "Non-contact infrared thermometer with a one-second reading and fever alarm.", "pharmacy", 9500),
    template("Hand sanitizer 500ml (carton of 12)", "Brand New", [15000, 30000], "Carton of twelve 500ml 70% alcohol sanitizer bottles with pumps.", "pharmacy", 21000)
  ],
  // A kitchen quotes plates and platters, priced per head.
  [NICHE_FOOD]: [
    template("Jollof rice with chicken (per plate)", "Repair Service", [2500, 6000], "Smoky party jollof rice with grilled chicken and fried plantain, packed for takeaway.", "food", 3500),
    template("Fried rice with grilled chicken (per plate)", "Repair Service", [2800, 6500], "Fried rice with mixed vegetables, grilled chicken and coleslaw.", "food", 4000),
    template("Small chops platter (50 pieces)", "Repair Service", [18000, 45000], "Fifty-piece small chops platter: puff-puff, samosa, spring rolls, gizdodo and peppered chicken.", "food", 25000),
    template("Birthday cake (2kg, custom)", "Repair Service", [25000, 60000], "Custom 2kg buttercream cake with a message, ready in 48 hours.", "food", 32000),
    template("Continental breakfast (per plate)", "Repair Service", [3500, 8000], "Eggs, sausage, toast, baked beans and tea or coffee, served hot.", "food", 4500),
    template("Cooler of chapman (10 litres)", "Repair Service", [12000, 25000], "Ten-litre cooler of chilled chapman with fruit slices and ice.", "marketplace", 15000)
  ],
  [NICHE_AGRO]: [
    template("Layer feed (25kg bag)", "Brand New", [14000, 24000], "25kg bag of layers mash, milled for steady egg production.", "groceries", 18500),
    template("Broiler starter feed (25kg bag)", "Brand New", [15000, 26000], "25kg bag of broiler starter feed for the first three weeks.", "groceries", 19500),
    template("Day-old chicks (broiler, each)", "Brand New", [1500, 3500], "Day-old broiler chicks from a vaccinated hatchery, sold per chick in crates of 50.", "marketplace", 2500),
    template("Poultry drinker and feeder set", "Brand New", [6000, 16000], "One 10-litre drinker with two 5kg feeders for a small pen.", "marketplace", 9500),
    template("Layer cage (3-tier)", "Brand New", [120000, 220000], "Three-tier galvanised layer cage with feeders, drinkers and a dropping tray.", "marketplace", 165000),
    template("Fish feed 2mm (15kg bag)", "Brand New", [22000, 38000], "Floating pelleted catfish feed, 2mm, 15kg bag.", "groceries", 28000)
  ],
  [NICHE_PROPERTY]: [
    template("2-bedroom flat (per year, agency and legal fee)", "Repair Service", [450000, 1400000], "Two-bedroom flat with running water and prepaid meter. Rent covers a year, agency and agreement fees listed separately.", "building", 650000),
    template("Mini flat (per year)", "Repair Service", [350000, 900000], "Self-contained mini flat in a gated compound with parking and security.", "building", 480000),
    template("Shop space (per year)", "Repair Service", [250000, 900000], "Lock-up shop space on a busy road, tiled with a toilet and shutters.", "marketplace", 400000),
    template("Shortlet apartment (per night)", "Repair Service", [25000, 75000], "Furnished shortlet with air conditioning, WiFi, steady power and daily housekeeping.", "marketplace", 38000),
    template("Land survey and verification", "Repair Service", [120000, 350000], "Registered surveyor charting, beaconing and a search at the state land registry.", "building", 180000),
    template("Full house painting (3 bedrooms)", "Repair Service", [180000, 450000], "Surface preparation, screeding and two coats of emulsion for a three-bedroom home, paint included.", "building", 240000)
  ],
  [NICHE_HOSPITALITY]: [
    template("Standard room (per night)", "Repair Service", [18000, 45000], "Air-conditioned standard room with a Queen bed, DSTV, WiFi and breakfast for one.", "marketplace", 25000),
    template("Executive suite (per night)", "Repair Service", [35000, 80000], "Executive suite with a sitting area, work desk, WiFi and breakfast for two.", "marketplace", 48000),
    template("Event hall (per day, 200 guests)", "Repair Service", [180000, 500000], "Air-conditioned event hall for two hundred guests with chairs, tables and a generator.", "marketplace", 250000),
    template("Laundry service (per bag)", "Repair Service", [3000, 8000], "Wash, dry and iron for a standard bag, collected and returned within 48 hours.", "marketplace", 4500),
    template("Airport pickup (within the city)", "Repair Service", [12000, 30000], "Air-conditioned car with a driver for an airport pickup or a city run.", "marketplace", 18000),
    template("Conference room (per half day)", "Repair Service", [45000, 120000], "Conference room for twenty with a projector, screen, water and a standby generator.", "marketplace", 65000)
  ],
  [NICHE_SERVICES]: [
    template("Phone screen replacement (iPhone)", "Repair Service", [35000, 85000], "Original-quality screen replacement with a 30-day workmanship warranty.", "repair"),
    template("Laptop diagnosis and repair", "Repair Service", [15000, 45000], "Full diagnosis, cleaning and repair quote. Parts are quoted separately.", "laptop"),
    template("Braiding and styling (knotless)", "Repair Service", [15000, 35000], "Knotless braids including hair, finished in about four hours.", "beauty"),
    template("Same-day dispatch within the city", "Repair Service", [2500, 6000], "Same-day bike dispatch inside the city, tracked to the door.", "marketplace"),
    template("500 full-colour flyers", "Repair Service", [25000, 40000], "A5 full-colour flyers, 130gsm paper, ready in 48 hours.", "marketplace"),
    template("Event photography (half day)", "Repair Service", [60000, 150000], "Half-day event coverage with edited photos delivered in five days.", "electronics")
  ],
  [NICHE_GENERAL]: [
    ...APPLIANCE_TEMPLATES,
    template("Plastic storage chair (set of 4)", "Brand New", [22000, 45000], "Set of four stackable plastic chairs for events or a shop.", "furniture", 29500),
    template("Chest freezer 200L", "Brand New", [220000, 340000], "200-litre chest freezer with a fast-freeze mode and a two-year warranty.", "appliances"),
    template("Cordless drill kit", "Brand New", [45000, 85000], "18V cordless drill kit with two batteries and a 30-piece bit set.", "repair")
  ]
});

function textOf(business = {}) {
  const tags = Array.isArray(business?.tags) ? business.tags.join(" ") : business?.tags || "";
  const services = Array.isArray(business?.services) ? business.services.join(" ") : business?.services || "";
  return [business?.category, business?.subcategory, business?.name, tags, services]
    .filter(Boolean)
    .join(" ");
}

// The niche decides which templates a shop may draw from. A business with no
// recognisable words falls back to the general catalogue instead of guessing.
export function resolveNiche(business = {}) {
  const haystack = textOf(business);
  if (!haystack) return NICHE_GENERAL;
  for (const rule of NICHE_RULES) {
    if (rule.patterns.some(pattern => pattern.test(haystack))) return rule.niche;
  }
  return NICHE_GENERAL;
}

export function cityFactor(city = "") {
  const key = String(city || "").trim().toLowerCase();
  if (!key) return 1;
  return CITY_FACTORS[key] ?? 1;
}

// FNV-1a: small, stable and dependency-free. The same seed always yields the
// same sequence, which is what makes the backfill idempotent.
export function seedFrom(value = "") {
  let hash = 0x811c9dc5;
  const text = String(value);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// mulberry32: a 32-bit generator whose first draw is already well spread. An
// xorshift needs warm-up rounds before small seeds stop returning near-zero,
// which would pin every price to the bottom of its band.
export function createRandom(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function roundToStep(value, step = PRICE_STEP_NGN) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.max(step, Math.round(amount / step) * step);
}

// A band, the city factor and the seed decide the exact price. The band is the
// national range and the city factor slides the price inside it — up in Lagos,
// down in the South-East hubs — so a generated price is never absurd for the
// market it is quoted in and never leaves the band.
export function priceFor(band = [0, 0], { city = "", seed = 0, index = 0 } = {}) {
  const [low, high] = Array.isArray(band) ? band : [0, 0];
  const min = Math.max(PRICE_STEP_NGN, Number(low) || 0);
  const max = Math.max(min, Number(high) || min);
  const random = createRandom(seed + index * 7919);
  const factor = cityFactor(city);
  const position = Math.min(1, Math.max(0, random() * factor));
  const price = min + (max - min) * position;
  return Math.min(max, Math.max(min, roundToStep(price)));
}

// A flagship template carries today's shelf price; everything else is drawn
// from its band by the seed and the city factor.
export function templatePrice(item = {}, options = {}) {
  const anchor = Number(item?.price || 0);
  if (Number.isFinite(anchor) && anchor > 0) return roundToStep(anchor);
  return priceFor(item.band, options);
}

export function countFor(seed) {
  const random = createRandom(seed);
  const span = AI_CATALOG_MAX - AI_CATALOG_MIN + 1;
  return AI_CATALOG_MIN + Math.floor(random() * span);
}

// Fisher-Yates with the seeded generator: a stable subset, never a random one.
function pickTemplates(templates, seed, count) {
  const pool = templates.slice();
  const random = createRandom(seed + 104729);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return pool.slice(0, Math.min(count, pool.length));
}

// The rows the caller writes. `seed` and `source` make each row identifiable as
// generated, so a re-run can replace its own output and nothing else.
export function buildAiProducts({ business = {}, count = null, now = Date.now() } = {}) {
  const niche = resolveNiche(business);
  const templates = CATALOG_TEMPLATES[niche] || CATALOG_TEMPLATES[NICHE_GENERAL];
  const key = aiCatalogKey(business);
  const seed = seedFrom(key);
  const city = business?.city || business?.hub || "";
  const total = Math.max(AI_CATALOG_MIN, Math.min(AI_CATALOG_MAX, Number(count) || countFor(seed)));
  const picked = pickTemplates(templates, seed, total);
  return picked.map((item, index) => ({
    title: item.title,
    description: item.description,
    price: templatePrice(item, { city, seed, index }),
    category: business?.category || nicheLabel(niche),
    condition: item.condition,
    location: city,
    // A real photo of that exact item, so the card shows the product and not a
    // keyword guess or a blank frame.
    image: productPhotoFor(item.photo),
    photoKey: item.photo,
    niche,
    seed: key,
    source: AI_CATALOG_SOURCE,
    generatedAt: now
  }));
}

// The photo a template names, resolved to a shipped asset path. An unknown key
// falls back to the marketplace shot rather than an empty src.
export function productPhotoFor(key) {
  return PRODUCT_PHOTOS[key] || PRODUCT_PHOTOS.marketplace;
}

export function nicheLabel(niche) {
  const labels = {
    [NICHE_AUTO_PARTS]: "Auto Spare Parts & Accessories",
    [NICHE_PHONES]: "Phones & Gadgets",
    [NICHE_SOLAR]: "Solar & Inverters",
    [NICHE_ELECTRONICS]: "Electronics",
    [NICHE_BEAUTY]: "Hair Salon & Beauty",
    [NICHE_FASHION]: "Fashion & Tailoring",
    [NICHE_BUILDING]: "Building Materials",
    [NICHE_PROVISIONS]: "Provisions & Food",
    [NICHE_SERVICES]: "Services",
    [NICHE_GENERAL]: "General Goods"
  };
  return labels[niche] || labels[NICHE_GENERAL];
}

// The idempotency key: one shop, one generated catalogue.
export function aiCatalogKey(business = {}) {
  return String(business?.id || business?.slug || business?.name || "").trim().toLowerCase() || "unknown-shop";
}

// A row is ours when it carries the source marker or the seed of this shop.
export function isGeneratedProduct(product = {}, business = null) {
  const source = String(product?.source || product?.product_source || product?.data?.source || "");
  if (source === AI_CATALOG_SOURCE) return true;
  if (!business) return false;
  const seed = String(product?.ai_seed || product?.seed || "");
  return Boolean(seed) && seed === aiCatalogKey(business);
}

// Placeholder rows are what this module exists to replace: numbered titles, a
// price of ₦0/₦1, lorem text, or a duplicate of another row in the same shop.
export const PLACEHOLDER_TITLES = Object.freeze([
  /^(test|sample|demo|dummy|placeholder|item)\b/i,
  /^item\s*\d+$/i,
  /^(product|listing)\s*\d+$/i,
  /\blorem ipsum\b/i,
  /^n\/?a$/i
]);

export function isPlaceholderProduct(product = {}) {
  const title = String(product?.title || product?.name || "").trim();
  const description = String(product?.description || "").trim();
  const price = Number(product?.price ?? product?.data?.price ?? 0);
  if (!title) return true;
  if (PLACEHOLDER_TITLES.some(pattern => pattern.test(title))) return true;
  if (PLACEHOLDER_TITLES.some(pattern => pattern.test(description))) return true;
  if (!Number.isFinite(price) || price <= 1) return true;
  if (description.length < 20) return true;
  return false;
}

// The backfill plan: replace the shop's placeholder rows and top it up to a full
// generated catalogue. An already-correct shop returns an empty plan, which is
// what makes the job safe to run on every sign-in.
export function planCatalogBackfill({ business = {}, products = [], now = Date.now() } = {}) {
  const rows = Array.isArray(products) ? products : [];
  const generated = rows.filter(product => isGeneratedProduct(product, business));
  const placeholders = rows.filter(product => !isGeneratedProduct(product, business) && isPlaceholderProduct(product));
  const keep = rows.filter(product => !isGeneratedProduct(product, business) && !isPlaceholderProduct(product));
  const seed = seedFrom(aiCatalogKey(business));
  const wanted = Math.max(0, Math.min(AI_CATALOG_MAX, countFor(seed) - keep.length));
  // Placeholders poison the shelf: drop them and rebuild the generated rows in
  // one pass so the shop reads as one coherent catalogue.
  const rebuild = placeholders.length > 0;
  const catalogue = wanted > 0 ? buildAiProducts({ business, count: wanted, now }) : [];
  const existingTitles = new Set((rebuild ? [] : generated).map(row => String(row?.title || "").toLowerCase()));
  const create = rebuild ? catalogue : catalogue.filter(row => !existingTitles.has(row.title.toLowerCase()));
  const remove = rebuild ? [...generated, ...placeholders] : [];
  const topUp = !rebuild && create.length > 0;
  return {
    key: aiCatalogKey(business),
    remove: remove.map(product => String(product?.id || "")).filter(Boolean),
    create: topUp || rebuild ? create : [],
    keep: keep.length,
    changed: remove.length > 0 || (topUp || rebuild) && create.length > 0
  };
}

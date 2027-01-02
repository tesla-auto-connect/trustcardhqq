// Marketplace product photography.
//
// A card may never show a random landscape or a city skyline in place of the
// item, so every fallback here is a real photo of the same product family and
// is a stand-in for the shop's own photo. Photos live in /images/products and
// are square 900px JPEGs so one asset works in the grid, the gallery and the
// seller inventory thumbnails.

const PHOTO_BASE = "/images/products/";

export const PRODUCT_PHOTOS = Object.freeze({
  smartphone: `${PHOTO_BASE}photo-smartphone.jpg`,
  charger: `${PHOTO_BASE}photo-phone-charger.jpg`,
  laptop: `${PHOTO_BASE}photo-laptop.jpg`,
  solar: `${PHOTO_BASE}photo-solar.jpg`,
  carParts: `${PHOTO_BASE}corolla-front-bumper.jpg`,
  fashion: `${PHOTO_BASE}photo-fashion.jpg`,
  shoes: `${PHOTO_BASE}photo-shoes.jpg`,
  bags: `${PHOTO_BASE}photo-bags.jpg`,
  furniture: `${PHOTO_BASE}photo-furniture.jpg`,
  generator: `${PHOTO_BASE}photo-generator.jpg`,
  electronics: `${PHOTO_BASE}photo-electronics.jpg`,
  appliances: `${PHOTO_BASE}photo-appliances.jpg`,
  building: `${PHOTO_BASE}photo-building.jpg`,
  food: `${PHOTO_BASE}photo-food.jpg`,
  beauty: `${PHOTO_BASE}photo-beauty.jpg`,
  groceries: `${PHOTO_BASE}photo-groceries.jpg`,
  pharmacy: `${PHOTO_BASE}photo-pharmacy.jpg`,
  repair: `${PHOTO_BASE}photo-repair.jpg`,
  marketplace: `${PHOTO_BASE}photo-marketplace.jpg`
});

// A shipped photo is still a stand-in on the row, but the card no longer paints
// a placeholder chip over it: every listing shows its picture cleanly and the
// generator replaces stand-ins with real shop photography over time.

// Hosts that serve a different picture every time. A listing that still points
// at one of them has no photo of the actual item.
const PLACEHOLDER_HOSTS = [
  "picsum.photos",
  "placehold.co",
  "placeholder.com",
  "loremflickr.com",
  "dummyimage.com",
  "source.unsplash.com",
  "placeimg.com",
  "lorempixel.com"
];

const KEYWORD_PHOTOS = [
  [["generator", "gen set", "gen-set", "power plant"], "generator"],
  [["solar", "inverter", "battery", "batteries", "solar panel", "power station", "ups"], "solar"],
  [["iphone", "ipad", "samsung", "tecno", "infinix", "itel", "oppo", "redmi", "poco", "smartphone", "handset", "mobile phone", "phone"], "smartphone"],
  [["charger", "charging", "power bank", "powerbank", "usb cable", "adapter", "cable"], "charger"],
  [["laptop", "macbook", "notebook", "computer", "desktop", "monitor", "printer", "dell", "lenovo", "asus", "acer", "hp"], "laptop"],
  [["tyre", "tire", "bumper", "headlight", "spare part", "auto part", "brake", "engine", "radiator", "exhaust", "car part", "windscreen"], "carParts"],
  [["ankara", "dress", "gown", "kaftan", "agbada", "shirt", "trouser", "fabric", "tailor", "fashion", "clothing", "sewing"], "fashion"],
  [["shoe", "shoes", "sneaker", "sandal", "slipper", "footwear", "boot"], "shoes"],
  [["bag", "handbag", "purse", "luggage", "backpack", "wallet"], "bags"],
  [["furniture", "chair", "table", "sofa", "bed", "cabinet", "wardrobe", "carpentry", "shelf", "dining set"], "furniture"],
  [["television", "tv", "speaker", "sound system", "headphone", "earphone", "gadget", "electronics", "camera", "playstation", "console"], "electronics"],
  [["refrigerator", "fridge", "freezer", "air conditioner", "washing machine", "microwave", "blender", "cooker", "appliance"], "appliances"],
  [["cement", "tile", "paint", "block", "iron rod", "plumbing", "roofing", "building material", "sand", "gravel", "borehole"], "building"],
  [["jollof", "rice", "catering", "restaurant", "cake", "pastry", "stew", "chicken", "fish", "bakery", "food"], "food"],
  [["wig", "hair", "salon", "makeup", "cosmetic", "beauty", "barber", "nails", "skincare"], "beauty"],
  [["grocery", "groceries", "provision", "supermarket", "palm oil", "beans", "garri", "market"], "groceries"],
  [["drug", "drugs", "medicine", "pharmacy", "chemist", "supplement"], "pharmacy"],
  [["repair", "mechanic", "installation", "maintenance", "technician", "workshop", "service"], "repair"]
].map(([words, key]) => [words.map(word => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i")), key]);

function usablePhoto(value) {
  const src = String(value || "").trim();
  if (!src) return "";
  if (src.startsWith("data:image/")) return src;
  if (src.startsWith("/")) return PLACEHOLDER_HOSTS.some(host => src.includes(host)) ? "" : src;
  if (!/^https?:\/\//i.test(src)) return "";
  try {
    const host = new URL(src).hostname.toLowerCase();
    if (PLACEHOLDER_HOSTS.some(placeholder => host === placeholder || host.endsWith(`.${placeholder}`))) return "";
    return src;
  } catch (error) {
    return "";
  }
}

// The photo the seller actually uploaded, if any.
export function uploadedProductPhoto(product = {}) {
  const single = ["image", "imageUrl", "image_url", "photo", "photoUrl", "thumbnail", "thumbnailUrl"];
  for (const key of single) {
    const src = usablePhoto(product?.[key]);
    if (src) return src;
  }
  for (const key of ["images", "image_urls", "photos"]) {
    const list = Array.isArray(product?.[key]) ? product[key] : [];
    for (const entry of list) {
      const src = usablePhoto(entry);
      if (src) return src;
    }
  }
  return "";
}

export function productPhotoKey(product = {}) {
  const tags = Array.isArray(product?.tags) ? product.tags.join(" ") : product?.tags;
  const services = Array.isArray(product?.services) ? product.services.join(" ") : product?.services;
  // The title and category name the item; a description can mention anything
  // ("5-hour battery" on a laptop), so it is only consulted when they miss.
  const primary = [product?.title, product?.name, product?.category, product?.subcategory, tags, services]
    .filter(Boolean).join(" ").toLowerCase();
  const secondary = String(product?.description || "").toLowerCase();
  for (const haystack of [primary, secondary]) {
    if (!haystack) continue;
    for (const [patterns, key] of KEYWORD_PHOTOS) {
      if (patterns.some(pattern => pattern.test(haystack))) return key;
    }
  }
  return "marketplace";
}

export function sampleProductPhoto(product = {}) {
  return PRODUCT_PHOTOS[productPhotoKey(product)] || PRODUCT_PHOTOS.marketplace;
}

// { src, sample }: sample is true whenever the picture is a stand-in and the
// card must say so.
export function productPhotoSource(product = {}) {
  const uploaded = uploadedProductPhoto(product);
  // A shipped photo can sit on the row (the catalogue backfill writes it), but
  // it is still a stand-in for the vendor's own item, so the card says so.
  if (uploaded) return { src: uploaded, sample: uploaded.startsWith(PHOTO_BASE) };
  return { src: sampleProductPhoto(product), sample: true };
}



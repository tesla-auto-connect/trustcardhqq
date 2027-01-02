// Photorealistic listing photos for shops that have none.
//
// The prompt is the whole product here: a generated photo has to read as a
// candid smartphone snapshot taken inside the shop that is selling the item, in
// that shop's own city, or a buyer spots the stock-photo look and stops trusting
// the listing. Everything in this module is pure, so the Node test suite
// exercises exactly the prompt the Edge Function sends.

export const IMAGE_BUCKET = "listing-images";
export const IMAGE_MODEL = "gpt-image-1";
export const IMAGE_SIZE = "1024x1024";

// A vendor upload is the seller's own photo: never replace it.
export function isVendorUpload(image = "") {
  const src = String(image || "").trim();
  return /^data:image\//i.test(src) || /^https?:\/\//i.test(src);
}

// The object path is stable per listing, so a second run overwrites the same
// file instead of piling up orphans in the bucket.
export function imageObjectPath(listingId = "") {
  const id = String(listingId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 120);
  return `ai/${id || "listing"}.png`;
}

// A listing re-uses its saved photo until the item itself changes.
export function shouldGenerate(product = {}, { force = false } = {}) {
  if (force) return true;
  if (product?.aiImage?.url) return false;
  if (isVendorUpload(product?.image_url || product?.image)) return false;
  if (isVendorUpload(Array.isArray(product?.image_urls) ? product.image_urls[0] : "")) return false;
  return true;
}

// The scene has to be specific: a real shop floor, real light, real clutter.
// "Studio render", "3D" and "floating product on white" are what produce the
// plastic look this function exists to avoid.
export function buildImagePrompt(product = {}, business = {}) {
  const title = String(product?.title || product?.name || "the item").trim();
  const category = String(product?.category || business?.category || "general goods").trim();
  const city = String(business?.city || business?.hub || product?.city || "a Nigerian city").trim();
  const state = String(business?.state || product?.state || "").trim();
  const place = state && state.toLowerCase() !== city.toLowerCase() ? `${city}, ${state}` : city;
  const shop = String(business?.name || "").trim();
  const shopLine = shop ? ` The shop is called "${shop}".` : "";
  const condition = String(product?.condition || "").trim();

  return [
    `A candid smartphone photograph of ${title.toLowerCase()} for sale inside a real small retail shop in ${place}, Nigeria.`,
    `It is a ${category.toLowerCase()} business.${shopLine}`,
    condition ? `The item on display is ${condition.toLowerCase()}.` : "",
    "Shot hand-held on an ordinary Android phone, slightly off-centre, arm's-length framing, natural indoor lighting: mixed fluorescent tube light and daylight from the open shop front, soft shadows, a little glare on the floor tiles.",
    `Show the real shop around the item: tiled or terrazzo floor, wooden or metal shelving, other stock stacked behind, a hand-written price tag, a plastic stool or a counter, a fan cable or an electrical socket, the everyday clutter of a working ${place} shop.`,
    "Honest colours, mild sensor noise, slight motion blur, the 4:3 framing of a phone camera.",
    "It must look like a genuine photo a shop owner snapped to send a customer on WhatsApp.",
    "Not a product render, not a 3D model, not a glossy studio shot, not a white-background cut-out, no floating objects, no perfect reflections, no stock-photo staging, no luxury showroom.",
    "No text overlays, no watermarks, no logos, no badges, no price graphics, and no 'sample photo' or 'AI' label burned into the image."
  ].filter(Boolean).join(" ");
}

// What the browser and the row receive: the durable public URL and how it was made.
export function generatedImageRecord({ url, model = IMAGE_MODEL, listingId = "", now = new Date() } = {}) {
  const src = String(url || "").trim();
  if (!src) throw new Error("A generated image needs its public URL.");
  return {
    url: src,
    model,
    listingId: String(listingId || "").trim(),
    generatedAt: now instanceof Date ? now.toISOString() : String(now),
    source: "ai_generated"
  };
}

// The product patch the function writes back. `image_url` is what every card
// reads, `image_urls[0]` is what the gallery reads, and `aiImage` marks the row
// so a normal page load never regenerates it.
export function listingImagePatch(record, existing = {}) {
  const urls = Array.isArray(existing?.image_urls) ? existing.image_urls.filter(Boolean) : [];
  const rest = urls.filter(url => url !== record.url);
  return {
    image_url: record.url,
    image_urls: [record.url, ...rest].slice(0, 6),
    image: record.url,
    aiImage: record,
    image_generated_at: record.generatedAt
  };
}

export function openAiImageRequest(prompt, { model = IMAGE_MODEL, size = IMAGE_SIZE } = {}) {
  return {
    model,
    prompt: String(prompt || "").slice(0, 3800),
    size,
    n: 1
  };
}

// gpt-image-1 replies with base64, dall-e-3 with a temporary URL. The caller
// needs bytes either way, so both shapes resolve to one of the two.
export function readImageResult(payload = {}) {
  const first = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!first) throw new Error("The image service returned no picture.");
  if (typeof first.b64_json === "string" && first.b64_json) {
    return { kind: "base64", value: first.b64_json };
  }
  if (typeof first.url === "string" && first.url) {
    return { kind: "url", value: first.url };
  }
  throw new Error("The image service returned no picture.");
}

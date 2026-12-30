// Optional zero-cost vendor feed sync. Reads one public RSS/Atom feed or a JSON
// array of items and upserts the products into public.products through the
// Supabase REST API. It writes nothing unless VENDOR_FEED_URL and
// VENDOR_FEED_BUSINESS_ID are set, so the scheduled workflow stays green on a
// fresh fork.
//
//   VENDOR_FEED_URL=https://shop.example/feed.xml \
//   VENDOR_FEED_BUSINESS_ID=<business id> \
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-vendor-feed.mjs [--dry-run]
import { parseProductMetadata, productPriceFromText } from "./product-import.mjs";

const supabaseUrl = process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const feedUrl = process.env.VENDOR_FEED_URL || "";
const businessId = process.env.VENDOR_FEED_BUSINESS_ID || "";
const dryRun = process.argv.includes("--dry-run");
const MAX_ITEMS = 100;

function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .trim();
}

function tagText(block, tag) {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  return match ? decodeXml(match[1]) : "";
}

function tagAttribute(block, tag, attribute) {
  const match = new RegExp(`<${tag}\\b[^>]*\\b${attribute}=["']([^"']+)["'][^>]*>`, "i").exec(block);
  return match ? decodeXml(match[1]) : "";
}

export function parseFeed(text, contentType = "") {
  const body = String(text || "").trim();
  if (!body) return [];
  if (/json/i.test(contentType) || body.startsWith("[") || body.startsWith("{")) {
    const parsed = JSON.parse(body);
    const items = Array.isArray(parsed) ? parsed : parsed.items || parsed.products || [];
    return items.map(item => ({
      title: String(item.title || item.name || ""),
      description: String(item.description || item.summary || ""),
      link: String(item.link || item.url || ""),
      image: String(item.image || item.image_url || item.thumbnail || ""),
      price: productPriceFromText(item.price ?? item.amount ?? "")
    }));
  }
  const blocks = body.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  return blocks.map(block => ({
    title: tagText(block, "title"),
    description: tagText(block, "description") || tagText(block, "summary") || tagText(block, "content"),
    link: tagText(block, "link") || tagAttribute(block, "link", "href"),
    image: tagAttribute(block, "enclosure", "url") || tagAttribute(block, "media:content", "url") || tagAttribute(block, "media:thumbnail", "url"),
    price: productPriceFromText(tagText(block, "g:price") || tagText(block, "price"))
  }));
}

// The feed rarely carries OpenGraph tags, so the product page is read when the
// item itself is thin.
async function enrich(item) {
  if (!item.link || (item.title && item.image && item.price)) return item;
  try {
    const response = await fetch(item.link, { headers: { "user-agent": "SwiftFindHQ-feed/1.0" } });
    if (!response.ok) return item;
    const meta = parseProductMetadata(await response.text(), item.link);
    return {
      title: item.title || meta.title,
      description: item.description || meta.description,
      link: item.link,
      image: item.image || meta.image,
      price: item.price || meta.price
    };
  } catch {
    return item;
  }
}

function productRow(item, index) {
  const slug = String(item.link || item.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const id = `feed-${businessId}-${slug || index}`.slice(0, 120);
  return {
    id,
    data: {
      business_id: businessId,
      sellerUid: "",
      title: item.title.slice(0, 120),
      name: item.title.slice(0, 120),
      description: item.description.slice(0, 2000),
      category: "Imported feed",
      condition: "Brand New",
      price: item.price,
      currency: "NGN",
      image_url: item.image,
      image_urls: item.image ? [item.image] : [],
      source_url: item.link,
      status: "active",
      in_stock: true,
      moderation_reasons: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }
  };
}

async function upsert(rows) {
  const response = await fetch(`${supabaseUrl}/rest/v1/products?on_conflict=id`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=minimal"
    },
    body: JSON.stringify(rows)
  });
  if (!response.ok) throw new Error(`Supabase REST ${response.status}: ${await response.text()}`);
}

async function main() {
  if (!feedUrl || !businessId) {
    console.log("VENDOR_FEED_URL or VENDOR_FEED_BUSINESS_ID is not set; nothing to sync.");
    return;
  }
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required to write products.");
  const response = await fetch(feedUrl, { headers: { "user-agent": "SwiftFindHQ-feed/1.0" } });
  if (!response.ok) throw new Error(`Feed ${response.status}: ${await response.text()}`);
  const items = parseFeed(await response.text(), response.headers.get("content-type") || "").slice(0, MAX_ITEMS);
  const rows = [];
  for (const item of items) {
    const complete = await enrich(item);
    if (!complete.title || !complete.image || !complete.price) continue;
    rows.push(productRow(complete, rows.length));
  }
  console.log(`${items.length} feed item(s), ${rows.length} postable product(s).`);
  if (!rows.length) return;
  if (dryRun) {
    console.log(JSON.stringify(rows.map(row => row.data.title), null, 2));
    return;
  }
  await upsert(rows);
  console.log(`Upserted ${rows.length} product(s) for business ${businessId}.`);
}

if (process.argv[1] && process.argv[1].endsWith("import-vendor-feed.mjs")) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

// Shared by the dashboard "Paste product link" importer and the node:test suite.
// Pure string work only: no fetch, no DOM, so the same parser runs in the
// browser and under node.

const MAX_TITLE = 120;
const MAX_DESCRIPTION = 2000;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  middot: "\u00b7"
};

export function decodeHtmlEntities(value) {
  return String(value || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
    const key = String(code).toLowerCase();
    if (NAMED_ENTITIES[key]) return NAMED_ENTITIES[key];
    const point = key.startsWith("#x") ? parseInt(key.slice(2), 16) : key.startsWith("#") ? parseInt(key.slice(1), 10) : NaN;
    if (!Number.isFinite(point)) return match;
    try {
      return String.fromCodePoint(point);
    } catch {
      return match;
    }
  });
}

// A pasted link is either complete ("https://shop.ng/p/1") or bare
// ("jumia.com.ng/x"), and it must never become a javascript: or data: fetch.
export function normalizeProductLink(raw) {
  const value = String(raw || "").trim().replace(/^["'<]+|["'>]+$/g, "");
  if (!value) return "";
  if (/^(javascript|data|file|blob|vbscript):/i.test(value)) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return "";
  }
  if (!/^https?:$/.test(parsed.protocol)) return "";
  if (!parsed.hostname || !parsed.hostname.includes(".")) return "";
  return parsed.href;
}

// The browser cannot read another origin, so the import walks the direct URL
// first and then a keyless CORS mirror. Both are free; the last one wraps the
// page in JSON.
export function productImportFetchUrls(raw) {
  const target = normalizeProductLink(raw);
  if (!target) return [];
  const encoded = encodeURIComponent(target);
  return [
    target,
    `https://api.allorigins.win/raw?url=${encoded}`,
    `https://api.allorigins.win/get?url=${encoded}`
  ];
}

export function productImportPayloadText(url, body) {
  if (/api\.allorigins\.win\/get\?/.test(String(url || ""))) {
    try {
      return String(JSON.parse(String(body || "{}"))?.contents || "");
    } catch {
      return "";
    }
  }
  return String(body || "");
}

function readAttributes(tag) {
  const attributes = {};
  const regex = /([a-zA-Z:@.-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match;
  while ((match = regex.exec(tag))) {
    attributes[match[1].toLowerCase()] = decodeHtmlEntities(match[3] ?? match[4] ?? match[5] ?? "");
  }
  return attributes;
}

export function metaContentMap(html) {
  const map = new Map();
  const regex = /<meta\b[^>]*>/gi;
  let match;
  while ((match = regex.exec(String(html || "")))) {
    const attributes = readAttributes(match[0]);
    const key = String(attributes.property || attributes.name || attributes.itemprop || "").toLowerCase().trim();
    if (key && attributes.content && !map.has(key)) map.set(key, attributes.content);
  }
  return map;
}

function jsonLdNodes(html) {
  const nodes = [];
  const regex = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(String(html || "")))) {
    let parsed;
    try {
      parsed = JSON.parse(match[1].trim());
    } catch {
      continue;
    }
    const stack = [parsed];
    while (stack.length) {
      const node = stack.shift();
      if (!node || typeof node !== "object") continue;
      if (!Array.isArray(node)) nodes.push(node);
      Object.values(node).forEach(child => {
        if (child && typeof child === "object") stack.push(child);
      });
    }
  }
  return nodes;
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).find(Boolean) || "";
  if (value && typeof value === "object") return textOf(value.url || value.contentUrl || value["@id"] || "");
  return "";
}

function collapse(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function firstText(...values) {
  for (const value of values) {
    const text = collapse(typeof value === "string" ? decodeHtmlEntities(value) : textOf(value));
    if (text) return text;
  }
  return "";
}

// A listing may not carry links, phone numbers or an off-platform payment
// pitch, so imported copy is scrubbed before it reaches the form.
function stripListingContact(text) {
  return collapse(
    String(text || "")
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ")
      .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/gi, " ")
      .replace(/\+?\d[\d\s()-]{9,}\d/g, " ")
  );
}

function clip(text, max) {
  const value = collapse(text);
  if (!value) return "";
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > max * 0.6 ? cut.slice(0, boundary) : cut).trimEnd()}\u2026`;
}

export function productPriceFromText(value) {
  const digits = String(value || "").replace(/[^\d.]/g, "");
  if (!digits) return 0;
  const amount = Math.round(Number.parseFloat(digits));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function resolveImageUrl(value, baseUrl) {
  const raw = collapse(value);
  if (!raw) return "";
  try {
    return new URL(raw, baseUrl || undefined).href;
  } catch {
    return /^https?:\/\//i.test(raw) ? raw : "";
  }
}

function titleTag(html) {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ""));
  return match ? decodeHtmlEntities(match[1]) : "";
}

export function parseProductMetadata(html, baseUrl = "") {
  const source = String(html || "");
  const meta = metaContentMap(source);
  const nodes = jsonLdNodes(source);
  const product = nodes.find(node => /product/i.test(String(node["@type"] || ""))) || nodes[0] || {};
  const offers = Array.isArray(product.offers) ? product.offers[0] : product.offers;

  const title = firstText(meta.get("og:title"), meta.get("twitter:title"), meta.get("title"), product.name, titleTag(source));
  const description = firstText(
    meta.get("og:description"),
    meta.get("twitter:description"),
    meta.get("description"),
    product.description
  );
  const image = resolveImageUrl(
    firstText(
      meta.get("og:image:secure_url"),
      meta.get("og:image"),
      meta.get("og:image:url"),
      meta.get("twitter:image"),
      meta.get("twitter:image:src"),
      product.image
    ),
    baseUrl
  );
  const price = productPriceFromText(
    firstText(
      meta.get("product:price:amount"),
      meta.get("og:price:amount"),
      meta.get("price"),
      offers?.price,
      offers?.lowPrice,
      product.price
    )
  );

  return {
    title: clip(stripListingContact(title), MAX_TITLE),
    description: clip(stripListingContact(description), MAX_DESCRIPTION),
    image,
    price
  };
}

// Catalogue domain: directory filters, row merging and the cached page loader.
//
// The directory used to fetch on every filter change and merge rows inline in
// owner.js. Both live here now so the behaviour is testable without a DOM:
//
//   * `normaliseFilters` turns the live route + search box into one shape, and
//     that shape is the cache key.
//   * `mergeListings` de-duplicates by slug and prefers a live row over a
//     static fallback row.
//   * `createCatalogueClient` wraps the Supabase page reader with a TTL cache
//     and in-flight de-duplication, so /onitsha → /lagos → /onitsha and a
//     double-tap on a filter cost one request instead of three.
//   * The same client holds an optimistic buffer: a row the vendor just posted
//     is painted immediately and confirmed (or dropped) when the write lands,
//     so a listing never waits on a round trip to appear.

import { validateBusiness, validateDirectoryFilters } from "./contracts.mjs";

export const CATALOGUE_TTL_MS = 60 * 1000;

export function catalogueKey(filters = {}) {
  const checked = validateDirectoryFilters(filters).value;
  return [
    checked.search,
    checked.country,
    checked.state,
    checked.city,
    checked.category,
    checked.categories.join("|"),
    checked.offset,
    checked.pageSize
  ].join("~");
}

export function normaliseFilters({ route = {}, search = "", categories = [], offset = 0, pageSize = 24 } = {}) {
  return validateDirectoryFilters({
    search,
    country: route.country || "",
    state: route.city ? "" : (route.state || ""),
    city: route.city || "",
    category: route.category || "",
    categories,
    offset,
    pageSize
  }).value;
}

export function listingSlug(item = {}) {
  return String(item.slug || "").toLowerCase() || String(item.name || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// A live row always wins over the static fallback for the same shop, whichever
// order the two arrive in.
export function mergeListings(existing = [], incoming = []) {
  const bySlug = new Map();
  for (const item of [...(existing || []), ...(incoming || [])]) {
    if (!item || (!item.id && !item.slug && !item.name)) continue;
    const key = listingSlug(item) || String(item.id || item.name);
    const previous = bySlug.get(key);
    if (!previous || (previous.static && !item.static)) bySlug.set(key, item);
  }
  return [...bySlug.values()];
}

// A row is kept in the shape the renderer already reads (`trust_status`,
// `is_top_verified`, …); only the identity fields are filled when a source omits
// them. Rows with no usable name are rejected instead of painted as blanks.
export function acceptRows(input) {
  const list = Array.isArray(input) ? input : [];
  const rows = [];
  const rejected = [];
  for (const row of list) {
    const checked = validateBusiness(row);
    if (!checked.ok) {
      rejected.push(checked.issues.join(","));
      continue;
    }
    rows.push({
      ...row,
      id: row.id || checked.value.id,
      slug: row.slug || checked.value.slug,
      city: row.city || checked.value.city,
      hub: row.hub || checked.value.hub,
      whatsapp: row.whatsapp || checked.value.whatsapp,
      phone: row.phone || checked.value.phone
    });
  }
  return { rows, rejected };
}

export function createCatalogueClient({
  fetchPage,
  now = () => Date.now(),
  ttlMs = CATALOGUE_TTL_MS,
  maxEntries = 40,
  logger = null
} = {}) {
  if (typeof fetchPage !== "function") throw new TypeError("createCatalogueClient needs a fetchPage function");

  const cache = new Map();
  const inFlight = new Map();
  // temp id → row, oldest first. Rows live here only until the write settles.
  const optimistic = new Map();
  const stats = { hits: 0, misses: 0, deduped: 0, failed: 0, optimistic: 0 };

  function remember(key, value) {
    cache.delete(key);
    cache.set(key, { value, at: now() });
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return value;
  }

  function peek(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (now() - entry.at > ttlMs) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  function withPending(result, filters, cached) {
    const pending = pendingRowsFor(filters);
    if (!pending.length) return { ...result, cached };
    const seen = new Set(pending.map((row) => String(row.id || "")));
    const rows = [...pending, ...result.rows.filter((row) => !seen.has(String(row.id || "")))];
    return { ...result, rows, total: Math.max(result.total, rows.length), cached };
  }

  // `fresh: true` skips the read-through cache but still joins a request that is
  // already on the wire, so a retry cannot double-charge the database.
  // A pending row belongs on the page it would be fetched on: first page only,
  // and only when it matches the filters the visitor is looking at.
  function pendingRowsFor(filters) {
    if (Number(filters.offset) > 0) return [];
    const city = String(filters.city || "").toLowerCase();
    const category = String(filters.category || "").toLowerCase();
    const search = String(filters.search || "").toLowerCase();
    const wanted = new Set((filters.categories || []).map((value) => String(value).toLowerCase()));
    return [...optimistic.values()].filter((row) => {
      if (city && String(row.city || "").toLowerCase() !== city) return false;
      if (category && String(row.category || "").toLowerCase() !== category) return false;
      if (wanted.size && !wanted.has(String(row.category || "").toLowerCase())) return false;
      if (search) {
        const haystack = `${row.title || row.name || ""} ${row.category || ""} ${row.description || ""}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
  }

  async function page(filters = {}, { fresh = false } = {}) {
    const checked = validateDirectoryFilters(filters).value;
    const key = catalogueKey(checked);
    if (!fresh) {
      const cached = peek(key);
      if (cached) {
        stats.hits += 1;
        return withPending(cached, checked, true);
      }
    }
    const pending = inFlight.get(key);
    if (pending) {
      stats.deduped += 1;
      return pending;
    }
    stats.misses += 1;
    const request = (async () => {
      const raw = await fetchPage(checked);
      const { rows, rejected } = acceptRows(raw?.rows || raw || []);
      if (rejected.length) logger?.warn("catalogue.rows_rejected", { rejected: rejected.slice(0, 5), count: rejected.length });
      const result = {
        rows,
        total: Math.max(rows.length, Number(raw?.total) || 0),
        filters: checked
      };
      remember(key, result);
      return withPending(result, checked, false);
    })().catch((error) => {
      stats.failed += 1;
      logger?.warn("catalogue.page_failed", { key, message: error?.message || String(error) });
      throw error;
    }).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, request);
    return request;
  }

  return {
    page,
    key: catalogueKey,
    peek: (filters) => peek(catalogueKey(filters)),
    invalidate(filters) {
      if (filters === undefined) cache.clear();
      else cache.delete(catalogueKey(filters));
    },
    // Optimistic rows: painted now, settled or dropped when the write answers.
    addOptimistic(row = {}) {
      const id = String(row.id || "");
      if (!id) throw new TypeError("an optimistic row needs an id");
      optimistic.set(id, { ...row, pending: true });
      stats.optimistic += 1;
      return optimistic.get(id);
    },
    settleOptimistic(tempId, row = {}) {
      const existing = optimistic.get(String(tempId));
      if (!existing) return null;
      optimistic.delete(String(tempId));
      const settled = { ...existing, ...row, pending: false };
      // A confirmed row belongs in the cache, not in the buffer.
      for (const [key, entry] of cache) {
        const rows = Array.isArray(entry.value?.rows) ? entry.value.rows : null;
        if (!rows) continue;
        const index = rows.findIndex((item) => String(item.id || "") === String(tempId));
        if (index >= 0) rows[index] = settled;
        cache.set(key, entry);
      }
      return settled;
    },
    dropOptimistic(tempId) {
      return optimistic.delete(String(tempId));
    },
    pending: () => [...optimistic.values()],
    stats: () => ({ ...stats, size: cache.size, inFlight: inFlight.size, pending: optimistic.size }),
    ttlMs: () => ttlMs
  };
}

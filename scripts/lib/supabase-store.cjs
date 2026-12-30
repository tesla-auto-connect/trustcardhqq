// Minimal Supabase REST store used by migration and ingestion scripts.
// The service-role key is read from the environment and never committed.

function createStore({ url, key }) {
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  const base = url.replace(/\/$/, "");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };

  // PostgREST answers 429/503 under load and Supabase's pooler drops idle
  // sockets; both are transient for a night-long import, so retry with backoff
  // before letting the run die.
  const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

  async function request(path, init = {}, attempt = 0) {
    let response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        headers: { ...headers, ...(init.headers || {}) }
      });
    } catch (error) {
      if (attempt >= 4) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
      return request(path, init, attempt + 1);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      if (RETRY_STATUS.has(response.status) && attempt < 4) {
        const retryAfter = Number(response.headers?.get?.("retry-after")) || 0;
        const waitMs = Math.min(30000, retryAfter * 1000 || 1000 * 2 ** attempt);
        await new Promise(resolve => setTimeout(resolve, waitMs));
        return request(path, init, attempt + 1);
      }
      throw new Error(`Supabase REST ${response.status}: ${detail}`);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function getAll(table, { select = "id,data", pageSize = 1000 } = {}) {
    const rows = [];
    let offset = 0;
    while (true) {
      const query = new URLSearchParams({
        select,
        limit: String(pageSize),
        offset: String(offset),
        order: "id.asc"
      });
      const page = await request(`/rest/v1/${table}?${query}`);
      if (!Array.isArray(page) || page.length === 0) break;
      rows.push(...page);
      if (page.length < pageSize) break;
      offset += page.length;
    }
    return rows;
  }

  async function upsert(table, rows, { batchSize = 200, onConflict = "id" } = {}) {
    let written = 0;
    for (let index = 0; index < rows.length; index += batchSize) {
      const batch = rows.slice(index, index + batchSize);
      await request(`/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
        method: "POST",
        headers: {
          Prefer: "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify(batch)
      });
      written += batch.length;
    }
    return written;
  }

  async function patch(table, id, data) {
    await request(`/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ data })
    });
  }

  async function insert(table, row) {
    await request(`/rest/v1/${table}`, {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(row)
    });
  }

  async function remove(table, id) {
    await request(`/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    });
  }

  return { getAll, upsert, patch, insert, remove, request };
}

module.exports = { createStore };

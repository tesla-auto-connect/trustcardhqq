import test from "node:test";
import assert from "node:assert/strict";
import { acceptRows, catalogueKey, createCatalogueClient, mergeListings, normaliseFilters } from "../../services/catalogue.mjs";

const ROW = (over) => ({
  id: `id-${over.slug || "shop"}`,
  name: over.name || "Ada Textiles",
  slug: over.slug || "ada-textiles",
  city: over.city || "Onitsha",
  trust_status: "verified",
  ...over
});

test("the cache key is the filter shape, so a different city is a different key", () => {
  const onitsha = catalogueKey({ city: "Onitsha" });
  const lagos = catalogueKey({ city: "Lagos" });
  assert.notEqual(onitsha, lagos);
  assert.equal(onitsha, catalogueKey({ city: "Onitsha", pageSize: 24 }));
  assert.equal(catalogueKey({ pageSize: 5000 }), catalogueKey({ pageSize: 100 }), "the key uses the capped page size");
});

test("normaliseFilters drops the state when a city is present", () => {
  const withCity = normaliseFilters({ route: { city: "Onitsha", state: "Anambra" }, search: " shoes " });
  assert.equal(withCity.city, "Onitsha");
  assert.equal(withCity.state, "", "a city filter already implies the state");
  assert.equal(withCity.search, "shoes");

  const stateOnly = normaliseFilters({ route: { state: "Anambra" } });
  assert.equal(stateOnly.state, "Anambra");
});

test("mergeListings keeps one row per shop and prefers the live one", () => {
  const staticRow = ROW({ slug: "ada-textiles", static: true, name: "Ada (static)" });
  const liveRow = ROW({ slug: "ada-textiles", static: false, name: "Ada (live)" });
  const other = ROW({ slug: "mama-ngozi", name: "Mama Ngozi" });

  const liveWins = mergeListings([staticRow, other], [liveRow]);
  assert.equal(liveWins.length, 2);
  assert.equal(liveWins.find((row) => row.slug === "ada-textiles").name, "Ada (live)");

  const liveFirst = mergeListings([liveRow], [staticRow]);
  assert.equal(liveFirst.find((row) => row.slug === "ada-textiles").name, "Ada (live)", "order must not matter");
});

test("mergeListings ignores empty rows and keys by slug, then id", () => {
  const merged = mergeListings([null, {}, { id: "x" }], [{ id: "y", name: "Y Shop" }]);
  assert.equal(merged.length, 2);
  assert.ok(merged.some((row) => row.id === "x"));
});

test("acceptRows keeps the renderer's shape and rejects nameless rows", () => {
  const { rows, rejected } = acceptRows([
    { name: "Ada Textiles", trust_status: "verified", is_top_verified: true, city: "Onitsha" },
    { id: "broken" }
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rows[0].trust_status, "verified", "snake_case fields survive for the renderer");
  assert.equal(rows[0].is_top_verified, true);
  assert.equal(rows[0].id, "static:ada-textiles", "a missing id is derived");
  assert.equal(rows[0].slug, "ada-textiles");
});

test("a repeated page is served from cache instead of the network", async () => {
  let calls = 0;
  const client = createCatalogueClient({
    fetchPage: async () => {
      calls += 1;
      return { rows: [ROW({})], total: 1 };
    }
  });
  const first = await client.page({ city: "Onitsha" });
  const second = await client.page({ city: "Onitsha" });
  assert.equal(calls, 1, "the second read must not hit the database");
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.deepEqual(client.stats().hits, 1);
});

test("a double tap joins the request already in flight", async () => {
  let calls = 0;
  let release;
  const client = createCatalogueClient({
    fetchPage: () => {
      calls += 1;
      return new Promise((resolve) => {
        release = () => resolve({ rows: [ROW({})], total: 1 });
      });
    }
  });
  const a = client.page({ city: "Aba" });
  const b = client.page({ city: "Aba" });
  release();
  const [first, second] = await Promise.all([a, b]);
  assert.equal(calls, 1, "one request for two taps");
  assert.deepEqual(first.rows, second.rows);
  assert.equal(client.stats().deduped, 1);
});

test("fresh bypasses the cache but still joins an in-flight request", async () => {
  let calls = 0;
  const client = createCatalogueClient({
    fetchPage: async () => {
      calls += 1;
      return { rows: [ROW({})], total: 1 };
    }
  });
  await client.page({ city: "Onitsha" });
  await client.page({ city: "Onitsha" }, { fresh: true });
  assert.equal(calls, 2, "a refresh re-reads");
  await client.page({ city: "Onitsha" });
  assert.equal(calls, 2, "and the refreshed value is what the cache holds");
});

test("an expired entry is fetched again", async () => {
  let calls = 0;
  let clock = 1000;
  const client = createCatalogueClient({
    fetchPage: async () => {
      calls += 1;
      return { rows: [ROW({})], total: 1 };
    },
    ttlMs: 50,
    now: () => clock
  });
  await client.page({ city: "Onitsha" });
  clock += 51;
  await client.page({ city: "Onitsha" });
  assert.equal(calls, 2);
});

test("invalidate clears one filter shape or all of them", async () => {
  let calls = 0;
  const client = createCatalogueClient({
    fetchPage: async () => {
      calls += 1;
      return { rows: [], total: 0 };
    }
  });
  await client.page({ city: "Onitsha" });
  await client.page({ city: "Lagos" });
  client.invalidate({ city: "Onitsha" });
  await client.page({ city: "Onitsha" });
  assert.equal(calls, 3);
  client.invalidate();
  await client.page({ city: "Lagos" });
  assert.equal(calls, 4);
});

test("a failed page is not cached and is logged", async () => {
  const records = [];
  const client = createCatalogueClient({
    fetchPage: async () => {
      throw new Error("network down");
    },
    logger: { warn: (event, data) => records.push({ event, data }) }
  });
  await assert.rejects(() => client.page({ city: "Onitsha" }), /network down/);
  assert.equal(client.stats().failed, 1);
  assert.equal(client.peek({ city: "Onitsha" }), null, "a failure leaves nothing to serve");
  assert.equal(records[0].event, "catalogue.page_failed");
});

test("the client refuses to be built without a page reader", () => {
  assert.throws(() => createCatalogueClient({}), /fetchPage/);
});

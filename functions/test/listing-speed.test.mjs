// A vendor posts an item and it must appear at once: the row is painted from an
// optimistic buffer, confirmed with its real id when the write lands, and taken
// back out if the write fails. The upload itself is resized in the browser so a
// phone photo is never a multi-megabyte write.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCatalogueClient } from "../../services/catalogue.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const ROW = (over = {}) => ({
  id: `id-${over.slug || "shop"}`,
  name: "Ada Textiles",
  slug: "ada-textiles",
  city: "Onitsha",
  category: "Fashion",
  trust_status: "verified",
  ...over
});

function harness(rows = [ROW()]) {
  const calls = [];
  const client = createCatalogueClient({
    fetchPage: async (filters) => {
      calls.push(filters);
      return { rows, total: rows.length };
    }
  });
  return { client, calls };
}

test("an optimistic row is painted on the first page before the write lands", async () => {
  const { client } = harness([ROW()]);
  const pending = { id: "optimistic:1", title: "iPhone 12 Pro Max", city: "Onitsha", category: "Phones", price: 450000 };
  client.addOptimistic(pending);

  const page = await client.page({ city: "Onitsha" });
  assert.equal(page.rows[0].id, "optimistic:1", "the vendor's item is first");
  assert.equal(page.rows[0].pending, true);
  assert.equal(client.stats().pending, 1);
});

test("a pending row only shows where it would be fetched", async () => {
  const { client } = harness([ROW()]);
  client.addOptimistic({ id: "optimistic:2", title: "Ankara fabric", city: "Lagos", category: "Fashion" });

  const lagos = await client.page({ city: "Lagos" });
  assert.equal(lagos.rows.some((row) => row.id === "optimistic:2"), true);
  const onitsha = await client.page({ city: "Onitsha" });
  assert.equal(onitsha.rows.some((row) => row.id === "optimistic:2"), false, "another city must not inherit it");
  const second = await client.page({ city: "Lagos", offset: 24 });
  assert.equal(second.rows.some((row) => row.id === "optimistic:2"), false, "a later page has no first-row slot");
});

test("settling swaps the temp id for the real one and clears the buffer", async () => {
  const { client } = harness([ROW()]);
  client.addOptimistic({ id: "optimistic:3", title: "Generator", city: "Onitsha", category: "Power" });
  await client.page({ city: "Onitsha" });

  const settled = client.settleOptimistic("optimistic:3", { id: "doc-9", title: "Generator", city: "Onitsha" });
  assert.equal(settled.id, "doc-9");
  assert.equal(settled.pending, false);
  assert.equal(client.stats().pending, 0);

  const page = await client.page({ city: "Onitsha" });
  assert.equal(page.rows.some((row) => row.id === "optimistic:3"), false, "the temp row is gone");
});

test("a failed write leaves nothing behind", async () => {
  const { client } = harness([ROW()]);
  client.addOptimistic({ id: "optimistic:4", title: "Dining set", city: "Onitsha" });
  assert.equal(client.dropOptimistic("optimistic:4"), true);
  const page = await client.page({ city: "Onitsha" });
  assert.equal(page.rows.some((row) => row.id === "optimistic:4"), false);
  assert.equal(client.stats().pending, 0);
});

test("the post path paints first and syncs behind the success card", () => {
  const owner = read("owner.js");
  const start = owner.indexOf("async function publishProductListing(");
  assert.ok(start > 0, "publishProductListing moved");
  const body = owner.slice(start, owner.indexOf("\nwindow.", start));

  const paint = body.indexOf("addOptimistic");
  const write = body.indexOf("addDoc(collection(db, \"products\")");
  assert.ok(paint > 0 && write > paint, "the optimistic row is added before the write");

  assert.match(body, /dropOptimistic\?\.\(optimisticId\)/, "a failed write takes the row back out");
  assert.match(body, /settleOptimistic\?\.\(optimisticId, settled\)/, "a successful write confirms the row");
  assert.match(body, /void Promise\.allSettled\(\[refreshMyInventory\(\), loadProductSearchIndex\(\)\]\)/,
    "the inventory re-read and index refresh are not on the critical path");
  assert.doesNotMatch(body, /await refreshMyInventory\(\)/, "the post must not wait for a second read");
});

test("a product photo is resized before it is uploaded", () => {
  const owner = read("owner.js");
  assert.match(owner, /const PRODUCT_IMAGE_MAX_EDGE = 1200;/, "the long edge is capped at 1200px");
  assert.match(owner, /const PRODUCT_IMAGE_QUALITY = 0\.82;/, "the encode quality is set");
  assert.match(owner, /function productImageTarget\(width, height, maxEdge = PRODUCT_IMAGE_MAX_EDGE\)/, "the resize is a pure function");
  assert.match(owner, /canvasSupportsWebp\(\) \? "image\/webp" : "image\/jpeg"/, "WebP is used when the browser can encode it");
  assert.match(owner, /typeof createImageBitmap === "function"/, "decoding happens off the main thread when available");
  assert.doesNotMatch(owner, /compressImageFile\(file, 700, 0\.6\)/, "the old 700px upload box is gone");
});

test("the post-product page and the inventory reserve their height", () => {
  const index = read("index.html");
  assert.match(index, /\.sf-stage \{ min-height: 560px; \}/, "the post-product stage cannot collapse");
  assert.match(index, /\.sf-stage--inventory \{ min-height: 300px; \}/, "the inventory swap area is reserved");
  assert.match(index, /id="post-product-stage" class="sf-stage"/);
  assert.match(index, /id="post-product-skeleton"/, "the unresolved paint is a skeleton, not the sign-in card");
  assert.match(index, /id="inventory-stage"/);
  assert.match(index, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sf-skeleton span \{ animation: none; \}/,
    "the shimmer respects reduced motion");
});

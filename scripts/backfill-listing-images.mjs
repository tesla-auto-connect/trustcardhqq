// One-time backfill: give every listing without a photo a real, shop-matched
// generated picture.
//
// The heavy lifting lives in the generate-listing-image Edge Function (it holds
// OPENAI_API_KEY, uploads to the public `listing-images` bucket and writes the
// public URL onto the product row), so this script only drives it in batches and
// reports what happened. Re-running it is safe: a row that already carries a
// generated photo is skipped by the function itself.
//
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-listing-images.mjs
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-listing-images.mjs --limit 40 --dry-run
//
// Flags
//   --limit N    how many listings to generate in this run (default 20)
//   --dry-run    print the plan and the prompt, generate nothing, write nothing
//   --force      regenerate even when a row already has its own saved photo
import { shouldGenerate } from "../supabase/functions/generate-listing-image/listing-image.mjs";

const supabaseUrl = process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const publishableKey = process.env.SUPABASE_ANON_KEY || "sb_publishable_qrcDMVb1NgHFsl089hhmnw_9wvUzwf7";

const FUNCTION_NAME = "generate-listing-image";

function flagValue(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) ? value : fallback;
}

const limit = Math.max(1, Math.min(flagValue("limit", 20), 200));
const dryRun = process.argv.includes("--dry-run");
const force = process.argv.includes("--force");

function headers(key, extra = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json", ...extra };
}

// Every listing that belongs to a shop and still has no picture of its own. The
// same predicate the function applies, so the plan and the run agree.
export function needsPhoto(product = {}, { force: regenerate = false } = {}) {
  return shouldGenerate(product, { force: regenerate });
}

async function listCandidates(key, pageSize = 500) {
  const rows = [];
  let from = 0;
  for (;;) {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/products?select=id,data,business_id&order=created_at.asc&offset=${from}&limit=${pageSize}`,
      { headers: headers(key) }
    );
    if (!response.ok) throw new Error(`Products read failed with ${response.status}`);
    const page = await response.json();
    rows.push(...page.map(row => ({ ...row.data, id: row.id, business_id: row.business_id })));
    if (page.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

async function main() {
  const key = serviceKey || publishableKey;
  const products = await listCandidates(key);
  const candidates = products.filter(product => needsPhoto(product, { force }));
  console.log(`Listings: ${products.length} · without a photo: ${candidates.length} · this run: ${Math.min(limit, candidates.length)}`);

  if (dryRun) {
    for (const product of candidates.slice(0, limit)) {
      console.log(`- ${product.id} · ${product.title || "(untitled)"} · ${product.business_id}`);
    }
    console.log("Dry run: nothing was generated and nothing was written.");
    return;
  }
  if (!serviceKey) {
    console.error("SUPABASE_SERVICE_ROLE_KEY is required to write generated photos.");
    process.exitCode = 1;
    return;
  }

  const response = await fetch(`${supabaseUrl}/functions/v1/${FUNCTION_NAME}`, {
    method: "POST",
    headers: headers(serviceKey, { "x-client-info": BACKFILL_FUNCTION }),
    body: JSON.stringify({ action: "backfill", limit, force })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    console.error(`Backfill failed: ${payload?.error || response.status}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Function processed ${payload.processed || 0} of ${payload.candidates || 0} candidates.`);
  for (const result of payload.results || []) {
    console.log(result.ok
      ? `- ${result.listingId || result.businessId}: ${result.url || result.reason || "ok"}`
      : `- ${result.listingId || "?"}: FAILED ${result.error}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}

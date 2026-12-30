const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function readRepoFile(file) {
  return fs.readFileSync(path.join(__dirname, "..", "..", file), "utf8");
}

test("Supabase client is configured with the publishable project key", () => {
  const config = readRepoFile("supabase/config.js");
  assert.match(config, /https:\/\/smrympbavogsjzauzudq\.supabase\.co/);
  assert.match(config, /sb_publishable_qrcDMVb1NgHFsl089hhmnw_9wvUzwf7/);
  const client = readRepoFile("supabase/client.js");
  assert.match(client, /@supabase\/supabase-js/);
  assert.match(client, /createClient/);
  const functionConfig = readRepoFile("supabase/config.toml");
  assert.match(functionConfig, /project_id = "smrympbavogsjzauzudq"/);
  assert.match(functionConfig, /verify_jwt = false/);
});

test("owner.js reads and writes Supabase instead of Firestore", () => {
  const owner = readRepoFile("owner.js");
  assert.match(owner, /from "\/supabase\/db\.js(\?v=\d+)?"/);
  assert.doesNotMatch(owner, /firebase-firestore/);
  assert.doesNotMatch(owner, /getFirestore/);
  assert.match(owner, /setSupabaseAuthTokenProvider/);
  assert.match(owner, /fetchBusinessPage/);
});

test("directory pagination and search run server-side", () => {
  const db = readRepoFile("supabase/db.js");
  assert.match(db, /\.range\(from, to\)/);
  assert.match(db, /textSearch\("search_vector"/);
  assert.match(db, /is_top_verified/);
  assert.match(db, /fetchBusinessPage/);
});

test("schema defines all collections, indexes and RLS policies", () => {
  const schema = readRepoFile("supabase/schema.sql");
  for (const table of [
    "businesses", "products", "claim_requests", "business_reviews", "listing_reports",
    "seller_kyc", "kyc_submissions", "nin_registry", "business_contact_claims",
    "business_engagement_events", "buyer_inquiry_events", "buyer_requests",
    "vendor_notifications", "platform_metrics"
  ]) {
    assert.match(schema, new RegExp(`create table if not exists public\\.${table}`));
  }
  assert.match(schema, /create index if not exists businesses_search_idx/);
  assert.match(schema, /create index if not exists businesses_slug_idx/);
  assert.match(schema, /create index if not exists businesses_category_idx/);
  assert.match(schema, /enable row level security/);
  assert.match(schema, /businesses_public_read/);
  assert.match(schema, /products_public_read/);
  assert.match(schema, /claim_requests_public_insert/);
  assert.match(schema, /public\.is_admin\(\)/);
  assert.match(schema, /apply_db_ops/);
});

test("edge function restricts owner and product writes", () => {
  const edge = readRepoFile("supabase/functions/db/index.ts");
  assert.match(edge, /OWNER_PROFILE_FIELDS/);
  assert.match(edge, /OWNER_BADGE_EXPIRY_FIELDS/);
  assert.match(edge, /REFERRAL_COUNTER_FIELDS/);
  assert.match(edge, /The business identity is locked while the badge is active/);
  assert.match(edge, /You can only sell from your own business/);
  assert.match(edge, /linkedBusiness/);
  assert.match(edge, /Review aggregates must increase by one/);
});

test("migration script imports the static feed in batches", () => {
  const script = readRepoFile("scripts/migrate-to-supabase.js");
  assert.match(script, /data", "listings\.json"/);
  assert.match(script, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(script, /store\.upsert\("businesses"/);
  assert.match(script, /--firestore/);
  assert.match(script, /loadFirestoreBusinesses/);
});

test("ingestion scripts and sitemap builder no longer use Firebase Admin", () => {
  for (const file of ["scripts/import-nigeria-businesses.js", "scripts/auto_import_osm_shops.mjs"]) {
    const source = readRepoFile(file);
    assert.doesNotMatch(source, /firebase-admin/);
    assert.match(source, /createStore/);
    assert.match(source, /SUPABASE_SERVICE_ROLE_KEY/);
  }
  const sitemap = readRepoFile("scripts/build-sitemap.mjs");
  assert.doesNotMatch(sitemap, /firestore\.googleapis\.com/);
  assert.match(sitemap, /rest\/v1\/businesses/);
  assert.match(sitemap, /SUPABASE_ANON_KEY/);
  assert.match(sitemap, /data", "listings\.json"/);
});

test("scheduled import and sitemap workflows use Supabase credentials", () => {
  for (const file of [
    ".github/workflows/auto-import.yml",
    ".github/workflows/import-nigeria-businesses.yml",
    ".github/workflows/seed-directory.yml"
  ]) {
    const workflow = readRepoFile(file);
    assert.match(workflow, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.doesNotMatch(workflow, /FIREBASE_SERVICE_ACCOUNT/);
  }
  const sitemapWorkflow = readRepoFile(".github/workflows/sitemap.yml");
  assert.match(sitemapWorkflow, /SUPABASE_ANON_KEY/);
  assert.match(sitemapWorkflow, /build-sitemap\.mjs/);
});

test("legacy app.js still has no database client", () => {
  const app = readRepoFile("app.js");
  assert.doesNotMatch(app, /firebase-firestore|supabase-js|getDocs\(|onSnapshot\(/);
});

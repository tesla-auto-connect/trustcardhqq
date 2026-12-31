const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("the overview counts come from exact database head counts, not the loaded page", () => {
  const db = read("supabase/db.js");
  assert.match(db, /const COUNT_ONLY = \{ count: "exact", head: true \};/);
  assert.match(db, /supabase\.from\("businesses"\)\.select\("id", COUNT_ONLY\)/);
  const totals = db.slice(db.indexOf("export async function fetchPlatformTotals"), db.indexOf("export async function fetchBusinessPage"));
  assert.match(totals, /countBusinessRows\(\),/, "total listings is an unfiltered head count");
  assert.match(totals, /countBusinessRows\(builder => builder\.or\('owner_uid\.neq\."",claimed\.is\.true'\)\)/, "a shop is claimed by ownership or the claimed flag");
  assert.match(totals, /countBusinessRows\(builder => builder\.or\("is_top_verified\.is\.true,verified\.is\.true"\)\)/, "the badge lives in either verified flag");
  assert.match(totals, /countBusinessRows\(builder => builder\.eq\("outreach_status", "uncontacted"\)\)/);
  assert.match(totals, /fetchBuyerTotals\(\)\.catch\(\(\) => null\)/);
  assert.doesNotMatch(totals, /adminBusinesses|\.length/, "no client-side slice in the totals");
});

test("buyer lead totals come from the aggregate RPC", () => {
  const db = read("supabase/db.js");
  const schema = read("supabase/schema.sql");
  assert.match(db, /supabase\.rpc\("platform_buyer_totals"\)/);
  assert.match(db, /requests: Number\(row\?\.total_requests \|\| 0\),\s*leads: Number\(row\?\.total_leads \|\| 0\)/);
  assert.match(schema, /create or replace function public\.platform_buyer_totals\(\)/);
  assert.match(schema, /returns table \(total_requests bigint, total_leads bigint\)/);
  assert.match(schema, /from public\.buyer_requests;/);
  assert.match(schema, /grant execute on function public\.platform_buyer_totals\(\) to anon, authenticated, service_role;/);
  // the aggregate must not leak rows: it returns counts, not the table
  const fn = schema.slice(schema.indexOf("create or replace function public.platform_buyer_totals()"), schema.indexOf("grant execute on function public.platform_buyer_totals()"));
  assert.match(fn, /security definer/);
  assert.doesNotMatch(fn, /return query select \*|returns setof public\.buyer_requests/);
});

test("the admin overview renders the database totals and falls back to the slice", () => {
  const owner = read("owner.js");
  assert.match(owner, /setSupabaseAuthTokenProvider,[^}]*\} from "\/supabase\/db\.js\?v=\d+";/);
  assert.match(owner, /let adminPlatformTotals = null;/);
  assert.match(owner, /const ADMIN_TOTALS_TTL_MS = 60 \* 1000;/);
  assert.match(owner, /async function loadAdminPlatformTotals\(\{ force = false \} = \{\}\) \{/);
  assert.match(owner, /adminPlatformTotals = await fetchPlatformTotals\(\);/);
  const render = owner.slice(owner.indexOf("function renderAdminOverview()"), owner.indexOf("function renderAdminControlCenter()"));
  assert.match(render, /const totals = adminPlatformTotals;/);
  assert.match(render, /const knownTotal = adminBusinesses\.length \|\| directoryTotalCount \|\| cachedDirectoryTotal\(\) \|\| 0;/);
  assert.match(render, /const totalListings = totals \? totals\.total : knownTotal;/);
  assert.doesNotMatch(render, /totalListings = totals \? totals\.total : 0;/, "an unresolved count never prints zero");
  assert.match(render, /const claimedShops = totals \? totals\.claimed :/);
  assert.match(render, /const activeVerified = totals \? totals\.verified :/);
  assert.match(render, /const pendingOutreach = totals \? totals\.pendingOutreach :/);
  assert.match(render, /Number\(totals\?\.buyerLeads \|\| 0\)/);
  assert.match(render, /if \(!totals\) loadAdminPlatformTotals\(\);/);
});

test("opening the admin centre loads the totals once per minute", () => {
  const owner = read("owner.js");
  const open = owner.slice(owner.indexOf("function startAdminControlCenter()"), owner.indexOf("function startAdminControlCenter()") + 900);
  assert.match(open, /loadAdminPlatformTotals\(\);/);
  const loader = owner.slice(owner.indexOf("async function loadAdminPlatformTotals"), owner.indexOf("function renderAdminOverview()"));
  assert.match(loader, /if \(adminPlatformTotalsInFlight\) return;/);
  assert.match(loader, /Date\.now\(\) - adminPlatformTotalsFetchedAt < ADMIN_TOTALS_TTL_MS/);
  assert.match(loader, /adminPlatformTotalsInFlight = false;/);
});

#!/usr/bin/env node
/*
 * Deletes listings that have no phone or WhatsApp number.
 *
 * The directory only renders contactable shops: a card is either "Chat on
 * WhatsApp" or "Call Business", so a row with no number can never be shown and,
 * since the importer never creates one, any phone-less row in the table is left
 * over from an older rule set. This pass removes them, including the unclaimed
 * OSM map rows that a previous importer allowed.
 *
 * Usage:
 *   node scripts/prune-map-only-listings.js                 # report only
 *   node scripts/prune-map-only-listings.js --apply         # delete
 *   node scripts/prune-map-only-listings.js --apply --areas=Nnewi,Onitsha
 *
 * Supabase writes use SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */

const { createStore } = require("./lib/supabase-store.cjs");

function parseArgs(argv) {
  const options = { apply: false, areas: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") options.apply = true;
    else if (arg.startsWith("--areas=")) {
      options.areas = splitAreas(arg.slice(8));
    } else if (arg === "--areas") {
      options.areas = splitAreas(argv[index + 1] || "");
      index += 1;
    }
  }
  return options;
}

function splitAreas(value) {
  return String(value || "").split(",").map(name => name.trim().toLowerCase()).filter(Boolean);
}

// A claimed shop keeps its row even if the number was cleared: the owner can add
// a new one from the dashboard, and deleting the row would drop their products.
function isPhoneLessListing(row) {
  const data = row.data || {};
  if (data.claimed === true || data.ownerUid) return false;
  return !String(data.phone || data.whatsapp || "").replace(/[^0-9]/g, "");
}

function inAreas(row, areas) {
  if (!areas.length) return true;
  return areas.includes(String(row.data?.hub || row.data?.city || row.data?.area || "").toLowerCase());
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const store = createStore({
    url: process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co",
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || ""
  });
  const rows = await store.getAll("businesses");
  const candidates = rows.filter(row => isPhoneLessListing(row) && inAreas(row, options.areas));
  console.log(`Found ${candidates.length} phone-less listing${candidates.length === 1 ? "" : "s"}${options.apply ? "" : " (report only)"}`);

  let removed = 0;
  let skipped = 0;
  for (const row of candidates) {
    const data = row.data || {};
    console.log(`  - ${row.id} ${data.name || ""} (${data.category || "uncategorised"}, ${data.city || data.hub || "unknown city"})`);
    if (!options.apply) {
      removed += 1;
      continue;
    }
    try {
      await store.remove("businesses", row.id);
      removed += 1;
    } catch (error) {
      console.error(`  ! ${row.id}: delete failed (${error.message})`);
      skipped += 1;
    }
  }

  console.log(`\n${options.apply ? "Deleted" : "Would delete"} ${removed}, skipped ${skipped}, kept ${rows.length - candidates.length}.`);
}

if (require.main === module) {
  main().catch(error => {
    console.error("Prune crashed:", error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, isPhoneLessListing, inAreas };

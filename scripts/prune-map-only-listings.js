#!/usr/bin/env node
/*
 * Prunes phone-less OSM listings that the current import rules would no longer
 * create. The importer only inserts, so a rule change (a new non-commercial
 * value, a blocked category) needs this second pass to clean what is already
 * live. Each row is re-checked against its own OSM element, fetched from the
 * OpenStreetMap API by id, so the decision matches `buildCandidate()` exactly.
 *
 * Usage:
 *   node scripts/prune-map-only-listings.js                 # report only
 *   node scripts/prune-map-only-listings.js --apply         # delete
 *   node scripts/prune-map-only-listings.js --apply --areas=Nnewi,Onitsha
 *
 * Supabase writes use SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */

const { createStore } = require("./lib/supabase-store.cjs");
const { AREAS, buildCandidate, PHONE_OPTIONAL_BLOCKED_CATEGORIES } = require("./import-nigeria-businesses.js");

const USER_AGENT = "SwiftFind-OSM-Importer/2.0 (https://swiftfindhq.com.ng)";
const OSM_API = "https://api.openstreetmap.org/api/0.6";

function parseArgs(argv) {
  const options = { apply: false, areas: [] };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg.startsWith("--areas=")) {
      options.areas = arg.slice(8).split(",").map(name => name.trim().toLowerCase()).filter(Boolean);
    }
  }
  return options;
}

// `buildCandidate()` wants a node/way with tags and coordinates; the stored row
// already carries the coordinates and the OSM identity.
function elementFor(row, tags) {
  const data = row.data || {};
  const [type, id] = String(data.sourceKey || data.osmKey || "").split("/");
  return {
    type: data.osmType || type || "node",
    id: data.osmId || id || "",
    lat: Number(data.lat),
    lon: Number(data.lon),
    tags
  };
}

async function fetchTags(type, id) {
  const response = await fetch(`${OSM_API}/${type}/${id}.json`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`OSM API ${response.status}`);
  const payload = await response.json();
  const element = (payload.elements || [])[0];
  return element ? element.tags || {} : null;
}

function areaForRow(row) {
  const city = String(row.data.city || row.data.hub || "").toLowerCase();
  return AREAS.find(area => area.area.toLowerCase() === city) || null;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const store = createStore({
    url: process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co",
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || ""
  });
  const rows = await store.getAll("businesses");
  const candidates = rows.filter(row => {
    const data = row.data || {};
    if (data.claimed === true || data.ownerUid) return false;
    if (String(data.phone || data.whatsapp || "").trim()) return false;
    const city = String(data.hub || data.city || data.area || "").toLowerCase();
    return options.areas.length ? options.areas.includes(city) : true;
  });
  console.log(`Checking ${candidates.length} phone-less listing${candidates.length === 1 ? "" : "s"}${options.apply ? "" : " (report only)"}`);

  let removed = 0;
  let kept = 0;
  let skipped = 0;
  for (const row of candidates) {
    const data = row.data || {};
    const area = areaForRow(row);
    const element = elementFor(row, {});
    if (!area || !element.id) {
      skipped += 1;
      continue;
    }
    let tags;
    try {
      tags = await fetchTags(element.type, element.id);
    } catch (error) {
      console.warn(`  ! ${row.id}: OSM lookup failed (${error.message})`);
      skipped += 1;
      await new Promise(resolve => setTimeout(resolve, 1200));
      continue;
    }
    if (!tags) {
      console.warn(`  ? ${row.id}: element ${element.type}/${element.id} left OpenStreetMap — skipping`);
      skipped += 1;
      continue;
    }
    const stillValid = buildCandidate({ ...element, tags }, area);
    if (stillValid) {
      kept += 1;
    } else {
      const reason = PHONE_OPTIONAL_BLOCKED_CATEGORIES.has(data.category)
        ? `${data.category} is not claimable without a number`
        : "current rules reject the OSM tags";
      console.log(`  - ${row.id} ${data.name || ""} (${reason})`);
      if (options.apply) {
        try {
          await store.remove("businesses", row.id);
          removed += 1;
        } catch (error) {
          console.error(`  ! ${row.id}: delete failed (${error.message})`);
          skipped += 1;
        }
      } else {
        removed += 1;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 900));
  }

  console.log(`\n${options.apply ? "Deleted" : "Would delete"} ${removed}, kept ${kept}, skipped ${skipped}.`);
}

if (require.main === module) {
  main().catch(error => {
    console.error("Prune crashed:", error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, elementFor, areaForRow };

#!/usr/bin/env node
// Migrate the public business catalogue into Supabase.
// Usage:
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-to-supabase.js
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-to-supabase.js --firestore
// Optional: SUPABASE_URL, FIREBASE_API_KEY, FIREBASE_PROJECT_ID, --batch=200
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createStore } = require("./lib/supabase-store.cjs");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const FIREBASE_API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "swiftfind-cacc3";

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find(item => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const batchSize = Number(argValue("batch", "200")) || 200;
const includeFirestore = process.argv.includes("--firestore");

function iso(value) {
  if (!value) return new Date().toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }
  if (value.seconds) return new Date(Number(value.seconds) * 1000).toISOString();
  return new Date().toISOString();
}

function decodeValue(value = {}) {
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.integerValue !== undefined) return Number(value.integerValue);
  if (value.doubleValue !== undefined) return Number(value.doubleValue);
  if (value.booleanValue !== undefined) return value.booleanValue;
  if (value.timestampValue !== undefined) return value.timestampValue;
  if (value.nullValue !== undefined) return null;
  if (value.mapValue) return decodeFields(value.mapValue.fields);
  if (value.arrayValue) return (value.arrayValue.values || []).map(decodeValue);
  return undefined;
}

function decodeFields(fields = {}) {
  const data = {};
  for (const [key, value] of Object.entries(fields)) data[key] = decodeValue(value);
  return data;
}

async function loadFirestoreBusinesses() {
  const businesses = [];
  let pageToken = "";
  do {
    const url = new URL(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/businesses`);
    url.searchParams.set("pageSize", "300");
    url.searchParams.set("key", FIREBASE_API_KEY);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Firestore REST ${response.status}: ${await response.text()}`);
    const page = await response.json();
    for (const document of page.documents || []) {
      businesses.push({
        id: String(document.name || "").split("/").pop(),
        ...decodeFields(document.fields)
      });
    }
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return businesses;
}

function toRow(listing) {
  const id = String(listing.id || listing.slug || "").trim();
  if (!id) return null;
  const data = { ...listing, id };
  return {
    id,
    data,
    created_at: iso(listing.createdAt || listing.created_at),
    updated_at: new Date().toISOString()
  };
}

async function main() {
  if (!SERVICE_KEY) {
    throw new Error("Set SUPABASE_SERVICE_ROLE_KEY before running the migration.");
  }
  const feedPath = path.join(__dirname, "..", "data", "listings.json");
  const payload = JSON.parse(readFileSync(feedPath, "utf8"));
  const feed = Array.isArray(payload) ? payload : payload.listings || [];
  console.log(`Loaded ${feed.length} listings from data/listings.json`);

  const byId = new Map();
  for (const listing of feed) {
    const row = toRow(listing);
    if (row) byId.set(row.id, row);
  }

  if (includeFirestore) {
    const firestoreRows = await loadFirestoreBusinesses();
    console.log(`Loaded ${firestoreRows.length} live Firestore businesses`);
    for (const listing of firestoreRows) {
      const row = toRow(listing);
      if (row) byId.set(row.id, row);
    }
  }

  const rows = [...byId.values()];
  const store = createStore({ url: SUPABASE_URL, key: SERVICE_KEY });
  console.log(`Upserting ${rows.length} businesses into Supabase in batches of ${batchSize}...`);
  const written = await store.upsert("businesses", rows, { batchSize });
  console.log(`Done. Upserted ${written} businesses.`);
  console.log("Next: run scripts/build-sitemap.mjs to refresh data/listings.json and sitemap.xml.");
}

main().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});

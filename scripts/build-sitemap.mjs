// Zero-cost sitemap builder. Reads the public `businesses` collection through the
// Firestore REST API using the public web API key, then writes sitemap.xml and
// robots.txt into the repository root for GitHub Pages / Firebase Hosting.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { SITE_ORIGIN, buildSitemapXml } = require("../functions/sitemap.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const projectId = process.env.FIREBASE_PROJECT_ID || "swiftfind-cacc3";
const apiKey = process.env.FIREBASE_API_KEY || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";
const pageSize = 300;

function decodeValue(value = {}) {
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.integerValue !== undefined) return Number(value.integerValue);
  if (value.doubleValue !== undefined) return Number(value.doubleValue);
  if (value.booleanValue !== undefined) return value.booleanValue;
  if (value.timestampValue !== undefined) return new Date(value.timestampValue);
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

async function fetchPage(pageToken = "") {
  const url = new URL(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/businesses`);
  url.searchParams.set("pageSize", String(pageSize));
  url.searchParams.set("key", apiKey);
  if (pageToken) url.searchParams.set("pageToken", pageToken);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Firestore REST ${response.status}: ${await response.text()}`);
  return response.json();
}

async function loadBusinesses() {
  const businesses = [];
  let pageToken = "";
  do {
    const page = await fetchPage(pageToken);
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

async function main() {
  const businesses = await loadBusinesses();
  const xml = buildSitemapXml(businesses);
  const urlCount = (xml.match(/<url>/g) || []).length;
  if (urlCount > 50000) {
    throw new Error(`sitemap.xml would contain ${urlCount} URLs; split it before deploying.`);
  }
  await writeFile(path.join(repoRoot, "sitemap.xml"), xml, "utf8");
  const robots = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /dashboard",
    "Disallow: /admin",
    "# Country, city and category landing pages are listed in sitemap.xml.",
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    ""
  ].join("\n");
  await writeFile(path.join(repoRoot, "robots.txt"), robots, "utf8");
  console.log(`Wrote sitemap.xml with ${urlCount} URLs from ${businesses.length} businesses and refreshed robots.txt.`);
}

main().catch((error) => {
  console.error("Could not build sitemap.xml:", error);
  process.exitCode = 1;
});

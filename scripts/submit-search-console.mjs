import { appendFileSync } from "node:fs";

const token = process.env.GSC_ACCESS_TOKEN || "";
const configuredSite = process.env.GSC_SITE_URL || "https://swiftfindhq.com.ng/";
const sitemapUrl = process.env.GSC_SITEMAP_URL || "https://swiftfindhq.com.ng/sitemap.xml";
const apiBase = "https://www.googleapis.com/webmasters/v3";
const host = new URL(configuredSite).hostname;
const summaryPath = process.env.GITHUB_STEP_SUMMARY;

function summarize(lines) {
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  if (summaryPath) appendFileSync(summaryPath, text);
}

function warn(message) {
  summarize([`⚠️ ${message}`]);
  process.exit(0);
}

if (!token) warn("Google Search Console not submitted: no access token was provided.");

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(options.headers || {})
    }
  });
  return { response, text: await response.text() };
}

const sites = await request(`${apiBase}/sites`);
if (sites.response.status === 401 || sites.response.status === 403) {
  warn(`Google Search Console authorization unavailable (HTTP ${sites.response.status}). Add the Firebase service account as a user on the Search Console property.`);
}
if (!sites.response.ok) {
  throw new Error(`Could not list Search Console properties: HTTP ${sites.response.status} ${sites.text.slice(0, 500)}`);
}

const entries = JSON.parse(sites.text || "{}").siteEntry || [];
const wanted = [configuredSite, `sc-domain:${host}`].map((value) => value.replace(/\/$/, ""));
const property = entries.find((entry) => wanted.includes(String(entry.siteUrl || "").replace(/\/$/, "")));
if (!property) {
  warn(`Google Search Console has no accessible property for ${configuredSite} or sc-domain:${host}. Grant the service account access in Search Console once.`);
}

const endpoint = `${apiBase}/sites/${encodeURIComponent(property.siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
const submitted = await request(endpoint, { method: "PUT" });
if (submitted.response.status === 401 || submitted.response.status === 403) {
  warn(`Google Search Console rejected the sitemap submission (HTTP ${submitted.response.status}). The service account needs Owner or Full access to ${property.siteUrl}.`);
}
if (!submitted.response.ok) {
  throw new Error(`Search Console rejected ${sitemapUrl}: HTTP ${submitted.response.status} ${submitted.text.slice(0, 500)}`);
}

summarize([
  "✅ Google Search Console accepted the sitemap submission.",
  `Property: ${property.siteUrl}`,
  `Sitemap: ${sitemapUrl}`,
  `HTTP ${submitted.response.status}`
]);

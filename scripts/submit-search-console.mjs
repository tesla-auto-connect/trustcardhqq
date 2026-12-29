import crypto from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

const configuredSite = process.env.GSC_SITE_URL || "https://swiftfindhq.com.ng/";
const sitemapUrl = process.env.GSC_SITEMAP_URL || "https://swiftfindhq.com.ng/sitemap.xml";
const apiBase = "https://www.googleapis.com/webmasters/v3";
const host = new URL(configuredSite).hostname;
const summaryPath = process.env.GITHUB_STEP_SUMMARY;
const scope = "https://www.googleapis.com/auth/webmasters";

function summarize(lines) {
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  if (summaryPath) appendFileSync(summaryPath, text);
}

function warn(message) {
  summarize([`⚠️ ${message}`]);
  process.exit(0);
}

function credentials() {
  if (process.env.GSC_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, "utf8"));
  }
  return null;
}

async function serviceAccountToken(account, requestedScope = scope) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    iss: account.client_email,
    scope: requestedScope,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  })).toString("base64url");
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const assertion = `${header}.${payload}.${signer.sign(account.private_key, "base64url")}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Google OAuth token exchange failed: HTTP ${response.status} ${text.slice(0, 500)}`);
  }
  return JSON.parse(text).access_token;
}

async function enableSearchConsoleApi(account) {
  const cloudToken = await serviceAccountToken(account, "https://www.googleapis.com/auth/cloud-platform");
  const projectId = account.project_id || "swiftfind-cacc3";
  const response = await fetch(
    `https://serviceusage.googleapis.com/v1/projects/${projectId}/services/searchconsole.googleapis.com:enable`,
    { method: "POST", headers: { Authorization: `Bearer ${cloudToken}`, Accept: "application/json" } }
  );
  if (!response.ok) {
    const text = await response.text();
    return `API enablement failed (HTTP ${response.status}): ${text.replace(/\s+/g, " ").slice(0, 400)}`;
  }
  await new Promise((resolve) => setTimeout(resolve, 8000));
  return "";
}

async function request(url, token, options = {}) {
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

const account = credentials();
if (!process.env.GSC_ACCESS_TOKEN && !account?.client_email) {
  warn("Google Search Console not submitted: no service account credentials or access token were provided.");
}
const token = process.env.GSC_ACCESS_TOKEN || await serviceAccountToken(account);

let sites = await request(`${apiBase}/sites`, token);
if (sites.response.status === 403 && /has not been used|is disabled/i.test(sites.text) && account?.client_email) {
  const enableError = await enableSearchConsoleApi(account);
  if (enableError) {
    warn(`Google Search Console API is disabled and could not be enabled automatically: ${enableError} Enable searchconsole.googleapis.com in project ${account.project_id || "swiftfind-cacc3"}.`);
  }
  sites = await request(`${apiBase}/sites`, token);
}
if (sites.response.status === 401 || sites.response.status === 403) {
  warn(`Google Search Console authorization unavailable (HTTP ${sites.response.status}): ${sites.text.replace(/\s+/g, " ").slice(0, 600)} Enable the Search Console API and add ${account?.client_email || "the service account"} as a user on the property.`);
}
if (!sites.response.ok) {
  throw new Error(`Could not list Search Console properties: HTTP ${sites.response.status} ${sites.text.slice(0, 500)}`);
}

const entries = JSON.parse(sites.text || "{}").siteEntry || [];
const wanted = [configuredSite, `sc-domain:${host}`].map((value) => value.replace(/\/$/, ""));
const property = entries.find((entry) => wanted.includes(String(entry.siteUrl || "").replace(/\/$/, "")));
if (!property) {
  warn(`Google Search Console has no accessible property for ${configuredSite} or sc-domain:${host}. Grant ${account?.client_email || "the service account"} access in Search Console once.`);
}

const endpoint = `${apiBase}/sites/${encodeURIComponent(property.siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
const submitted = await request(endpoint, token, { method: "PUT" });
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

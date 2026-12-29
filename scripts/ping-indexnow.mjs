import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";

const key = String(process.env.INDEXNOW_KEY || "").trim();
const host = "swiftfindhq.com.ng";
const origin = `https://${host}`;
const keyLocation = process.env.INDEXNOW_KEY_LOCATION || `${origin}/${key}.txt`;
const sitemapPath = path.resolve("sitemap.xml");
const summaryPath = process.env.GITHUB_STEP_SUMMARY;

function summarize(lines) {
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  if (summaryPath) appendFileSync(summaryPath, text);
}

if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) {
  throw new Error("INDEXNOW_KEY must be 8–128 alphanumeric characters.");
}

const sitemap = readFileSync(sitemapPath, "utf8");
const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1].trim());
const unique = [...new Set([`${origin}/`, ...urls])];
const urlList = unique.slice(0, 10000);

let response;
let body = "";
for (let attempt = 1; attempt <= 3; attempt += 1) {
  response = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host, key, keyLocation, urlList })
  });
  body = await response.text();
  if (response.ok) break;
  const verificationPending = response.status === 403 && /SiteVerificationNotCompleted/i.test(body);
  if (!verificationPending || attempt === 3) {
    throw new Error(`IndexNow rejected the batch: HTTP ${response.status} ${body.slice(0, 500)}`);
  }
  console.log(`IndexNow verification pending (attempt ${attempt}); retrying in 60 seconds.`);
  await new Promise((resolve) => setTimeout(resolve, 60000));
}

summarize([
  "✅ IndexNow accepted the URL batch.",
  `HTTP ${response.status}`,
  `Key file: ${keyLocation}`,
  `URLs submitted: ${urlList.length}`
]);

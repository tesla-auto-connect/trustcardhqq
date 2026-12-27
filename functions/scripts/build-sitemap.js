const { writeFile } = require("node:fs/promises");
const path = require("node:path");
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { buildSitemapXml } = require("../sitemap");

async function main() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || "swiftfind-cacc3";
  initializeApp({ credential: applicationDefault(), projectId });
  const snapshot = await getFirestore().collection("businesses").get();
  const businesses = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const xml = buildSitemapXml(businesses);
  const target = path.join(__dirname, "..", "..", "sitemap.xml");
  await writeFile(target, xml, "utf8");
  console.log(`Wrote ${target} with ${(xml.match(/<url>/g) || []).length} URLs from ${businesses.length} businesses.`);
}

main().catch((error) => {
  console.error("Could not build sitemap.xml:", error);
  process.exitCode = 1;
});

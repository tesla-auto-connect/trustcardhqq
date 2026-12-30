// Turns routes pruned from sitemap.xml into lightweight redirect stubs.
// GitHub Pages answers 404 for a missing file, so a deleted city/category or
// shop route loses its traffic. Each route in data/legacy-redirects.json gets a
// static HTML stub with a canonical link and a meta refresh to a live page.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const ORIGIN = "https://swiftfindhq.com.ng";
const MANIFEST_PATH = path.join(repoRoot, "data", "legacy-redirects.json");
const SEO_MANIFEST_PATH = path.join(repoRoot, ".seo-pages.json");

function cleanRoute(route) {
  const clean = String(route || "").replace(/^\/+|\/+$/g, "");
  return !clean || clean.includes("..") ? "" : clean;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&#39;",
    '"': "&quot;"
  })[character]);
}

export function redirectStubHtml(target) {
  const url = `${ORIGIN}${target}`;
  // `<` inside the script string would let a target close the script element.
  const scriptUrl = JSON.stringify(url).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Moved to ${escapeHtml(target === "/" ? "SwiftFind HQ" : target)} | SwiftFind HQ</title>
  <link rel="canonical" href="${escapeHtml(url)}" />
  <meta name="robots" content="noindex,follow" />
  <meta http-equiv="refresh" content="0; url=${escapeHtml(url)}" />
  <script>location.replace(${scriptUrl} + location.search + location.hash);</script>
</head>
<body>
  <p>This page has moved to <a href="${escapeHtml(url)}">${escapeHtml(url)}</a>.</p>
</body>
</html>
`;
}

// A city directory that holds flat `<slug>.html` stubs makes GitHub Pages answer
// `/lagos` with a 301 to `/lagos/`, and that directory has no index, so the link
// lands on a 404. These parent stubs hand the route back to the SPA instead.
export function spaBounceHtml(routePath) {
  const target = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const scriptTarget = JSON.stringify(target).replace(/</g, "\\u003c");
  const refreshUrl = `/?route=${encodeURIComponent(target)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SwiftFind HQ</title>
  <link rel="canonical" href="${escapeHtml(ORIGIN + target)}" />
  <meta name="robots" content="noindex,follow" />
  <meta http-equiv="refresh" content="0; url=${escapeHtml(refreshUrl)}" />
  <script>
    (function () {
      var target = ${scriptTarget} + window.location.search;
      window.location.replace("/?route=" + encodeURIComponent(target) + window.location.hash);
    })();
  </script>
</head>
<body>
  <p>Loading SwiftFind HQ… <a href="${escapeHtml(ORIGIN + target)}">Continue</a></p>
</body>
</html>
`;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function main() {
  const manifest = await readJson(MANIFEST_PATH, { routes: {} });
  const routes = manifest.routes || {};
  const liveRoutes = new Set(await readJson(SEO_MANIFEST_PATH, []));
  const parents = new Set();
  const retained = {};
  let written = 0;
  let skipped = 0;
  let redirected = 0;
  for (const [route, rawTarget] of Object.entries(routes)) {
    const target = cleanRoute(rawTarget) ? `/${cleanRoute(rawTarget)}` : "/";
    const relative = cleanRoute(route);
    if (!relative) continue;
    // A live page always wins: the route may have regained listings, so it is
    // retired from the manifest instead of stubbed forever.
    if (liveRoutes.has(`/${relative}`)) {
      skipped += 1;
      continue;
    }
    retained[route] = rawTarget;
    const safeTarget = target === "/" || liveRoutes.has(target) ? target : "/";
    if (safeTarget !== "/") redirected += 1;
    const targetFile = path.join(repoRoot, `${relative}.html`);
    await mkdir(path.dirname(targetFile), { recursive: true });
    await writeFile(targetFile, redirectStubHtml(safeTarget), "utf8");
    const parent = path.posix.dirname(relative);
    if (parent && parent !== ".") parents.add(parent);
    written += 1;
  }
  for (const parent of parents) {
    const route = liveRoutes.has(`/${parent}`) ? `/${parent}` : "/";
    await writeFile(path.join(repoRoot, parent, "index.html"), spaBounceHtml(route), "utf8");
  }
  if (skipped) {
    await writeFile(
      MANIFEST_PATH,
      `${JSON.stringify({ count: Object.keys(retained).length, routes: retained }, null, 2)}\n`,
      "utf8"
    );
  }
  console.log(`Wrote ${written} redirect stubs (${redirected} to a matching page, ${written - redirected} to the directory, ${skipped} retired because the page is live again) and ${parents.size} directory entry points.`);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error("Could not build legacy redirects:", error);
    process.exitCode = 1;
  });
}

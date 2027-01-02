const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("the domain modules are real files, not stubs", () => {
  for (const file of [
    "services/contracts.mjs",
    "services/catalogue.mjs",
    "services/marketplace.mjs",
    "services/escrow.mjs",
    "services/pipelines.mjs",
    "services/boundary.mjs",
    "services/health.mjs"
  ]) {
    const source = read(file);
    assert.ok(source.length > 800, `${file} looks empty`);
    assert.match(source, /^export /m, `${file} exports nothing`);
  }
});

test("owner.js reads the catalogue through the cached client", () => {
  const owner = read("owner.js");
  assert.match(owner, /import \{ createCatalogueClient, mergeListings \} from "\/services\/catalogue\.mjs"/);
  assert.match(owner, /createCatalogueClient\(\{\s*\n\s*fetchPage: \(filters\) => fetchBusinessPage\(filters\)/);
  const refresh = owner.slice(owner.indexOf("async function refreshDirectoryFromServer"));
  const body = refresh.slice(0, refresh.indexOf("window.refreshDirectoryFromServer = refreshDirectoryFromServer"));
  assert.match(body, /await catalogueClient\.page\(/, "the page read must go through the cache");
  assert.doesNotMatch(body, /await fetchBusinessPage\(/, "no uncached read may remain in the directory");
});

test("a client-side city navigation asks for that city's page", () => {
  const owner = read("owner.js");
  assert.match(owner, /window\.syncDirectoryRoutePage = \(\) => \{/);
  const sync = owner.slice(owner.indexOf("window.syncDirectoryRoutePage = () => {"));
  const body = sync.slice(0, sync.indexOf("\n  };"));
  assert.match(body, /JSON\.stringify\(currentDirectoryServerFilters\(\)\) === directoryServerFiltersKey/, "an unchanged route must not refetch");
  assert.match(body, /refreshDirectoryFromServer\(\{ reset: true \}\)/);
  assert.match(body, /directorySyncInFlight\.then\(run, run\)/, "a boot read in flight is awaited, not skipped");
  const render = owner.slice(owner.indexOf("function renderDirectoryRoute("));
  const renderBody = render.slice(0, render.indexOf("\n}", render.indexOf("window.renderLiveDirectory")));
  assert.match(renderBody, /window\.syncDirectoryRoutePage\?\.\(\)/, "it runs after the route is applied, not on the notify");
});

test("the directory merge is the shared catalogue rule", () => {
  const owner = read("owner.js");
  const merge = owner.slice(owner.indexOf("function mergeDirectoryListings("));
  assert.match(merge.slice(0, 200), /return mergeListings\(existing, incoming\);/);
});

test("the product write builds its row from the marketplace domain", () => {
  const owner = read("owner.js");
  assert.match(owner, /import \{ validateListing, buildProductDraft, validateDraft,[^}]*\} from "\/services\/marketplace\.mjs(\?v=\d+)?"/);
  assert.match(owner, /const draft = buildProductDraft\(\{/);
  assert.match(owner, /const checked = validateDraft\(draft\);/);
  assert.match(owner, /if \(!checked\.ok\) \{/);
  assert.equal((owner.match(/addDoc\(collection\(db, "products"\)/g) || []).length, 1, "one product writer");
});

test("the listing scanner is the marketplace rule, not a second copy", () => {
  const owner = read("owner.js");
  const scan = owner.slice(owner.indexOf("function scanProductListing("));
  const body = scan.slice(0, scan.indexOf("\n}", scan.indexOf("{")));
  assert.match(body, /return validateListing\(\{ title, description, price \}\);/);
  assert.doesNotMatch(owner, /PRODUCT_BANNED_PHRASES/, "the phrase list lives in the domain module now");
});

test("the escrow wallet maths is the escrow domain", () => {
  const market = read("marketplace.js");
  assert.match(market, /import \{ walletSummary, canWithdraw \} from "\/services\/escrow\.mjs"/);
  assert.match(market, /const summary = walletSummary\(wallet\);/);
  assert.match(market, /const gate = canWithdraw\(state\.wallet\);/);
  assert.doesNotMatch(market, /const available = Number\(state\.wallet\?\.available \|\| 0\);/, "the gate replaced the inline check");
});

test("every route render goes through the error boundary", () => {
  const owner = read("owner.js");
  assert.match(owner, /const renderBoundary = createBoundary\(\{/);
  const render = owner.slice(owner.indexOf("function renderResolvedRoute(state)"));
  assert.match(render.slice(0, 400), /renderBoundary\.guard\("route", \(\) => renderRouteForState\(state\)\)/);
  assert.match(render.slice(0, 700), /paintRouteRecovery/, "a broken route paints a recovery card");
  assert.match(owner, /data-sf-recovery-retry/, "the card offers one retry action");
});

test("the pipelines are registered at boot and exposed for diagnostics", () => {
  const owner = read("owner.js");
  assert.match(owner, /const pipelineEngine = createPipelineEngine\(\{ events, logger: logger\.child\("pipeline"\) \}\)/);
  assert.match(owner, /createCorePipelines\(\{/);
  assert.match(owner, /window\.sfPipelines = pipelineEngine;/);
  assert.match(owner, /window\.sfCatalogue = catalogueClient;/);
  assert.match(owner, /window\.sfHealth = \(options = \{\}\) => checkHealth\(\{/);
});

test("the events that drive the pipelines are actually published", () => {
  const owner = read("owner.js");
  assert.match(owner, /events\.emit\(EVENTS\.PRODUCT_CREATED/);
  assert.match(owner, /events\.emit\(EVENTS\.DIRECTORY_LOADED/);
  assert.match(owner, /events\.emit\(EVENTS\.DIRECTORY_FAILED/);
  const market = read("marketplace.js");
  assert.match(market, /events\.emit\(EVENTS\.ESCROW_CHANGED/);
  assert.match(market, /events\.emit\(EVENTS\.WALLET_UPDATED/);
});

test("the routing and session core is untouched by the domain layer", () => {
  const router = read("services/router.mjs");
  const routes = read("services/routes.mjs");
  const session = read("services/session.mjs");
  for (const [name, source] of [["router", router], ["routes", routes], ["session", session]]) {
    assert.doesNotMatch(source, /services\/(catalogue|marketplace|escrow|pipelines|boundary|health)\.mjs/, `${name} must not depend on the domain layer`);
  }
});

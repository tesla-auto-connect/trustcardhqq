# SwiftFind HQ — System Architecture

SwiftFind HQ is a static marketplace front end (GitHub Pages + `CNAME`) over
Supabase Postgres, with Firebase Auth as the identity provider and a small
escrow gateway for buyer protection. There is no build step and no bundler: the
browser loads ES modules directly, so every module below is a file you can read
in the deployed site.

The design goal of this layer is that **each concern has exactly one writer**.
One router decides the page, one session store decides who is signed in, one
event bus fans actions out to background workflows, one contract layer validates
what crosses a boundary, and one boundary catches what still goes wrong.

```
                    ┌──────────────────────────┐
   URL / popstate → │  services/router.mjs     │ → render callback (owner.js)
   link clicks ────→│  guard · history · loop  │
   sign-in landing →└───────────┬──────────────┘
                                │ reads
                    ┌───────────▼──────────────┐
                    │  services/session.mjs    │ ← Firebase Auth callback
                    │  status · user · intent  │
                    └───────────┬──────────────┘
                                │ emits
   ┌────────────────────────────▼─────────────────────────────┐
   │  services/events.mjs  (synchronous bus)                   │
   └───────┬───────────────┬───────────────┬──────────────────┘
           │               │               │
  services/pipelines.mjs   │      services/health.mjs
  (background workflows)   │      (diagnostics)
                           │
   ┌───────────────────────▼──────────────────────────────────┐
   │  domain: catalogue.mjs · marketplace.mjs · escrow.mjs     │
   │  contracts.mjs (validation) · boundary.mjs (isolation)    │
   └───────────────────────┬──────────────────────────────────┘
                           │
        Supabase PostgREST · Edge Function `db` · escrow gateway RPC
```

## 1. Modules in `services/`

| Module | Responsibility | Owns | Never does |
| --- | --- | --- | --- |
| `routes.mjs` | The route table: business/shop alias, `/product/<city>/<slug>`, country/state/city/category, marketplace `mkt` routes, `/login` + `/register`, `/dashboard/<section>`, `/post-product` | Parsing, slug normalisation, `dashboardPath()` | Touch the DOM or history |
| `router.mjs` | The one navigation controller: guard, history write, render dispatch, generation tokens, loop breaking | `start`, `navigate`, `refresh`, `landAfterSignIn`, `isCurrent` | Know about Supabase, products or pages |
| `session.mjs` | Who is signed in, whether that is known yet, and where a finished sign-in should land | `status`, `setUser`, `waitUntilResolved`, `rememberReturn`/`consumeReturn` | Paint anything |
| `events.mjs` | Synchronous event bus with isolated handlers and a `*` wildcard | Event names (`EVENTS`), `createEventBus` | Retry or queue |
| `log.mjs` | Structured logging with redaction and a 200-record ring buffer | `logger`, `createLogger`, `setLoggerSink` | Throw |
| `contracts.mjs` | Runtime validation and sanitisation at every data boundary | `validateBusiness`, `validateProduct`, `validateWallet`, `validateDirectoryFilters`, `validateSlug`, `validateSessionUser`, scalar helpers | Fetch, or throw on bad input |
| `catalogue.mjs` | Directory filters, row merge and the cached page reader | `normaliseFilters`, `mergeListings`, `acceptRows`, `createCatalogueClient` | Render |
| `marketplace.mjs` | Listing rules and the product row | `validateListing`, `buildProductDraft`, `validateDraft`, `productCardModel` | Write to the database |
| `escrow.mjs` | Order state machine and wallet maths | `ESCROW_STATES`, `nextEscrowState`, `walletSummary`, `canWithdraw`, `contactSharingAllowed` | Call the gateway |
| `pipelines.mjs` | Event-driven background workflows | `createPipelineEngine`, `createCorePipelines` | Block the emitting action |
| `boundary.mjs` | Fault isolation for renders and data calls | `createBoundary`, `recoveryMarkup` | Swallow an error silently |
| `health.mjs` | Internal diagnostics | `checkHealth`, `HEALTH_STATUS` | Probe without a timeout |

`owner.js` and `marketplace.js` are the two entry modules. They keep the DOM,
Firebase wiring and the Supabase adapter calls; everything else lives in
`services/`.

## 2. The SPA router

`sfRouter = createRouter({ parse, classify, session, ... })` is started once in
`owner.js`:

```js
sfRouter.start({ render: renderResolvedRoute });
```

**Every** navigation goes through it: the boot pass, `popstate`, a same-origin
link click, a filter change, the dashboard buttons, `+ Post Product`, the
sign-in landing and logout. A navigation is one guard decision, at most one
history write and exactly one render.

### Generation tokens

`dispatch()` increments `generation` and stamps the state it hands to the
renderer. A slow async render checks `sfRouter.isCurrent(gen)` before painting,
so a late response for `/onitsha` cannot overwrite the `/lagos` page. Callers
that schedule work with `setTimeout` use the same check.

### The guard

`defaultGuard` only protects `dashboard` and `admin`. It returns:

| Status | Meaning | Router behaviour |
| --- | --- | --- |
| `allow` | public page, or signed in | render the route |
| `pending` | protected page, provider has not answered | render `#sf-session-pending`, re-dispatch on `session.waitUntilResolved()` |
| `gate` | protected page, definitively signed out | render the sign-in card, keep the URL |

A guard never guesses "signed out" before the provider answers. `session.mjs`
also arms an 8-second timeout, so a blocked network resolves to signed-out and
the app stays usable instead of hanging.

### Loop breaking and history

`noteTrail()` records why each dispatch happened. More than four dispatches of
the same path inside 1.5 s is treated as a redirect cycle: the router logs
`router.loop_broken`, replaces the URL with `/` and paints the home route once.
Navigating to the path already on screen re-renders in place and never pushes a
duplicate entry, so the back button matches the visitor's actual journey.

## 3. Auth lifecycle

Firebase Auth is unchanged and remains the only identity provider.

1. `session.hydrate()` reads a localStorage **hint** (uid, email, name) so the
   first paint does not flash a signed-out header. The hint never makes
   `isSignedIn()` true.
2. `onAuthStateChanged` calls `session.setUser(user)`. It does not paint.
3. On a *new* sign-in (`wasSignedIn === false`) the listener calls
   `sfRouter.landAfterSignIn()`: the remembered intent (`rememberReturn`, 30
   minute TTL, consumed once) or the page under the form decides the
   destination. On a token refresh it calls `sfRouter.refresh()` instead, which
   re-renders the current route without a history write.
4. Sign-out clears the intent, marks the session signed out and navigates to `/`
   with `replace: true`.
5. `setSupabaseAuthTokenProvider(() => currentUser.getIdToken())` feeds the `db`
   Edge Function; `currentUser` is written from the session subscription only.

`services/router.mjs`, `services/routes.mjs` and `services/session.mjs` are a
frozen core: the domain modules in this document never import them and they
never import the domain modules.

## 4. Event bus and automated pipelines

`services/events.mjs` is a synchronous bus. Handlers are isolated: a throwing
subscriber is logged and the rest still run.

### Events published

| Event | Published by | Payload |
| --- | --- | --- |
| `session.resolving` / `session.ready` / `session.changed` | `session.mjs` | status, signedIn |
| `session.signed_in` / `session.signed_out` | `session.mjs` | uid, reason |
| `route.changed` / `route.pending` / `route.gated` | `router.mjs` | path, kind, reason |
| `route.loop_break` / `route.fallback` | `router.mjs` | path, hits |
| `directory.loaded` / `directory.failed` | `owner.js` catalogue read | rows, cached, message |
| `product.created` | `publishProductListing()` | id, businessId, location |
| `claim.submitted` | claim flow | businessId |
| `escrow.changed` | `marketplace.js` withdrawal | orderId, state, amount |
| `wallet.updated` | `refreshVendorWallet()` | available, pending |
| `job.started` / `job.finished` / `job.failed` | `pipelines.mjs` | job, ms / error |
| `boundary.caught` / `boundary.recovered` | `boundary.mjs` | kind, scope, message |
| `health.checked` | `health.mjs` | status, failed[] |

### Workflows

`createCorePipelines()` registers these on the engine:

| Workflow | Listens to | Does |
| --- | --- | --- |
| `session.sync` | `session.signed_in`, `session.signed_out` | audit line + re-read the wallet |
| `product.published` | `product.created` | invalidate the catalogue cache, re-sync the search index, audit |
| `catalogue.warm` | `route.changed` (directory only) | warm the catalogue for the route the visitor opened |
| `directory.refresh` | `directory.failed` | audit + drop the cached page so the next visit retries |
| `wallet.sync` | `escrow.changed` | audit + re-read the wallet |
| `claim.audit` | `claim.submitted` | audit line |

Rules that keep the engine safe:

- A workflow runs on a microtask, so it never delays the action that emitted
  the event.
- Each workflow has a cooldown (`250`–`2000` ms) that collapses bursts — five
  filter changes in a row warm the catalogue once.
- A failing workflow logs `pipeline.failed`, emits `job.failed` and does not
  affect the others.
- Workflows only touch caches, the wallet and the audit log. They never write a
  business, product or claim record.

## 5. Data contracts and caching

### Boundaries

Every value crossing a boundary is validated by `services/contracts.mjs`:

| Boundary | Contract | On failure |
| --- | --- | --- |
| Supabase `businesses` page → directory | `validateBusiness` / `acceptRows` | the row is dropped and counted in `catalogue.rows_rejected`; the page still renders |
| Static feed (`data/listings.json`) | `validateBusiness` | same |
| Product draft → `products` write | `validateDraft` | the write is refused with a readable message |
| Escrow gateway `wallet` | `validateWallet` | the panel reads zeroes, never `NaN` |
| URL slug / filter | `validateSlug` / `validateDirectoryFilters` | the value degrades to empty or a capped default |
| Firebase user | `validateSessionUser` | the session is treated as signed out |

Validators return `{ ok, value, issues }` and never throw. Sanitising trims and
caps text, normalises Nigerian numbers to the 13-digit `234…` form, keeps only
`http(s)` and root-relative URLs, and turns cached Firestore timestamps
(`{ seconds, nanoseconds }`) into millis.

### Caching rules

| Layer | Key | TTL | Invalidation |
| --- | --- | --- | --- |
| `catalogueClient` (memory) | filter shape (`search~country~state~city~category~categories~offset~pageSize`) | 60 s | `invalidate(filters)`, `invalidate()`, or a `product.created` pipeline |
| Directory first paint | `localStorage` `swiftfind_dir_cache_v1` | 15 min (`DIRECTORY_CACHE_TTL_MS`) | written by `saveSwiftFindCache`, revalidated per card |
| Static fallback | `data/listings.json` | build-time | `scripts/build-sitemap.mjs` |
| Service worker shell | `swiftfind-shell-v<SW_VERSION>` | until version bump | bump `SW_ASSET_VERSION` in `owner.js`, the fallback in `sw.js`, and `?v=` in `index.html` |

The catalogue client also de-duplicates in-flight requests: a double tap on a
filter joins the request already on the wire (`stats().deduped`). `fresh: true`
bypasses the read-through cache but still joins an in-flight request.

`/onitsha` → `/lagos` → `/onitsha` therefore costs two requests, and the third
hop paints from memory. The `catalogue.warm` workflow prefetches the page the
current route would request, so a filter change back to a city paints from the
cache; it only fills the cache and never renders.

A directory route change still filters the rows already loaded in the browser —
the first server page is fetched once per page load and Load More asks for the
next one. That is the shipped behaviour and this layer does not change it; the
warm cache makes the paging and filter paths instant instead.

## 6. Resilience

- `services/boundary.mjs` wraps the router's render callback. The first throw is
  logged (`boundary.render`); the second consecutive throw for the same scope
  marks the route degraded and paints `#sf-route-recovery` with a single retry
  action. The URL never changes, so recovery cannot start a redirect loop.
- `guardAsync()` returns a fallback value instead of rejecting, so a failed
  catalogue page keeps the static feed on screen.
- The directory read already degrades: a Supabase failure falls back to the
  static feed and `directory.failed` drops the cached page.
- `window.sfHealth()` returns a report of router state, session readiness, the
  event bus, recent log errors and (optionally) live auth and Supabase probes.
  Every probe has a timeout, so the check itself cannot hang.

## 7. Supabase schema

`supabase/schema.sql` is idempotent and stores each record's full document in
`data jsonb` with generated columns for the hot filters.

| Table | Purpose | Key generated columns |
| --- | --- | --- |
| `businesses` | Directory rows | `name`, `slug`, `category`, `city`, `hub`, `state`, `country`, `phone`, `whatsapp`, `has_whatsapp`, `is_top_verified`, `owner_uid`, `trust_status` |
| `products` | Marketplace listings | `business_id`, `seller_uid`, `status`, `category`, `city`, `condition`, `price`, `search_vector` |
| `claim_requests` | Free verification claims | `business_id`, `status`, `claim_type` |
| `business_reviews` | Ratings | `business_id`, `rating`, `status` |
| `seller_kyc` / `kyc_submissions` | Seller identity | `uid`, `kyc_status` |
| `business_engagement_events`, `buyer_inquiry_events`, `lead_events` | Analytics | `business_id`, `event_type` |
| `listing_reports`, `whatsapp_reports` | Trust and safety | `business_id`, `status` |
| `buyer_requests`, `vendor_notifications` | Demand and messaging | `status`, `uid` |
| `platform_metrics`, `mobile_number_rules`, `nin_registry`, `claim_verifications`, `business_contact_claims`, `buyer_request_rate_limits`, `claim_otp_requests` | Platform rules and counters | varies |

Access rules: public reads go straight to PostgREST with the publishable key;
privileged reads and **all** writes go through the `db` Edge Function, which
verifies the Firebase ID token and authorises by owner/admin. The service-role
key never leaves the server. The Verified badge, claims and KYC are free —
there is no billing, checkout, payout SDK or paid placement anywhere in the app.

## 8. Firebase

Firebase is used for **Auth only**. `firestore.rules` and `app.js` are legacy
and no live page loads them. The web config is embedded in `owner.js`; the
publishable Supabase key lives in `supabase/config.js`; secrets stay in `.env`,
GitHub Secrets or the Edge Function environment.

## 9. Operational commands

```bash
cd functions && npm test                     # 414 tests, node:test
node --check owner.js                        # syntax smoke for the entry module
python3 -m http.server 12002                 # local SPA server (see scripts/ for fallback)
node scripts/build-sitemap.mjs               # refresh sitemap.xml + data/listings.json
supabase functions deploy db --project-ref smrympbavogsjzauzudq
```

In a browser console on any page:

```js
await window.sfHealth();      // router, session, bus, log, Supabase, auth
window.sfCatalogue.stats();   // cache hits, misses, deduped, in-flight
window.sfPipelines.stats();   // workflow runs, done, failed, skipped
window.sfPipelines.history(); // the last 20 job records
```

## 10. Extension rules

- A new page is a branch in `renderRouteForState()` plus a rule in
  `services/routes.mjs`. It never parses the URL itself.
- A new navigation is `sfRouter.navigate(path)`. Never call `history.pushState`
  directly outside the router.
- A new background behaviour is a workflow in `createCorePipelines()` with a
  cooldown, not a `setTimeout` chain in a click handler.
- A new data source gets a validator in `services/contracts.mjs` before it is
  rendered or written.
- A new cache gets a key, a TTL and an invalidation event.
- A new fetch in a route render is wrapped by `renderBoundary` already; an async
  one uses `boundary.guardAsync()` so a failure paints a recovery state.

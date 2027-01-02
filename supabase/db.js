// Firestore-shaped data API backed by Supabase/PostgREST.
// owner.js keeps its existing call sites, but every read/write now reaches
// Postgres. Public catalogue reads go straight to PostgREST with the
// publishable key; privileged reads/writes go through the `db` Edge Function,
// which verifies the Firebase ID token before using the service role.
import { supabase } from "./client.js";
import { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } from "./config.js";

export const db = Object.freeze({ __supabase: true });

const PUBLIC_TABLES = new Set(["businesses", "products", "business_reviews", "platform_metrics"]);
const PUBLIC_INSERT_TABLES = new Set([
  "claim_requests", "buyer_requests", "vendor_notifications", "listing_reports",
  "business_reviews", "business_engagement_events", "buyer_inquiry_events"
]);

const FIELD_MAP = Object.freeze({
  businesses: {
    isTopVerified: "is_top_verified", top_verified: "is_top_verified",
    is_verified: "verified", verified: "verified", claimed: "claimed", is_claimed: "claimed",
    createdAt: "created_at", updatedAt: "updated_at", ownerUid: "owner_uid",
    outreachStatus: "outreach_status", trust_status: "trust_status",
    verification_level: "verification_level", verification_type: "verification_type",
    ratingAverage: "rating_average", reviewCount: "review_count", countryCode: "country_code",
    name: "name", slug: "slug", category: "category", city: "city", hub: "hub",
    state: "state", country: "country", phone: "phone", whatsapp: "whatsapp",
    whatsappNumber: "whatsapp", hasWhatsApp: "has_whatsapp",
    address: "address", description: "description", cac: "cac"
  },
  products: {
    business_id: "business_id", sellerUid: "seller_uid", status: "status",
    category: "category", city: "city", condition: "condition", name: "name",
    price: "price", created_at: "created_at", updated_at: "updated_at"
  },
  claim_requests: {
    businessId: "business_id", claimantUid: "claimant_uid", claimantName: "claimant_name",
    claimantPhone: "claimant_phone", claimantRole: "claimant_role", status: "status",
    createdAt: "created_at", reviewedAt: "reviewed_at"
  },
  business_reviews: {
    businessId: "business_id", reviewerUid: "reviewer_uid", rating: "rating",
    status: "status", createdAt: "created_at"
  },
  listing_reports: {
    businessId: "business_id", reporterUid: "reporter_uid", reason: "reason",
    status: "status", createdAt: "created_at"
  },
  seller_kyc: { uid: "uid", status: "status", nin_hash: "nin_hash", createdAt: "created_at", updatedAt: "updated_at" },
  kyc_submissions: { uid: "uid", status: "status", nin_hash: "nin_hash", createdAt: "created_at", updatedAt: "updated_at" },
  nin_registry: { uid: "uid", createdAt: "created_at" },
  business_contact_claims: { businessId: "business_id", claimantUid: "claimant_uid", phoneHash: "phone_hash", status: "status", updatedAt: "updated_at" },
  business_engagement_events: { businessId: "business_id", type: "type", createdAt: "created_at" },
  buyer_inquiry_events: { businessId: "business_id", type: "type", createdAt: "created_at" },
  buyer_requests: { status: "status", city: "city", category: "category", createdAt: "created_at", updatedAt: "updated_at" },
  vendor_notifications: { businessId: "business_id", status: "status", type: "type", createdAt: "created_at", updatedAt: "updated_at" },
  platform_metrics: { createdAt: "created_at", updatedAt: "updated_at" },
  claim_otp_requests: { businessId: "business_id", phone: "phone", status: "status", createdAt: "created_at" },
  claim_verifications: { businessId: "business_id", claimantUid: "claimant_uid", status: "status", createdAt: "created_at" },
  buyer_request_rate_limits: { createdAt: "created_at" }
});

let tokenProvider = async () => "";
export function setSupabaseAuthTokenProvider(provider) {
  tokenProvider = typeof provider === "function" ? provider : async () => "";
}

function columnFor(table, field) {
  const clean = String(field || "");
  if (!clean) throw new Error("A field name is required.");
  return FIELD_MAP[table]?.[clean] || `data->>${clean}`;
}

function normalizeValue(value) {
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toMillis === "function") return new Date(value.toMillis()).toISOString();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = normalizeValue(item);
    return out;
  }
  return value;
}

function normalizeData(data) {
  return normalizeValue(data && typeof data === "object" ? data : {});
}

function makeDoc(table, row) {
  const payload = row?.data && typeof row.data === "object" ? row.data : {};
  const id = String(row?.id ?? payload.id ?? "");
  return {
    id,
    ref: { type: "doc", collection: table, id },
    exists: () => Boolean(row),
    data: () => (row ? { ...payload, id } : undefined),
    get: field => payload[field],
    _raw: row ? { ...payload, id } : null
  };
}

function makeSnapshot(table, rows) {
  const docs = (rows || []).map(row => makeDoc(table, row));
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    forEach: callback => docs.forEach(callback)
  };
}

function makeMissingDoc(table, id) {
  return {
    id: String(id || ""),
    ref: { type: "doc", collection: table, id: String(id || "") },
    exists: () => false,
    data: () => undefined,
    get: () => undefined,
    _raw: null
  };
}

export function collection(_db, name) {
  return { type: "collection", name: String(name) };
}

export function doc(dbOrCollection, nameOrId, maybeId) {
  if (dbOrCollection?.type === "collection") {
    return { type: "doc", collection: dbOrCollection.name, id: nameOrId || newId() };
  }
  return {
    type: "doc",
    collection: String(nameOrId),
    id: maybeId === undefined ? newId() : String(maybeId)
  };
}

function newId() {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return `sf${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function where(field, operator, value) {
  return { type: "where", field, operator, value };
}

export function orderBy(field, direction = "asc") {
  return { type: "orderBy", field, direction };
}

export function limit(count) {
  return { type: "limit", count: Number(count) };
}

export function startAfter(snapshot) {
  return { type: "startAfter", snapshot };
}

export function query(ref, ...constraints) {
  return { type: "query", ref, constraints: constraints.filter(Boolean) };
}

export function serverTimestamp() {
  return new Date().toISOString();
}

export const Timestamp = Object.freeze({
  fromMillis: millis => new Date(Number(millis)).toISOString(),
  fromDate: date => new Date(date).toISOString(),
  now: () => new Date().toISOString()
});

export function getFirestore() {
  return db;
}

function constraintsOf(refOrQuery) {
  return refOrQuery?.type === "query" ? refOrQuery.constraints : [];
}

function tableOf(refOrQuery) {
  const ref = refOrQuery?.type === "query" ? refOrQuery.ref : refOrQuery;
  return ref?.collection || ref?.name || "";
}

function applyFilters(builder, table, constraints) {
  let next = builder;
  for (const constraint of constraints) {
    if (constraint.type !== "where") continue;
    const column = columnFor(table, constraint.field);
    const value = normalizeValue(constraint.value);
    switch (constraint.operator) {
      case "==": next = next.eq(column, value); break;
      case "!=": next = next.neq(column, value); break;
      case ">": next = next.gt(column, value); break;
      case ">=": next = next.gte(column, value); break;
      case "<": next = next.lt(column, value); break;
      case "<=": next = next.lte(column, value); break;
      case "in": next = next.in(column, Array.isArray(value) ? value : []); break;
      case "array-contains": next = next.contains(column, value); break;
      default: throw new Error(`Unsupported Supabase filter operator: ${constraint.operator}`);
    }
  }
  return next;
}

function applyOrderAndLimit(builder, table, constraints) {
  let next = builder;
  const orders = constraints.filter(item => item.type === "orderBy");
  for (const item of orders) {
    next = next.order(columnFor(table, item.field), {
      ascending: String(item.direction).toLowerCase() !== "desc",
      nullsFirst: false
    });
  }
  const limitConstraint = constraints.find(item => item.type === "limit");
  if (limitConstraint) next = next.limit(limitConstraint.count);
  const after = constraints.find(item => item.type === "startAfter");
  if (after?.snapshot?._raw && orders.length) {
    const field = orders[0].field;
    const column = columnFor(table, field);
    const cursor = after.snapshot._raw[field];
    if (cursor !== undefined && cursor !== null) {
      next = String(orders[0].direction).toLowerCase() === "desc"
        ? next.lt(column, cursor)
        : next.gt(column, cursor);
    }
  }
  return next;
}

async function edgeCall(payload) {
  // A signed-out browser hands back "" instead of a promise, so the provider is
  // wrapped: calling .catch on that string used to break every anonymous write.
  const token = await Promise.resolve().then(() => tokenProvider()).catch(() => "");
  const headers = {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`
  };
  if (token) headers["x-firebase-token"] = token;
  const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/db`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result?.error || `Supabase function returned ${response.status}.`);
  }
  return result;
}

function serializeQuery(refOrQuery) {
  const constraints = constraintsOf(refOrQuery);
  return {
    collection: tableOf(refOrQuery),
    filters: constraints.filter(item => item.type === "where").map(item => ({
      field: item.field, operator: item.operator, value: normalizeValue(item.value)
    })),
    orders: constraints.filter(item => item.type === "orderBy").map(item => ({
      field: item.field, direction: item.direction
    })),
    limit: constraints.find(item => item.type === "limit")?.count || null,
    after: constraints.find(item => item.type === "startAfter")?.snapshot?._raw || null
  };
}

export async function getDoc(ref) {
  if (!ref || ref.type !== "doc") throw new Error("getDoc expects a document reference.");
  const table = ref.collection;
  if (!PUBLIC_TABLES.has(table)) {
    const result = await edgeCall({ action: "get", collection: table, id: ref.id });
    return result.row ? makeDoc(table, result.row) : makeMissingDoc(table, ref.id);
  }
  const { data, error } = await supabase
    .from(table)
    .select("id,data")
    .eq("id", ref.id)
    .maybeSingle();
  if (error) throw error;
  return data ? makeDoc(table, data) : makeMissingDoc(table, ref.id);
}

export async function getDocs(refOrQuery) {
  const table = tableOf(refOrQuery);
  if (!table) throw new Error("getDocs expects a collection or query.");
  if (!PUBLIC_TABLES.has(table)) {
    const result = await edgeCall({ action: "query", ...serializeQuery(refOrQuery) });
    return makeSnapshot(table, result.rows || []);
  }
  const constraints = constraintsOf(refOrQuery);
  let builder = supabase.from(table).select("id,data");
  builder = applyFilters(builder, table, constraints);
  builder = applyOrderAndLimit(builder, table, constraints);
  const { data, error } = await builder;
  if (error) throw error;
  return makeSnapshot(table, data || []);
}

async function writeOps(ops) {
  if (!ops.length) return;
  await edgeCall({ action: "write", ops });
}

export async function setDoc(ref, data, options = {}) {
  if (!ref || ref.type !== "doc") throw new Error("setDoc expects a document reference.");
  await writeOps([{
    type: "set", table: ref.collection, id: ref.id,
    data: normalizeData(data), merge: options?.merge === true
  }]);
}

// "Report No WhatsApp" is a SECURITY DEFINER RPC: it records the reporter and
// flips the listing to "Call Business" on the second distinct report, for the
// owner, or for an admin. The browser never gets write access to the flag.
export async function reportWhatsAppNotWorking(businessId, reporter = "") {
  const id = String(businessId || "").trim();
  if (!id) throw new Error("A shop is required to report a WhatsApp number.");
  const { data, error } = await supabase.rpc("report_whatsapp_not_working", {
    p_business_id: id,
    p_reporter: String(reporter || "anonymous").slice(0, 120)
  });
  if (error) throw new Error(error.message || "Could not record the report.");
  return data || { flipped: false, reports: 0 };
}

// Lead rows are written straight to PostgREST: the insert policy on
// `lead_events` already limits a row to a known type and a real shop, and a
// buyer tap must never wait on the Edge Function being reachable.
export async function insertLeadEvent(event) {
  const data = event && typeof event === "object" ? event : {};
  if (!data.businessId) return;
  const { error } = await supabase.from("lead_events").insert({ id: newId(), data });
  if (error) throw new Error(error.message || "Could not record the lead event.");
}

// One inquiry row per buyer action: which listing, which product, which buyer and
// where the conversation stands. Like a lead event it goes straight to PostgREST,
// so a buyer's "Request Quote" never waits on the Edge Function being reachable.
export async function insertInquiryEvent(event) {
  const data = event && typeof event === "object" ? event : {};
  if (!data.businessId) return;
  const { error } = await supabase.from("buyer_inquiry_events").insert({ id: newId(), data });
  if (error) throw new Error(error.message || "Could not record the inquiry.");
}

// The vendor's "SwiftFind HQ Business Impact" scorecard, counted in Postgres.
// Missing RPC (an older project) degrades to zeros instead of an error.
export async function fetchVendorInquiryTotals(businessId) {
  const id = String(businessId || "").trim();
  if (!id) return { views: 0, inquiries: 0, closed: 0 };
  const { data, error } = await supabase.rpc("vendor_inquiry_totals", { p_business_id: id });
  if (error) return { views: 0, inquiries: 0, closed: 0 };
  return {
    views: Number(data?.views || 0),
    inquiries: Number(data?.inquiries || 0),
    closed: Number(data?.closed || 0)
  };
}

// Unclaimed / Invited / Claimed for the admin outreach cards.
export async function fetchOutreachCounts() {
  const { data, error } = await supabase.rpc("outreach_counts");
  if (error) return { unclaimed: 0, invited: 0, claimed: 0, optedOut: 0 };
  return {
    unclaimed: Number(data?.unclaimed || 0),
    invited: Number(data?.invited || 0),
    claimed: Number(data?.claimed || 0),
    optedOut: Number(data?.optedOut || 0)
  };
}

// The one-click claim. The token arrived on the business's own WhatsApp number or
// email, so the database trusts it to move ownership — and nothing else.
export async function claimBusinessWithToken(token, { uid = "", email = "", name = "" } = {}) {
  const clean = String(token || "").trim();
  if (!clean) return { claimed: false, reason: "missing_token" };
  const { data, error } = await supabase.rpc("claim_business_with_token", {
    p_token: clean,
    p_uid: String(uid || "").trim(),
    p_email: String(email || "").trim(),
    p_name: String(name || "").trim()
  });
  if (error) throw new Error(error.message || "Could not claim this shop.");
  return data || { claimed: false, reason: "unknown_token" };
}

// Every active product for the shops on screen, in one query. The directory card
// strip and the storefront price list both read from here.
export async function fetchProductsForBusinesses(businessIds = [], { limit: rowLimit = 240 } = {}) {
  const ids = [...new Set((Array.isArray(businessIds) ? businessIds : []).map(id => String(id || "").trim()).filter(Boolean))];
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("products")
    .select("id,data")
    .in("business_id", ids)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(Math.max(24, Math.min(Number(rowLimit) || 240, 400)));
  if (error) throw error;
  return (data || []).map(row => ({ id: row.id, ...(row.data || {}) }));
}

// Spend one free urgent-broadcast credit. The RPC decides atomically, so two
// buyers asking at the same time can never push a balance below zero.
export async function consumeLeadCredit(businessId, { city = "", category = "", buyerQuery = "" } = {}) {
  const id = String(businessId || "").trim();
  if (!id) return { charged: false, reason: "missing_business", balance: 0 };
  const { data, error } = await supabase.rpc("consume_lead_credit", {
    p_business_id: id,
    p_city: String(city || "").slice(0, 120),
    p_category: String(category || "").slice(0, 120),
    p_buyer_query: String(buyerQuery || "").slice(0, 500)
  });
  if (error) throw new Error(error.message || "Could not spend a lead credit.");
  return data || { charged: false, balance: 0 };
}

// A shop that is out of credits still appears in the buyer's results; what it
// loses is the alert. Recording that gap is what the upsell is built on.
export async function logMissedLead(businessId, { city = "", category = "", buyerQuery = "" } = {}) {
  const id = String(businessId || "").trim();
  if (!id) return { logged: false, reason: "missing_business" };
  const { data, error } = await supabase.rpc("log_missed_lead", {
    p_business_id: id,
    p_city: String(city || "").slice(0, 120),
    p_category: String(category || "").slice(0, 120),
    p_buyer_query: String(buyerQuery || "").slice(0, 500)
  });
  if (error) throw new Error(error.message || "Could not record the missed lead.");
  return data || { logged: false };
}

// Free signups -> Tier 1 -> leads -> paid upgrades -> MRR, counted in Postgres.
export async function fetchFunnelMetrics() {
  const { data, error } = await supabase.rpc("platform_funnel_metrics");
  if (error) throw error;
  return data || {};
}

export async function updateDoc(ref, data) {
  if (!ref || ref.type !== "doc") throw new Error("updateDoc expects a document reference.");
  await writeOps([{
    type: "update", table: ref.collection, id: ref.id, data: normalizeData(data)
  }]);
}

export async function deleteDoc(ref) {
  if (!ref || ref.type !== "doc") throw new Error("deleteDoc expects a document reference.");
  await writeOps([{ type: "delete", table: ref.collection, id: ref.id }]);
}

export async function addDoc(collectionRef, data) {
  if (!collectionRef || collectionRef.type !== "collection") {
    throw new Error("addDoc expects a collection reference.");
  }
  const id = newId();
  await writeOps([{
    type: "set", table: collectionRef.name, id, data: normalizeData(data), merge: false
  }]);
  return { id, type: "doc", collection: collectionRef.name };
}

export function writeBatch() {
  const ops = [];
  return {
    set(ref, data, options = {}) {
      ops.push({
        type: "set", table: ref.collection, id: ref.id,
        data: normalizeData(data), merge: options?.merge === true
      });
      return this;
    },
    update(ref, data) {
      ops.push({ type: "update", table: ref.collection, id: ref.id, data: normalizeData(data) });
      return this;
    },
    delete(ref) {
      ops.push({ type: "delete", table: ref.collection, id: ref.id });
      return this;
    },
    async commit() {
      await writeOps(ops);
    }
  };
}

export async function runTransaction(_db, callback) {
  const ops = [];
  const transaction = {
    get: ref => getDoc(ref),
    set: (ref, data, options = {}) => {
      ops.push({
        type: "set", table: ref.collection, id: ref.id,
        data: normalizeData(data), merge: options?.merge === true
      });
    },
    update: (ref, data) => {
      ops.push({ type: "update", table: ref.collection, id: ref.id, data: normalizeData(data) });
    },
    delete: ref => {
      ops.push({ type: "delete", table: ref.collection, id: ref.id });
    }
  };
  const result = await callback(transaction);
  await writeOps(ops);
  return result;
}

// Polling snapshots keep the existing admin/owner listeners working without a
// second realtime connection per collection. Public pages do not use these.
export function onSnapshot(refOrQuery, callback, onError) {
  let stopped = false;
  const run = async () => {
    try {
      const snapshot = refOrQuery?.type === "doc" ? await getDoc(refOrQuery) : await getDocs(refOrQuery);
      if (!stopped) callback(snapshot);
    } catch (error) {
      if (!stopped) onError?.(error);
    }
  };
  run();
  const timer = setInterval(run, 30000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

const HOME_MIX_COUNTRY = "Nigeria";
const HOME_MIX_COUNTRY_PER_BLOCK = 5;
const COUNT_ONLY = { count: "exact", head: true };

// The unscoped homepage feed interleaves five Nigerian shops with one shop from
// the rest of Africa, so the first screen is never one country alphabetically.
// The walk is deterministic, which keeps Load More stable at every offset.
export function homeMixBlocks(countryCount, otherCount, perBlock = HOME_MIX_COUNTRY_PER_BLOCK) {
  const blocks = [];
  let country = 0;
  let other = 0;
  while (country < countryCount || other < otherCount) {
    const size = Math.min(perBlock, countryCount - country);
    if (size > 0) {
      blocks.push({ key: "country", start: country, size });
      country += size;
    }
    if (other < otherCount) {
      blocks.push({ key: "other", start: other, size: 1 });
      other += 1;
    }
  }
  return blocks;
}

export function homeMixPage(blocks, offset, pageSize) {
  const ranges = [];
  let cursor = 0;
  let remaining = Math.max(0, Number(pageSize) || 0);
  for (const block of blocks) {
    if (remaining <= 0) break;
    const end = cursor + block.size;
    if (end <= offset) {
      cursor = end;
      continue;
    }
    const skip = Math.max(0, offset - cursor);
    const size = Math.min(block.size - skip, remaining);
    ranges.push({ key: block.key, start: block.start + skip, size });
    remaining -= size;
    cursor = end;
  }
  return ranges;
}

// Every public listing must be contactable, so the directory queries only read
// rows whose generated `phone` column holds a number. Admin counters keep their
// own unfiltered queries.
function withContactNumber(builder) {
  return builder.not("phone", "is", null).neq("phone", "");
}

async function countBusinessRows(build) {
  let builder = supabase.from("businesses").select("id", COUNT_ONLY);
  if (build) builder = build(builder);
  const { count, error } = await builder;
  if (error) throw error;
  return Number.isFinite(count) ? count : 0;
}

// Exact total for a status/country slice, so the admin queue can print
// "Showing 25 of N" without downloading every row.
export function countBusinesses({ statuses = [], country = "" } = {}) {
  return countBusinessRows(builder => {
    let next = builder;
    const statusList = (Array.isArray(statuses) ? statuses : [statuses]).filter(Boolean);
    if (statusList.length) next = next.in("outreach_status", statusList);
    if (country) next = next.eq("country", country);
    return next;
  });
}

function businessOrderQuery(build) {
  return withContactNumber(build(supabase.from("businesses").select("id,data")))
    .order("is_top_verified", { ascending: false, nullsFirst: false })
    .order("claimed", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true });
}

async function fetchMixedBusinessPage({ offset = 0, pageSize = 24 } = {}) {
  const from = Math.max(0, Number(offset) || 0);
  const size = Math.max(1, Math.min(100, Number(pageSize) || 24));
  const [countryCount, otherCount] = await Promise.all([
    countBusinessRows(builder => withContactNumber(builder.eq("country", HOME_MIX_COUNTRY))),
    countBusinessRows(builder => withContactNumber(builder.neq("country", HOME_MIX_COUNTRY)))
  ]);
  const ranges = homeMixPage(homeMixBlocks(countryCount, otherCount), from, size);
  const pages = await Promise.all(ranges.map(range => businessOrderQuery(builder => (range.key === "country"
    ? builder.eq("country", HOME_MIX_COUNTRY)
    : builder.neq("country", HOME_MIX_COUNTRY)
  )).range(range.start, range.start + range.size - 1)));
  const rows = [];
  for (const page of pages) {
    for (const row of page.data || []) rows.push({ id: row.id, ...(row.data || {}) });
  }
  return { rows, total: countryCount + otherCount };
}

// Exact database-wide counters for the admin overview: head counts scan an
// index and never depend on how much of the table the browser has loaded.
export async function fetchBuyerTotals() {
  const { data, error } = await supabase.rpc("platform_buyer_totals");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return {
    requests: Number(row?.total_requests || 0),
    leads: Number(row?.total_leads || 0)
  };
}

export async function fetchPlatformTotals() {
  const [total, claimed, verified, pendingOutreach, buyers] = await Promise.all([
    countBusinessRows(),
    countBusinessRows(builder => builder.or('owner_uid.neq."",claimed.is.true')),
    countBusinessRows(builder => builder.or("is_top_verified.is.true,verified.is.true")),
    countBusinessRows(builder => builder.eq("outreach_status", "uncontacted")),
    fetchBuyerTotals().catch(() => null)
  ]);
  return {
    total,
    claimed,
    verified,
    pendingOutreach,
    buyerRequests: buyers?.requests ?? null,
    buyerLeads: buyers?.leads ?? null
  };
}

// "Nnewi" has to match "Nnewi", "Nnewi North" and "Nnewi, Anambra" whatever the
// casing: imported data is not consistent, and a city route must never come up
// empty because of a comma or a capital letter.
function cityFilterPattern(city) {
  return String(city || "").replace(/[%,()*"\\]/g, " ").replace(/\s+/g, " ").trim();
}

// A buyer types "wedding cake delivered", the shop is called "KNL cakes": the
// simple dictionary keeps "cakes" and "cake" apart, so a keyword pass ORs the
// terms across the columns a buyer can recognise instead of full-text search.
function keywordFilterExpression(keyword) {
  const terms = (String(keyword || "").toLowerCase().match(/[a-z0-9]{4,}/g) || []).slice(0, 3);
  if (!terms[0]) return "";
  return terms
    .flatMap(term => ["name", "category", "description"].map(column => `${column}.ilike.%${term}%`))
    .join(",");
}

export async function fetchBusinessPage({ search = "", keyword = "", country = "", city = "", state = "", category = "", categories = [], offset = 0, pageSize = 24 } = {}) {
  const categoryList = (Array.isArray(categories) ? categories : []).map(String).filter(Boolean);
  if (!String(search).trim() && !keyword && !country && !city && !state && !category && !categoryList.length) {
    return fetchMixedBusinessPage({ offset, pageSize });
  }
  let builder = withContactNumber(
    supabase.from("businesses").select("id,data", { count: "exact" })
  );
  if (country) builder = builder.eq("country", country);
  if (state) builder = builder.eq("state", state);
  const cityPattern = cityFilterPattern(city);
  if (cityPattern) {
    builder = builder.or(`city.ilike.%${cityPattern}%,hub.ilike.%${cityPattern}%`);
  }
  if (category) builder = builder.eq("category", category);
  if (categoryList.length) builder = builder.in("category", categoryList);
  const keywordFilter = keywordFilterExpression(keyword);
  if (keywordFilter) builder = builder.or(keywordFilter);
  if (search) {
    const safe = String(search).replace(/[%,()]/g, " ").trim();
    // search_vector is built with to_tsvector('simple', ...) in schema.sql, so the
    // query has to be parsed with the same config.
    if (safe) builder = builder.textSearch("search_vector", safe, { type: "wfts", config: "simple" });
  }
  const from = Math.max(0, Number(offset) || 0);
  const to = from + Math.max(1, Math.min(100, Number(pageSize) || 24)) - 1;
  const { data, error, count } = await builder
    .order("is_top_verified", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true })
    .range(from, to);
  if (error) throw error;
  return {
    rows: (data || []).map(row => ({ id: row.id, ...(row.data || {}) })),
    total: Number.isFinite(count) ? count : (data || []).length
  };
}

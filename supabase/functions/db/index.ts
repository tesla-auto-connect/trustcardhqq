// Supabase Edge Function: verified database gateway.
// Deploy with: supabase functions deploy db --project-ref smrympbavogsjzauzudq
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase.
// Optional: FIREBASE_API_KEY, ADMIN_EMAIL.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const FIREBASE_API_KEY = Deno.env.get("FIREBASE_API_KEY") || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";
const ADMIN_EMAIL = Deno.env.get("ADMIN_EMAIL") || "swiftfindhq@gmail.com";

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-firebase-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const TABLES = new Set([
  "businesses", "products", "claim_requests", "business_reviews", "listing_reports",
  "seller_kyc", "kyc_submissions", "nin_registry", "business_contact_claims",
  "business_engagement_events", "buyer_inquiry_events", "buyer_requests",
  "vendor_notifications", "platform_metrics", "claim_otp_requests",
  "claim_verifications", "buyer_request_rate_limits",
  "lead_events", "missed_leads", "subscriptions", "payment_events"
]);

const PUBLIC_INSERT = new Set([
  "buyer_requests", "vendor_notifications", "listing_reports", "business_reviews",
  "business_engagement_events", "buyer_inquiry_events", "lead_events"
]);

// A lead row is a fact about a buyer, not a claim about a shop: it may only
// carry the fields the directory itself already knows.
const LEAD_EVENT_FIELDS = new Set([
  "businessId", "leadType", "buyerQuery", "city", "category", "source", "trackingRef"
]);
const LEAD_EVENT_TYPES = new Set(["whatsapp_click", "call_click", "broadcast_lead", "profile_view"]);

// An inquiry row is the attribution chain for one buyer action: which shop, which
// product, who asked and where the conversation stands. A browser may open one;
// only the shop that owns the listing may move it to replied or closed.
const INQUIRY_TYPES = new Set(["quote", "escrow", "chat", "contact", "product", "profile_view"]);
const INQUIRY_STATUSES = new Set(["new", "replied", "closed"]);

function isInquiryEvent(payload: Record<string, unknown>) {
  if (!String(payload.businessId || "").trim()) return false;
  if (!INQUIRY_TYPES.has(String(payload.type || "quote"))) return false;
  const status = String(payload.status || "new");
  if (!INQUIRY_STATUSES.has(status)) return false;
  return Object.keys(payload).every((key) =>
    ["businessId", "listingId", "productId", "buyerId", "type", "status", "message", "createdAt"].includes(key)
  );
}

const FIELD_MAP: Record<string, Record<string, string>> = {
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
    businessId: "business_id", claimantUid: "claimant_uid", status: "status",
    createdAt: "created_at", reviewedAt: "reviewed_at"
  },
  business_reviews: { businessId: "business_id", reviewerUid: "reviewer_uid", rating: "rating", status: "status", createdAt: "created_at" },
  listing_reports: { businessId: "business_id", reporterUid: "reporter_uid", reason: "reason", status: "status", createdAt: "created_at" },
  seller_kyc: { uid: "uid", status: "status", createdAt: "created_at", updatedAt: "updated_at" },
  kyc_submissions: { uid: "uid", status: "status", createdAt: "created_at", updatedAt: "updated_at" },
  nin_registry: { uid: "uid", createdAt: "created_at" },
  business_contact_claims: { businessId: "business_id", claimantUid: "claimant_uid", phoneHash: "phone_hash", status: "status", updatedAt: "updated_at" },
  business_engagement_events: { businessId: "business_id", type: "type", createdAt: "created_at" },
  buyer_inquiry_events: { businessId: "business_id", type: "type", createdAt: "created_at" },
  buyer_requests: { status: "status", city: "city", category: "category", createdAt: "created_at", updatedAt: "updated_at" },
  vendor_notifications: { businessId: "business_id", status: "status", type: "type", createdAt: "created_at", updatedAt: "updated_at" },
  platform_metrics: { createdAt: "created_at", updatedAt: "updated_at" },
  claim_otp_requests: { businessId: "business_id", phone: "phone", status: "status", createdAt: "created_at" },
  claim_verifications: { businessId: "business_id", claimantUid: "claimant_uid", status: "status", createdAt: "created_at" },
  buyer_request_rate_limits: { createdAt: "created_at" },
  lead_events: { businessId: "business_id", leadType: "lead_type", buyerQuery: "buyer_query", city: "city", category: "category", source: "source", trackingRef: "tracking_ref", chargedCredit: "charged_credit", createdAt: "created_at" },
  missed_leads: { businessId: "business_id", city: "city", category: "category", buyerQuery: "buyer_query", reason: "reason", status: "status", createdAt: "created_at", updatedAt: "updated_at" },
  subscriptions: { businessId: "business_id", ownerUid: "owner_uid", planTier: "plan_tier", status: "status", provider: "provider", providerReference: "provider_reference", amount: "amount", currency: "currency", createdAt: "created_at", updatedAt: "updated_at" },
  payment_events: { provider: "provider", eventType: "event_type", reference: "reference", status: "status", amount: "amount", createdAt: "created_at" }
};

const PUBLIC_COUNTERS = new Set([
  "ratingAverage", "reviewCount", "profile_views", "last_profile_view_at",
  "whatsapp_clicks", "call_clicks", "lead_clicks", "last_lead_click_at",
  "buyer_inquiries", "last_inquiry_at"
]);

const OWNER_PROFILE_FIELDS = new Set([
  "ownerUid", "ownerEmail", "ownerName", "name", "category", "hub", "address",
  "city", "state", "country", "countryCode", "whatsapp", "phone", "hours",
  "hasWhatsApp", "whatsappNumber",
  "description", "cac", "verification_type", "shopVideoUrl", "websiteUrl",
  "instagramUrl", "facebookUrl", "photo", "photoUrl", "images", "logo",
  "coverImage", "tags", "services", "slug", "createdAt", "updatedAt",
  "referredBy", "referralCreditGiven", "referralCreditedAt", "latitude",
  "longitude", "geo", "placeId", "source", "sourceId"
]);
const OWNER_PRIORITY_FIELDS = new Set([
  "referralRewardsClaimed", "claimableReferrals", "verificationPriority",
  "verificationPriorityRequestedAt"
]);
const OWNER_BADGE_EXPIRY_FIELDS = new Set([
  "isTopVerified", "top_verified", "verified", "verifiedBadge", "tier1Verified",
  "verifiedTier", "verification_level", "verificationLevel", "badge_expires_at",
  "topVerifiedExpiredAt", "trust_status"
]);
const REFERRAL_COUNTER_FIELDS = new Set([
  "referralCount", "verifiedReferrals", "claimableReferrals"
]);

function isLeadEvent(payload: Record<string, unknown>) {
  const keys = Object.keys(payload || {});
  return String(payload?.businessId || "").trim() !== "" &&
    LEAD_EVENT_TYPES.has(String(payload?.leadType || "")) &&
    keys.every(key => LEAD_EVENT_FIELDS.has(key));
}

function isPublicCounterPatch(payload: Record<string, unknown>) {
  const keys = Object.keys(payload || {});
  return keys.length > 0 && keys.every(key => PUBLIC_COUNTERS.has(key));
}

function onlyFields(payload: Record<string, unknown>, allowed: Set<string>) {
  const keys = Object.keys(payload || {});
  return keys.length > 0 && keys.every(key => allowed.has(key));
}

function isValidReviewAggregatePatch(existing: any, payload: Record<string, any>) {
  if (payload.ratingAverage === undefined && payload.reviewCount === undefined) return true;
  const previousCount = Number(existing?.data?.reviewCount || 0);
  const nextCount = Number(payload.reviewCount);
  const nextAverage = Number(payload.ratingAverage);
  return Number.isFinite(nextCount) && nextCount === previousCount + 1 &&
    Number.isFinite(nextAverage) && nextAverage >= 1 && nextAverage <= 5;
}

function millis(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const seconds = Number(record.seconds ?? record._seconds);
    if (Number.isFinite(seconds)) return seconds * 1000;
  }
  return NaN;
}

function badgeExpiryMillis(data: Record<string, any>) {
  return millis(
    data.verifiedUntil ?? data.verifiedExpiresAt ?? data.badgeExpiresAt ??
    data.badge_expires_at ?? data.topVerifiedExpiresAt
  );
}

type FirebaseUser = { uid: string; email: string };
type Filter = { field: string; operator: string; value: unknown };
type Order = { field: string; direction: string };
type WriteOp = { type: string; table: string; id: string; data?: Record<string, unknown>; merge?: boolean };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function columnFor(table: string, field: string) {
  return FIELD_MAP[table]?.[field] || `data->>${field}`;
}

async function verifyFirebaseToken(token: string): Promise<FirebaseUser | null> {
  if (!token) return null;
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token })
    }
  );
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  const account = payload?.users?.[0];
  if (!account?.localId) return null;
  return { uid: String(account.localId), email: String(account.email || "") };
}

function isAdmin(user: FirebaseUser | null) {
  return Boolean(user && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

function cleanId(value: unknown) {
  const id = String(value || "").trim();
  if (!id || id.length > 256) throw new Error("A valid id is required.");
  return id;
}

function cleanTable(value: unknown) {
  const table = String(value || "");
  if (!TABLES.has(table)) throw new Error(`Unknown table: ${table}`);
  return table;
}

function cleanData(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function applyFilter(builder: any, table: string, filter: Filter) {
  const column = columnFor(table, String(filter.field || ""));
  switch (filter.operator) {
    case "==": return builder.eq(column, filter.value);
    case "!=": return builder.neq(column, filter.value);
    case ">": return builder.gt(column, filter.value);
    case ">=": return builder.gte(column, filter.value);
    case "<": return builder.lt(column, filter.value);
    case "<=": return builder.lte(column, filter.value);
    case "in": return builder.in(column, Array.isArray(filter.value) ? filter.value : []);
    case "array-contains": return builder.contains(column, filter.value);
    default: throw new Error(`Unsupported filter operator: ${filter.operator}`);
  }
}

async function readRow(table: string, id: string) {
  const { data, error } = await service.from(table).select("id,data").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

function canReadRow(table: string, id: string, row: any, user: FirebaseUser | null) {
  if (isAdmin(user)) return true;
  if (!user) return false;
  const payload = row?.data || {};
  switch (table) {
    case "buyer_inquiry_events": {
      if (!isInquiryEvent(payload)) throw new Error("An inquiry needs a shop and a known type.");
      const shop = await readRow("businesses", String(payload.businessId || ""));
      if (shop?.data?.ownerUid !== user.uid) throw new Error("Only the shop can update this inquiry.");
      op.data = { ...payload, businessId: payload.businessId };
      return;
    }
    case "claim_requests":
      return payload.claimantUid === user.uid;
    case "seller_kyc":
    case "kyc_submissions":
      return id === user.uid || payload.uid === user.uid;
    case "business_contact_claims":
      return payload.claimantUid === user.uid;
    case "subscriptions":
      return payload.ownerUid === user.uid;
    default:
      return false;
  }
}

function authorizedReadQuery(table: string, user: FirebaseUser | null) {
  if (isAdmin(user)) return { column: "", value: "" };
  if (!user) throw new Error("Sign in to read this collection.");
  if (table === "claim_requests") return { column: "claimant_uid", value: user.uid };
  if (table === "seller_kyc" || table === "kyc_submissions") return { column: "id", value: user.uid };
  if (table === "business_contact_claims") return { column: "claimant_uid", value: user.uid };
  if (table === "subscriptions") return { column: "owner_uid", value: user.uid };
  throw new Error("This collection is admin-only.");
}

async function handleQuery(body: any, user: FirebaseUser | null) {
  const table = cleanTable(body.collection);
  let builder = service.from(table).select("id,data");
  const scope = authorizedReadQuery(table, user);
  if (scope.column) builder = builder.eq(scope.column, scope.value);
  for (const filter of (body.filters || []) as Filter[]) {
    builder = applyFilter(builder, table, filter);
  }
  for (const order of (body.orders || []) as Order[]) {
    builder = builder.order(columnFor(table, order.field), {
      ascending: String(order.direction).toLowerCase() !== "desc",
      nullsFirst: false
    });
  }
  if (body.after && body.orders?.length) {
    const field = String(body.orders[0].field);
    const cursor = body.after[field];
    if (cursor !== undefined && cursor !== null) {
      builder = String(body.orders[0].direction).toLowerCase() === "desc"
        ? builder.lt(columnFor(table, field), cursor)
        : builder.gt(columnFor(table, field), cursor);
    }
  }
  if (body.limit) builder = builder.limit(Math.min(Number(body.limit) || 24, 1000));
  const { data, error } = await builder;
  if (error) throw error;
  return json({ rows: data || [] });
}

async function handleGet(body: any, user: FirebaseUser | null) {
  const table = cleanTable(body.collection);
  const id = cleanId(body.id);
  const row = await readRow(table, id);
  if (!row) return json({ row: null });
  if (!canReadRow(table, id, row, user)) throw new Error("You are not allowed to read this row.");
  return json({ row });
}

function assertUserWrite(table: string, op: WriteOp, existing: any, user: FirebaseUser | null, linkedBusiness: any = null) {
  const payload = op.data || {};
  if (isAdmin(user)) return;
  if (!user) {
    if (op.type !== "set" || !PUBLIC_INSERT.has(table)) {
      throw new Error("Sign in to write this collection.");
    }
    if (table === "business_reviews") {
      const rating = Number(payload.rating);
      if (!Number.isFinite(rating) || rating < 1 || rating > 5) throw new Error("Rating must be 1-5.");
    }
    if (table === "lead_events" && !isLeadEvent(payload)) {
      throw new Error("A lead event needs a shop, a known type and nothing else.");
    }
    if (table === "buyer_inquiry_events") {
      if (!isInquiryEvent(payload)) throw new Error("An inquiry needs a shop and a known type.");
      // A buyer opens a thread; only the vendor closes the deal.
      op.data = { ...payload, status: "new" };
    }
    return;
  }
  switch (table) {
    case "claim_requests":
      if (op.type !== "set") throw new Error("Only an admin can review claims.");
      if (payload.claimantUid && payload.claimantUid !== user.uid) throw new Error("Claimant does not match.");
      op.data = { ...payload, claimantUid: user.uid, status: "pending" };
      return;
    case "businesses": {
      if (isPublicCounterPatch(payload)) {
        if (!existing) throw new Error("Business not found.");
        if (!isValidReviewAggregatePatch(existing, payload)) throw new Error("Review aggregates must increase by one.");
        return;
      }
      const ownerUid = String(existing?.data?.ownerUid || "");
      if (ownerUid && ownerUid !== user.uid) {
        if (onlyFields(payload, REFERRAL_COUNTER_FIELDS)) return;
        throw new Error("This business belongs to another owner.");
      }
      if (!ownerUid) {
        if (payload.ownerUid !== user.uid) throw new Error("Owner does not match.");
        if (!onlyFields(payload, OWNER_PROFILE_FIELDS)) throw new Error("Owners may only write profile fields.");
        return;
      }
      if (onlyFields(payload, OWNER_PRIORITY_FIELDS)) return;
      if (onlyFields(payload, OWNER_BADGE_EXPIRY_FIELDS)) {
        if (existing?.data?.isTopVerified !== true) throw new Error("There is no active badge to expire.");
        const expiry = badgeExpiryMillis(existing.data);
        if (!Number.isFinite(expiry) || expiry > Date.now()) throw new Error("The badge has not expired yet.");
        return;
      }
      if (!onlyFields(payload, OWNER_PROFILE_FIELDS)) throw new Error("Owners may only write profile fields.");
      if (existing?.data?.isTopVerified === true) {
        for (const field of ["name", "cac", "cacNumber", "verification_type"]) {
          if (payload[field] !== undefined && payload[field] !== existing.data[field]) {
            throw new Error("The business identity is locked while the badge is active.");
          }
        }
      }
      return;
    }
    case "products": {
      if (payload.sellerUid && payload.sellerUid !== user.uid) throw new Error("Seller does not match.");
      if (existing?.data?.sellerUid && existing.data.sellerUid !== user.uid) throw new Error("Seller does not match.");
      const businessId = String(payload.business_id || existing?.data?.business_id || "");
      if (!businessId) throw new Error("A product needs a business.");
      if (linkedBusiness?.data?.ownerUid !== user.uid) throw new Error("You can only sell from your own business.");
      op.data = { ...payload, sellerUid: payload.sellerUid || existing?.data?.sellerUid || user.uid };
      return;
    }
    case "seller_kyc":
    case "kyc_submissions":
      if (op.id !== user.uid) throw new Error("KYC rows are private to the signed-in seller.");
      return;
    case "nin_registry":
      if (op.type !== "set") throw new Error("NIN registry rows are append-only.");
      op.data = { ...payload, uid: user.uid };
      return;
    case "business_contact_claims":
      if (payload.claimantUid && payload.claimantUid !== user.uid) throw new Error("Claimant does not match.");
      op.data = { ...payload, claimantUid: user.uid };
      return;
    case "business_reviews":
      if (op.type !== "set") throw new Error("Only an admin can edit reviews.");
      op.data = { ...payload, reviewerUid: user.uid };
      return;
    case "listing_reports":
      if (op.type !== "set") throw new Error("Only an admin can edit reports.");
      op.data = { ...payload, reporterUid: user.uid, status: "new" };
      return;
    case "business_engagement_events":
    case "buyer_inquiry_events":
    case "buyer_requests":
    case "vendor_notifications":
    case "lead_events":
      if (op.type !== "set") throw new Error("Event rows are append-only.");
      if (!isLeadEvent(payload)) throw new Error("A lead event needs a shop, a known type and nothing else.");
      return;
    default:
      throw new Error("This collection is admin-only.");
  }
}

async function handleWrite(body: any, user: FirebaseUser | null) {
  const ops = Array.isArray(body.ops) ? body.ops as WriteOp[] : [];
  if (!ops.length) return json({ ok: true });
  if (ops.length > 500) throw new Error("Too many writes in one batch.");
  const prepared: WriteOp[] = [];
  for (const raw of ops) {
    const op: WriteOp = {
      type: String(raw.type || ""),
      table: cleanTable(raw.table),
      id: cleanId(raw.id),
      data: cleanData(raw.data),
      merge: raw.merge === true
    };
    const existing = op.table === "businesses" || op.table === "products"
      ? await readRow(op.table, op.id)
      : null;
    const linkedBusiness = op.table === "products"
      ? await readRow("businesses", String(op.data?.business_id || existing?.data?.business_id || ""))
      : null;

    // Anonymous reviews and card clicks may only touch public aggregates and
    // lead counters, never identity, verification or ownership fields.
    if (!user && op.table === "businesses") {
      if (!isPublicCounterPatch(op.data || {})) {
        throw new Error("Anonymous callers may only update public counters.");
      }
      if (!existing) throw new Error("Business not found.");
      if (!isValidReviewAggregatePatch(existing, op.data || {})) {
        throw new Error("Review aggregates must increase by one.");
      }
      prepared.push(op);
      continue;
    }

    assertUserWrite(op.table, op, existing, user, linkedBusiness);
    prepared.push(op);
  }
  const { data, error } = await service.rpc("apply_db_ops", { p_ops: prepared });
  if (error) throw error;
  return json({ ok: true, result: data });
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const user = await verifyFirebaseToken(request.headers.get("x-firebase-token") || "");
    const body = await request.json().catch(() => ({}));
    if (body.action === "get") return await handleGet(body, user);
    if (body.action === "query") return await handleQuery(body, user);
    if (body.action === "write") return await handleWrite(body, user);
    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("db function error", error);
    return json({ error: error instanceof Error ? error.message : "Database request failed." }, 400);
  }
});

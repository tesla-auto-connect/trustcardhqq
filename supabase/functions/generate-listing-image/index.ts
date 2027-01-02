// Supabase Edge Function: the photorealistic listing photo generator.
//
// Deploy with:
//   supabase functions deploy generate-listing-image --project-ref smrympbavogsjzauzudq --no-verify-jwt
// Secrets:
//   OPENAI_API_KEY   — image generation (never in the browser bundle)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — injected by Supabase
// Storage: a public bucket named `listing-images` (the function creates it on
// first use). Objects land at ai/<listingId>.png and the public URL is saved on
// the product row, so a normal page load never calls this function again.
//
// Actions
//   status    no auth      → { configured, bucket } so the editor can gate itself
//   generate  seller/admin → one product, matched to its shop and city
//   backfill  service      → every listing still missing a photo, in batches
//
// The browser never sees OPENAI_API_KEY and never writes an image URL itself:
// the function decides, generates, uploads and patches the row.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  IMAGE_BUCKET,
  IMAGE_MODEL,
  buildImagePrompt,
  generatedImageRecord,
  imageObjectPath,
  listingImagePatch,
  openAiImageRequest,
  readImageResult,
  shouldGenerate
} from "./listing-image.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";
const FIREBASE_API_KEY = Deno.env.get("FIREBASE_API_KEY") || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";
const ADMIN_EMAIL = (Deno.env.get("ADMIN_EMAIL") || "swiftfindhq@gmail.com").toLowerCase();

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-firebase-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function log(message: string, detail: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ fn: "generate-listing-image", message, ...detail }));
}

function bearer(req: Request) {
  const header = req.headers.get("authorization") || "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

async function verifyFirebaseToken(token: string): Promise<{ uid: string; email: string } | null> {
  if (!token) return null;
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) }
  );
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  const account = payload?.users?.[0];
  if (!account?.localId) return null;
  return { uid: String(account.localId), email: String(account.email || "") };
}

async function ensureBucket() {
  const { error } = await service.storage.createBucket(IMAGE_BUCKET, { public: true });
  // "already exists" is the normal path from the second call onwards.
  if (error && !/already exists|duplicate/i.test(error.message || "")) throw error;
}

async function uploadImage(listingId: string, bytes: Uint8Array) {
  await ensureBucket();
  const path = imageObjectPath(listingId);
  const { error } = await service.storage.from(IMAGE_BUCKET).upload(path, bytes, {
    contentType: "image/png",
    upsert: true,
    cacheControl: "31536000"
  });
  if (error) throw new Error(error.message || "Could not upload the generated photo.");
  const { data } = service.storage.from(IMAGE_BUCKET).getPublicUrl(path);
  return String(data?.publicUrl || "");
}

async function generateForProduct(product: Record<string, any>, { force = false, dryRun = false } = {}) {
  const listingId = String(product?.id || "");
  if (!listingId) throw new Error("A listing id is required.");
  if (!shouldGenerate(product, { force })) {
    return { ok: true, skipped: true, reason: "keeps_existing_photo", url: product?.aiImage?.url || product?.image_url || "" };
  }
  const businessId = String(product?.business_id || product?.businessId || "");
  if (!businessId) throw new Error("A product must belong to a business listing before it can have a photo.");

  const { data: shop } = await service.from("businesses").select("id,data").eq("id", businessId).maybeSingle();
  const business = shop?.data || {};
  const prompt = buildImagePrompt(product, { ...business, id: businessId });
  if (dryRun) return { ok: true, dryRun: true, prompt, listingId };

  const request = openAiImageRequest(prompt);
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(request)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error?.message || `The image service returned ${response.status}.`);
  }
  const result = readImageResult(payload);
  const bytes = result.kind === "base64"
    ? Uint8Array.from(atob(result.value), char => char.charCodeAt(0))
    : new Uint8Array(await (await fetch(result.value)).arrayBuffer());

  const url = await uploadImage(listingId, bytes);
  const record = generatedImageRecord({ url, model: request.model || IMAGE_MODEL, listingId });
  const patch = listingImagePatch(record, product);
  const nextData = { ...product, ...patch };
  const { error } = await service.from("products").update({ data: nextData }).eq("id", listingId);
  if (error) throw new Error(error.message || "Could not save the generated photo.");

  log("generated", { listingId, businessId, model: record.model });
  return { ok: true, url, listingId, model: record.model };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  let payload: Record<string, any> = {};
  try {
    payload = await req.json();
  } catch {
    payload = {};
  }
  const action = String(payload?.action || "status");
  const configured = Boolean(OPENAI_API_KEY);

  if (action === "status") {
    return json({ ok: true, configured, bucket: IMAGE_BUCKET, model: IMAGE_MODEL });
  }
  if (!configured) {
    return json({ ok: false, configured: false, error: "OPENAI_API_KEY is not set" }, 503);
  }

  const systemCall = Boolean(SERVICE_ROLE_KEY)
    && (bearer(req) === SERVICE_ROLE_KEY || req.headers.get("apikey") === SERVICE_ROLE_KEY);
  const firebaseToken = String(req.headers.get("x-firebase-token") || payload?.firebaseToken || "");
  const user = systemCall ? { uid: "service", email: ADMIN_EMAIL } : await verifyFirebaseToken(firebaseToken);

  if (action === "backfill") {
    if (!systemCall) return json({ ok: false, error: "Backfill is a service-only action" }, 403);
    const limit = Math.max(1, Math.min(Number(payload?.limit) || 5, 25));
    const dryRun = payload?.dryRun === true;
    const { data: rows, error } = await service
      .from("products")
      .select("id,data,business_id")
      .neq("business_id", "")
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) return json({ ok: false, error: error.message }, 500);
    const targets = (rows || []).filter(row => shouldGenerate({ ...row.data, id: row.id }));
    const results: Array<Record<string, unknown>> = [];
    for (const row of targets.slice(0, limit)) {
      try {
        results.push(await generateForProduct({ ...row.data, id: row.id, business_id: row.business_id }, { dryRun }));
      } catch (error) {
        results.push({ ok: false, listingId: row.id, error: String((error as Error)?.message || error) });
      }
    }
    return json({ ok: true, dryRun, candidates: targets.length, processed: results.length, results });
  }

  if (action !== "generate") return json({ ok: false, error: `unknown action ${action}` }, 400);
  if (!user) return json({ ok: false, error: "Sign in to generate a shop photo." }, 401);

  const listingId = String(payload?.productId || payload?.listingId || "").trim();
  if (!listingId) return json({ ok: false, error: "A listing id is required." }, 400);
  const { data: row, error } = await service.from("products").select("id,data,business_id").eq("id", listingId).maybeSingle();
  if (error) return json({ ok: false, error: error.message }, 500);
  if (!row) return json({ ok: false, error: "That listing no longer exists." }, 404);

  const product = { ...row.data, id: row.id, business_id: row.business_id };
  const isAdmin = user.email && user.email.toLowerCase() === ADMIN_EMAIL;
  const owner = String(product?.sellerUid || product?.ownerUid || "");
  if (!systemCall && !isAdmin && owner && owner !== user.uid) {
    return json({ ok: false, error: "Only the seller can generate a photo for this listing." }, 403);
  }

  try {
    const outcome = await generateForProduct(product, {
      force: payload?.force === true,
      dryRun: payload?.dryRun === true
    });
    return json(outcome, 200);
  } catch (error) {
    log("failed", { listingId, message: String((error as Error)?.message || error) });
    return json({ ok: false, error: String((error as Error)?.message || error) }, 500);
  }
});

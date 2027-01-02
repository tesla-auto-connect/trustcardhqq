// Supabase Edge Function: automated WhatsApp + email claim outreach.
//
// Deploy with:
//   supabase functions deploy notify-listed-businesses --project-ref smrympbavogsjzauzudq --no-verify-jwt
// Secrets (all optional — the function degrades to a dry run without them):
//   WHATSAPP_CLOUD_TOKEN / WHATSAPP_PHONE_NUMBER_ID — Meta WhatsApp Business Cloud API
//   TERMII_API_KEY                                  — SMS fallback for a Nigerian number
//   RESEND_API_KEY                                  — email from support@swiftfindhq.com.ng
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY        — injected by Supabase
//
// Actions
//   status  no auth   → which providers are configured (the admin panel gates on it)
//   batch   admin     → at most `limit` shops, skipping opted-out and recent ones
//   single  admin     → one shop, used when a newly imported listing lands
//
// Nothing here charges anybody, and nothing here needs a template: the invite is
// one plain WhatsApp text (or an SMS) carrying the official claim link. A shop
// notified in the last 7 days, an opted-out shop and a claimed shop are skipped
// with a reason, so a batch can be re-run safely.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  claimLink,
  emailContent,
  isWhatsAppMobile,
  localStorageMessage,
  newClaimToken,
  normalizeE164,
  outreachDecision,
  outreachPatch,
  resendRequest,
  termiiRequest,
  whatsappCloudRequest,
  whatsappMessage
} from "./outreach.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const WHATSAPP_CLOUD_TOKEN = Deno.env.get("WHATSAPP_CLOUD_TOKEN") || "";
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const TERMII_API_KEY = Deno.env.get("TERMII_API_KEY") || "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const FIREBASE_API_KEY = Deno.env.get("FIREBASE_API_KEY") || "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk";
const ADMIN_EMAIL = (Deno.env.get("ADMIN_EMAIL") || "swiftfindhq@gmail.com").toLowerCase();
const BATCH_LIMIT = 25;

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
  console.log(JSON.stringify({ fn: "notify-listed-businesses", message, ...detail }));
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

const providers = () => ({
  whatsapp: Boolean(WHATSAPP_CLOUD_TOKEN && WHATSAPP_PHONE_NUMBER_ID),
  termii: Boolean(TERMII_API_KEY),
  email: Boolean(RESEND_API_KEY)
});

async function sendWhatsApp(to: string, body: string) {
  const request = whatsappCloudRequest(WHATSAPP_PHONE_NUMBER_ID, to, body);
  const response = await fetch(request.path, {
    method: "POST",
    headers: { Authorization: `Bearer ${WHATSAPP_CLOUD_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(request.body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || `WhatsApp Cloud returned ${response.status}.`);
  return { channel: "whatsapp", id: String(payload?.messages?.[0]?.id || "") };
}

async function sendTermii(to: string, body: string) {
  const request = termiiRequest(TERMII_API_KEY, to, body);
  const response = await fetch(request.path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request.body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.message || `Termii returned ${response.status}.`);
  return { channel: "sms", id: String(payload?.message_id || "") };
}

async function sendEmail(to: string, content: { subject: string; html: string; text: string }) {
  const request = resendRequest(RESEND_API_KEY, { to, ...content });
  const response = await fetch(request.path, {
    method: "POST",
    headers: request.headers as Record<string, string>,
    body: JSON.stringify(request.body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.message || `Resend returned ${response.status}.`);
  return { channel: "email", id: String(payload?.id || "") };
}

// One shop, both channels, one row patch. A dry run walks the whole decision
// without sending and without writing, so the copy can be reviewed first.
async function notifyBusiness(business: Record<string, any>, { dryRun = false, now = Date.now() } = {}) {
  const decision = outreachDecision(business, { now });
  if (!decision.due) return { ok: true, skipped: true, reason: decision.reason, businessId: business.id };

  const existingToken = String(business.claimToken || business.claim_token || "").trim();
  const token = existingToken || newClaimToken();
  const link = claimLink(token);
  const phone = decision.phone;
  const whatsappBody = whatsappMessage(business, link);
  const email = emailContent(business, link);
  const plan = {
    businessId: business.id,
    name: String(business.name || ""),
    phone,
    whatsapp: isWhatsAppMobile(phone) && providers().whatsapp,
    sms: !isWhatsAppMobile(phone) && providers().termii,
    email: Boolean(String(business.ownerEmail || business.owner_email || "").trim()) && providers().email,
    link
  };

  if (dryRun) {
    log("dry_run", plan);
    return { ok: true, dryRun: true, ...plan, whatsappBody, emailSubject: email.subject };
  }
  if (!providers().whatsapp && !providers().termii && !providers().email) {
    log("no_provider", plan);
    return { ok: false, skipped: true, reason: "no_provider_configured", businessId: business.id, link };
  }

  const sent: Array<Record<string, unknown>> = [];
  const failed: Array<Record<string, unknown>> = [];
  try {
    if (plan.whatsapp) sent.push(await sendWhatsApp(phone, whatsappBody));
    else if (plan.sms) sent.push(await sendTermii(phone, localStorageMessage(business, link)));
    if (plan.email) sent.push(await sendEmail(String(business.ownerEmail || business.owner_email), email));
  } catch (error) {
    failed.push({ message: String((error as Error)?.message || error) });
  }
  if (!sent.length) {
    log("send_failed", { businessId: business.id, failed });
    return { ok: false, businessId: business.id, reason: "send_failed", failed, link };
  }

  const patch = outreachPatch(business, { now: new Date(now), channel: String(sent[0].channel || "whatsapp"), token });
  const nextData = { ...(business.data || business), ...patch };
  const { error } = await service
    .from("businesses")
    .update({ data: nextData, last_notified_at: patch.lastNotifiedAt })
    .eq("id", business.id);
  if (error) log("patch_failed", { businessId: business.id, message: error.message });

  log("sent", { businessId: business.id, channels: sent.map(item => item.channel) });
  return { ok: true, businessId: business.id, channels: sent.map(item => item.channel), link, failed };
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
  const configured = providers();

  if (action === "status") return json({ ok: true, configured, ready: configured.whatsapp || configured.termii || configured.email });

  const systemCall = Boolean(SERVICE_ROLE_KEY)
    && (bearer(req) === SERVICE_ROLE_KEY || req.headers.get("apikey") === SERVICE_ROLE_KEY);
  const user = systemCall ? { uid: "service", email: ADMIN_EMAIL } : await verifyFirebaseToken(
    String(req.headers.get("x-firebase-token") || payload?.firebaseToken || "")
  );
  if (!user) return json({ ok: false, error: "Sign in as an admin to run outreach." }, 401);
  if (!systemCall && String(user.email || "").toLowerCase() !== ADMIN_EMAIL) {
    return json({ ok: false, error: "Only the admin account can run outreach." }, 403);
  }

  const dryRun = payload?.dryRun === true;

  if (action === "single") {
    const businessId = String(payload?.businessId || "").trim();
    if (!businessId) return json({ ok: false, error: "A business id is required." }, 400);
    const { data: row, error } = await service.from("businesses").select("id,data").eq("id", businessId).maybeSingle();
    if (error) return json({ ok: false, error: error.message }, 500);
    if (!row) return json({ ok: false, error: "That business is not in the directory." }, 404);
    const outcome = await notifyBusiness({ ...row.data, id: row.id }, { dryRun: dryRun || payload?.force !== true && !providers().whatsapp && !providers().termii && !providers().email });
    return json(outcome);
  }

  if (action !== "batch") return json({ ok: false, error: `unknown action ${action}` }, 400);

  const limit = Math.max(1, Math.min(Number(payload?.limit) || BATCH_LIMIT, BATCH_LIMIT));
  let builder = service
    .from("businesses")
    .select("id,data,claimed,outreach_status,claim_status,last_notified_at,opted_out")
    .neq("phone", "")
    .limit(Math.min(limit * 4, 200));
  if (payload?.country) builder = builder.eq("country", String(payload.country));
  if (payload?.city) builder = builder.eq("city", String(payload.city));
  const { data: rows, error } = await builder;
  if (error) return json({ ok: false, error: error.message }, 500);

  const now = Date.now();
  const results: Array<Record<string, unknown>> = [];
  for (const row of rows || []) {
    if (results.filter(item => item.ok && !item.skipped).length >= limit) break;
    const business = { ...row.data, id: row.id, claimed: row.claimed, claim_status: row.claim_status, opted_out: row.opted_out, last_notified_at: row.last_notified_at };
    results.push(await notifyBusiness(business, { dryRun, now }));
  }

  const sentCount = results.filter(item => item.ok && !item.skipped).length;
  log("batch_done", { examined: results.length, sent: sentCount, dryRun });
  return json({
    ok: true,
    dryRun,
    configured,
    examined: results.length,
    sent: sentCount,
    skipped: results.filter(item => item.skipped).length,
    results
  });
});

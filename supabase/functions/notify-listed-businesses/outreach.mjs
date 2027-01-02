// Automated claim outreach: the message, the link and the rate limit.
//
// Pure functions only. The Edge Function owns the network calls (WhatsApp Cloud
// API, Termii, Resend) and the database writes, so the Node test suite can check
// the exact copy, the E.164 number and the 7-day rule without any credentials.

export const SITE_ORIGIN = "https://swiftfindhq.com.ng";
export const NOTIFY_COOLDOWN_DAYS = 7;
export const EMAIL_FROM = "SwiftFind HQ <support@swiftfindhq.com.ng>";
export const WHATSAPP_API_VERSION = "v20.0";
export const TERMII_SENDER = "SwiftFind";

// 0803 123 4567 -> 2348031234567. Landlines keep their digits (the WhatsApp
// send is attempted only for a mobile, see isWhatsAppMobile below).
export function normalizeE164(value = "") {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (/^0[789][01]\d{8}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234[789][01]\d{9}$/.test(digits)) return digits;
  if (/^[789][01]\d{8}$/.test(digits)) return `234${digits}`;
  return digits;
}

export function isWhatsAppMobile(value = "") {
  return /^234[789][01]\d{9}$/.test(normalizeE164(value));
}

// The one link a listed business needs. It carries the token that claim_business
// _with_token() validates, so the owner never fills in a form to prove the shop.
export function claimLink(token = "") {
  const clean = String(token || "").trim();
  if (!clean) return "";
  return `${SITE_ORIGIN}/?claim=${encodeURIComponent(clean)}`;
}

// A token is minted once per shop and then reused, so re-sending an invite can
// never invalidate the link the owner already has.
export function newClaimToken(random = Math.random) {
  const alphabet = "abcdefghijkmnopqrstuvwxyz23456789";
  let token = "sf";
  for (let index = 0; index < 18; index += 1) {
    token += alphabet[Math.floor(random() * alphabet.length) % alphabet.length];
  }
  return token;
}

export function businessMarket(business = {}) {
  const city = String(business.city || business.hub || "").trim();
  const state = String(business.state || "").trim();
  if (city && state && state.toLowerCase() !== city.toLowerCase()) return `${city}, ${state}`;
  return city || state || "Nigeria";
}

export function whatsappMessage(business = {}, link = "") {
  const name = String(business.name || "there").trim();
  const category = String(business.category || "business").trim().toLowerCase();
  const market = businessMarket(business);
  return [
    `Hello ${name}, this is SwiftFind HQ — the free verified directory Nigerians use to find ${category} shops in ${market}.`,
    "",
    `Your ${category} listing is already live and free. Claim it in one tap to add your own photos, prices and products, and to answer buyers inside the app:`,
    link
  ].join("\n");
}

export function localStorageMessage(business = {}, link = "") {
  const name = String(business.name || "there").trim();
  return `SwiftFind HQ: ${name}, your listing is live. Claim it free in one tap: ${link}. Reply STOP to opt out.`;
}

export function emailContent(business = {}, link = "") {
  const name = String(business.name || "there").trim();
  const market = businessMarket(business);
  const subject = `Claim your free SwiftFind HQ listing — ${name}`;
  const text = [
    `Hello ${name},`,
    "",
    `Your business is already listed on SwiftFind HQ, the free directory buyers search before they buy in ${market}.`,
    "",
    "Claiming is free and takes one tap. It lets you:",
    "- add your own shop photo and product prices",
    "- answer buyer quote requests inside the app, so nothing leaks to WhatsApp",
    "- request the free Tier 1 Verified badge",
    "",
    `Claim your shop here: ${link}`,
    "",
    "No card is ever needed, and no payment gates a listing, a claim or the badge.",
    "",
    "SwiftFind HQ",
    SITE_ORIGIN
  ].join("\n");
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.6;color:#0f172a">
  <p>Hello ${escapeHtml(name)},</p>
  <p>Your business is already listed on <strong>SwiftFind HQ</strong>, the free directory buyers search before they buy in ${escapeHtml(market)}.</p>
  <p>Claiming is free and takes one tap. It lets you:</p>
  <ul>
    <li>add your own shop photo and product prices</li>
    <li>answer buyer quote requests inside the app, so nothing leaks to WhatsApp</li>
    <li>request the free Tier 1 Verified badge</li>
  </ul>
  <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#109B5A;color:#fff;padding:12px 18px;border-radius:10px;font-weight:700;text-decoration:none">Claim my shop free</a></p>
  <p style="color:#475569;font-size:13px">No card is ever needed, and no payment gates a listing, a claim or the badge.</p>
  <p style="color:#475569;font-size:13px">SwiftFind HQ · <a href="${SITE_ORIGIN}">swiftfindhq.com.ng</a></p>
</div>`;
  return { subject, text, html };
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

// Why a shop is or is not due for another invite. Returned so the admin panel
// and the batch log can say the reason instead of silently skipping.
export function outreachDecision(business = {}, { now = Date.now(), cooldownDays = NOTIFY_COOLDOWN_DAYS } = {}) {
  if (business.optedOut === true || business.opted_out === true) return { due: false, reason: "opted_out" };
  const claimed = business.claimed === true || Boolean(String(business.ownerUid || business.owner_uid || "").trim())
    || String(business.claimStatus || business.claim_status || "") === "claimed";
  if (claimed) return { due: false, reason: "claimed" };
  const phone = normalizeE164(business.whatsapp || business.whatsappNumber || business.phone || "");
  if (!phone) return { due: false, reason: "no_number" };
  const last = millis(business.lastNotifiedAt || business.last_notified_at || business.claimInviteSentAt);
  if (Number.isFinite(last) && now - last < cooldownDays * 24 * 60 * 60 * 1000) {
    return { due: false, reason: "notified_recently" };
  }
  return { due: true, reason: "due", phone };
}

function millis(value) {
  if (!value) return NaN;
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// WhatsApp Cloud API body. A plain text message needs no pre-approved template.
export function whatsappCloudRequest(phoneNumberId = "", to = "", body = "") {
  return {
    path: `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${encodeURIComponent(String(phoneNumberId))}/messages`,
    body: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: normalizeE164(to),
      type: "text",
      text: { preview_url: false, body: String(body || "").slice(0, 4000) }
    }
  };
}

// Termii is the fallback when the Cloud API is not configured yet: it reaches a
// Nigerian number by SMS instead of WhatsApp.
export function termiiRequest(apiKey = "", to = "", message = "") {
  return {
    path: "https://api.ng.termii.com/api/sms/send",
    body: {
      api_key: apiKey,
      to: normalizeE164(to),
      from: TERMII_SENDER,
      sms: String(message || "").slice(0, 480),
      type: "plain",
      channel: "generic"
    }
  };
}

export function resendRequest(apiKey = "", { to = "", subject = "", html = "", text = "" } = {}) {
  return {
    path: "https://api.resend.com/emails",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: { from: EMAIL_FROM, to: [String(to).trim()], subject, html, text }
  };
}

// The row patch after a successful send. `claimStatus` is what the admin cards
// count, and `lastNotifiedAt` is what the 7-day rule reads.
export function outreachPatch(business = {}, { now = new Date(), channel = "whatsapp", token = "" } = {}) {
  const notifyCount = Number(business.notifyCount ?? business.notify_count ?? 0) || 0;
  const patch = {
    claimStatus: "invited",
    outreachStatus: "contacted",
    notifyCount: notifyCount + 1,
    lastNotifiedAt: now instanceof Date ? now.toISOString() : String(now),
    lastNotifyChannel: channel
  };
  if (token) patch.claimToken = token;
  return patch;
}

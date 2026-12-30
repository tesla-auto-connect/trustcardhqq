// Re-validates the WhatsApp flag on every listing and stores the verdict in
// `data.hasWhatsApp`, which public.businesses.has_whatsapp mirrors.
//
// A listing keeps "Chat on WhatsApp" only when its number is a mobile for the
// number's own country and nothing marked it dead. Landlines (01-…, 046-…,
// 042-…), toll-free lines (0700/0800), short codes and unverified foreign
// numbers are switched to "Call Business".
//
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/audit-whatsapp-flags.mjs
//   node scripts/audit-whatsapp-flags.mjs --dry-run   # publishable key, read only
import { whatsAppMobileNumber, whatsAppNumberForListing, whatsAppStatusBlocksChat } from "./whatsapp-number.mjs";

const supabaseUrl = process.env.SUPABASE_URL || "https://smrympbavogsjzauzudq.supabase.co";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const publishableKey = process.env.SUPABASE_ANON_KEY || "sb_publishable_qrcDMVb1NgHFsl089hhmnw_9wvUzwf7";
const dryRun = process.argv.includes("--dry-run");
const key = serviceKey || publishableKey;
const pageSize = 500;

function headers(extra = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json", ...extra };
}

export function whatsAppAuditReason(business) {
  if (business?.hasWhatsApp === false) return "already_off";
  if (whatsAppStatusBlocksChat(business?.whatsappStatus)) return `status_${String(business.whatsappStatus).toLowerCase()}`;
  const numbers = [business?.whatsappNumber, business?.whatsapp, business?.phone].map(value => String(value || "")).filter(Boolean);
  if (!numbers.length) return "missing_number";
  const mobile = numbers.map(whatsAppMobileNumber).find(Boolean) || "";
  if (!mobile) {
    const digits = numbers[0].replace(/\D/g, "");
    if (digits.length < 7) return "short_code";
    if (/^0?[78]00/.test(digits)) return "toll_free";
    if (/^(234|0)[1-6]/.test(digits)) return "landline";
    return "invalid_number";
  }
  if (mobile.startsWith("234")) return "nigerian_mobile";
  return "foreign_mobile_unverified";
}

async function loadAll() {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const url = new URL(`${supabaseUrl}/rest/v1/businesses`);
    url.searchParams.set("select", "id,data,has_whatsapp");
    url.searchParams.set("order", "id.asc");
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(offset));
    const response = await fetch(url, { headers: headers() });
    if (!response.ok) throw new Error(`Supabase REST ${response.status}: ${await response.text()}`);
    const page = await response.json();
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

async function writeFlags(patches) {
  for (const patch of patches) {
    const response = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(patch.id)}`, {
      method: "PATCH",
      headers: headers({ prefer: "return=minimal" }),
      body: JSON.stringify({ data: patch.data })
    });
    if (!response.ok) throw new Error(`Supabase PATCH ${response.status}: ${await response.text()}`);
  }
}

async function main() {
  const rows = await loadAll();
  const reasons = new Map();
  const patches = [];
  for (const row of rows) {
    const doc = row.data || {};
    const number = whatsAppNumberForListing(doc);
    const shouldChat = Boolean(number);
    const reason = whatsAppAuditReason(doc);
    reasons.set(`${shouldChat ? "chat" : "call"}:${reason}`, (reasons.get(`${shouldChat ? "chat" : "call"}:${reason}`) || 0) + 1);
    if (doc.hasWhatsApp === shouldChat && Boolean(row.has_whatsapp) === shouldChat) continue;
    patches.push({
      id: row.id,
      data: {
        ...doc,
        hasWhatsApp: shouldChat,
        whatsappNumber: shouldChat ? number : "",
        whatsapp: shouldChat ? number : ""
      }
    });
  }
  console.log(`${rows.length} listing(s) checked, ${patches.length} flag(s) to correct.`);
  for (const [label, count] of [...reasons.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${label}: ${count}`);
  }
  if (dryRun) {
    console.log("Dry run: nothing written.");
    return;
  }
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required to write the audit.");
  await writeFlags(patches);
  console.log(`Wrote ${patches.length} listing(s).`);
}

if (process.argv[1] && process.argv[1].endsWith("audit-whatsapp-flags.mjs")) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

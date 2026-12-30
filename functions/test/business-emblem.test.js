const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

function emblemHelpers() {
  const owner = read("owner.js");
  const start = owner.indexOf("const EMBLEM_TONES");
  const emblemStart = owner.indexOf("function renderBusinessEmblem");
  const end = owner.indexOf("\n}\n", emblemStart) + 3;
  assert.ok(start > 0 && end > start, "the emblem helpers moved; update this test");
  return new Function(`
    const window = {};
    const escapeHtml = value => String(value ?? "").replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&#39;", '"': "&quot;" }[c]));
    ${owner.slice(start, end)}
    return { businessInitials, businessEmblemTone, businessLogoSrc, emblemIconName, renderBusinessEmblem, EMBLEM_TONES, CATEGORY_EMBLEM_ICONS, EMBLEM_SIZES };
  `)();
}

function spriteIconIds() {
  return new Set([...read("index.html").matchAll(/<symbol id="emblem-([a-z-]+)"/g)].map((match) => match[1]));
}

function relativeLuminance(hex) {
  const channels = hex.replace("#", "").match(/../g).map((pair) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

test("the brand palette is curated and readable in white", () => {
  const { EMBLEM_TONES } = emblemHelpers();
  assert.ok(EMBLEM_TONES.length >= 8 && EMBLEM_TONES.length <= 10, `expected 8-10 tones, got ${EMBLEM_TONES.length}`);
  assert.equal(new Set(EMBLEM_TONES.map((tone) => tone.from)).size, EMBLEM_TONES.length, "tones must be distinct");
  for (const tone of EMBLEM_TONES) {
    for (const side of [tone.from, tone.to]) {
      assert.match(side, /^#[0-9a-f]{6}$/i, `${side} must be a hex colour`);
      const contrast = 1.05 / (relativeLuminance(side) + 0.05);
      assert.ok(contrast >= 4.5, `${side} gives white text only ${contrast.toFixed(2)}:1 contrast`);
    }
  }
});

test("every category gets an emblem icon that exists in the sprite", () => {
  const { CATEGORY_EMBLEM_ICONS, emblemIconName } = emblemHelpers();
  const ids = spriteIconIds();
  const owner = read("owner.js");
  const listStart = owner.indexOf("const CATEGORIES = [");
  const listEnd = owner.indexOf("];", listStart) + 2;
  const categories = new Function(`${owner.slice(listStart, listEnd)}; return CATEGORIES;`)();
  assert.ok(categories.length >= 30, `expected the category list, got ${categories.length}`);
  for (const category of categories) {
    const icon = emblemIconName(category);
    assert.ok(CATEGORY_EMBLEM_ICONS[category], `${category} has no explicit emblem icon`);
    assert.ok(ids.has(icon), `${category} maps to a missing symbol: emblem-${icon}`);
  }
  for (const looseLabel of ["Pharmacy", "Restaurant & Bar", "Auto Repair Shop", "Hair Salon", "Supermarket", "Unknown Category"]) {
    assert.ok(ids.has(emblemIconName(looseLabel)), `${looseLabel} maps to a missing symbol`);
  }
  assert.equal(emblemIconName("Unknown Category"), "storefront");
});

test("the fallback emblem stacks a white icon over white initials on a gradient", () => {
  const { renderBusinessEmblem } = emblemHelpers();
  const html = renderBusinessEmblem({ name: "Kola Pharmacy", category: "Pharmacy & Patent Medicine" });
  assert.match(html, /use href="#emblem-cross"/);
  assert.match(html, /text-white/);
  assert.match(html, /font-extrabold uppercase/);
  assert.match(html, />KP</);
  assert.match(html, /background-image:linear-gradient\(145deg, #/);
  assert.ok(html.indexOf("<svg") < html.indexOf(">KP<"), "the icon must sit above the initials");
  assert.match(html, /aria-hidden="true"/);
  assert.doesNotMatch(html, /<img/, "a shop without a logo must not render an image");
});

test("an uploaded logo is rendered inside the same rounded square", () => {
  const { renderBusinessEmblem } = emblemHelpers();
  const html = renderBusinessEmblem({ name: "Kola Pharmacy", logo: "https://cdn.example.com/kola.png" });
  assert.match(html, /<img src="https:\/\/cdn\.example\.com\/kola\.png"/);
  assert.match(html, /class="h-full w-full object-cover"/);
  assert.match(html, /\bh-11 w-11\b/);
  assert.doesNotMatch(html, /use href="#emblem-/, "a real logo replaces the generated emblem");
  const profile = renderBusinessEmblem({ name: "Kola", logo: "https://cdn.example.com/kola.png" }, { size: "lg" });
  assert.match(profile, /\bh-16 w-16\b/, "the profile view renders the larger square");
});

test("only https links and real image payloads reach the img tag", () => {
  const { businessLogoSrc } = emblemHelpers();
  assert.equal(businessLogoSrc({ logo: "https://cdn.example.com/a.png" }), "https://cdn.example.com/a.png");
  assert.equal(businessLogoSrc({ logoUrl: "https://cdn.example.com/b.png" }), "https://cdn.example.com/b.png");
  const webp = "data:image/webp;base64,UklGRhIAAABXRUJQVlA4";
  assert.equal(businessLogoSrc({ logo: webp }), webp);
  for (const hostile of [
    "javascript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "http://insecure.example.com/a.png",
    'https://cdn.example.com/a.png" onerror="alert(1)'
  ]) {
    assert.equal(businessLogoSrc({ logo: hostile }), "", `${hostile} must be rejected`);
  }
  assert.equal(businessLogoSrc({ logo: `data:image/png;base64,${"A".repeat(400001)}` }), "", "oversized payloads are dropped");
  assert.equal(businessLogoSrc({}), "");
});

test("claimed owners can upload or paste a logo from the dashboard", () => {
  const index = read("index.html");
  const owner = read("owner.js");
  assert.match(index, /<input id="biz-logo" type="file" accept="image\/png,image\/jpeg,image\/webp" onchange="handleLogoUpload\(event\)"/);
  assert.match(index, /<input id="biz-logo-url"[^>]*onchange="handleLogoUrlChange\(this\)"/);
  assert.match(index, /onclick="clearBusinessLogo\(\)"/);
  assert.match(index, /<div id="biz-logo-preview"/);

  assert.match(owner, /let uploadedLogoBase64 = "";/);
  assert.match(owner, /window\.handleLogoUpload = /);
  assert.match(owner, /canvas\.toDataURL\("image\/webp"/);
  assert.match(owner, /LOGO_MAX_FILE_BYTES = 2 \* 1024 \* 1024/);
  assert.match(owner, /LOGO_SIZE_PX = 256/);
  assert.match(owner, /window\.clearBusinessLogo = /);
  assert.match(owner, /logo: uploadedLogoBase64/);
  assert.match(owner, /uploadedLogoBase64 = businessLogoSrc\(b\);/);
  assert.match(owner, /id="biz-logo-preview"|refreshBrandEmblemPreview/);
});

test("the database gateway lets owners write the logo field", () => {
  const fn = read("supabase/functions/db/index.ts");
  const block = fn.slice(fn.indexOf("const OWNER_PROFILE_FIELDS"), fn.indexOf("const OWNER_PRIORITY_FIELDS"));
  assert.match(block, /"logo"/);
  assert.match(block, /"photo"/);
});

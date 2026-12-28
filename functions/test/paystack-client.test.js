// Guards the browser checkout wiring that the Firebase deploy workflow ships:
// no placeholder public keys, and PaystackPop.setup receives a live NGN payload.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const repoRoot = path.resolve(__dirname, "..", "..");
const readRepoFile = (relativePath) => fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
const ownerSource = readRepoFile("owner.js");
const indexSource = readRepoFile("index.html");
const appSource = readRepoFile("app.js");
const rulesSource = readRepoFile("firestore.rules");

const LIVE_KEY_PATTERN = /^pk_live_[0-9a-f]{40}$/i;
const PLACEHOLDER_PATTERNS = [
  /pk_test_/i,
  /pk_live_(?:\.\.\.|x+|or_test|replace)/i,
  /PAYSTACK_PUBLIC_KEY\s*[=:]\s*["']\s*["']/,
  /your[_-]?paystack/i
];

function liveKeyFrom(source) {
  const match = source.match(/^const PAYSTACK_PUBLIC_KEY = "([^"]+)";$/m);
  assert.ok(match, "owner.js must declare PAYSTACK_PUBLIC_KEY");
  return match[1];
}

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must be defined`);
  const paramsStart = source.indexOf("(", start);
  let paramsDepth = 0;
  let paramsEnd = paramsStart;
  for (; paramsEnd < source.length; paramsEnd += 1) {
    if (source[paramsEnd] === "(") paramsDepth += 1;
    if (source[paramsEnd] === ")") {
      paramsDepth -= 1;
      if (paramsDepth === 0) break;
    }
  }
  const bodyStart = source.indexOf("{", paramsEnd);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`Unbalanced braces while reading ${name}`);
}

function loadCheckout(publicKey) {
  const patternLine = ownerSource.match(/^const PAYSTACK_LIVE_KEY_PATTERN = .+$/m);
  assert.ok(patternLine, "owner.js must declare PAYSTACK_LIVE_KEY_PATTERN");
  const calls = { setup: [], opened: 0 };
  const context = {
    console,
    window: {
      PaystackPop: {
        setup(options) {
          calls.setup.push(options);
          return { openIframe() { calls.opened += 1; } };
        }
      }
    }
  };
  vm.runInNewContext(
    [
      `const PAYSTACK_PUBLIC_KEY = ${JSON.stringify(publicKey)};`,
      patternLine[0],
      extractFunction(ownerSource, "openPaystackCheckout"),
      "this.__openCheckout = openPaystackCheckout;"
    ].join("\n"),
    context
  );
  return { openCheckout: context.__openCheckout, calls };
}

const liveKey = liveKeyFrom(ownerSource);

test("the client ships a live Paystack public key and no placeholders", () => {
  assert.match(liveKey, LIVE_KEY_PATTERN);
  for (const [name, source] of [["owner.js", ownerSource], ["index.html", indexSource], ["app.js", appSource]]) {
    for (const pattern of PLACEHOLDER_PATTERNS) {
      assert.doesNotMatch(source, pattern, `${name} still contains a placeholder Paystack key`);
    }
    const keys = source.match(/pk_(?:test|live)_[A-Za-z0-9_.]+/g) || [];
    for (const key of keys) {
      assert.match(key, LIVE_KEY_PATTERN, `${name} references a non-live Paystack key: ${key}`);
    }
  }
});

test("index.html loads Paystack Inline and the module that calls setup", () => {
  assert.match(indexSource, /<script src="https:\/\/js\.paystack\.co\/v1\/inline\.js"><\/script>/);
  assert.match(indexSource, /<script type="module" src="\/owner\.js\?v=\d+"><\/script>/);
  assert.match(indexSource, /onclick="startEscrowCheckout\(\)"/);
});

test("PaystackPop.setup receives the live key with an NGN escrow payload", () => {
  const { openCheckout, calls } = loadCheckout(liveKey);
  let paidWith = null;
  let cancelled = 0;
  openCheckout({
    email: "support@swiftfindhq.com.ng",
    amountKobo: 103000,
    reference: "ESCROW-1700000000000-abc123",
    metadata: { type: "escrow_order", businessId: "shop-1", itemPriceNgn: 100000, feeNgn: 3000 },
    onSuccess: (response) => { paidWith = response; },
    onCancel: () => { cancelled += 1; }
  });

  assert.equal(calls.setup.length, 1);
  assert.equal(calls.opened, 1);
  const options = calls.setup[0];
  assert.equal(options.key, liveKey);
  assert.equal(options.email, "support@swiftfindhq.com.ng");
  assert.equal(options.amount, 103000);
  assert.equal(options.currency, "NGN");
  assert.equal(options.ref, "ESCROW-1700000000000-abc123");
  assert.equal(options.plan, undefined);
  assert.deepEqual(options.metadata, { type: "escrow_order", businessId: "shop-1", itemPriceNgn: 100000, feeNgn: 3000 });

  options.callback({ reference: "ESCROW-1700000000000-abc123" });
  options.onClose();
  assert.deepEqual(paidWith, { reference: "ESCROW-1700000000000-abc123" });
  assert.equal(cancelled, 1, "onClose must be wired to onCancel; callers decide whether the payment already completed");
});

test("a test-mode key is rejected before Paystack opens", () => {
  const { openCheckout, calls } = loadCheckout("pk_test_0000000000000000000000000000000000000000");
  assert.throws(
    () => openCheckout({ email: "support@swiftfindhq.com.ng", amountKobo: 50000, reference: "ESCROW-1", onSuccess() {} }),
    /live NGN checkout/
  );
  assert.equal(calls.setup.length, 0);
  assert.equal(calls.opened, 0);
});

test("escrow fee and limits stay in lockstep with firestore.rules", () => {
  assert.match(ownerSource, /^const ESCROW_FEE_RATE = 0\.03;$/m);
  assert.match(ownerSource, /^const ESCROW_PLATFORM_FEE_PERCENT = 3;$/m);
  assert.match(ownerSource, /^const ESCROW_FEE_MIN_NGN = 400;$/m);
  assert.match(ownerSource, /^const ESCROW_FEE_CAP_NGN = 5000;$/m);
  assert.match(ownerSource, /^const ESCROW_MIN_ITEM_NGN = 500;$/m);
  assert.match(ownerSource, /^const ESCROW_MAX_ITEM_NGN = 5000000;$/m);
  assert.match(rulesSource, /function escrowPlatformFee\(amount\)/);
  assert.match(rulesSource, /feeNgn == escrowPlatformFee\(request\.resource\.data\.itemPriceNgn\)/);
  assert.match(rulesSource, /math\.min\(5000, math\.max\(400, math\.floor\(\(amount \* 30 \+ 500\) \/ 1000\)\)\)/);
  assert.match(rulesSource, /feePercent == 3/);
  assert.match(rulesSource, /itemPriceNgn >= 500/);
  assert.match(rulesSource, /itemPriceNgn <= 5000000/);
  assert.match(readRepoFile("functions/.env.example"), /^ESCROW_PLATFORM_FEE_PERCENT=3$/m);
  assert.match(readRepoFile("index.html"), /SwiftFind escrow fee \(3% · min ₦400 · max ₦5,000\)/);
});

test("documented Paystack public key matches the client key", () => {
  assert.match(readRepoFile("functions/.env.example"), new RegExp(`^PAYSTACK_PUBLIC_KEY=${liveKey}$`, "m"));
  assert.match(readRepoFile("functions/README.md"), new RegExp(`^PAYSTACK_PUBLIC_KEY=${liveKey}$`, "m"));
});

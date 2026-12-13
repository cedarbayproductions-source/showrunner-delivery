#!/usr/bin/env node
/**
 * User-facing brand must spell and display exactly "ShowRunner" (capital S and R).
 * Wrong: Showrunner, Show Runner, SHOWRUNNER in source.
 * Kickers keep text-transform: uppercase on the label, but wrap ShowRunner in
 * <span class="brand"> with text-transform: none so the brand never renders all-caps.
 * Allowed: showrunner-delivery (URLs / worker / package identifiers).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDemo, readJson } from "./test-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const KICKER_BRAND =
  /<p class="kicker"><span class="brand">ShowRunner<\/span> Delivery<\/p>/;
const WRONG = [
  /Showrunner(?!\w)/g, // Showrunner but not ShowRunner
  /Show Runner/g,
  /SHOWRUNNER/g,
  /show runner/gi,
];

function assertNoWrongBrand(label, text) {
  const scrubbed = String(text)
    .replace(/showrunner-delivery/gi, "")
    .replace(/showrunner-cut-review/gi, "")
    .replace(/showrunner-delivery-dev/gi, "")
    .replace(/showrunner-delivery-media/gi, "")
    .replace(/cedarbayproductions-source\/showrunner[^\s"'<]*/gi, "");
  for (const re of WRONG) {
    re.lastIndex = 0;
    const match = scrubbed.match(re);
    assert.equal(
      match,
      null,
      `${label}: forbidden brand spelling ${re}: ${match && match[0]}`,
    );
  }
  if (/Delivery/.test(scrubbed) && /kicker|og:title|ShowRunner/.test(text)) {
    assert.match(text, /ShowRunner/);
  }
}

function assertKickerProtectsBrand(label, html) {
  assert.match(html, KICKER_BRAND, `${label}: kicker must wrap ShowRunner in .brand`);
  assert.doesNotMatch(
    html,
    /<p class="kicker">ShowRunner Delivery<\/p>/,
    `${label}: bare kicker would CSS-uppercase the brand`,
  );
  assert.doesNotMatch(html, /<p class="kicker">[^<]*ShowRunner/, `${label}: ShowRunner must be inside .brand span`);
  // CSS rule present in the shell so the span actually wins over .kicker uppercase
  assert.match(html, /\.brand\s*\{[^}]*text-transform:\s*none/, `${label}: missing .brand { text-transform: none }`);
}

const pagesSrc = fs.readFileSync(path.join(root, "src/pages.js"), "utf8");
assertNoWrongBrand("src/pages.js", pagesSrc);
assert.match(pagesSrc, /\.brand\s*\{[\s\S]*?text-transform:\s*none/);
assert.match(pagesSrc, KICKER_BRAND);
assert.doesNotMatch(pagesSrc, /<p class="kicker">ShowRunner Delivery<\/p>/);
assert.doesNotMatch(pagesSrc, /<p class="kicker">Showrunner/);
assert.doesNotMatch(pagesSrc, /<p class="kicker">SHOWRUNNER/);
const kickerHits = pagesSrc.match(new RegExp(KICKER_BRAND.source, "g")) || [];
assert.ok(kickerHits.length >= 6, `expected protected kickers, got ${kickerHits.length}`);

for (const rel of ["src/index.js", "src/webauthn.js", "src/brand-icons.js", "README.md"]) {
  assertNoWrongBrand(rel, fs.readFileSync(path.join(root, rel), "utf8"));
}

const { base, stop } = await startDemo();
try {
  const home = await fetch(base + "/").then((r) => r.text());
  assertNoWrongBrand("GET /", home);
  assertKickerProtectsBrand("GET /", home);
  assert.match(home, /<title>ShowRunner Delivery<\/title>/);
  assert.match(home, /og:site_name" content="ShowRunner Delivery"/);

  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Spelling Reel", password: "gate-pass" }),
  }).then(readJson);
  assert.match(created.linkPreviewTitle, /^Spelling Reel · ShowRunner Delivery$/);
  assert.match(created.shareText, /ShowRunner Delivery/);
  assert.doesNotMatch(created.shareText, /SHOWRUNNER/);
  assertNoWrongBrand("create payload", JSON.stringify(created));

  const gate = await fetch(created.shareUrl).then((r) => r.text());
  assertNoWrongBrand("recipient gate", gate);
  assertKickerProtectsBrand("recipient gate", gate);
  assert.match(gate, /<title>Spelling Reel · ShowRunner Delivery<\/title>/);
  assert.match(gate, /og:title" content="Spelling Reel · ShowRunner Delivery"/);

  const unlockRes = await fetch(`${base}/d/${created.id}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "gate-pass" }),
  });
  const setCookie = unlockRes.headers.getSetCookie?.() || [];
  const cookie = (setCookie[0] || unlockRes.headers.get("set-cookie") || "").split(";")[0];
  const open = await fetch(created.shareUrl, {
    headers: cookie ? { cookie } : {},
  }).then((r) => r.text());
  assertNoWrongBrand("recipient open", open);
  assertKickerProtectsBrand("recipient open", open);

  const owner = await fetch(created.ownerUrl).then((r) => r.text());
  assertNoWrongBrand("owner page", owner);
  assertKickerProtectsBrand("owner page", owner);

  const notFound = await fetch(base + "/d/" + "0".repeat(32)).then((r) => r.text());
  assertNoWrongBrand("not found", notFound);
  assertKickerProtectsBrand("not found", notFound);

  const expiredSetup = await fetch(base + "/setup?token=deadbeefdeadbeefdeadbeefdeadbeef").then((r) => r.text());
  assertNoWrongBrand("setup expired/invalid", expiredSetup);
  assertKickerProtectsBrand("setup", expiredSetup);

  console.log("test-showrunner-spelling: ok");
} finally {
  stop();
}

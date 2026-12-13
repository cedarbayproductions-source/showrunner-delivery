#!/usr/bin/env node
/**
 * User-facing brand spelling must be exactly "ShowRunner" (capital S and R).
 * Wrong: Showrunner, Show Runner, SHOWRUNNER typed in HTML source (CSS may uppercase).
 * Allowed in source: showrunner-delivery (URLs / worker / package identifiers).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDemo, readJson } from "./test-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const WRONG = [
  /Showrunner(?!\w)/g, // Showrunner but not ShowRunner
  /Show Runner/g,
  /SHOWRUNNER/g, // typed all-caps in source (CSS text-transform is fine)
  /show runner/gi,
];

function assertNoWrongBrand(label, text) {
  // Ignore lowercase showrunner inside identifiers / URLs / workers.dev hosts.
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
  // Positive: when Delivery brand appears, correct form is present for page shells.
  if (/Delivery/.test(scrubbed) && /kicker|og:title|ShowRunner/.test(text)) {
    assert.match(text, /ShowRunner/);
  }
}

// Source files that emit user-facing copy
for (const rel of ["src/pages.js", "src/index.js", "src/webauthn.js", "src/brand-icons.js", "README.md"]) {
  const text = fs.readFileSync(path.join(root, rel), "utf8");
  assertNoWrongBrand(rel, text);
  // Kickers must be sourced as ShowRunner Delivery (CSS uppercases visually)
  if (rel === "src/pages.js") {
    assert.match(text, /<p class="kicker">ShowRunner Delivery<\/p>/);
    assert.doesNotMatch(text, /<p class="kicker">Showrunner<\/p>/);
    assert.doesNotMatch(text, /<p class="kicker">SHOWRUNNER/);
  }
}

const { base, stop } = await startDemo();
try {
  const home = await fetch(base + "/").then((r) => r.text());
  assertNoWrongBrand("GET /", home);
  assert.match(home, /<p class="kicker">ShowRunner Delivery<\/p>/);
  assert.match(home, /<title>ShowRunner Delivery<\/title>/);
  assert.match(home, /og:site_name" content="ShowRunner Delivery"/);

  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Spelling Reel", password: "gate-pass" }),
  }).then(readJson);
  assert.match(created.linkPreviewTitle, /^Spelling Reel · ShowRunner Delivery$/);
  assert.match(created.shareText, /ShowRunner Delivery/);
  assertNoWrongBrand("create payload", JSON.stringify(created));

  const gate = await fetch(created.shareUrl).then((r) => r.text());
  assertNoWrongBrand("recipient gate", gate);
  assert.match(gate, /<p class="kicker">ShowRunner Delivery<\/p>/);
  assert.match(gate, /<title>Spelling Reel · ShowRunner Delivery<\/title>/);
  assert.match(gate, /og:title" content="Spelling Reel · ShowRunner Delivery"/);

  await fetch(`${base}/d/${created.id}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "gate-pass" }),
  }).then(readJson);

  // unlock sets cookie; fetch open page without cookie still gated — mint session via unlock cookie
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
  assert.match(open, /<p class="kicker">ShowRunner Delivery<\/p>/);

  const owner = await fetch(created.ownerUrl).then((r) => r.text());
  assertNoWrongBrand("owner page", owner);
  assert.match(owner, /<p class="kicker">ShowRunner Delivery<\/p>/);

  const notFound = await fetch(base + "/d/" + "0".repeat(32)).then((r) => r.text());
  assertNoWrongBrand("not found", notFound);

  console.log("test-showrunner-spelling: ok");
} finally {
  stop();
}

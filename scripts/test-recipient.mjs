#!/usr/bin/env node
import assert from "node:assert/strict";
import { startDemo, readJson } from "./test-helpers.mjs";

const { base, stop } = await startDemo();
try {
  // Password-protected delivery
  const created = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Locked reel",
      password: "correct-horse",
      note: "For color",
    }),
  }).then(readJson);
  assert.equal(created.passwordProtected, true);

  const file = await fetch(base + `/api/v1/deliveries/${created.id}/files`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: "master.mov",
      fileBytes: 2048,
      contentType: "video/quicktime",
    }),
  }).then(readJson);

  const uploadURL = file.uploadURL.startsWith("http")
    ? file.uploadURL
    : new URL(file.uploadURL, base).toString();
  const mpu = await fetch(
    `${uploadURL}?action=mpu-create&fileBytes=2048&contentType=video%2Fquicktime`,
    { method: "POST" },
  ).then(readJson);
  const slice = Buffer.alloc(2048, 7);
  const part = await fetch(
    `${uploadURL}?action=mpu-uploadpart&uploadId=${encodeURIComponent(mpu.uploadId)}&partNumber=1`,
    {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", "content-length": "2048" },
      body: slice,
    },
  ).then(readJson);
  await fetch(
    `${uploadURL}?action=mpu-complete&uploadId=${encodeURIComponent(mpu.uploadId)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts: [{ partNumber: 1, etag: part.etag }] }),
    },
  ).then(readJson);

  assert.match(created.linkPreviewTitle || "", /Locked reel · ShowRunner Delivery/);
  assert.match(created.shareText || "", /ShowRunner Delivery/);
  assert.ok((created.shareText || "").includes(created.shareUrl));

  const gated = await fetch(created.shareUrl);
  const gatedHtml = await gated.text();
  assert.match(gatedHtml, /password protected/i);
  assert.match(gatedHtml, /<p class="kicker"><span class="brand">ShowRunner<\/span> Delivery<\/p>/);
  assert.match(gatedHtml, /<title>Locked reel · ShowRunner Delivery<\/title>/);
  assert.match(gatedHtml, /property="og:title" content="Locked reel · ShowRunner Delivery"/);
  assert.match(gatedHtml, /property="og:site_name" content="ShowRunner Delivery"/);
  assert.doesNotMatch(gatedHtml, /master\.mov/);

  const bad = await fetch(`${base}/d/${created.id}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "nope" }),
  });
  assert.equal(bad.status, 403);

  const unlocked = await fetch(`${base}/d/${created.id}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "correct-horse" }),
  });
  assert.equal(unlocked.status, 200);
  const unlockBody = await unlocked.json();
  assert.ok(unlockBody.downloadTokens?.[file.fileId]);
  const setCookie = unlocked.headers.getSetCookie?.() || [];
  const cookieHeader = setCookie[0]?.split(";")[0]
    || (unlocked.headers.get("set-cookie") || "").split(";")[0];

  const open = await fetch(created.shareUrl, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  });
  const openHtml = await open.text();
  assert.match(openHtml, /master\.mov/);
  assert.match(openHtml, /<p class="kicker"><span class="brand">ShowRunner<\/span> Delivery<\/p>/);
  assert.match(openHtml, /<title>Locked reel · ShowRunner Delivery<\/title>/);
  assert.match(openHtml, /property="og:title" content="Locked reel · ShowRunner Delivery"/);

  // Download without token/cookie must fail
  const denied = await fetch(`${base}/d/${created.id}/files/${file.fileId}/download`);
  assert.equal(denied.status, 401);

  const token = unlockBody.downloadTokens[file.fileId];
  const dl = await fetch(
    `${base}/d/${created.id}/files/${file.fileId}/download?token=${encodeURIComponent(token)}`,
  );
  assert.equal(dl.status, 200);
  const bytes = Buffer.from(await dl.arrayBuffer());
  assert.equal(bytes.byteLength, 2048);

  // Owner sees open count after recipient view
  const state = await fetch(`${base}/o/${created.id}/state`).then(readJson);
  assert.ok(state.delivery.openCount >= 1);

  console.log("test-recipient: ok");
} finally {
  stop();
}

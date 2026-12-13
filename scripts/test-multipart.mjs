#!/usr/bin/env node
import assert from "node:assert/strict";
import { startDemo, readJson } from "./test-helpers.mjs";

const PART_SIZE = 6 * 1024 * 1024;
const TOTAL = PART_SIZE + 512 * 1024;

const { base, stop } = await startDemo();
try {
  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Multipart test" }),
  }).then(readJson);
  assert.ok(created.id);
  assert.ok(created.shareUrl.includes("/d/"));

  const file = await fetch(base + `/api/deliveries/${created.id}/files`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: "big.bin",
      fileBytes: TOTAL,
      contentType: "application/octet-stream",
    }),
  }).then(readJson);
  assert.ok(file.uploadURL);

  const uploadURL = file.uploadURL.startsWith("http")
    ? file.uploadURL
    : new URL(file.uploadURL, base).toString();

  const mpu = await fetch(
    `${uploadURL}?action=mpu-create&fileBytes=${TOTAL}&contentType=${encodeURIComponent("application/octet-stream")}`,
    { method: "POST" },
  ).then(readJson);
  assert.ok(mpu.uploadId);

  const parts = [];
  let offset = 0;
  let partNumber = 1;
  while (offset < TOTAL) {
    const end = Math.min(offset + PART_SIZE, TOTAL);
    const slice = Buffer.alloc(end - offset, partNumber);
    const uploaded = await fetch(
      `${uploadURL}?action=mpu-uploadpart&uploadId=${encodeURIComponent(mpu.uploadId)}&partNumber=${partNumber}`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(slice.byteLength),
        },
        body: slice,
      },
    ).then(readJson);
    assert.ok(uploaded.etag);
    parts.push({ partNumber: uploaded.partNumber || partNumber, etag: uploaded.etag });
    offset = end;
    partNumber += 1;
  }

  const done = await fetch(
    `${uploadURL}?action=mpu-complete&uploadId=${encodeURIComponent(mpu.uploadId)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parts }),
    },
  ).then(readJson);
  assert.equal(done.ok, true);
  assert.equal(done.sizeBytes, TOTAL);

  const page = await fetch(created.shareUrl);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Download/i);
  assert.match(html, /big\.bin/);
  assert.match(html, /<p class="kicker"><span class="brand">ShowRunner<\/span> Delivery<\/p>/);
  assert.match(html, /ShowRunner Delivery<\/title>/);
  assert.match(html, /property="og:title"/);

  console.log("test-multipart: ok");
} finally {
  stop();
}

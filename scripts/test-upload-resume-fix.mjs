#!/usr/bin/env node
/**
 * Assert upload client no longer aborts multipart on failure (that killed resume),
 * retries transient part errors, and surfaces real failure text.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PART_SIZE } from "../src/ids.js";
import { isTransientUploadError, multipartBrowserHelpersSource } from "../src/multipart-browser.js";
import { startDemo, readJson } from "./test-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

assert.ok(PART_SIZE >= 5 * 1024 * 1024, "PART_SIZE must be >= R2 5 MiB minimum");
assert.ok(PART_SIZE < 90 * 1024 * 1024, "PART_SIZE must stay under Worker body cap");

assert.equal(isTransientUploadError(new Error("Network error during upload.")), true);
assert.equal(isTransientUploadError(new Error("Part failed (503).")), true);
assert.equal(isTransientUploadError(new Error("Part upload timed out.")), true);
assert.equal(isTransientUploadError(new Error("Wrong password.")), false);
assert.equal(isTransientUploadError(new Error("Empty part.")), false);

const snippet = multipartBrowserHelpersSource();
assert.match(snippet, /putPartWithRetry/);
assert.match(snippet, /maxAttempts = 4/);
assert.doesNotMatch(snippet, /mpu-abort/);
assert.match(snippet, /Does NOT abort on failure/);

const pages = fs.readFileSync(path.join(root, "src/pages.js"), "utf8");
assert.match(pages, /multipart kept/);
assert.match(pages, /putPartWithRetry|uploadFileMultipart/);
assert.doesNotMatch(pages, /Paused — drop again to resume unfinished parts/);

// Large multipart via API (~48 MiB → multiple 8 MiB parts)
const TOTAL = PART_SIZE * 5 + 1024 * 512; // ~40.5 MiB
const { base, stop } = await startDemo();
try {
  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Large pause repro" }),
  }).then(readJson);

  const file = await fetch(base + `/api/deliveries/${created.id}/files`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: "big.bin",
      fileBytes: TOTAL,
      contentType: "application/octet-stream",
    }),
  }).then(readJson);

  const uploadURL = file.uploadURL.startsWith("http")
    ? file.uploadURL
    : new URL(file.uploadURL, base).toString();

  const mpu = await fetch(
    `${uploadURL}?action=mpu-create&fileBytes=${TOTAL}&contentType=application%2Foctet-stream`,
    { method: "POST" },
  ).then(readJson);

  const parts = [];
  let offset = 0;
  let partNumber = 1;
  while (offset < TOTAL) {
    const end = Math.min(offset + PART_SIZE, TOTAL);
    const slice = Buffer.alloc(end - offset, partNumber & 0xff);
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
    assert.ok(uploaded.etag, `part ${partNumber} etag`);
    parts.push({ partNumber: uploaded.partNumber || partNumber, etag: uploaded.etag });
    offset = end;
    partNumber += 1;
  }

  // Simulate a failed attempt that must NOT abort: upload another part call with bad uploadId
  // then still complete the good upload.
  const bad = await fetch(
    `${uploadURL}?action=mpu-uploadpart&uploadId=deadbeef&partNumber=1`,
    {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", "content-length": "10" },
      body: Buffer.alloc(10),
    },
  );
  assert.ok(bad.status >= 400);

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

  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /multipart kept/);
  assert.match(home, /putPartWithRetry|Resuming part/);

  console.log("test-upload-resume-fix: ok (" + Math.round(TOTAL / 1024 / 1024) + " MiB multipart)");
} finally {
  stop();
}

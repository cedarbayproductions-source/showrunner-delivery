#!/usr/bin/env node
/**
 * Home-page drop upload: create delivery from dropped files, progress UI markers,
 * share link after multipart complete. Title defaults to filename when omitted.
 */
import assert from "node:assert/strict";
import { startDemo, readJson } from "./test-helpers.mjs";

const PART_SIZE = 6 * 1024 * 1024;
const TOTAL = PART_SIZE + 256 * 1024;

const { base, stop } = await startDemo();
try {
  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /id="home-drop"/);
  assert.match(home, /id="home-file-input"/);
  assert.match(home, /Drop files here/);
  assert.match(home, /Title \(optional\)/);
  assert.match(home, /id="share-password"/);
  assert.match(home, /Share password for recipients \(optional\)|Share password \(optional\)/);
  assert.match(home, /id="home-copy-share"/);
  assert.match(home, /Defaults to the first filename/);
  assert.match(home, /titleFromFilename/);
  assert.match(home, /srDeliveryMpu:/);
  assert.doesNotMatch(home, /Create delivery/);

  // Server path the home UI uses: create → file → multipart → share URL
  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      // empty title → worker defaults to "Delivery"; UI would send filename-derived title
      title: "launchpad master day",
      password: null,
    }),
  }).then(readJson);
  assert.ok(created.shareUrl.includes("/d/"));

  const untitled = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "" }),
  }).then(readJson);
  assert.equal(untitled.title, "Delivery");

  // Mimic UI-derived title from filename
  const fromName = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "show_master".replace(/[_-]+/g, " ") }),
  }).then(readJson);
  assert.equal(fromName.title, "show master");

  const file = await fetch(base + `/api/deliveries/${created.id}/files`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: "show_master.mov",
      fileBytes: TOTAL,
      contentType: "video/quicktime",
    }),
  }).then(readJson);

  const uploadURL = file.uploadURL.startsWith("http")
    ? file.uploadURL
    : new URL(file.uploadURL, base).toString();
  const mpu = await fetch(
    `${uploadURL}?action=mpu-create&fileBytes=${TOTAL}&contentType=${encodeURIComponent("video/quicktime")}`,
    { method: "POST" },
  ).then(readJson);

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
  assert.ok((done.shareUrl || created.shareUrl).includes("/d/"));

  const recipient = await fetch(created.shareUrl).then((r) => r.text());
  assert.match(recipient, /show_master\.mov/);
  assert.match(recipient, /Download/i);

  console.log("test-home-drop-upload: ok");
} finally {
  stop();
}

#!/usr/bin/env node
import assert from "node:assert/strict";
import { startDemo, readJson } from "./test-helpers.mjs";

const { base, stop } = await startDemo();
try {
  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Temp drop" }),
  }).then(readJson);

  const page = await fetch(`${base}/o/${created.id}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Temp drop/i);

  const bad = await fetch(`${base}/o/${created.id}/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirmId: "nope" }),
  });
  assert.equal(bad.status, 400);

  const deleted = await fetch(`${base}/o/${created.id}/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirmId: created.id }),
  }).then(readJson);
  assert.equal(deleted.ok, true);

  const gone = await fetch(`${base}/d/${created.id}`);
  assert.equal(gone.status, 404);

  // Machine delete path
  const again = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Machine delete" }),
  }).then(readJson);
  const md = await fetch(`${base}/api/v1/deliveries/${again.id}`, { method: "DELETE" });
  assert.equal(md.status, 200);

  console.log("test-owner-delete: ok");
} finally {
  stop();
}

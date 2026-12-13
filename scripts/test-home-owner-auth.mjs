#!/usr/bin/env node
/**
 * Home drop auth: Bearer comes from owner-password only (not share-password),
 * stale/wrong saved secrets must not silently succeed, and UI prompts clearly.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, wait } from "./test-helpers.mjs";
import { ownerAuthBrowserHelpersSource } from "../src/owner-auth-browser.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function startDemoWithSecret(token = "studio-password") {
  const port = await new Promise((resolve, reject) => {
    const server = http.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port: p } = server.address();
      server.close(() => resolve(p));
    });
    server.on("error", reject);
  });
  const child = spawn(process.execPath, ["scripts/local-demo.mjs"], {
    cwd: root,
    env: { ...process.env, PORT: String(port),
      DEMO_RESET: "1",
      DEMO_DB_FILE: `db-test-${port}.json`, OWNER_API_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode != null) throw new Error("Demo exited early");
    try {
      const res = await fetch(base + "/");
      if (res.ok) return { base, stop: () => child.kill("SIGTERM") };
    } catch {
      /* retry */
    }
    await wait(150);
  }
  child.kill("SIGTERM");
  throw new Error("Demo with secret did not become ready.");
}

const helpers = ownerAuthBrowserHelpersSource();
assert.match(helpers, /readOwnerPassword/);
assert.match(helpers, /ensureOwnerSignedIn/);
assert.match(helpers, /verifyOwnerPassword/);
assert.match(helpers, /Session cookie carries auth/);
assert.match(helpers, /do not send human Password as Bearer/);
assert.doesNotMatch(helpers, /share-password.*Authorization|Authorization.*share-password/);
assert.doesNotMatch(helpers, /localStorage\.getItem\("srDeliverySecret"\)/);
assert.doesNotMatch(
  helpers,
  /owner-password"\)\?\.value \|\| localStorage/,
);

const { base, stop } = await startDemoWithSecret("studio-password");
try {
  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /for="owner-password"/);
  assert.match(home, />Password</);
  assert.match(home, /id="owner-signin-status"/);
  assert.match(home, /id="owner-password-verify"/);
  assert.match(home, /Not signed in|Password not set yet/);
  assert.match(home, /Share password for recipients/);
  assert.match(home, /Not the owner Password/);
  assert.match(home, /ensureOwnerSignedIn/);
  assert.match(home, /promptOwnerPasswordAfterAuthFailure/);
  assert.match(home, /readOwnerPassword/);
  assert.match(home, /do not send human Password as Bearer|Session cookie carries auth/);
  assert.doesNotMatch(home, />Wrong password\.</);

  // Wrong Bearer → 401 (what James saw)
  const bad = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer stale-or-share-password",
    },
    body: JSON.stringify({ title: "Nope", password: "recipient-secret" }),
  });
  assert.equal(bad.status, 401);

  // Share password in body with correct owner Bearer still works
  const created = await fetch(base + "/api/deliveries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer studio-password",
    },
    body: JSON.stringify({ title: "Auth ok", password: "recipient-secret" }),
  }).then(readJson);
  assert.ok(created.id);

  // Part upload with wrong Bearer → 401
  const file = await fetch(base + `/api/deliveries/${created.id}/files`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer studio-password",
    },
    body: JSON.stringify({
      filename: "clip.mov",
      fileBytes: 1024,
      contentType: "video/quicktime",
    }),
  }).then(readJson);
  const uploadURL = new URL(file.uploadURL, base).toString();
  const mpu = await fetch(
    `${uploadURL}?action=mpu-create&fileBytes=1024&contentType=video%2Fquicktime`,
    {
      method: "POST",
      headers: { Authorization: "Bearer studio-password" },
    },
  ).then(readJson);
  const partBad = await fetch(
    `${uploadURL}?action=mpu-uploadpart&uploadId=${encodeURIComponent(mpu.uploadId)}&partNumber=1`,
    {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        Authorization: "Bearer wrong",
      },
      body: Buffer.alloc(1024),
    },
  );
  assert.equal(partBad.status, 401);

  // Verify probe endpoint used by UI
  const probeBad = await fetch(base + "/api/deliveries", {
    headers: { Authorization: "Bearer wrong" },
  });
  assert.equal(probeBad.status, 401);
  const probeOk = await fetch(base + "/api/deliveries", {
    headers: { Authorization: "Bearer studio-password" },
  });
  assert.equal(probeOk.status, 200);

  console.log("test-home-owner-auth: ok");
} finally {
  stop();
}

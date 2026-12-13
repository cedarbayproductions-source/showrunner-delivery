#!/usr/bin/env node
/**
 * Owner UI must say Password (not owner secret / Bearer) when gated.
 * Remembers via localStorage key srDeliverySecret (asserted in page script).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDemo, readJson, wait } from "./test-helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

async function startDemoWithSecret() {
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
    env: {
      ...process.env,
      PORT: String(port),
      DEMO_RESET: "1",
      DEMO_DB_FILE: `db-test-${port}.json`,
      OWNER_API_TOKEN: "studio-password",
    },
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

// Open home without secret configured (default demo) — no Password sign-in
{
  const { base, stop } = await startDemo();
  try {
    const html = await fetch(base + "/").then((r) => r.text());
    assert.doesNotMatch(html, /Owner secret/i);
    assert.doesNotMatch(html, /for="owner-password"/);
    // Share password still present on home upload form
    assert.match(html, /Share password for recipients \(optional\)/i);
    assert.match(html, /id="home-drop"/);
  } finally {
    stop();
  }
}

// With OWNER_API_TOKEN — Password sign-in label + remember script
{
  const { base, stop } = await startDemoWithSecret();
  try {
    const home = await fetch(base + "/").then((r) => r.text());
    assert.match(home, /for="owner-password"/);
    assert.match(home, />Password</);
    assert.match(home, /Password not set yet|Your chosen Password/);
    assert.match(home, /id="owner-signin-status"/);
    assert.match(home, /Not signed in/);
    assert.doesNotMatch(home, /Owner secret/i);
    assert.doesNotMatch(home, /Bearer gate/i);
    assert.doesNotMatch(home, /placeholder="UPLOAD_SECRET"/);
    assert.match(home, /Wrong Password|setup link/i);
    assert.match(home, /Sign in with passkey/);
    assert.match(home, /Add passkey/);
    assert.match(home, /Change password|owner-password-change-btn/);

    // Create with wrong password
    const bad = await fetch(base + "/api/deliveries", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: "Bearer nope",
      },
      body: JSON.stringify({ title: "Nope" }),
    });
    assert.equal(bad.status, 401);

    // Create with correct password
    const created = await fetch(base + "/api/deliveries", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: "Bearer studio-password",
      },
      body: JSON.stringify({ title: "Locked owner" }),
    }).then(readJson);
    assert.ok(created.id);

    const owner = await fetch(base + "/o/" + created.id).then((r) => r.text());
    assert.match(owner, /for="owner-password"/);
    assert.match(owner, />Password</);
    assert.doesNotMatch(owner, /Owner secret/i);
    assert.match(owner, /ensureOwnerSignedIn/);
  } finally {
    stop();
  }
}

console.log("test-owner-password-label: ok");

#!/usr/bin/env node
/**
 * Human-chosen owner Password (PBKDF2 in D1), one-time setup link,
 * change password, rate limit, machine Bearer unchanged.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wait, readJson } from "./test-helpers.mjs";
import { OWNER_PASSWORD_MIN_LEN, validateOwnerPassword } from "../src/crypto.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "machine-api-token-not-for-humans";

assert.equal(validateOwnerPassword("short").ok, false);
assert.equal(validateOwnerPassword("longenough").ok, true);
assert.ok(OWNER_PASSWORD_MIN_LEN >= 8);

async function startDemo() {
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
      OWNER_API_TOKEN: TOKEN,
      DOWNLOAD_TOKEN_SECRET: "demo-download-secret",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode != null) throw new Error("Demo exited early");
    try {
      if ((await fetch(base + "/")).ok) return { base, stop: () => child.kill("SIGTERM") };
    } catch {
      /* retry */
    }
    await wait(150);
  }
  child.kill("SIGTERM");
  throw new Error("Demo did not become ready.");
}

function cookieFrom(res) {
  const raw = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [];
  const list = raw.length ? raw : [res.headers.get("set-cookie")].filter(Boolean);
  const owner = list.find((c) => /^sr_owner=/.test(c));
  return owner ? owner.split(";")[0] : "";
}

const { base, stop } = await startDemo();
try {
  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /for="owner-password"/);
  assert.match(home, />Password</);
  assert.match(home, /Password not set yet/);
  assert.match(home, /Sign in/);
  assert.match(home, /Change password|owner-password-change-btn/);
  assert.doesNotMatch(home, /OWNER_API_TOKEN|Upload secret|Bearer gate/i);

  // Human password rejected before setup
  const before = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "my-studio-pw" }),
  });
  assert.equal(before.status, 401);
  const beforeBody = await before.json();
  assert.match(beforeBody.error || "", /setup link/i);

  // Machine Bearer still works for owner APIs + mint setup link
  const minted = await fetch(base + "/api/v1/owner/setup-link", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
  }).then(readJson);
  assert.ok(minted.setupUrl.includes("/setup/"));
  assert.equal(minted.expiresInSeconds, 15 * 60);
  const token = minted.setupUrl.split("/setup/")[1];
  assert.match(token, /^[0-9a-f]{64}$/);

  const setupPage = await fetch(minted.setupUrl).then((r) => r.text());
  assert.match(setupPage, /Choose Password/);
  assert.match(setupPage, /At least 8 characters/);

  // Too short rejected
  const short = await fetch(base + "/api/owner/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, password: "short" }),
  });
  assert.equal(short.status, 400);

  // Set human password via setup
  const setupRes = await fetch(base + "/api/owner/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, password: "my-studio-pw" }),
  });
  assert.equal(setupRes.status, 200);
  const setupCookie = cookieFrom(setupRes);
  assert.match(setupCookie, /^sr_owner=/);

  // Setup token single-use
  const reuse = await fetch(base + "/api/owner/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, password: "another-password" }),
  });
  assert.equal(reuse.status, 400);

  // Sign in with human password
  const signIn = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "my-studio-pw" }),
  });
  assert.equal(signIn.status, 200);
  const humanCookie = cookieFrom(signIn);
  const authed = await fetch(base + "/api/deliveries", {
    headers: { cookie: humanCookie },
  });
  assert.equal(authed.status, 200);

  // Wrong password
  const wrong = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "nope-nope" }),
  });
  assert.equal(wrong.status, 401);

  // Machine token typed as password still works as silent fallback
  const fallback = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: TOKEN }),
  });
  assert.equal(fallback.status, 200);

  // Change password while signed in
  const changed = await fetch(base + "/api/owner/password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: humanCookie,
    },
    body: JSON.stringify({
      currentPassword: "my-studio-pw",
      password: "new-studio-pw",
    }),
  }).then(readJson);
  assert.equal(changed.ok, true);

  const oldFails = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "my-studio-pw" }),
  });
  assert.equal(oldFails.status, 401);

  const newOk = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "new-studio-pw" }),
  });
  assert.equal(newOk.status, 200);

  // Machine API Bearer unchanged
  const machine = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ title: "still machine" }),
  }).then(readJson);
  assert.ok(machine.id);

  // Cookie must not authorize machine API
  const cookieMachine = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: humanCookie,
    },
    body: JSON.stringify({ title: "nope" }),
  });
  assert.equal(cookieMachine.status, 401);

  console.log("test-human-owner-password: ok");
} finally {
  stop();
}

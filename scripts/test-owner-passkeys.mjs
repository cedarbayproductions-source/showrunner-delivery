#!/usr/bin/env node
/**
 * Owner passkeys: WebAuthn register/authenticate with synthetic ES256 credential,
 * session cookie authorizes owner APIs, Password Bearer still works, machine API unchanged.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { wait, readJson } from "./test-helpers.mjs";
import {
  encodeCbor,
  base64urlFromBytes,
  bytesFromBase64url,
  sha256,
  derEcdsaToP1363,
  parseAuthData,
} from "../src/webauthn.js";
import {
  mintOwnerSession,
  verifyOwnerSessionToken,
  ownerSessionSetCookieHeader,
} from "../src/crypto.js";

globalThis.crypto ??= webcrypto;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "studio-password";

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
      OWNER_API_TOKEN: TOKEN,
      DOWNLOAD_TOKEN_SECRET: "demo-download-secret",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode != null) throw new Error("Demo exited early");
    try {
      const res = await fetch(base + "/");
      if (res.ok) return { base, stop: () => child.kill("SIGTERM"), port };
    } catch {
      /* retry */
    }
    await wait(150);
  }
  child.kill("SIGTERM");
  throw new Error("Demo with secret did not become ready.");
}

function cookieFromResponse(res) {
  const raw = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : [];
  const list = raw.length ? raw : [res.headers.get("set-cookie")].filter(Boolean);
  const owner = list.find((c) => /^sr_owner=/.test(c));
  if (!owner) return "";
  return owner.split(";")[0];
}

async function makeKeyPair() {
  return crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
}

async function coseKeyFromCryptoKey(publicKey) {
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  const x = bytesFromBase64url(jwk.x);
  const y = bytesFromBase64url(jwk.y);
  const map = new Map();
  map.set(1, 2); // kty EC2
  map.set(3, -7); // alg ES256
  map.set(-1, 1); // crv P-256
  map.set(-2, x);
  map.set(-3, y);
  return map;
}

function p1363ToDer(sig) {
  const r = sig.slice(0, 32);
  const s = sig.slice(32);
  function encInt(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    let v = bytes.slice(i);
    if (v[0] & 0x80) v = Uint8Array.from([0, ...v]);
    return Uint8Array.from([0x02, v.length, ...v]);
  }
  const er = encInt(r);
  const es = encInt(s);
  const body = Uint8Array.from([...er, ...es]);
  return Uint8Array.from([0x30, body.length, ...body]);
}

async function buildAttestation({ challenge, rpId, origin, credentialId, publicKey }) {
  const clientData = {
    type: "webauthn.create",
    challenge,
    origin,
    crossOrigin: false,
  };
  const clientDataJSON = new TextEncoder().encode(JSON.stringify(clientData));
  const rpIdHash = await sha256(new TextEncoder().encode(rpId));
  const flags = 0x45; // UP + UV + AT
  const signCount = new Uint8Array([0, 0, 0, 0]);
  const aaguid = new Uint8Array(16);
  const idLen = new Uint8Array([(credentialId.length >> 8) & 0xff, credentialId.length & 0xff]);
  const cose = encodeCbor(await coseKeyFromCryptoKey(publicKey));
  const authData = new Uint8Array([
    ...rpIdHash,
    flags,
    ...signCount,
    ...aaguid,
    ...idLen,
    ...credentialId,
    ...cose,
  ]);
  const attestationObject = encodeCbor({
    fmt: "none",
    attStmt: {},
    authData,
  });
  return {
    clientDataJSON: base64urlFromBytes(clientDataJSON),
    attestationObject: base64urlFromBytes(attestationObject),
    transports: ["internal"],
  };
}

async function buildAssertion({ challenge, rpId, origin, credentialId, privateKey, signCount }) {
  const clientData = {
    type: "webauthn.get",
    challenge,
    origin,
    crossOrigin: false,
  };
  const clientDataJSON = new TextEncoder().encode(JSON.stringify(clientData));
  const rpIdHash = await sha256(new TextEncoder().encode(rpId));
  const flags = 0x05; // UP + UV
  const countBytes = new Uint8Array([
    (signCount >>> 24) & 0xff,
    (signCount >>> 16) & 0xff,
    (signCount >>> 8) & 0xff,
    signCount & 0xff,
  ]);
  const authenticatorData = new Uint8Array([...rpIdHash, flags, ...countBytes]);
  const clientHash = await sha256(clientDataJSON);
  const toSign = new Uint8Array([...authenticatorData, ...clientHash]);
  const sigP1363 = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, toSign),
  );
  const signature = p1363ToDer(sigP1363);
  // Round-trip DER helper
  const round = derEcdsaToP1363(signature, 32);
  assert.equal(round.byteLength, 64);

  return {
    id: base64urlFromBytes(credentialId),
    rawId: base64urlFromBytes(credentialId),
    clientDataJSON: base64urlFromBytes(clientDataJSON),
    authenticatorData: base64urlFromBytes(authenticatorData),
    signature: base64urlFromBytes(signature),
  };
}

// Unit: authData parse
{
  const rpIdHash = await sha256(new TextEncoder().encode("localhost"));
  const flags = 0x05;
  const authData = new Uint8Array([...rpIdHash, flags, 0, 0, 0, 7]);
  const parsed = parseAuthData(authData);
  assert.equal(parsed.signCount, 7);
  assert.equal(parsed.userVerified, true);
}

// Session mint/verify
{
  const env = { DOWNLOAD_TOKEN_SECRET: "unit-secret" };
  const token = await mintOwnerSession(env, { ttlMs: 60_000 });
  assert.equal(await verifyOwnerSessionToken(env, token), true);
  assert.equal(await verifyOwnerSessionToken(env, "bad"), false);
  assert.match(ownerSessionSetCookieHeader(token, { secure: false }), /sr_owner=/);
  assert.doesNotMatch(ownerSessionSetCookieHeader(token, { secure: false }), /Secure/);
}

const { base, stop, port } = await startDemoWithSecret();
try {
  const origin = base;
  const rpId = "127.0.0.1";

  const home = await fetch(base + "/").then((r) => r.text());
  assert.match(home, /Sign in with passkey/);
  assert.match(home, /Add passkey/);
  assert.match(home, /owner-passkey-list/);
  assert.match(home, /signInWithPasskey|registerPasskey/);

  // No passkeys yet
  const none = await fetch(base + "/api/owner/passkeys/login/options", { method: "POST" });
  assert.equal(none.status, 404);

  // Password session bootstrap
  const sessionRes = await fetch(base + "/api/owner/session/password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ password: TOKEN }),
  });
  assert.equal(sessionRes.status, 200);
  const sessionCookie = cookieFromResponse(sessionRes);
  assert.match(sessionCookie, /^sr_owner=/);

  // Cookie authorizes list
  const listAuthed = await fetch(base + "/api/deliveries", {
    headers: { cookie: sessionCookie },
  });
  assert.equal(listAuthed.status, 200);

  // Register options (Bearer)
  const regOpt = await fetch(base + "/api/owner/passkeys/register/options", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: "{}",
  }).then(readJson);
  assert.ok(regOpt.publicKey.challenge);
  assert.equal(regOpt.publicKey.rp.id, rpId);
  assert.equal(regOpt.publicKey.authenticatorSelection.userVerification, "required");

  const keyPair = await makeKeyPair();
  const credentialId = crypto.getRandomValues(new Uint8Array(16));
  const attestation = await buildAttestation({
    challenge: regOpt.publicKey.challenge,
    rpId,
    origin,
    credentialId,
    publicKey: keyPair.publicKey,
  });

  const registered = await fetch(base + "/api/owner/passkeys/register/verify", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...attestation,
      deviceName: "Test Mac",
    }),
  }).then(readJson);
  assert.equal(registered.ok, true);
  assert.equal(registered.passkey.deviceName, "Test Mac");
  const regCookie = cookieFromResponse(
    await fetch(base + "/api/owner/session/password", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: "{}",
    }),
  );

  const listed = await fetch(base + "/api/owner/passkeys", {
    headers: { Authorization: `Bearer ${TOKEN}` },
  }).then(readJson);
  assert.equal(listed.passkeys.length, 1);
  assert.equal(listed.passkeys[0].deviceName, "Test Mac");
  const passkeyRowId = listed.passkeys[0].id;

  // Authenticate with passkey → new session cookie
  const loginOpt = await fetch(base + "/api/owner/passkeys/login/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).then(readJson);
  const assertion = await buildAssertion({
    challenge: loginOpt.publicKey.challenge,
    rpId,
    origin,
    credentialId,
    privateKey: keyPair.privateKey,
    signCount: 1,
  });
  const loginRes = await fetch(base + "/api/owner/passkeys/login/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(assertion),
  });
  assert.equal(loginRes.status, 200);
  const passkeyCookie = cookieFromResponse(loginRes);
  assert.match(passkeyCookie, /^sr_owner=/);

  const viaPasskey = await fetch(base + "/api/deliveries", {
    headers: { cookie: passkeyCookie },
  });
  assert.equal(viaPasskey.status, 200);

  // Sign-count replay rejected
  const loginOpt2 = await fetch(base + "/api/owner/passkeys/login/options", {
    method: "POST",
    body: "{}",
  }).then(readJson);
  const replay = await buildAssertion({
    challenge: loginOpt2.publicKey.challenge,
    rpId,
    origin,
    credentialId,
    privateKey: keyPair.privateKey,
    signCount: 1, // same as previous stored
  });
  const replayRes = await fetch(base + "/api/owner/passkeys/login/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(replay),
  });
  assert.equal(replayRes.status, 401);

  // Machine API still Bearer-only (cookie must NOT authorize /api/v1)
  const machineCookieOnly = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: passkeyCookie },
    body: JSON.stringify({ title: "nope" }),
  });
  assert.equal(machineCookieOnly.status, 401);
  const machineOk = await fetch(base + "/api/v1/deliveries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ title: "machine still works" }),
  }).then(readJson);
  assert.ok(machineOk.id);

  // Remove passkey
  const deleted = await fetch(base + `/api/owner/passkeys/${passkeyRowId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${TOKEN}` },
  }).then(readJson);
  assert.equal(deleted.ok, true);
  const listed2 = await fetch(base + "/api/owner/passkeys", {
    headers: { Authorization: `Bearer ${TOKEN}` },
  }).then(readJson);
  assert.equal(listed2.passkeys.length, 0);

  // Logout clears cookie usability (new cookie empty)
  const logout = await fetch(base + "/api/owner/session/logout", { method: "POST" });
  assert.equal(logout.status, 200);

  void port;
  void regCookie;
  console.log("test-owner-passkeys: ok");
} finally {
  stop();
}

/**
 * Minimal WebAuthn (passkey) helpers — Web Crypto only.
 * Supports ES256 (P-256) platform authenticators (Face ID / Touch ID / Windows Hello).
 */

import { newId } from "./ids.js";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const COSE_KTY_EC2 = 2;
const COSE_ALG_ES256 = -7;
const COSE_CRV_P256 = 1;

export function rpIdFromRequest(request) {
  return new URL(request.url).hostname;
}

export function originFromRequest(request) {
  const url = new URL(request.url);
  return url.origin;
}

export function expectedOrigins(request) {
  const primary = originFromRequest(request);
  const out = new Set([primary]);
  // Local demo may be hit as 127.0.0.1 while options used localhost or vice versa.
  try {
    const u = new URL(primary);
    if (u.hostname === "127.0.0.1") {
      out.add(`${u.protocol}//localhost${u.port ? `:${u.port}` : ""}`);
    } else if (u.hostname === "localhost") {
      out.add(`${u.protocol}//127.0.0.1${u.port ? `:${u.port}` : ""}`);
    }
  } catch {
    /* ignore */
  }
  return out;
}

export function base64urlFromBytes(bytes) {
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  let binary = "";
  for (const b of view) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function bytesFromBase64url(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function concatBytes(...parts) {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part instanceof Uint8Array ? part : new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return out;
}

/** Minimal CBOR encoder for tests / synthetic attestations. */
export function encodeCbor(value) {
  const out = [];

  function writeType(major, additional) {
    if (additional < 24) out.push((major << 5) | additional);
    else if (additional < 256) {
      out.push((major << 5) | 24);
      out.push(additional);
    } else if (additional < 65536) {
      out.push((major << 5) | 25);
      out.push((additional >> 8) & 0xff, additional & 0xff);
    } else {
      out.push((major << 5) | 26);
      out.push(
        (additional >>> 24) & 0xff,
        (additional >>> 16) & 0xff,
        (additional >>> 8) & 0xff,
        additional & 0xff,
      );
    }
  }

  function write(val) {
    if (val === null) {
      out.push(0xf6);
      return;
    }
    if (typeof val === "boolean") {
      out.push(val ? 0xf5 : 0xf4);
      return;
    }
    if (typeof val === "number") {
      if (!Number.isInteger(val)) throw new Error("CBOR float not supported.");
      if (val >= 0) writeType(0, val);
      else writeType(1, -1 - val);
      return;
    }
    if (typeof val === "string") {
      const bytes = new TextEncoder().encode(val);
      writeType(3, bytes.length);
      out.push(...bytes);
      return;
    }
    if (val instanceof Uint8Array) {
      writeType(2, val.length);
      out.push(...val);
      return;
    }
    if (Array.isArray(val)) {
      writeType(4, val.length);
      for (const item of val) write(item);
      return;
    }
    if (val instanceof Map) {
      writeType(5, val.size);
      for (const [k, v] of val) {
        write(k);
        write(v);
      }
      return;
    }
    if (val && typeof val === "object") {
      const entries = Object.entries(val);
      writeType(5, entries.length);
      for (const [k, v] of entries) {
        write(k);
        write(v);
      }
      return;
    }
    throw new Error("Unsupported CBOR value.");
  }

  write(value);
  return new Uint8Array(out);
}

/** Minimal CBOR decoder for WebAuthn attestation objects. */
export function decodeCbor(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let offset = 0;

  function read() {
    if (offset >= data.length) throw new Error("CBOR truncated.");
    const initial = data[offset++];
    const major = initial >> 5;
    let additional = initial & 0x1f;
    let value;
    if (additional < 24) value = additional;
    else if (additional === 24) value = data[offset++];
    else if (additional === 25) {
      value = (data[offset] << 8) | data[offset + 1];
      offset += 2;
    } else if (additional === 26) {
      value = ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
      offset += 4;
    } else if (additional === 27) {
      // 64-bit — only used for lengths we won't hit; read as Number if safe
      let n = 0n;
      for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(data[offset++]);
      value = Number(n);
    } else if (additional === 31) {
      value = null; // indefinite
    } else {
      throw new Error("Unsupported CBOR additional info.");
    }

    switch (major) {
      case 0:
        return value;
      case 1:
        return -1 - value;
      case 2: {
        const slice = data.slice(offset, offset + value);
        offset += value;
        return slice;
      }
      case 3: {
        const slice = data.slice(offset, offset + value);
        offset += value;
        return new TextDecoder().decode(slice);
      }
      case 4: {
        const arr = [];
        for (let i = 0; i < value; i++) arr.push(read());
        return arr;
      }
      case 5: {
        const map = new Map();
        for (let i = 0; i < value; i++) {
          const k = read();
          const v = read();
          map.set(k, v);
        }
        return map;
      }
      case 6: {
        // tag — return tagged value
        return read();
      }
      case 7:
        if (additional === 20) return false;
        if (additional === 21) return true;
        if (additional === 22) return null;
        if (additional === 23) return undefined;
        throw new Error("Unsupported CBOR simple value.");
      default:
        throw new Error("Unsupported CBOR major type.");
    }
  }

  const value = read();
  return value;
}

function mapGet(map, key) {
  if (!(map instanceof Map)) return undefined;
  return map.get(key);
}

export async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest);
}

/** Convert ASN.1 DER ECDSA signature to IEEE P1363 (r||s) for Web Crypto. */
export function derEcdsaToP1363(derBytes, size = 32) {
  const der = derBytes instanceof Uint8Array ? derBytes : new Uint8Array(derBytes);
  let offset = 0;
  if (der[offset++] !== 0x30) throw new Error("Bad ECDSA DER signature.");
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const n = seqLen & 0x7f;
    seqLen = 0;
    for (let i = 0; i < n; i++) seqLen = (seqLen << 8) | der[offset++];
  }
  void seqLen;

  function readInt() {
    if (der[offset++] !== 0x02) throw new Error("Bad ECDSA DER integer.");
    let len = der[offset++];
    let start = offset;
    offset += len;
    while (len > 0 && der[start] === 0) {
      start += 1;
      len -= 1;
    }
    if (len > size) throw new Error("ECDSA integer too large.");
    const out = new Uint8Array(size);
    out.set(der.subarray(start, start + len), size - len);
    return out;
  }

  return concatBytes(readInt(), readInt());
}

export async function coseEc2ToSpkiBase64url(coseKeyMap) {
  const kty = mapGet(coseKeyMap, 1);
  const alg = mapGet(coseKeyMap, 3);
  const crv = mapGet(coseKeyMap, -1);
  const x = mapGet(coseKeyMap, -2);
  const y = mapGet(coseKeyMap, -3);
  if (kty !== COSE_KTY_EC2 || alg !== COSE_ALG_ES256 || crv !== COSE_CRV_P256) {
    throw new Error("Only ES256 (P-256) passkeys are supported.");
  }
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
    throw new Error("Invalid P-256 public key coordinates.");
  }
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64urlFromBytes(x),
    y: base64urlFromBytes(y),
  };
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  const spki = await crypto.subtle.exportKey("spki", key);
  return base64urlFromBytes(spki);
}

export async function importSpkiVerifyKey(spkiB64) {
  return crypto.subtle.importKey(
    "spki",
    bytesFromBase64url(spkiB64),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
}

export function parseAuthData(authDataBytes) {
  const data = authDataBytes instanceof Uint8Array ? authDataBytes : new Uint8Array(authDataBytes);
  if (data.length < 37) throw new Error("authenticatorData too short.");
  const rpIdHash = data.slice(0, 32);
  const flags = data[32];
  const signCount = ((data[33] << 24) | (data[34] << 16) | (data[35] << 8) | data[36]) >>> 0;
  const userPresent = Boolean(flags & 0x01);
  const userVerified = Boolean(flags & 0x04);
  const attested = Boolean(flags & 0x40);
  let offset = 37;
  let credentialId = null;
  let credentialPublicKey = null;
  if (attested) {
    if (data.length < offset + 18) throw new Error("attested credential data truncated.");
    offset += 16; // AAGUID
    const idLen = (data[offset] << 8) | data[offset + 1];
    offset += 2;
    credentialId = data.slice(offset, offset + idLen);
    offset += idLen;
    const coseBytes = data.slice(offset);
    credentialPublicKey = decodeCbor(coseBytes);
  }
  return {
    rpIdHash,
    flags,
    signCount,
    userPresent,
    userVerified,
    credentialId,
    credentialPublicKey,
    raw: data,
  };
}

export async function parseClientDataJSON(clientDataJSONBytes) {
  const json = new TextDecoder().decode(clientDataJSONBytes);
  return JSON.parse(json);
}

export async function assertClientData(clientData, { type, origins }) {
  if (clientData.type !== type) throw new Error("Unexpected clientData type.");
  if (!origins.has(clientData.origin)) {
    throw new Error("Origin mismatch.");
  }
}

export async function assertRpIdHash(rpIdHash, rpId) {
  const expected = await sha256(new TextEncoder().encode(rpId));
  if (expected.length !== rpIdHash.length) throw new Error("RP ID hash mismatch.");
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== rpIdHash[i]) throw new Error("RP ID hash mismatch.");
  }
}

export async function createChallenge(env, purpose) {
  await purgeExpiredChallenges(env);
  const challengeBytes = crypto.getRandomValues(new Uint8Array(32));
  const challenge = base64urlFromBytes(challengeBytes);
  const id = newId();
  const now = new Date();
  const expires = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
  await env.DB.prepare(
    `INSERT INTO webauthn_challenges (id, challenge, purpose, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(id, challenge, purpose, expires, now.toISOString()).run();
  return { id, challenge, expiresAt: expires };
}

function normalizeChallenge(value) {
  return String(value || "").replace(/=+$/g, "");
}

export async function consumeChallenge(env, challenge, purpose) {
  const want = normalizeChallenge(challenge);
  const rows = await env.DB.prepare(
    "SELECT * FROM webauthn_challenges WHERE purpose = ?",
  ).bind(purpose).all();
  const row = (rows?.results || []).find((r) => normalizeChallenge(r.challenge) === want);
  if (!row) throw new Error("Unknown or expired challenge.");
  if (Date.parse(row.expires_at) < Date.now()) {
    await env.DB.prepare("DELETE FROM webauthn_challenges WHERE id = ?").bind(row.id).run();
    throw new Error("Challenge expired.");
  }
  await env.DB.prepare("DELETE FROM webauthn_challenges WHERE id = ?").bind(row.id).run();
  return row;
}

async function purgeExpiredChallenges(env) {
  await env.DB.prepare(
    "DELETE FROM webauthn_challenges WHERE expires_at < ?",
  ).bind(new Date().toISOString()).run();
}

export function ownerUserHandle() {
  // Stable 16-byte handle for the singleton owner identity.
  return new TextEncoder().encode("sr-delivery-owner").slice(0, 16);
}

export async function buildRegistrationOptions(env, request, existingCredentials = []) {
  const rpId = rpIdFromRequest(request);
  const { challenge } = await createChallenge(env, "register");
  return {
    challenge,
    rp: { name: "ShowRunner Delivery", id: rpId },
    user: {
      id: base64urlFromBytes(ownerUserHandle()),
      name: "owner",
      displayName: "Delivery owner",
    },
    pubKeyCredParams: [
      { type: "public-key", alg: -7 },
    ],
    authenticatorSelection: {
      residentKey: "preferred",
      requireResidentKey: false,
      userVerification: "required",
    },
    timeout: 60_000,
    attestation: "none",
    excludeCredentials: existingCredentials.map((c) => ({
      type: "public-key",
      id: c.credential_id,
      transports: safeTransports(c.transports),
    })),
  };
}

export async function buildAuthenticationOptions(env, request, credentials = []) {
  const rpId = rpIdFromRequest(request);
  const { challenge } = await createChallenge(env, "authenticate");
  return {
    challenge,
    timeout: 60_000,
    rpId,
    userVerification: "required",
    allowCredentials: credentials.map((c) => ({
      type: "public-key",
      id: c.credential_id,
      transports: safeTransports(c.transports),
    })),
  };
}

function safeTransports(raw) {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((t) => typeof t === "string");
  } catch {
    return undefined;
  }
}

/**
 * Verify registration attestation (attestation: none / packed without statement checks).
 * Returns { credentialId, publicKeySpki, signCount, transports }.
 */
export async function verifyRegistration(env, request, body) {
  const rpId = rpIdFromRequest(request);
  const origins = expectedOrigins(request);
  const clientDataJSON = bytesFromBase64url(body.clientDataJSON);
  const attestationObject = bytesFromBase64url(body.attestationObject);
  const clientData = await parseClientDataJSON(clientDataJSON);
  await assertClientData(clientData, { type: "webauthn.create", origins });
  await consumeChallenge(env, clientData.challenge, "register");

  const attMap = decodeCbor(attestationObject);
  const authDataBytes = mapGet(attMap, "authData");
  if (!(authDataBytes instanceof Uint8Array)) throw new Error("Missing authData.");
  const authData = parseAuthData(authDataBytes);
  await assertRpIdHash(authData.rpIdHash, rpId);
  if (!authData.userVerified) throw new Error("User verification required.");
  if (!authData.credentialId || !authData.credentialPublicKey) {
    throw new Error("Attested credential missing.");
  }
  const publicKeySpki = await coseEc2ToSpkiBase64url(authData.credentialPublicKey);
  return {
    credentialId: base64urlFromBytes(authData.credentialId),
    publicKeySpki,
    signCount: authData.signCount,
    transports: Array.isArray(body.transports) ? body.transports : [],
  };
}

/**
 * Verify authentication assertion.
 * Returns { credentialId, newSignCount }.
 */
export async function verifyAuthentication(env, request, body, stored) {
  const rpId = rpIdFromRequest(request);
  const origins = expectedOrigins(request);
  const clientDataJSON = bytesFromBase64url(body.clientDataJSON);
  const authenticatorData = bytesFromBase64url(body.authenticatorData);
  const signatureDer = bytesFromBase64url(body.signature);
  const clientData = await parseClientDataJSON(clientDataJSON);
  await assertClientData(clientData, { type: "webauthn.get", origins });
  await consumeChallenge(env, clientData.challenge, "authenticate");

  const authData = parseAuthData(authenticatorData);
  await assertRpIdHash(authData.rpIdHash, rpId);
  if (!authData.userVerified) throw new Error("User verification required.");

  const clientHash = await sha256(clientDataJSON);
  const signed = concatBytes(authenticatorData, clientHash);
  const key = await importSpkiVerifyKey(stored.public_key_spki);
  let sig = signatureDer;
  // WebAuthn uses DER; try DER→P1363, fall back to raw if already P1363.
  try {
    sig = derEcdsaToP1363(signatureDer, 32);
  } catch {
    sig = signatureDer;
  }
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    sig,
    signed,
  );
  if (!ok) throw new Error("Passkey signature invalid.");

  const previous = Number(stored.sign_count) || 0;
  if (authData.signCount > 0 && authData.signCount <= previous) {
    throw new Error("Passkey sign count did not increase.");
  }

  return {
    credentialId: stored.credential_id,
    newSignCount: authData.signCount,
  };
}

export { CHALLENGE_TTL_MS };

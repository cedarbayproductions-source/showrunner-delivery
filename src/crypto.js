/**
 * Password hashing (PBKDF2-SHA256) + short-lived HMAC download tokens.
 * Workers crypto.subtle only — no Node builtins.
 */

// Cloudflare Workers Web Crypto caps PBKDF2 iterations at 100_000.
const PBKDF2_ITERS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const TOKEN_TTL_MS = 15 * 60 * 1000;

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const clean = String(hex || "");
  if (clean.length % 2) throw new Error("Invalid hex.");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64urlBytes(bytes) {
  let binary = "";
  const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64urlDecode(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function timingSafeEqualBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  if (typeof crypto.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  // Node local demo fallback
  let out = 0;
  for (let i = 0; i < a.byteLength; i++) out |= a[i] ^ b[i];
  return out === 0;
}

function timingSafeEqualHex(a, b) {
  const aa = String(a || "");
  const bb = String(b || "");
  if (aa.length !== bb.length) return false;
  return timingSafeEqualBytes(new TextEncoder().encode(aa), new TextEncoder().encode(bb));
}

export const OWNER_PASSWORD_MIN_LEN = 8;

export function cleanPassword(value) {
  if (typeof value !== "string") return "";
  // Allow spaces inside; trim ends. Cap length for DoS.
  return value.trim().slice(0, 200);
}

/** Human owner Password rules: min length only (no composition rules). */
export function validateOwnerPassword(password) {
  const pwd = cleanPassword(password);
  if (!pwd) return { ok: false, error: "Enter a Password." };
  if (pwd.length < OWNER_PASSWORD_MIN_LEN) {
    return { ok: false, error: `Password must be at least ${OWNER_PASSWORD_MIN_LEN} characters.` };
  }
  return { ok: true, password: pwd };
}

export async function sha256Hex(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

export function randomTokenHex(byteLength = 32) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function hashPassword(password) {
  const pwd = cleanPassword(password);
  if (!pwd) return null;
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pwd),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERS, hash: "SHA-256" },
    keyMaterial,
    HASH_BITS,
  );
  return {
    hash: bytesToHex(new Uint8Array(bits)),
    salt: bytesToHex(salt),
    iters: PBKDF2_ITERS,
  };
}

export async function verifyPassword(password, stored) {
  if (!stored?.hash || !stored?.salt) return false;
  const pwd = cleanPassword(password);
  if (!pwd) return false;
  const iters = Number(stored.iters) > 0 ? Number(stored.iters) : PBKDF2_ITERS;
  let salt;
  try {
    salt = hexToBytes(stored.salt);
  } catch {
    return false;
  }
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pwd),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" },
    keyMaterial,
    HASH_BITS,
  );
  return timingSafeEqualHex(bytesToHex(new Uint8Array(bits)), stored.hash);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret || "showrunner-delivery-dev")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Mint a short-lived download token after password unlock.
 * Payload: deliveryId.fileId.expMs
 */
export async function mintDownloadToken(env, { deliveryId, fileId, ttlMs = TOKEN_TTL_MS }) {
  const exp = Date.now() + Math.max(60_000, Number(ttlMs) || TOKEN_TTL_MS);
  const payload = `${deliveryId}.${fileId}.${exp}`;
  const key = await hmacKey(tokenSecret(env));
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${base64urlBytes(new TextEncoder().encode(payload))}.${base64urlBytes(new Uint8Array(sig))}`;
}

export async function verifyDownloadToken(env, token, { deliveryId, fileId }) {
  if (typeof token !== "string" || !token.includes(".")) return false;
  const [payloadB64, sigB64] = token.split(".");
  if (!payloadB64 || !sigB64) return false;
  let payload;
  try {
    payload = new TextDecoder().decode(base64urlDecode(payloadB64));
  } catch {
    return false;
  }
  const [dId, fId, expStr] = payload.split(".");
  if (dId !== deliveryId || fId !== fileId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const key = await hmacKey(tokenSecret(env));
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    base64urlDecode(sigB64),
    new TextEncoder().encode(payload),
  );
  return ok;
}

function tokenSecret(env) {
  return env.DOWNLOAD_TOKEN_SECRET
    || env.OWNER_API_TOKEN
    || env.UPLOAD_SECRET
    || "showrunner-delivery-dev";
}

/** Constant-time Bearer compare for owner/machine tokens. */
export function bearerMatches(header, secret) {
  if (!secret) return false;
  const expected = `Bearer ${secret}`;
  const got = String(header || "");
  const a = new TextEncoder().encode(got);
  const b = new TextEncoder().encode(expected);
  return timingSafeEqualBytes(a, b);
}

const OWNER_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const OWNER_COOKIE = "sr_owner";

/** Mint an HttpOnly owner session after Password verify or passkey sign-in. */
export async function mintOwnerSession(env, { ttlMs = OWNER_SESSION_TTL_MS } = {}) {
  const exp = Date.now() + Math.max(60_000, Number(ttlMs) || OWNER_SESSION_TTL_MS);
  const payload = `owner.${exp}`;
  const key = await hmacKey(tokenSecret(env));
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${base64urlBytes(new TextEncoder().encode(payload))}.${base64urlBytes(new Uint8Array(sig))}`;
}

export async function verifyOwnerSessionToken(env, token) {
  if (typeof token !== "string" || !token.includes(".")) return false;
  const [payloadB64, sigB64] = token.split(".");
  if (!payloadB64 || !sigB64) return false;
  let payload;
  try {
    payload = new TextDecoder().decode(base64urlDecode(payloadB64));
  } catch {
    return false;
  }
  const [kind, expStr] = payload.split(".");
  if (kind !== "owner") return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const key = await hmacKey(tokenSecret(env));
  return crypto.subtle.verify(
    "HMAC",
    key,
    base64urlDecode(sigB64),
    new TextEncoder().encode(payload),
  );
}

export function readOwnerSessionCookie(request) {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/(?:^|;\s*)sr_owner=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export function ownerSessionSetCookieHeader(token, { secure = true } = {}) {
  const maxAge = Math.floor(OWNER_SESSION_TTL_MS / 1000);
  const parts = [
    `${OWNER_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.splice(3, 0, "Secure");
  return parts.join("; ");
}

export function ownerSessionClearCookieHeader({ secure = true } = {}) {
  const parts = [
    `${OWNER_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.splice(3, 0, "Secure");
  return parts.join("; ");
}

export function cookieSecureForRequest(request) {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export { TOKEN_TTL_MS, PBKDF2_ITERS, OWNER_SESSION_TTL_MS, OWNER_COOKIE };

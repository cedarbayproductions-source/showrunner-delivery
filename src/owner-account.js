/**
 * Human-chosen owner Password (PBKDF2 in D1) + one-time setup tokens.
 * Machine OWNER_API_TOKEN remains separate (Bearer for /api/v1 and fallback).
 */
import {
  hashPassword,
  verifyPassword,
  validateOwnerPassword,
  sha256Hex,
  randomTokenHex,
  cleanPassword,
} from "./crypto.js";
import { newId } from "./ids.js";

const OWNER_ROW_ID = "owner";
const SETUP_TTL_MS = 15 * 60 * 1000;
const SIGNIN_WINDOW_MS = 15 * 60 * 1000;
const SIGNIN_MAX_ATTEMPTS = 8;

export async function getOwnerAccount(env) {
  try {
    return await env.DB.prepare("SELECT * FROM owner_account WHERE id = ?")
      .bind(OWNER_ROW_ID)
      .first();
  } catch {
    return null;
  }
}

export async function ownerPasswordConfigured(env) {
  const row = await getOwnerAccount(env);
  return Boolean(row?.password_hash && row?.password_salt);
}

export async function ownerGateRequired(env) {
  if (await ownerPasswordConfigured(env)) return true;
  return Boolean(env.OWNER_API_TOKEN || env.UPLOAD_SECRET);
}

export async function verifyHumanOwnerPassword(env, password) {
  const row = await getOwnerAccount(env);
  if (!row?.password_hash) return false;
  return verifyPassword(password, {
    hash: row.password_hash,
    salt: row.password_salt,
    iters: row.password_iters,
  });
}

/** Accept human D1 password, or legacy machine token typed into the form (fallback). */
export async function verifyOwnerSignInPassword(env, password) {
  const pwd = cleanPassword(password);
  if (!pwd) return { ok: false, via: null };
  if (await verifyHumanOwnerPassword(env, pwd)) return { ok: true, via: "password" };
  const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
  if (secret && pwd === secret) return { ok: true, via: "machine-fallback" };
  return { ok: false, via: null };
}

export async function setOwnerPassword(env, password) {
  const check = validateOwnerPassword(password);
  if (!check.ok) throw new Error(check.error);
  const hashed = await hashPassword(check.password);
  if (!hashed) throw new Error("Could not hash Password.");
  const now = new Date().toISOString();
  const existing = await getOwnerAccount(env);
  if (existing) {
    await env.DB.prepare(
      `UPDATE owner_account
       SET password_hash = ?, password_salt = ?, password_iters = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(hashed.hash, hashed.salt, hashed.iters, now, OWNER_ROW_ID).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO owner_account
        (id, password_hash, password_salt, password_iters, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(OWNER_ROW_ID, hashed.hash, hashed.salt, hashed.iters, now, now).run();
  }
  return true;
}

export async function mintOwnerSetupToken(env) {
  const raw = randomTokenHex(32);
  const tokenHash = await sha256Hex(raw);
  const id = newId();
  const now = new Date();
  const expires = new Date(now.getTime() + SETUP_TTL_MS);
  // Invalidate unused prior tokens so only the latest link works.
  await env.DB.prepare(
    "DELETE FROM owner_setup_tokens WHERE used_at IS NULL",
  ).run();
  await env.DB.prepare(
    `INSERT INTO owner_setup_tokens (id, token_hash, expires_at, used_at, created_at)
     VALUES (?, ?, ?, NULL, ?)`,
  ).bind(id, tokenHash, expires.toISOString(), now.toISOString()).run();
  return {
    token: raw,
    expiresAt: expires.toISOString(),
    expiresInSeconds: Math.floor(SETUP_TTL_MS / 1000),
  };
}

export async function consumeOwnerSetupToken(env, rawToken) {
  const token = String(rawToken || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, error: "Invalid setup link." };
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT * FROM owner_setup_tokens WHERE token_hash = ?",
  ).bind(tokenHash).first();
  if (!row) return { ok: false, error: "Setup link not found or already used." };
  if (row.used_at) return { ok: false, error: "Setup link already used." };
  if (Date.parse(row.expires_at) < Date.now()) {
    return { ok: false, error: "Setup link expired. Ask for a new one." };
  }
  await env.DB.prepare(
    "UPDATE owner_setup_tokens SET used_at = ? WHERE id = ?",
  ).bind(new Date().toISOString(), row.id).run();
  return { ok: true, id: row.id };
}

export async function peekOwnerSetupToken(env, rawToken) {
  const token = String(rawToken || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, error: "Invalid setup link." };
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT * FROM owner_setup_tokens WHERE token_hash = ?",
  ).bind(tokenHash).first();
  if (!row) return { ok: false, error: "Setup link not found or already used." };
  if (row.used_at) return { ok: false, error: "Setup link already used." };
  if (Date.parse(row.expires_at) < Date.now()) {
    return { ok: false, error: "Setup link expired. Ask for a new one." };
  }
  return { ok: true, expiresAt: row.expires_at };
}

function signInKey(request) {
  const ip = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "local";
  return `owner-signin:${ip}`;
}

export async function ownerSignInRateLimited(env, request) {
  const key = signInKey(request);
  const row = await env.DB.prepare(
    "SELECT count, window_start FROM unlock_attempts WHERE key = ?",
  ).bind(key).first();
  if (!row) return false;
  const start = Date.parse(row.window_start);
  if (!Number.isFinite(start) || Date.now() - start > SIGNIN_WINDOW_MS) return false;
  return Number(row.count) >= SIGNIN_MAX_ATTEMPTS;
}

export async function recordOwnerSignInFailure(env, request) {
  const key = signInKey(request);
  const row = await env.DB.prepare(
    "SELECT count, window_start FROM unlock_attempts WHERE key = ?",
  ).bind(key).first();
  const now = new Date().toISOString();
  if (!row || Date.now() - Date.parse(row.window_start) > SIGNIN_WINDOW_MS) {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO unlock_attempts (key, count, window_start) VALUES (?, 1, ?)",
    ).bind(key, now).run();
    return;
  }
  await env.DB.prepare(
    "UPDATE unlock_attempts SET count = count + 1 WHERE key = ?",
  ).bind(key).run();
}

export async function clearOwnerSignInFailures(env, request) {
  const key = signInKey(request);
  await env.DB.prepare("DELETE FROM unlock_attempts WHERE key = ?").bind(key).run();
}

export { OWNER_ROW_ID, SETUP_TTL_MS, SIGNIN_MAX_ATTEMPTS, SIGNIN_WINDOW_MS };

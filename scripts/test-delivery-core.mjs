#!/usr/bin/env node
/**
 * Unit-ish tests: password hashing, download tokens, helpers.
 */
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

globalThis.crypto ??= webcrypto;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { hashPassword, verifyPassword, mintDownloadToken, verifyDownloadToken } = await import(
  pathToFileURL(path.join(root, "src/crypto.js")).href
);
const { cleanTitle, cleanExpiresAt, formatBytes, newId, ID_PATTERN } = await import(
  pathToFileURL(path.join(root, "src/ids.js")).href
);

assert.match(newId(), ID_PATTERN);
assert.equal(cleanTitle("  Hello  "), "Hello");
assert.equal(cleanExpiresAt("2026-12-31")?.startsWith("2026-12-31"), true);
assert.equal(formatBytes(1536), "1.50 KB");

const hashed = await hashPassword("studio-secret");
assert.ok(hashed.hash && hashed.salt && hashed.iters);
assert.equal(await verifyPassword("studio-secret", hashed), true);
assert.equal(await verifyPassword("wrong", hashed), false);

const env = { DOWNLOAD_TOKEN_SECRET: "test-secret" };
const token = await mintDownloadToken(env, { deliveryId: "a".repeat(32), fileId: "b".repeat(32) });
assert.equal(
  await verifyDownloadToken(env, token, { deliveryId: "a".repeat(32), fileId: "b".repeat(32) }),
  true,
);
assert.equal(
  await verifyDownloadToken(env, token, { deliveryId: "a".repeat(32), fileId: "c".repeat(32) }),
  false,
);

console.log("test-delivery-core: ok");

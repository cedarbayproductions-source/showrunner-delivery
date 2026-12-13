#!/usr/bin/env node
/**
 * Mint a one-time owner Password setup link (15 min, single use).
 *
 * Usage:
 *   OWNER_API_TOKEN=… DELIVERY_BASE_URL=https://….workers.dev node scripts/mint-owner-setup-link.mjs
 *
 * Or:
 *   node scripts/mint-owner-setup-link.mjs --base https://….workers.dev --token "$OWNER_API_TOKEN"
 */
const args = process.argv.slice(2);
function arg(name, envName) {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return process.env[envName] || "";
}

const base = String(arg("base", "DELIVERY_BASE_URL") || "").replace(/\/$/, "");
const token = arg("token", "OWNER_API_TOKEN") || process.env.UPLOAD_SECRET || "";

if (!base) {
  console.error("Set DELIVERY_BASE_URL or --base to the Worker origin.");
  process.exit(1);
}
if (!token) {
  console.error("Set OWNER_API_TOKEN or --token (machine Bearer).");
  process.exit(1);
}

const res = await fetch(`${base}/api/v1/owner/setup-link`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}` },
});
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(body.error || `HTTP ${res.status}`);
  process.exit(1);
}

console.log(body.setupUrl);
console.error(`Expires ${body.expiresAt} (${body.expiresInSeconds}s). Single use.`);
if (body.passwordConfigured) {
  console.error("Note: an owner Password already exists — this link can replace it.");
}

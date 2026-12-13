import { iconResponse } from "./brand-icons.js";
import {
  ownerHomePage,
  ownerDeliveryPage,
  recipientPage,
  recipientGatePage,
  notFoundPage,
  expiredPage,
  ownerSetupPage,
} from "./pages.js";
import {
  ID_PATTERN,
  newId,
  cleanTitle,
  cleanNote,
  cleanFilename,
  cleanContentType,
  cleanBytes,
  cleanExpiresAt,
  formatBytes,
  fileObjectKey,
  json,
  html,
} from "./ids.js";
import {
  hashPassword,
  verifyPassword,
  cleanPassword,
  mintDownloadToken,
  verifyDownloadToken,
  bearerMatches,
  mintOwnerSession,
  verifyOwnerSessionToken,
  readOwnerSessionCookie,
  ownerSessionSetCookieHeader,
  ownerSessionClearCookieHeader,
  cookieSecureForRequest,
  validateOwnerPassword,
  OWNER_PASSWORD_MIN_LEN,
} from "./crypto.js";
import {
  buildRegistrationOptions,
  buildAuthenticationOptions,
  verifyRegistration,
  verifyAuthentication,
} from "./webauthn.js";
import {
  ownerPasswordConfigured,
  ownerGateRequired,
  verifyOwnerSignInPassword,
  setOwnerPassword,
  mintOwnerSetupToken,
  consumeOwnerSetupToken,
  peekOwnerSetupToken,
  ownerSignInRateLimited,
  recordOwnerSignInFailure,
  clearOwnerSignInFailures,
  verifyHumanOwnerPassword,
} from "./owner-account.js";

const UNLOCK_WINDOW_MS = 15 * 60 * 1000;
const UNLOCK_MAX_ATTEMPTS = 8;

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Delivery failed.";
      return json({ error: message }, 500);
    }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  const icon = path.match(/^\/(favicon\.svg|favicon-32\.png|apple-touch-icon\.png|icon-192\.png|icon-512\.png)$/);
  if (request.method === "GET" && icon) {
    const res = iconResponse(icon[1]);
    if (res) return res;
  }

  await ensureDb(env);

  // —— Machine API (OWNER_API_TOKEN) ——
  if (path.startsWith("/api/v1/")) {
    return machineApi(request, env, url);
  }

  // —— Owner passkeys / session (WebAuthn) ——
  const passkeyRoute = await handleOwnerPasskeyRoutes(request, env, url);
  if (passkeyRoute) return passkeyRoute;

  // —— Browser / owner APIs ——
  if (path === "/api/deliveries" && request.method === "GET") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    return json({ deliveries: await listDeliveries(env) });
  }

  if (path === "/api/deliveries" && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    return createDelivery(request, env);
  }

  const createFile = path.match(/^\/api\/deliveries\/([0-9a-f]{32})\/files$/i);
  if (createFile && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    return startFileUpload(request, env, createFile[1].toLowerCase());
  }

  const fileUpload = path.match(/^\/api\/files\/([0-9a-f]{32})\/upload$/i);
  if (fileUpload) {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    return handleMultipart(request, env, fileUpload[1].toLowerCase(), url);
  }

  const unlock = path.match(/^\/d\/([0-9a-f]{32})\/unlock$/i);
  if (unlock && request.method === "POST") {
    return unlockDelivery(request, env, unlock[1].toLowerCase());
  }

  const download = path.match(/^\/d\/([0-9a-f]{32})\/files\/([0-9a-f]{32})\/download$/i);
  if (download && (request.method === "GET" || request.method === "HEAD")) {
    return downloadFile(request, env, download[1].toLowerCase(), download[2].toLowerCase(), url);
  }

  const ownerDelete = path.match(/^\/o\/([0-9a-f]{32})\/delete$/i);
  if (ownerDelete && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    return deleteDelivery(request, env, ownerDelete[1].toLowerCase());
  }

  const ownerState = path.match(/^\/o\/([0-9a-f]{32})\/state$/i);
  if (ownerState && request.method === "GET") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    const delivery = await getDelivery(env, ownerState[1].toLowerCase());
    if (!delivery) return json({ error: "Not found" }, 404);
    const files = await listFiles(env, delivery.id);
    return json({ delivery: publicDelivery(delivery, request, true), files: files.map(publicFile) });
  }

  const setupPage = path.match(/^\/setup\/([0-9a-f]{64})$/i);
  if (setupPage && request.method === "GET") {
    const peek = await peekOwnerSetupToken(env, setupPage[1]);
    return html(ownerSetupPage({
      token: setupPage[1].toLowerCase(),
      valid: peek.ok,
      error: peek.ok ? "" : peek.error,
      minLength: OWNER_PASSWORD_MIN_LEN,
      passwordConfigured: await ownerPasswordConfigured(env),
    }));
  }

  if (path === "/" && request.method === "GET") {
    const deliveries = await listDeliveries(env);
    const passkeyCount = await countOwnerPasskeys(env);
    const passwordConfigured = await ownerPasswordConfigured(env);
    const gated = await ownerGateRequired(env);
    return html(ownerHomePage({
      deliveries,
      ownerSecretRequired: gated,
      passwordConfigured,
      passkeysEnabled: gated,
      passkeyCount,
      minPasswordLength: OWNER_PASSWORD_MIN_LEN,
    }));
  }

  const ownerPage = path.match(/^\/o\/([0-9a-f]{32})$/i);
  if (ownerPage && request.method === "GET") {
    const delivery = await getDelivery(env, ownerPage[1].toLowerCase());
    if (!delivery) return html(notFoundPage(), 404);
    const files = await listFiles(env, delivery.id);
    const passkeyCount = await countOwnerPasskeys(env);
    const passwordConfigured = await ownerPasswordConfigured(env);
    const gated = await ownerGateRequired(env);
    return html(ownerDeliveryPage({
      delivery: publicDelivery(delivery, request, true),
      files: files.map(publicFile),
      ownerSecretRequired: gated,
      passwordConfigured,
      passkeysEnabled: gated,
      passkeyCount,
      minPasswordLength: OWNER_PASSWORD_MIN_LEN,
    }));
  }

  const recipient = path.match(/^\/d\/([0-9a-f]{32})$/i);
  if (recipient && request.method === "GET") {
    return renderRecipient(request, env, recipient[1].toLowerCase());
  }

  return html(notFoundPage(), 404);
}

/* ───────────────────── Machine API ───────────────────── */

async function machineApi(request, env, url) {
  if (!(await machineAuthorized(request, env))) return unauthorized();

  // POST /api/v1/deliveries
  if (url.pathname === "/api/v1/deliveries" && request.method === "POST") {
    return createDelivery(request, env, { machine: true });
  }

  // PATCH /api/v1/deliveries/:id — title / note / password / expiry
  const patch = url.pathname.match(/^\/api\/v1\/deliveries\/([0-9a-f]{32})$/i);
  if (patch && request.method === "PATCH") {
    return patchDelivery(request, env, patch[1].toLowerCase());
  }

  // POST /api/v1/deliveries/:id/files — init file + multipart
  const initFile = url.pathname.match(/^\/api\/v1\/deliveries\/([0-9a-f]{32})\/files$/i);
  if (initFile && request.method === "POST") {
    return startFileUpload(request, env, initFile[1].toLowerCase(), { machine: true });
  }

  // Multipart on /api/v1/files/:fileId/upload
  const mpu = url.pathname.match(/^\/api\/v1\/files\/([0-9a-f]{32})\/upload$/i);
  if (mpu) {
    return handleMultipart(request, env, mpu[1].toLowerCase(), url);
  }

  // GET /api/v1/deliveries/:id
  if (patch && request.method === "GET") {
    const delivery = await getDelivery(env, patch[1].toLowerCase());
    if (!delivery) return json({ error: "Not found" }, 404);
    const files = await listFiles(env, delivery.id);
    return json({
      delivery: publicDelivery(delivery, request, true),
      files: files.map(publicFile),
    });
  }

  // DELETE /api/v1/deliveries/:id
  if (patch && request.method === "DELETE") {
    return deleteDelivery(request, env, patch[1].toLowerCase(), { machine: true });
  }

  // POST /api/v1/owner/setup-link — mint one-time Password setup URL (15 min, single use)
  if (url.pathname === "/api/v1/owner/setup-link" && request.method === "POST") {
    const minted = await mintOwnerSetupToken(env);
    const setupUrl = new URL(`/setup/${minted.token}`, request.url).toString();
    return json({
      setupUrl,
      expiresAt: minted.expiresAt,
      expiresInSeconds: minted.expiresInSeconds,
      passwordConfigured: await ownerPasswordConfigured(env),
    });
  }

  return json({ error: "Unknown machine API route." }, 404);
}

/* ───────────────────── Auth ───────────────────── */

async function ownerAuthorized(request, env) {
  const gated = await ownerGateRequired(env);
  if (!gated) return true; // open owner surface in local/mock when unset
  // Machine Bearer (OWNER_API_TOKEN) — Cut Review / helper / deploy fallback.
  const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
  if (secret && bearerMatches(request.headers.get("Authorization"), secret)) return true;
  // Human Password or passkey session cookie.
  const session = readOwnerSessionCookie(request);
  if (session && (await verifyOwnerSessionToken(env, session))) return true;
  return false;
}

async function machineAuthorized(request, env) {
  const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
  if (!secret) {
    // Local demo: allow when MOCK_MODE and no secret configured.
    return mockEnabled(env);
  }
  return bearerMatches(request.headers.get("Authorization"), secret);
}

function unauthorized() {
  return json({ error: "Unauthorized" }, 401);
}

function mockEnabled(env) {
  return env.MOCK_MODE === "1" || env.MOCK_MODE === "true";
}

/* ───────────────────── Deliveries ───────────────────── */

async function createDelivery(request, env, opts = {}) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected a JSON body." }, 400);
  }

  const title = cleanTitle(body?.title) || "Delivery";
  const note = cleanNote(body?.note);
  const expiresAt = cleanExpiresAt(body?.expiresAt ?? body?.expires_at);
  const password = cleanPassword(body?.password);
  const id = newId();
  const created = new Date().toISOString();

  let passwordHash = null;
  let passwordSalt = null;
  let passwordIters = null;
  if (password) {
    const hashed = await hashPassword(password);
    passwordHash = hashed.hash;
    passwordSalt = hashed.salt;
    passwordIters = hashed.iters;
  }

  await env.DB.prepare(
    `INSERT INTO deliveries
      (id, title, note, expires_at, created_at, open_count, password_hash, password_salt, password_iters)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).bind(
    id,
    title,
    note || null,
    expiresAt,
    created,
    passwordHash,
    passwordSalt,
    passwordIters,
  ).run();

  const delivery = await getDelivery(env, id);
  const shareUrl = new URL(`/d/${id}`, request.url).toString();
  const linkPreviewTitle = `${title} · ShowRunner Delivery`;
  const payload = {
    id,
    title,
    note: note || "",
    expiresAt,
    passwordProtected: Boolean(passwordHash),
    createdAt: created,
    shareUrl,
    ownerUrl: new URL(`/o/${id}`, request.url).toString(),
    linkPreviewTitle,
    // Paste into Messages / Slack — preview title comes from the /d/{id} page og:title.
    shareText: `${linkPreviewTitle}\n${shareUrl}`,
    delivery: publicDelivery(delivery, request, true),
  };
  return json(payload, 201);
}

async function patchDelivery(request, env, id) {
  if (!ID_PATTERN.test(id)) return json({ error: "Not found" }, 404);
  const existing = await getDelivery(env, id);
  if (!existing) return json({ error: "Not found" }, 404);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected a JSON body." }, 400);
  }

  let title = existing.title;
  let note = existing.note;
  let expiresAt = existing.expires_at;
  let passwordHash = existing.password_hash;
  let passwordSalt = existing.password_salt;
  let passwordIters = existing.password_iters;

  if (body.title != null) title = cleanTitle(body.title) || title;
  if (body.note != null) note = cleanNote(body.note) || null;
  if (body.expiresAt != null || body.expires_at != null) {
    expiresAt = cleanExpiresAt(body.expiresAt ?? body.expires_at);
  }
  if (Object.prototype.hasOwnProperty.call(body, "password")) {
    const password = cleanPassword(body.password);
    if (!password) {
      passwordHash = null;
      passwordSalt = null;
      passwordIters = null;
    } else {
      const hashed = await hashPassword(password);
      passwordHash = hashed.hash;
      passwordSalt = hashed.salt;
      passwordIters = hashed.iters;
    }
  }

  await env.DB.prepare(
    `UPDATE deliveries
     SET title = ?, note = ?, expires_at = ?, password_hash = ?, password_salt = ?, password_iters = ?
     WHERE id = ?`,
  ).bind(title, note, expiresAt, passwordHash, passwordSalt, passwordIters, id).run();

  const delivery = await getDelivery(env, id);
  return json({ delivery: publicDelivery(delivery, request, true) });
}

async function deleteDelivery(request, env, id, opts = {}) {
  if (!ID_PATTERN.test(id)) return json({ error: "Not found" }, 404);
  if (!opts.machine) {
    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    if (String(body.confirmId || "").toLowerCase() !== id) {
      return json({ error: "confirmId must match the delivery id." }, 400);
    }
  }

  const files = await listFiles(env, id);
  if (env.MEDIA) {
    for (const file of files) {
      try {
        await env.MEDIA.delete(file.r2_key || fileObjectKey(id, file.id));
      } catch {
        /* continue */
      }
    }
  } else if (env.__memoryMedia) {
    for (const file of files) {
      env.__memoryMedia.delete(file.r2_key || fileObjectKey(id, file.id));
    }
  }

  await env.DB.prepare("DELETE FROM files WHERE delivery_id = ?").bind(id).run();
  await env.DB.prepare("DELETE FROM deliveries WHERE id = ?").bind(id).run();
  return json({ ok: true, id });
}

/* ───────────────────── Files / multipart ───────────────────── */

async function startFileUpload(request, env, deliveryId, opts = {}) {
  if (!ID_PATTERN.test(deliveryId)) return json({ error: "Not found" }, 404);
  const delivery = await getDelivery(env, deliveryId);
  if (!delivery) return json({ error: "Not found" }, 404);
  if (isExpired(delivery)) return json({ error: "Delivery expired." }, 410);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected a JSON body." }, 400);
  }

  const filename = cleanFilename(body?.filename);
  if (!filename) return json({ error: "Add a filename." }, 400);
  const fileBytes = cleanBytes(body?.fileBytes ?? body?.size);
  const contentType = cleanContentType(body?.contentType);
  const fileId = newId();
  const r2Key = fileObjectKey(deliveryId, fileId);
  const created = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO files
      (id, delivery_id, filename, content_type, size_bytes, r2_key, ready, download_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
  ).bind(fileId, deliveryId, filename, contentType, fileBytes, r2Key, created).run();

  const uploadPath = opts.machine
    ? `/api/v1/files/${fileId}/upload`
    : `/api/files/${fileId}/upload`;

  return json({
    fileId,
    deliveryId,
    filename,
    contentType,
    sizeBytes: fileBytes,
    uploadURL: new URL(uploadPath, request.url).toString(),
    multipart: true,
    shareUrl: new URL(`/d/${deliveryId}`, request.url).toString(),
  }, 201);
}

async function handleMultipart(request, env, fileId, url) {
  if (!ID_PATTERN.test(fileId)) return json({ error: "Not found" }, 404);
  const file = await getFile(env, fileId);
  if (!file) return json({ error: "Not found" }, 404);

  const action = url.searchParams.get("action") || "";
  const key = file.r2_key || fileObjectKey(file.delivery_id, file.id);

  if (action === "mpu-create" && request.method === "POST") {
    const contentType = cleanContentType(
      url.searchParams.get("contentType") || request.headers.get("x-file-content-type") || file.content_type,
    );
    if (env.MEDIA && typeof env.MEDIA.createMultipartUpload === "function") {
      const multipartUpload = await env.MEDIA.createMultipartUpload(key, {
        httpMetadata: { contentType },
        customMetadata: { filename: file.filename || "file" },
      });
      return json({
        key: multipartUpload.key,
        uploadId: multipartUpload.uploadId,
      });
    }
    // Memory / local demo: synthetic upload id; parts stored until complete.
    const uploadId = newId();
    env.__mpu ??= new Map();
    env.__mpu.set(uploadId, {
      key,
      contentType,
      parts: new Map(),
      fileId,
    });
    return json({ key, uploadId });
  }

  const uploadId = url.searchParams.get("uploadId");
  if (!uploadId) return json({ error: "Missing uploadId." }, 400);

  if (action === "mpu-uploadpart" && request.method === "PUT") {
    const partNumber = Number(url.searchParams.get("partNumber"));
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      return json({ error: "Invalid partNumber." }, 400);
    }
    if (!request.body) return json({ error: "Empty part." }, 400);

    if (env.MEDIA && typeof env.MEDIA.resumeMultipartUpload === "function") {
      const multipartUpload = env.MEDIA.resumeMultipartUpload(key, uploadId);
      try {
        const uploaded = await multipartUpload.uploadPart(partNumber, request.body);
        return json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Part upload failed.";
        const transient = /timeout|temporar|network|503|429|ECONNRESET/i.test(message);
        return json({ error: message }, transient ? 503 : 400);
      }
    }

    env.__mpu ??= new Map();
    const session = env.__mpu.get(uploadId);
    if (!session) return json({ error: "Unknown uploadId." }, 404);
    const bytes = new Uint8Array(await new Response(request.body).arrayBuffer());
    if (!bytes.byteLength) return json({ error: "Empty part." }, 400);
    const etag = `"${partNumber}-${bytes.byteLength}-${newId().slice(0, 8)}"`;
    session.parts.set(partNumber, { bytes, etag });
    return json({ partNumber, etag });
  }

  if (action === "mpu-complete" && request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected JSON body with parts." }, 400);
    }
    const parts = Array.isArray(body?.parts) ? body.parts : null;
    if (!parts || !parts.length) return json({ error: "Missing parts." }, 400);

    if (env.MEDIA && typeof env.MEDIA.resumeMultipartUpload === "function") {
      const multipartUpload = env.MEDIA.resumeMultipartUpload(key, uploadId);
      try {
        await multipartUpload.complete(parts);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Complete failed.";
        return json({ error: message }, 400);
      }
    } else {
      env.__mpu ??= new Map();
      const session = env.__mpu.get(uploadId);
      if (!session) return json({ error: "Unknown uploadId." }, 404);
      const chunks = [];
      let total = 0;
      const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      for (const p of sorted) {
        const stored = session.parts.get(p.partNumber);
        if (!stored) return json({ error: `Missing part ${p.partNumber}.` }, 400);
        chunks.push(stored.bytes);
        total += stored.bytes.byteLength;
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      env.__memoryMedia ??= new Map();
      env.__memoryMedia.set(key, {
        bytes: merged,
        contentType: session.contentType || file.content_type || "application/octet-stream",
      });
      env.__mpu.delete(uploadId);
      await env.DB.prepare(
        "UPDATE files SET ready = 1, size_bytes = ? WHERE id = ?",
      ).bind(total, fileId).run();
      return json({
        ok: true,
        fileId,
        deliveryId: file.delivery_id,
        sizeBytes: total,
        shareUrl: new URL(`/d/${file.delivery_id}`, request.url).toString(),
      });
    }

    // R2 path: size from declared or head
    let sizeBytes = Number(file.size_bytes) || 0;
    try {
      const head = await env.MEDIA.head(key);
      if (head?.size) sizeBytes = Number(head.size);
    } catch {
      /* keep declared */
    }
    await env.DB.prepare(
      "UPDATE files SET ready = 1, size_bytes = ? WHERE id = ?",
    ).bind(sizeBytes, fileId).run();

    return json({
      ok: true,
      fileId,
      deliveryId: file.delivery_id,
      sizeBytes,
      shareUrl: new URL(`/d/${file.delivery_id}`, request.url).toString(),
    });
  }

  if (action === "mpu-abort" && (request.method === "DELETE" || request.method === "POST")) {
    if (env.MEDIA && typeof env.MEDIA.resumeMultipartUpload === "function") {
      try {
        await env.MEDIA.resumeMultipartUpload(key, uploadId).abort();
      } catch {
        /* ignore */
      }
    } else if (env.__mpu) {
      env.__mpu.delete(uploadId);
    }
    return new Response(null, { status: 204 });
  }

  return json({ error: `Unknown multipart action ${action}.` }, 400);
}

/* ───────────────────── Recipient ───────────────────── */

async function renderRecipient(request, env, id) {
  const delivery = await getDelivery(env, id);
  if (!delivery) return html(notFoundPage(), 404);
  if (isExpired(delivery)) {
    return html(expiredPage({ title: delivery.title }), 410);
  }

  const protected_ = Boolean(delivery.password_hash);
  if (protected_) {
    const unlocked = await hasUnlockCookie(request, env, id);
    if (!unlocked) {
      return html(recipientGatePage({
        delivery: publicDelivery(delivery, request, false),
      }));
    }
  }

  await bumpOpen(env, id);
  const files = await listFiles(env, id);
  const pub = publicDelivery(delivery, request, false);
  // Mint per-file download tokens when password-protected
  const mapped = [];
  for (const f of files) {
    const pf = publicFile(f);
    if (protected_ && f.ready) {
      pf.downloadToken = await mintDownloadToken(env, {
        deliveryId: id,
        fileId: f.id,
      });
    }
    mapped.push(pf);
  }
  return html(recipientPage({
    delivery: pub,
    files: mapped,
    passwordProtected: protected_,
  }));
}

async function unlockDelivery(request, env, id) {
  const delivery = await getDelivery(env, id);
  if (!delivery) return json({ error: "Not found" }, 404);
  if (isExpired(delivery)) return json({ error: "Delivery expired." }, 410);
  if (!delivery.password_hash) {
    return json({ ok: true, unlocked: true });
  }

  const rate = await checkUnlockRate(env, request, id);
  if (!rate.ok) {
    return json({
      error: "Too many password attempts. Try again later.",
      retryAfterSeconds: rate.retryAfterSeconds,
    }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected JSON with password." }, 400);
  }

  const ok = await verifyPassword(body?.password, {
    hash: delivery.password_hash,
    salt: delivery.password_salt,
    iters: delivery.password_iters,
  });
  if (!ok) {
    await recordUnlockFailure(env, request, id);
    return json({ error: "Incorrect password." }, 403);
  }

  await clearUnlockFailures(env, request, id);
  const cookie = await unlockCookieValue(env, id);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "set-cookie": `sr_d_${id}=${cookie}; Path=/d/${id}; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 12}`,
  };
  // Local demo over http — drop Secure
  if (new URL(request.url).protocol === "http:") {
    headers["set-cookie"] = `sr_d_${id}=${cookie}; Path=/d/${id}; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 12}`;
  }

  const files = await listFiles(env, id);
  const tokens = {};
  for (const f of files) {
    if (!f.ready) continue;
    tokens[f.id] = await mintDownloadToken(env, { deliveryId: id, fileId: f.id });
  }

  return new Response(JSON.stringify({ ok: true, unlocked: true, downloadTokens: tokens }), {
    status: 200,
    headers,
  });
}

async function downloadFile(request, env, deliveryId, fileId, url) {
  const delivery = await getDelivery(env, deliveryId);
  if (!delivery) return json({ error: "Not found" }, 404);
  if (isExpired(delivery)) return json({ error: "Delivery expired." }, 410);

  const file = await getFile(env, fileId);
  if (!file || file.delivery_id !== deliveryId || !file.ready) {
    return json({ error: "Not found" }, 404);
  }

  if (delivery.password_hash) {
    const token = url.searchParams.get("token") || "";
    const cookieOk = await hasUnlockCookie(request, env, deliveryId);
    const tokenOk = token
      ? await verifyDownloadToken(env, token, { deliveryId, fileId })
      : false;
    if (!cookieOk && !tokenOk) {
      return json({ error: "Password required." }, 401);
    }
  }

  await bumpDownload(env, fileId);

  const key = file.r2_key || fileObjectKey(deliveryId, fileId);
  const filename = file.filename || "download";
  const disposition = `attachment; filename="${filename.replace(/"/g, "")}"`;

  if (env.MEDIA) {
    const object = await env.MEDIA.get(key);
    if (!object) return json({ error: "File missing from storage." }, 404);
    const headers = new Headers();
    object.writeHttpMetadata?.(headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", file.content_type || "application/octet-stream");
    }
    headers.set("content-disposition", disposition);
    headers.set("cache-control", "private, no-store");
    if (object.size != null) headers.set("content-length", String(object.size));
    if (request.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    return new Response(object.body, { status: 200, headers });
  }

  const mem = env.__memoryMedia?.get(key);
  if (!mem) return json({ error: "File missing from storage." }, 404);
  const headers = {
    "content-type": mem.contentType || file.content_type || "application/octet-stream",
    "content-disposition": disposition,
    "content-length": String(mem.bytes.byteLength),
    "cache-control": "private, no-store",
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(mem.bytes, { status: 200, headers });
}

/* ───────────────────── Unlock cookie / rate limit ───────────────────── */

async function unlockCookieValue(env, deliveryId) {
  const token = await mintDownloadToken(env, {
    deliveryId,
    fileId: "session",
    ttlMs: 12 * 60 * 60 * 1000,
  });
  return token;
}

async function hasUnlockCookie(request, env, deliveryId) {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)sr_d_${deliveryId}=([^;]+)`));
  if (!match) return false;
  return verifyDownloadToken(env, decodeURIComponent(match[1]), {
    deliveryId,
    fileId: "session",
  });
}

function clientKey(request, deliveryId) {
  const ip = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "local";
  return `${deliveryId}:${ip}`;
}

async function checkUnlockRate(env, request, deliveryId) {
  const key = clientKey(request, deliveryId);
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT count, window_start FROM unlock_attempts WHERE key = ?",
  ).bind(key).first();
  if (!row) return { ok: true };
  const start = Date.parse(row.window_start);
  if (!Number.isFinite(start) || now - start > UNLOCK_WINDOW_MS) {
    return { ok: true };
  }
  if (Number(row.count) >= UNLOCK_MAX_ATTEMPTS) {
    const retryAfterSeconds = Math.ceil((UNLOCK_WINDOW_MS - (now - start)) / 1000);
    return { ok: false, retryAfterSeconds };
  }
  return { ok: true };
}

async function recordUnlockFailure(env, request, deliveryId) {
  const key = clientKey(request, deliveryId);
  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    "SELECT count, window_start FROM unlock_attempts WHERE key = ?",
  ).bind(key).first();
  if (!row || Date.now() - Date.parse(row.window_start) > UNLOCK_WINDOW_MS) {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO unlock_attempts (key, count, window_start) VALUES (?, 1, ?)",
    ).bind(key, now).run();
    return;
  }
  await env.DB.prepare(
    "UPDATE unlock_attempts SET count = count + 1 WHERE key = ?",
  ).bind(key).run();
}

async function clearUnlockFailures(env, request, deliveryId) {
  const key = clientKey(request, deliveryId);
  await env.DB.prepare("DELETE FROM unlock_attempts WHERE key = ?").bind(key).run();
}

/* ───────────────────── Owner passkeys / session ───────────────────── */

async function handleOwnerPasskeyRoutes(request, env, url) {
  const path = url.pathname;

  if (path === "/api/owner/session" && request.method === "GET") {
    const gated = await ownerGateRequired(env);
    const passwordConfigured = await ownerPasswordConfigured(env);
    if (!gated) {
      return json({
        signedIn: true,
        via: "open",
        passkeysEnabled: false,
        passwordConfigured: false,
        needsSetup: false,
      });
    }
    const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
    const bearerOk = Boolean(secret && bearerMatches(request.headers.get("Authorization"), secret));
    const session = readOwnerSessionCookie(request);
    const cookieOk = Boolean(session && (await verifyOwnerSessionToken(env, session)));
    return json({
      signedIn: bearerOk || cookieOk,
      via: cookieOk ? "session" : bearerOk ? "machine" : "none",
      passkeysEnabled: true,
      passwordConfigured,
      needsSetup: !passwordConfigured,
      passkeyCount: await countOwnerPasskeys(env),
      minPasswordLength: OWNER_PASSWORD_MIN_LEN,
    });
  }

  if (path === "/api/owner/session/password" && request.method === "POST") {
    const gated = await ownerGateRequired(env);
    if (!gated) {
      return jsonWithOwnerCookie(request, env, { ok: true, via: "open" });
    }
    if (await ownerSignInRateLimited(env, request)) {
      return json({ error: "Too many failed sign-ins. Try again in a few minutes." }, 429);
    }
    let body = {};
    try {
      body = await request.json();
    } catch {
      /* ignore */
    }
    const pwd = cleanPassword(body.password || "");
    const result = await verifyOwnerSignInPassword(env, pwd);
    if (!result.ok) {
      // Also allow Authorization: Bearer <machine token> as non-UI fallback.
      const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
      if (secret && bearerMatches(request.headers.get("Authorization"), secret)) {
        await clearOwnerSignInFailures(env, request);
        return jsonWithOwnerCookie(request, env, { ok: true, via: "machine-fallback" });
      }
      await recordOwnerSignInFailure(env, request);
      if (!(await ownerPasswordConfigured(env))) {
        return json({
          error: "Owner Password is not set yet. Open your one-time setup link to choose a Password.",
        }, 401);
      }
      return json({ error: "Wrong Password." }, 401);
    }
    await clearOwnerSignInFailures(env, request);
    return jsonWithOwnerCookie(request, env, { ok: true, via: result.via });
  }

  if (path === "/api/owner/session/logout" && request.method === "POST") {
    const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
    headers.append(
      "set-cookie",
      ownerSessionClearCookieHeader({ secure: cookieSecureForRequest(request) }),
    );
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }

  if (path === "/api/owner/setup" && request.method === "POST") {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected JSON body." }, 400);
    }
    const check = validateOwnerPassword(body.password);
    if (!check.ok) return json({ error: check.error }, 400);
    const peek = await peekOwnerSetupToken(env, body.token);
    if (!peek.ok) return json({ error: peek.error }, 400);
    try {
      await setOwnerPassword(env, check.password);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not set Password.";
      return json({ error: message }, 400);
    }
    const consumed = await consumeOwnerSetupToken(env, body.token);
    if (!consumed.ok) {
      // Password was set; treat as success if token raced.
      return jsonWithOwnerCookie(request, env, {
        ok: true,
        via: "setup",
        passwordConfigured: true,
      });
    }
    await clearOwnerSignInFailures(env, request);
    return jsonWithOwnerCookie(request, env, {
      ok: true,
      via: "setup",
      passwordConfigured: true,
    });
  }

  if (path === "/api/owner/password" && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    let body = {};
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected JSON body." }, 400);
    }
    const configured = await ownerPasswordConfigured(env);
    if (configured) {
      const current = cleanPassword(body.currentPassword || body.current || "");
      if (!(await verifyHumanOwnerPassword(env, current))) {
        // Allow machine Bearer holder to change without human current password.
        const secret = env.OWNER_API_TOKEN || env.UPLOAD_SECRET || "";
        const machineOk = Boolean(
          secret && bearerMatches(request.headers.get("Authorization"), secret),
        );
        if (!machineOk) return json({ error: "Current Password is wrong." }, 401);
      }
    }
    try {
      await setOwnerPassword(env, body.password || body.newPassword);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not change Password.";
      return json({ error: message }, 400);
    }
    return jsonWithOwnerCookie(request, env, { ok: true, passwordConfigured: true });
  }

  if (path === "/api/owner/passkeys" && request.method === "GET") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    const rows = await listOwnerPasskeys(env);
    return json({
      passkeys: rows.map((r) => ({
        id: r.id,
        deviceName: r.device_name || "Passkey",
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
      })),
    });
  }

  if (path === "/api/owner/passkeys/register/options" && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    if (!(await ownerGateRequired(env))) {
      return json({ error: "Passkeys require owner auth to be enabled." }, 400);
    }
    const existing = await listOwnerPasskeys(env);
    const options = await buildRegistrationOptions(env, request, existing);
    return json({ publicKey: options });
  }

  if (path === "/api/owner/passkeys/register/verify" && request.method === "POST") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected JSON body." }, 400);
    }
    try {
      const verified = await verifyRegistration(env, request, body);
      const dup = await env.DB.prepare(
        "SELECT id FROM owner_passkeys WHERE credential_id = ?",
      ).bind(verified.credentialId).first();
      if (dup) return json({ error: "Passkey already registered." }, 409);
      const id = newId();
      const now = new Date().toISOString();
      const name = String(body.deviceName || body.device_name || guessDeviceName(request)).slice(0, 80);
      await env.DB.prepare(
        `INSERT INTO owner_passkeys
          (id, credential_id, public_key_spki, sign_count, transports, device_name, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        verified.credentialId,
        verified.publicKeySpki,
        verified.signCount,
        JSON.stringify(verified.transports || []),
        name,
        now,
        null,
      ).run();
      return jsonWithOwnerCookie(request, env, {
        ok: true,
        passkey: { id, deviceName: name, createdAt: now },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Passkey registration failed.";
      return json({ error: message }, 400);
    }
  }

  if (path === "/api/owner/passkeys/login/options" && request.method === "POST") {
    if (!(await ownerGateRequired(env))) {
      return json({ error: "Passkeys require owner auth to be enabled." }, 400);
    }
    const existing = await listOwnerPasskeys(env);
    if (!existing.length) return json({ error: "No passkeys registered yet." }, 404);
    const options = await buildAuthenticationOptions(env, request, existing);
    return json({ publicKey: options });
  }

  if (path === "/api/owner/passkeys/login/verify" && request.method === "POST") {
    if (!(await ownerGateRequired(env))) {
      return json({ error: "Passkeys require owner auth to be enabled." }, 400);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Expected JSON body." }, 400);
    }
    try {
      const credentialId = String(body.id || body.rawId || "");
      if (!credentialId) return json({ error: "Missing credential id." }, 400);
      const stored = await env.DB.prepare(
        "SELECT * FROM owner_passkeys WHERE credential_id = ?",
      ).bind(credentialId).first();
      if (!stored) return json({ error: "Unknown passkey." }, 404);
      const verified = await verifyAuthentication(env, request, body, stored);
      const now = new Date().toISOString();
      await env.DB.prepare(
        "UPDATE owner_passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?",
      ).bind(verified.newSignCount, now, stored.id).run();
      return jsonWithOwnerCookie(request, env, {
        ok: true,
        via: "passkey",
        passkeyId: stored.id,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Passkey sign-in failed.";
      return json({ error: message }, 401);
    }
  }

  const remove = path.match(/^\/api\/owner\/passkeys\/([0-9a-f]{32})$/i);
  if (remove && request.method === "DELETE") {
    if (!(await ownerAuthorized(request, env))) return unauthorized();
    await env.DB.prepare("DELETE FROM owner_passkeys WHERE id = ?")
      .bind(remove[1].toLowerCase())
      .run();
    return json({ ok: true });
  }

  return null;
}

async function jsonWithOwnerCookie(request, env, body) {
  const token = await mintOwnerSession(env);
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  headers.append(
    "set-cookie",
    ownerSessionSetCookieHeader(token, { secure: cookieSecureForRequest(request) }),
  );
  return new Response(JSON.stringify(body), { status: 200, headers });
}

async function listOwnerPasskeys(env) {
  const res = await env.DB.prepare(
    "SELECT * FROM owner_passkeys ORDER BY created_at DESC",
  ).all();
  return res?.results || [];
}

async function countOwnerPasskeys(env) {
  try {
    const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM owner_passkeys").first();
    return Number(row?.c) || 0;
  } catch {
    return 0;
  }
}

function guessDeviceName(request) {
  const ua = request.headers.get("user-agent") || "";
  if (/iPhone|iPad/i.test(ua)) return "iPhone";
  if (/Mac OS|Macintosh/i.test(ua)) return "Mac";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  return "Passkey";
}

/* ───────────────────── DB helpers ───────────────────── */

async function ensureDb(env) {
  if (!env.DB) throw new Error("D1 DB binding is required (or use npm run demo).");
  if (env.__dbReady) return;
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      note TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      first_opened_at TEXT,
      last_opened_at TEXT,
      open_count INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT,
      password_salt TEXT,
      password_iters INTEGER
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      content_type TEXT,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      r2_key TEXT NOT NULL,
      ready INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS unlock_attempts (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      window_start TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS owner_passkeys (
      id TEXT PRIMARY KEY,
      credential_id TEXT NOT NULL UNIQUE,
      public_key_spki TEXT NOT NULL,
      sign_count INTEGER NOT NULL DEFAULT 0,
      transports TEXT,
      device_name TEXT,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      id TEXT PRIMARY KEY,
      challenge TEXT NOT NULL UNIQUE,
      purpose TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS owner_account (
      id TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      password_iters INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS owner_setup_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    )
  `).run();
  for (const sql of [
    "ALTER TABLE deliveries ADD COLUMN password_hash TEXT",
    "ALTER TABLE deliveries ADD COLUMN password_salt TEXT",
    "ALTER TABLE deliveries ADD COLUMN password_iters INTEGER",
    "ALTER TABLE deliveries ADD COLUMN first_opened_at TEXT",
    "ALTER TABLE deliveries ADD COLUMN last_opened_at TEXT",
    "ALTER TABLE deliveries ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      await env.DB.prepare(sql).run();
    } catch {
      /* column exists */
    }
  }
  env.__dbReady = true;
}

async function getDelivery(env, id) {
  return env.DB.prepare("SELECT * FROM deliveries WHERE id = ?").bind(id).first();
}

async function getFile(env, id) {
  return env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
}

async function listFiles(env, deliveryId) {
  const res = await env.DB.prepare(
    "SELECT * FROM files WHERE delivery_id = ? ORDER BY created_at ASC",
  ).bind(deliveryId).all();
  return res?.results || [];
}

async function listDeliveries(env) {
  const res = await env.DB.prepare(
    `SELECT d.*,
      (SELECT COUNT(*) FROM files f WHERE f.delivery_id = d.id AND f.ready = 1) AS file_count
     FROM deliveries d
     ORDER BY d.created_at DESC
     LIMIT 50`,
  ).all();
  return (res?.results || []).map((d) => ({
    id: d.id,
    title: d.title,
    createdAt: d.created_at,
    openCount: Number(d.open_count) || 0,
    fileCount: Number(d.file_count) || 0,
    passwordProtected: Boolean(d.password_hash),
    expiresAt: d.expires_at || null,
  }));
}

async function bumpOpen(env, id) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE deliveries
     SET first_opened_at = COALESCE(first_opened_at, ?),
         last_opened_at = ?,
         open_count = COALESCE(open_count, 0) + 1
     WHERE id = ?`,
  ).bind(now, now, id).run();
}

async function bumpDownload(env, fileId) {
  await env.DB.prepare(
    "UPDATE files SET download_count = COALESCE(download_count, 0) + 1 WHERE id = ?",
  ).bind(fileId).run();
}

function isExpired(delivery) {
  if (!delivery?.expires_at) return false;
  const ms = Date.parse(delivery.expires_at);
  return Number.isFinite(ms) && Date.now() > ms;
}

function publicDelivery(row, request, ownerView) {
  if (!row) return null;
  const id = row.id;
  const shareUrl = new URL(`/d/${id}`, request.url).toString();
  const linkPreviewTitle = `${row.title || "Delivery"} · ShowRunner Delivery`;
  const out = {
    id,
    title: row.title,
    note: row.note || "",
    createdAt: row.created_at,
    expiresAt: row.expires_at || null,
    passwordProtected: Boolean(row.password_hash),
    shareUrl,
    ownerUrl: new URL(`/o/${id}`, request.url).toString(),
    linkPreviewTitle,
    shareText: `${linkPreviewTitle}\n${shareUrl}`,
  };
  if (ownerView) {
    out.openCount = Number(row.open_count) || 0;
    out.firstOpenedAt = row.first_opened_at || null;
    out.lastOpenedAt = row.last_opened_at || null;
    out.opened = out.openCount > 0;
  }
  return out;
}

function publicFile(row) {
  return {
    id: row.id,
    deliveryId: row.delivery_id,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes) || 0,
    sizeLabel: formatBytes(row.size_bytes),
    ready: Boolean(row.ready),
    downloadCount: Number(row.download_count) || 0,
    createdAt: row.created_at,
  };
}

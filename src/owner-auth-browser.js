/**
 * Browser owner-Password helpers (stringified into home/owner page scripts).
 * Owner Password → Authorization Bearer (OWNER_API_TOKEN / UPLOAD_SECRET).
 * Share password is a separate field and must never be sent as Bearer.
 */
export function ownerAuthBrowserHelpersSource() {
  return `
const OWNER_SECRET_KEY = "srDeliverySecret";
const OWNER_VERIFIED_KEY = "srDeliverySecretOk";

function readOwnerPassword() {
  // Only the Sign-in field — never share-password / recipient gate.
  return (document.getElementById("owner-password")?.value || "").trim();
}

function isOwnerVerified() {
  return sessionStorage.getItem(OWNER_VERIFIED_KEY) === "1";
}

function setOwnerVerified(ok) {
  if (ok) sessionStorage.setItem(OWNER_VERIFIED_KEY, "1");
  else sessionStorage.removeItem(OWNER_VERIFIED_KEY);
}

function rememberOwnerPassword(secret) {
  if (!secret) return;
  localStorage.setItem(OWNER_SECRET_KEY, secret);
  setOwnerVerified(true);
  updateOwnerSignInStatus();
}

function clearRememberedOwnerPassword({ clearField } = {}) {
  localStorage.removeItem(OWNER_SECRET_KEY);
  setOwnerVerified(false);
  if (clearField) {
    const el = document.getElementById("owner-password");
    if (el) el.value = "";
  }
  updateOwnerSignInStatus();
}

function updateOwnerSignInStatus() {
  const el = document.getElementById("owner-signin-status");
  if (!el) return;
  if (typeof secretRequired !== "undefined" && !secretRequired) {
    el.textContent = "";
    el.className = "hint";
    return;
  }
  const has = Boolean(readOwnerPassword());
  if (isOwnerVerified() && has) {
    el.textContent = "Signed in";
    el.className = "hint ok";
  } else if (has) {
    el.textContent = "Password entered — click Verify or drop files to confirm";
    el.className = "hint";
  } else {
    el.textContent = "Not signed in — enter owner Password before uploading";
    el.className = "hint";
  }
}

function ownerHeaders(json = true) {
  const headers = {};
  if (json) headers["content-type"] = "application/json";
  if (typeof secretRequired !== "undefined" && !secretRequired) return headers;
  const secret = readOwnerPassword();
  if (secret) headers.Authorization = "Bearer " + secret;
  return headers;
}

function getAuthHeader() {
  return ownerHeaders(false).Authorization || "";
}

function humanOwnerError(message) {
  const raw = String(message || "");
  if (/^unauthorized$/i.test(raw) || /HTTP 401/.test(raw) || /^wrong password\\.?$/i.test(raw)) {
    return "Owner Password rejected. Use Sign in above — not the share password.";
  }
  return raw || "Something went wrong.";
}

function isOwnerAuthError(err) {
  const msg = String(err && err.message ? err.message : err || "");
  return /owner password rejected|wrong password|unauthorized|HTTP 401/i.test(msg);
}

async function readJson(res) {
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text || "{}"); } catch { /* ignore */ }
  if (!res.ok) {
    if (res.status === 401) {
      clearRememberedOwnerPassword({ clearField: false });
      throw new Error(humanOwnerError(body.error || "Unauthorized"));
    }
    throw new Error(humanOwnerError(body.error || ("HTTP " + res.status)));
  }
  return body;
}

async function verifyOwnerPassword() {
  if (typeof secretRequired !== "undefined" && !secretRequired) {
    setOwnerVerified(true);
    updateOwnerSignInStatus();
    return true;
  }
  const secret = readOwnerPassword();
  if (!secret) {
    setOwnerVerified(false);
    updateOwnerSignInStatus();
    const el = document.getElementById("owner-password");
    if (el) el.focus();
    throw new Error("Enter the owner Password under Sign in (not the share password).");
  }
  const res = await fetch("/api/deliveries", {
    method: "GET",
    headers: { Authorization: "Bearer " + secret },
  });
  if (res.status === 401) {
    clearRememberedOwnerPassword({ clearField: false });
    const el = document.getElementById("owner-password");
    if (el) {
      el.select();
      el.focus();
    }
    throw new Error("Owner Password rejected. Use Sign in above — not the share password.");
  }
  if (!res.ok) {
    const text = await res.text();
    let body = {};
    try { body = JSON.parse(text || "{}"); } catch { /* ignore */ }
    throw new Error(humanOwnerError(body.error || ("HTTP " + res.status)));
  }
  rememberOwnerPassword(secret);
  return true;
}

async function ensureOwnerSignedIn() {
  if (typeof secretRequired !== "undefined" && !secretRequired) return true;
  if (isOwnerVerified() && readOwnerPassword()) return true;
  return verifyOwnerPassword();
}

function promptOwnerPasswordAfterAuthFailure(errEl, statusEl) {
  clearRememberedOwnerPassword({ clearField: false });
  const msg = "Owner Password rejected. Enter it under Sign in (not the share password), then drop again.";
  if (errEl) errEl.textContent = msg;
  if (statusEl) statusEl.textContent = msg;
  const el = document.getElementById("owner-password");
  if (el) {
    el.focus();
    el.select();
  }
  updateOwnerSignInStatus();
}

function initOwnerPasswordField() {
  const passwordInput = document.getElementById("owner-password");
  if (!passwordInput) {
    updateOwnerSignInStatus();
    return;
  }
  // Prefill remembered value into the visible field only — never use it as a silent fallback.
  const saved = localStorage.getItem(OWNER_SECRET_KEY) || "";
  if (saved && !passwordInput.value) passwordInput.value = saved;
  // Remembered ≠ verified for this tab until GET /api/deliveries succeeds.
  setOwnerVerified(false);
  passwordInput.addEventListener("input", () => {
    setOwnerVerified(false);
    updateOwnerSignInStatus();
  });
  const verifyBtn = document.getElementById("owner-password-verify");
  verifyBtn?.addEventListener("click", async () => {
    const err = document.getElementById("owner-signin-error");
    if (err) err.textContent = "";
    try {
      await verifyOwnerPassword();
      if (err) err.textContent = "";
    } catch (error) {
      if (err) err.textContent = humanOwnerError(error.message);
    }
  });
  const clearBtn = document.getElementById("owner-password-clear");
  clearBtn?.addEventListener("click", () => {
    clearRememberedOwnerPassword({ clearField: true });
    const err = document.getElementById("owner-signin-error");
    if (err) err.textContent = "";
  });
  updateOwnerSignInStatus();
}
`;
}

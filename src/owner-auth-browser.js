/**
 * Browser owner-Password + passkey helpers (stringified into home/owner page scripts).
 * Owner Password → Authorization Bearer (OWNER_API_TOKEN / UPLOAD_SECRET).
 * Passkey → HttpOnly sr_owner session cookie (same owner endpoints).
 * Share password is a separate field and must never be sent as Bearer.
 */
export function ownerAuthBrowserHelpersSource() {
  return `
const OWNER_SECRET_KEY = "srDeliverySecret";
const OWNER_VERIFIED_KEY = "srDeliverySecretOk";
const OWNER_VIA_KEY = "srDeliveryAuthVia";

function readOwnerPassword() {
  // Only the Sign-in field — never share-password / recipient gate.
  return (document.getElementById("owner-password")?.value || "").trim();
}

function isOwnerVerified() {
  return sessionStorage.getItem(OWNER_VERIFIED_KEY) === "1";
}

function setOwnerVerified(ok, via) {
  if (ok) {
    sessionStorage.setItem(OWNER_VERIFIED_KEY, "1");
    if (via) sessionStorage.setItem(OWNER_VIA_KEY, via);
  } else {
    sessionStorage.removeItem(OWNER_VERIFIED_KEY);
    sessionStorage.removeItem(OWNER_VIA_KEY);
  }
}

function ownerAuthVia() {
  return sessionStorage.getItem(OWNER_VIA_KEY) || "";
}

function rememberOwnerPassword(secret) {
  if (!secret) return;
  localStorage.setItem(OWNER_SECRET_KEY, secret);
  setOwnerVerified(true, "password");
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
  const via = ownerAuthVia();
  const has = Boolean(readOwnerPassword());
  if (isOwnerVerified()) {
    el.textContent = via === "passkey"
      ? "Signed in with passkey"
      : via === "session"
        ? "Signed in"
        : "Signed in";
    el.className = "hint ok";
  } else if (has) {
    el.textContent = "Password entered — click Verify or use passkey";
    el.className = "hint";
  } else {
    el.textContent = "Not signed in — use passkey or enter owner Password";
    el.className = "hint";
  }
  refreshPasskeyPanel();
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
  return /owner password rejected|wrong password|unauthorized|HTTP 401|passkey/i.test(msg);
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

function b64urlToBuffer(value) {
  const padded = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out.buffer;
}

function bufferToB64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function hydratePublicKeyOptions(publicKey) {
  const opts = { ...publicKey, challenge: b64urlToBuffer(publicKey.challenge) };
  if (publicKey.user && publicKey.user.id) {
    opts.user = { ...publicKey.user, id: b64urlToBuffer(publicKey.user.id) };
  }
  if (Array.isArray(publicKey.excludeCredentials)) {
    opts.excludeCredentials = publicKey.excludeCredentials.map((c) => ({
      ...c,
      id: b64urlToBuffer(c.id),
    }));
  }
  if (Array.isArray(publicKey.allowCredentials)) {
    opts.allowCredentials = publicKey.allowCredentials.map((c) => ({
      ...c,
      id: b64urlToBuffer(c.id),
    }));
  }
  return opts;
}

function passkeysSupported() {
  return typeof window !== "undefined"
    && window.PublicKeyCredential
    && typeof navigator.credentials?.create === "function";
}

async function verifyOwnerPassword() {
  if (typeof secretRequired !== "undefined" && !secretRequired) {
    setOwnerVerified(true, "open");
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
  const res = await fetch("/api/owner/session/password", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer " + secret,
    },
    body: JSON.stringify({ password: secret }),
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

async function tryOwnerSessionCookie() {
  try {
    const res = await fetch("/api/owner/session", { credentials: "include" });
    if (!res.ok) return false;
    const body = await res.json();
    if (body.signedIn) {
      setOwnerVerified(true, body.via === "passkey" ? "passkey" : "session");
      updateOwnerSignInStatus();
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

async function ensureOwnerSignedIn() {
  if (typeof secretRequired !== "undefined" && !secretRequired) return true;
  if (isOwnerVerified() && (readOwnerPassword() || ownerAuthVia() === "passkey" || ownerAuthVia() === "session")) {
    return true;
  }
  if (await tryOwnerSessionCookie()) return true;
  return verifyOwnerPassword();
}

function promptOwnerPasswordAfterAuthFailure(errEl, statusEl) {
  clearRememberedOwnerPassword({ clearField: false });
  const msg = "Sign in required. Use passkey or enter owner Password (not the share password), then try again.";
  if (errEl) errEl.textContent = msg;
  if (statusEl) statusEl.textContent = msg;
  const el = document.getElementById("owner-password");
  if (el) {
    el.focus();
    el.select();
  }
  updateOwnerSignInStatus();
}

async function signInWithPasskey() {
  if (!passkeysSupported()) throw new Error("Passkeys are not supported in this browser.");
  const optRes = await fetch("/api/owner/passkeys/login/options", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const optBody = await optRes.json().catch(() => ({}));
  if (!optRes.ok) throw new Error(optBody.error || "Could not start passkey sign-in.");
  const cred = await navigator.credentials.get({
    publicKey: hydratePublicKeyOptions(optBody.publicKey),
  });
  if (!cred) throw new Error("Passkey sign-in cancelled.");
  const payload = {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    clientDataJSON: bufferToB64url(cred.response.clientDataJSON),
    authenticatorData: bufferToB64url(cred.response.authenticatorData),
    signature: bufferToB64url(cred.response.signature),
    userHandle: cred.response.userHandle ? bufferToB64url(cred.response.userHandle) : null,
  };
  const verifyRes = await fetch("/api/owner/passkeys/login/verify", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const verifyBody = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok) throw new Error(verifyBody.error || "Passkey sign-in failed.");
  setOwnerVerified(true, "passkey");
  updateOwnerSignInStatus();
  return true;
}

async function registerPasskey() {
  if (!passkeysSupported()) throw new Error("Passkeys are not supported in this browser.");
  await ensureOwnerSignedIn();
  const optRes = await fetch("/api/owner/passkeys/register/options", {
    method: "POST",
    credentials: "include",
    headers: ownerHeaders(true),
    body: "{}",
  });
  const optBody = await optRes.json().catch(() => ({}));
  if (!optRes.ok) throw new Error(optBody.error || "Could not start passkey registration.");
  const cred = await navigator.credentials.create({
    publicKey: hydratePublicKeyOptions(optBody.publicKey),
  });
  if (!cred) throw new Error("Passkey registration cancelled.");
  const transports = typeof cred.response.getTransports === "function"
    ? cred.response.getTransports()
    : [];
  const payload = {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    clientDataJSON: bufferToB64url(cred.response.clientDataJSON),
    attestationObject: bufferToB64url(cred.response.attestationObject),
    transports,
    deviceName: guessBrowserDeviceName(),
  };
  const verifyRes = await fetch("/api/owner/passkeys/register/verify", {
    method: "POST",
    credentials: "include",
    headers: ownerHeaders(true),
    body: JSON.stringify(payload),
  });
  const verifyBody = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok) throw new Error(verifyBody.error || "Passkey registration failed.");
  setOwnerVerified(true, ownerAuthVia() || "password");
  await refreshPasskeyPanel();
  return verifyBody.passkey;
}

function guessBrowserDeviceName() {
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad/i.test(ua)) return "iPhone";
  if (/Mac OS|Macintosh/i.test(ua)) return "Mac";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  return "Passkey";
}

async function refreshPasskeyPanel() {
  const list = document.getElementById("owner-passkey-list");
  const wrap = document.getElementById("owner-passkey-panel");
  if (!wrap) return;
  if (typeof secretRequired !== "undefined" && !secretRequired) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  const addBtn = document.getElementById("owner-passkey-add");
  if (addBtn) addBtn.disabled = !isOwnerVerified() && !readOwnerPassword();
  if (!list) return;
  if (!isOwnerVerified() && !readOwnerPassword()) {
    list.innerHTML = "<li class=\\"hint\\">Sign in with Password once, then Add passkey.</li>";
    return;
  }
  try {
    const res = await fetch("/api/owner/passkeys", {
      credentials: "include",
      headers: ownerHeaders(false),
    });
    if (res.status === 401) {
      list.innerHTML = "<li class=\\"hint\\">Sign in to manage passkeys.</li>";
      return;
    }
    const body = await res.json();
    const passkeys = body.passkeys || [];
    if (!passkeys.length) {
      list.innerHTML = "<li class=\\"hint\\">No passkeys yet. Add one for Face ID / Touch ID.</li>";
      return;
    }
    list.innerHTML = passkeys.map((pk) => {
      const name = String(pk.deviceName || "Passkey").replace(/[<>&]/g, "");
      const when = String(pk.createdAt || "").slice(0, 10);
      return "<li class=\\"passkey-row\\" data-id=\\"" + pk.id + "\\">"
        + "<div><strong>" + name + "</strong><div class=\\"hint\\">Added " + when + "</div></div>"
        + "<button type=\\"button\\" class=\\"btn btn-secondary passkey-remove\\" data-id=\\"" + pk.id + "\\">Remove</button>"
        + "</li>";
    }).join("");
    list.querySelectorAll(".passkey-remove").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        if (!id || !confirm("Remove this passkey from Delivery?")) return;
        btn.disabled = true;
        try {
          await ensureOwnerSignedIn();
          const del = await fetch("/api/owner/passkeys/" + id, {
            method: "DELETE",
            credentials: "include",
            headers: ownerHeaders(false),
          });
          if (!del.ok) {
            const err = await del.json().catch(() => ({}));
            throw new Error(err.error || "Remove failed.");
          }
          await refreshPasskeyPanel();
        } catch (error) {
          const errEl = document.getElementById("owner-signin-error");
          if (errEl) errEl.textContent = humanOwnerError(error.message);
          btn.disabled = false;
        }
      });
    });
  } catch {
    list.innerHTML = "<li class=\\"hint\\">Could not load passkeys.</li>";
  }
}

function initOwnerPasswordField() {
  const passwordInput = document.getElementById("owner-password");
  const err = document.getElementById("owner-signin-error");
  if (passwordInput) {
    const saved = localStorage.getItem(OWNER_SECRET_KEY) || "";
    if (saved && !passwordInput.value) passwordInput.value = saved;
    setOwnerVerified(false);
    passwordInput.addEventListener("input", () => {
      setOwnerVerified(false);
      updateOwnerSignInStatus();
    });
  }
  document.getElementById("owner-password-verify")?.addEventListener("click", async () => {
    if (err) err.textContent = "";
    try {
      await verifyOwnerPassword();
      if (err) err.textContent = "";
    } catch (error) {
      if (err) err.textContent = humanOwnerError(error.message);
    }
  });
  document.getElementById("owner-password-clear")?.addEventListener("click", async () => {
    clearRememberedOwnerPassword({ clearField: true });
    try {
      await fetch("/api/owner/session/logout", { method: "POST", credentials: "include" });
    } catch { /* ignore */ }
    if (err) err.textContent = "";
  });
  document.getElementById("owner-passkey-signin")?.addEventListener("click", async () => {
    if (err) err.textContent = "";
    try {
      await signInWithPasskey();
      if (err) err.textContent = "";
    } catch (error) {
      if (err) err.textContent = humanOwnerError(error.message);
    }
  });
  document.getElementById("owner-passkey-add")?.addEventListener("click", async () => {
    if (err) err.textContent = "";
    try {
      await registerPasskey();
      if (err) err.textContent = "";
    } catch (error) {
      if (err) err.textContent = humanOwnerError(error.message);
    }
  });
  const passkeySignIn = document.getElementById("owner-passkey-signin");
  if (passkeySignIn && !passkeysSupported()) {
    passkeySignIn.disabled = true;
    passkeySignIn.title = "Passkeys not supported in this browser";
  }
  tryOwnerSessionCookie().finally(() => {
    updateOwnerSignInStatus();
  });
}
`;
}

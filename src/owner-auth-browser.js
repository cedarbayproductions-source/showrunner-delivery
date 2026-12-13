/**
 * Browser owner Password + passkey helpers (stringified into home/owner page scripts).
 * Human Password → POST /api/owner/session/password → HttpOnly sr_owner session.
 * Machine OWNER_API_TOKEN is NOT what humans type (Bearer remains for /api/v1 only).
 * Share password is a separate field and must never be used for owner sign-in.
 */
export function ownerAuthBrowserHelpersSource() {
  return `
const OWNER_VERIFIED_KEY = "srDeliveryAuthOk";
const OWNER_VIA_KEY = "srDeliveryAuthVia";

function readOwnerPassword() {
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

function updateOwnerSignInStatus() {
  const el = document.getElementById("owner-signin-status");
  if (!el) return;
  if (typeof secretRequired !== "undefined" && !secretRequired) {
    el.textContent = "";
    el.className = "hint";
    return;
  }
  if (typeof passwordConfigured !== "undefined" && !passwordConfigured) {
    el.textContent = "Password not set yet — open your one-time setup link";
    el.className = "hint";
    refreshPasskeyPanel();
    refreshChangePasswordPanel();
    return;
  }
  const via = ownerAuthVia();
  if (isOwnerVerified()) {
    el.textContent = via === "passkey" ? "Signed in with passkey" : "Signed in";
    el.className = "hint ok";
  } else if (readOwnerPassword()) {
    el.textContent = "Password entered — click Sign in or use passkey";
    el.className = "hint";
  } else {
    el.textContent = "Not signed in — enter Password or use passkey";
    el.className = "hint";
  }
  refreshPasskeyPanel();
  refreshChangePasswordPanel();
}

function ownerHeaders(json = true) {
  const headers = {};
  if (json) headers["content-type"] = "application/json";
  // Session cookie carries auth — do not send human Password as Bearer.
  return headers;
}

function getAuthHeader() {
  return "";
}

function humanOwnerError(message) {
  const raw = String(message || "");
  if (/^unauthorized$/i.test(raw) || /HTTP 401/.test(raw)) {
    return "Wrong Password.";
  }
  return raw || "Something went wrong.";
}

function isOwnerAuthError(err) {
  const msg = String(err && err.message ? err.message : err || "");
  return /wrong password|unauthorized|HTTP 401|sign in required|password is not set|setup link/i.test(msg);
}

async function readJson(res) {
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text || "{}"); } catch { /* ignore */ }
  if (!res.ok) {
    if (res.status === 401) setOwnerVerified(false);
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
  if (typeof passwordConfigured !== "undefined" && !passwordConfigured) {
    throw new Error("Owner Password is not set yet. Open your one-time setup link to choose a Password.");
  }
  const secret = readOwnerPassword();
  if (!secret) {
    setOwnerVerified(false);
    updateOwnerSignInStatus();
    document.getElementById("owner-password")?.focus();
    throw new Error("Enter your Password.");
  }
  const res = await fetch("/api/owner/session/password", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: secret }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    setOwnerVerified(false);
    document.getElementById("owner-password")?.select();
    throw new Error(humanOwnerError(body.error || "Wrong Password."));
  }
  setOwnerVerified(true, body.via || "password");
  const field = document.getElementById("owner-password");
  if (field) field.value = "";
  updateOwnerSignInStatus();
  return true;
}

async function tryOwnerSessionCookie() {
  try {
    const res = await fetch("/api/owner/session", { credentials: "include" });
    if (!res.ok) return false;
    const body = await res.json();
    if (typeof passwordConfigured === "undefined" || body.passwordConfigured != null) {
      // Keep page flag in sync when possible
      if (body.passwordConfigured === true) window.__passwordConfigured = true;
    }
    if (body.signedIn) {
      setOwnerVerified(true, body.via === "session" || body.via === "passkey" ? body.via : "session");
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
  if (isOwnerVerified()) return true;
  if (await tryOwnerSessionCookie()) return true;
  return verifyOwnerPassword();
}

function promptOwnerPasswordAfterAuthFailure(errEl, statusEl) {
  setOwnerVerified(false);
  const msg = (typeof passwordConfigured !== "undefined" && !passwordConfigured)
    ? "Owner Password is not set yet. Open your one-time setup link."
    : "Sign in required. Enter Password or use passkey, then try again.";
  if (errEl) errEl.textContent = msg;
  if (statusEl) statusEl.textContent = msg;
  document.getElementById("owner-password")?.focus();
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

async function changeOwnerPassword() {
  await ensureOwnerSignedIn();
  const current = (document.getElementById("owner-password-current")?.value || "").trim();
  const next = (document.getElementById("owner-password-new")?.value || "").trim();
  const again = (document.getElementById("owner-password-new2")?.value || "").trim();
  if (next !== again) throw new Error("New Passwords do not match.");
  const res = await fetch("/api/owner/password", {
    method: "POST",
    credentials: "include",
    headers: ownerHeaders(true),
    body: JSON.stringify({ currentPassword: current, password: next }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not change Password.");
  const cur = document.getElementById("owner-password-current");
  const n1 = document.getElementById("owner-password-new");
  const n2 = document.getElementById("owner-password-new2");
  if (cur) cur.value = "";
  if (n1) n1.value = "";
  if (n2) n2.value = "";
  setOwnerVerified(true, "password");
  if (typeof passwordConfigured !== "undefined") passwordConfigured = true;
  updateOwnerSignInStatus();
  return true;
}

function refreshChangePasswordPanel() {
  const wrap = document.getElementById("owner-change-password");
  if (!wrap) return;
  const ready = isOwnerVerified() && (typeof passwordConfigured === "undefined" || passwordConfigured);
  wrap.hidden = !ready;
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
  if (addBtn) addBtn.disabled = !isOwnerVerified();
  if (!list) return;
  if (!isOwnerVerified()) {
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
    passwordInput.addEventListener("input", () => {
      setOwnerVerified(false);
      updateOwnerSignInStatus();
    });
    passwordInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        document.getElementById("owner-password-verify")?.click();
      }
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
    setOwnerVerified(false);
    if (passwordInput) passwordInput.value = "";
    try {
      await fetch("/api/owner/session/logout", { method: "POST", credentials: "include" });
    } catch { /* ignore */ }
    if (err) err.textContent = "";
    updateOwnerSignInStatus();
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
  document.getElementById("owner-password-change-btn")?.addEventListener("click", async () => {
    const changeErr = document.getElementById("owner-change-error");
    if (changeErr) changeErr.textContent = "";
    try {
      await changeOwnerPassword();
      if (changeErr) changeErr.textContent = "";
      const ok = document.getElementById("owner-change-ok");
      if (ok) {
        ok.textContent = "Password updated.";
        setTimeout(() => { ok.textContent = ""; }, 2000);
      }
    } catch (error) {
      if (changeErr) changeErr.textContent = humanOwnerError(error.message);
    }
  });
  const passkeySignIn = document.getElementById("owner-passkey-signin");
  if (passkeySignIn && !passkeysSupported()) {
    passkeySignIn.disabled = true;
    passkeySignIn.title = "Passkeys not supported in this browser";
  }
  // Hide password field actions until setup is done
  if (typeof passwordConfigured !== "undefined" && !passwordConfigured) {
    document.getElementById("owner-password-verify")?.setAttribute("disabled", "disabled");
    if (passwordInput) passwordInput.disabled = true;
  }
  tryOwnerSessionCookie().finally(() => {
    updateOwnerSignInStatus();
  });
}
`;
}

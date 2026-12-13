import { escapeHtml, formatBytes, PART_SIZE } from "./ids.js";

const THEME_CSS = `
  :root {
    color-scheme: dark;
    --canvas: #0e0e0f;
    --field: #1c1b1f;
    --field-lift: #222126;
    --gold: #c89f57;
    --gold-bright: #d19e4a;
    --gold-dim: rgba(200, 159, 87, 0.35);
    --text: #f2f2f2;
    --muted: #9a9690;
    --receded: #6e6b66;
    --line: rgba(255, 255, 255, 0.10);
    --border: #3f3f42;
    --ok: #6dca8b;
    --err: #e07a6a;
    --ink: #12110e;
    --radius: 10px;
    --safe-top: env(safe-area-inset-top, 0px);
    --safe-right: env(safe-area-inset-right, 0px);
    --safe-bottom: env(safe-area-inset-bottom, 0px);
    --safe-left: env(safe-area-inset-left, 0px);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body {
    font: 16px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
    font-weight: 500;
    color: var(--text);
    background:
      radial-gradient(1200px 600px at 10% -10%, rgba(200, 159, 87, 0.12), transparent 55%),
      radial-gradient(900px 500px at 100% 0%, rgba(200, 159, 87, 0.06), transparent 50%),
      var(--canvas);
    -webkit-font-smoothing: antialiased;
    -webkit-tap-highlight-color: transparent;
    text-size-adjust: 100%;
  }
  .wrap {
    width: min(640px, 100%);
    margin: 0 auto;
    padding: calc(20px + var(--safe-top)) calc(18px + var(--safe-right)) calc(40px + var(--safe-bottom)) calc(18px + var(--safe-left));
    animation: rise 320ms ease both;
  }
  .kicker {
    margin: 0 0 8px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.18em;
    color: var(--gold);
    text-transform: uppercase;
  }
  .page-title {
    margin: 0 0 8px;
    font-size: clamp(1.85rem, 6vw, 2.35rem);
    font-weight: 800;
    letter-spacing: 0.04em;
    line-height: 1.05;
    text-transform: uppercase;
    color: var(--text);
  }
  .lede {
    margin: 0 0 22px;
    color: var(--muted);
    font-size: 0.98rem;
  }
  .section-label {
    margin: 0 0 10px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--gold);
  }
  .field-label {
    display: block;
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .rule {
    border: 0;
    border-top: 1px solid var(--line);
    margin: 22px 0;
  }
  .field {
    width: 100%;
    border: 1px solid var(--border);
    background: var(--field);
    border-radius: var(--radius);
    padding: 12px 14px;
    font: inherit;
    color: var(--text);
  }
  .field:focus {
    outline: none;
    border-color: var(--gold);
  }
  textarea.field { min-height: 96px; resize: vertical; }
  .stack { display: grid; gap: 14px; }
  .btn {
    font: inherit;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    border: 0;
    border-radius: var(--radius);
    cursor: pointer;
    min-height: 52px;
    padding: 16px 18px;
    touch-action: manipulation;
    transition: transform 140ms ease, opacity 140ms ease, filter 140ms ease, background 140ms ease;
    text-decoration: none;
    display: inline-grid;
    place-items: center;
  }
  .btn:active { transform: scale(0.98); }
  .btn:disabled { opacity: 0.5; cursor: default; transform: none; }
  .btn-primary {
    background: var(--gold);
    color: var(--ink);
  }
  .btn-primary:hover { filter: brightness(1.06); }
  .btn-secondary {
    background: var(--field);
    color: var(--text);
    border: 1px solid var(--border);
  }
  .btn-secondary:hover { background: var(--field-lift); }
  .btn-danger {
    background: transparent;
    color: var(--err);
    border: 1px solid rgba(224, 122, 106, 0.45);
  }
  .actions {
    display: grid;
    gap: 10px;
  }
  @media (min-width: 520px) {
    .actions.row { grid-template-columns: 1fr 1fr; }
  }
  .drop {
    border: 1.5px dashed var(--border);
    border-radius: var(--radius);
    background: rgba(28, 27, 31, 0.7);
    padding: 28px 16px;
    text-align: center;
    color: var(--muted);
    transition: border-color 140ms ease, background 140ms ease;
  }
  .drop.is-hot {
    border-color: var(--gold);
    background: rgba(200, 159, 87, 0.08);
    color: var(--text);
  }
  .drop strong { color: var(--text); display: block; margin-bottom: 4px; }
  .file-list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
  .file-row {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: rgba(28, 27, 31, 0.55);
    padding: 14px;
    display: grid;
    gap: 10px;
  }
  .file-meta { display: grid; gap: 2px; min-width: 0; }
  .file-name {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .file-sub { color: var(--muted); font-size: 0.9rem; }
  .progress {
    height: 8px;
    border-radius: 999px;
    background: var(--field-lift);
    overflow: hidden;
  }
  .progress > span {
    display: block;
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, var(--gold), var(--gold-bright));
    transition: width 120ms linear;
  }
  .hint { margin: 0; color: var(--muted); font-size: 0.9rem; }
  .error { margin: 0; color: var(--err); font-size: 0.92rem; min-height: 1.2em; }
  .ok { color: var(--ok); }
  .stat {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    color: var(--muted);
    font-size: 0.92rem;
  }
  .stat strong { color: var(--text); font-weight: 650; }
  .link-box {
    display: grid;
    gap: 8px;
  }
  .link-box input {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85rem;
  }
  .delivery-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .delivery-list a {
    display: block;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    color: inherit;
    text-decoration: none;
    background: rgba(28, 27, 31, 0.45);
  }
  .delivery-list a:hover { border-color: var(--gold-dim); }
  .delivery-list .title { font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
  .delivery-list .meta { color: var(--muted); font-size: 0.88rem; margin-top: 4px; }
  @keyframes rise {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: none; }
  }
`;

function shell({ title, body, script = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0e0e0f">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <style>${THEME_CSS}</style>
</head>
<body>
  <main class="wrap">
    ${body}
  </main>
  ${script ? `<script>${script}</script>` : ""}
</body>
</html>`;
}

export function notFoundPage() {
  return shell({
    title: "Not found · ShowRunner Delivery",
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">Not found</h1>
      <p class="lede">That delivery link is missing or was deleted.</p>
      <a class="btn btn-secondary" href="/">Owner home</a>
    `,
  });
}

export function expiredPage({ title = "Delivery" } = {}) {
  return shell({
    title: `Expired · ShowRunner Delivery`,
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">Link expired</h1>
      <p class="lede">${escapeHtml(title)} is no longer available for download.</p>
    `,
  });
}

export function ownerHomePage({ deliveries = [], ownerSecretRequired = false } = {}) {
  const list = deliveries.length
    ? `<ul class="delivery-list" id="delivery-list">
        ${deliveries.map((d) => `
          <li>
            <a href="/o/${escapeHtml(d.id)}">
              <div class="title">${escapeHtml(d.title || "Delivery")}</div>
              <div class="meta">${escapeHtml(d.fileCount || 0)} file${Number(d.fileCount) === 1 ? "" : "s"}
                · ${d.openCount > 0 ? `Opened · ${escapeHtml(d.openCount)}×` : "Not opened yet"}
                · ${escapeHtml((d.createdAt || "").slice(0, 10))}</div>
            </a>
          </li>`).join("")}
      </ul>`
    : `<p class="hint" id="empty-list">No deliveries yet. Drop files above.</p>`;

  const ownerPasswordBlock = ownerSecretRequired
    ? `<p class="section-label">Sign in</p>
       <div class="stack" style="margin-bottom:18px">
         <div>
           <label class="field-label" for="owner-password">Password</label>
           <input class="field" id="owner-password" type="password" autocomplete="current-password" placeholder="Password">
           <p class="hint">Saved in this browser only.</p>
         </div>
       </div>
       <hr class="rule">`
    : "";

  const script = `
const PART_SIZE = ${PART_SIZE};
const secretRequired = ${ownerSecretRequired ? "true" : "false"};
const drop = document.getElementById("home-drop");
const fileInput = document.getElementById("home-file-input");
const errEl = document.getElementById("home-upload-error");
const statusEl = document.getElementById("home-upload-status");
const progressWrap = document.getElementById("home-progress-wrap");
const progressBar = document.getElementById("home-progress-bar");
const fileList = document.getElementById("home-upload-list");
const doneBox = document.getElementById("home-done");
const shareInput = document.getElementById("home-share-url");
const copyBtn = document.getElementById("home-copy-share");
const manageLink = document.getElementById("home-manage");

function ownerHeaders(json = true) {
  const headers = {};
  if (json) headers["content-type"] = "application/json";
  if (!secretRequired) return headers;
  const secret = (document.getElementById("owner-password")?.value || localStorage.getItem("srDeliverySecret") || "").trim();
  if (secret) {
    headers.Authorization = "Bearer " + secret;
    localStorage.setItem("srDeliverySecret", secret);
  }
  return headers;
}

function humanOwnerError(message) {
  const raw = String(message || "");
  if (/^unauthorized$/i.test(raw) || /HTTP 401/.test(raw)) return "Wrong password.";
  return raw || "Something went wrong.";
}

async function readJson(res) {
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text || "{}"); } catch { /* ignore */ }
  if (!res.ok) throw new Error(humanOwnerError(body.error || ("HTTP " + res.status)));
  return body;
}

function formatBytesClient(n) {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return v.toFixed(digits) + " " + units[i];
}

function titleFromFilename(name) {
  return String(name || "").replace(/\\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || name || "Delivery";
}

function setOverallProgress(pct) {
  if (progressWrap) progressWrap.hidden = false;
  if (progressBar) progressBar.style.width = Math.max(0, Math.min(100, pct)) + "%";
}

function resumeKey(deliveryId, file) {
  return "srDeliveryMpu:" + deliveryId + ":" + file.name + ":" + file.size + ":" + (file.lastModified || 0);
}
function loadResume(deliveryId, file) {
  try { return JSON.parse(localStorage.getItem(resumeKey(deliveryId, file)) || "null"); } catch { return null; }
}
function saveResume(deliveryId, file, state) {
  localStorage.setItem(resumeKey(deliveryId, file), JSON.stringify(state));
}
function clearResume(deliveryId, file) {
  localStorage.removeItem(resumeKey(deliveryId, file));
}

function addUploadRow(file) {
  const li = document.createElement("li");
  li.className = "file-row";
  li.innerHTML = '<div class="file-meta"><div class="file-name"></div><div class="file-sub"></div></div><div class="progress" aria-hidden="true"><span></span></div>';
  li.querySelector(".file-name").textContent = file.name;
  li.querySelector(".file-sub").textContent = formatBytesClient(file.size) + " · Waiting";
  fileList.appendChild(li);
  return {
    setProgress(pct) {
      const bar = li.querySelector(".progress > span");
      if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    },
    setSub(text) {
      const sub = li.querySelector(".file-sub");
      if (sub) sub.textContent = text;
    },
  };
}

async function uploadOne(deliveryId, file, onFileProgress) {
  const row = addUploadRow(file);
  row.setSub(formatBytesClient(file.size) + " · Starting");
  const created = await fetch("/api/deliveries/" + deliveryId + "/files", {
    method: "POST",
    headers: ownerHeaders(true),
    body: JSON.stringify({
      filename: file.name,
      fileBytes: file.size,
      contentType: file.type || "application/octet-stream",
    }),
  }).then(readJson);

  const uploadURL = created.uploadURL.startsWith("http")
    ? created.uploadURL
    : new URL(created.uploadURL, location.origin).toString();

  let resume = loadResume(deliveryId, file);
  let uploadId = resume?.uploadId || null;
  let parts = Array.isArray(resume?.parts) ? resume.parts.slice() : [];
  let nextPart = parts.length ? Math.max(...parts.map((p) => p.partNumber)) + 1 : 1;
  let offset = (nextPart - 1) * PART_SIZE;
  if (offset > file.size) {
    offset = 0;
    nextPart = 1;
    parts = [];
    uploadId = null;
  }

  if (!uploadId) {
    const mpu = await fetch(
      uploadURL + "?action=mpu-create&fileBytes=" + encodeURIComponent(String(file.size))
        + "&contentType=" + encodeURIComponent(file.type || "application/octet-stream"),
      { method: "POST", headers: ownerHeaders(false) },
    ).then(readJson);
    uploadId = mpu.uploadId;
    if (!uploadId) throw new Error("Multipart upload did not start.");
    parts = [];
    nextPart = 1;
    offset = 0;
    saveResume(deliveryId, file, { uploadId, fileId: created.fileId, parts });
  } else {
    row.setSub(formatBytesClient(file.size) + " · Resuming part " + nextPart);
  }

  try {
    while (offset < file.size) {
      const end = Math.min(offset + PART_SIZE, file.size);
      const slice = file.slice(offset, end);
      const partUrl = uploadURL
        + "?action=mpu-uploadpart&uploadId=" + encodeURIComponent(uploadId)
        + "&partNumber=" + String(nextPart);
      const uploaded = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", partUrl);
        xhr.setRequestHeader("content-type", "application/octet-stream");
        const auth = ownerHeaders(false).Authorization;
        if (auth) xhr.setRequestHeader("Authorization", auth);
        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const loaded = offset + e.loaded;
          const pct = (loaded / file.size) * 100;
          row.setProgress(pct);
          row.setSub(formatBytesClient(file.size) + " · " + Math.floor(pct) + "%");
          if (onFileProgress) onFileProgress(loaded / file.size);
        };
        xhr.onload = () => {
          let body = {};
          try { body = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else if (xhr.status === 401) reject(new Error("Wrong password."));
          else reject(new Error(humanOwnerError(body.error) || ("Part failed (" + xhr.status + ").")));
        };
        xhr.onerror = () => reject(new Error("Network error during upload."));
        xhr.send(slice);
      });
      parts.push({ partNumber: uploaded.partNumber || nextPart, etag: uploaded.etag });
      saveResume(deliveryId, file, { uploadId, fileId: created.fileId, parts });
      offset = end;
      nextPart += 1;
      row.setProgress((offset / file.size) * 100);
      if (onFileProgress) onFileProgress(offset / file.size);
    }

    await fetch(
      uploadURL + "?action=mpu-complete&uploadId=" + encodeURIComponent(uploadId),
      {
        method: "POST",
        headers: ownerHeaders(true),
        body: JSON.stringify({ parts }),
      },
    ).then(readJson);
    clearResume(deliveryId, file);
    row.setProgress(100);
    row.setSub(formatBytesClient(file.size) + " · Ready");
  } catch (error) {
    try {
      await fetch(
        uploadURL + "?action=mpu-abort&uploadId=" + encodeURIComponent(uploadId),
        { method: "DELETE", headers: ownerHeaders(false) },
      );
    } catch { /* keep resume for retry */ }
    throw error;
  }
}

let busy = false;
async function handleFiles(fileListLike) {
  const files = [...fileListLike];
  if (!files.length || busy) return;
  busy = true;
  if (errEl) errEl.textContent = "";
  if (doneBox) doneBox.hidden = true;
  fileList.innerHTML = "";
  setOverallProgress(2);
  if (statusEl) statusEl.textContent = "Creating delivery…";

  try {
    const titleInput = (document.getElementById("title")?.value || "").trim();
    const sharePassword = document.getElementById("share-password")?.value || "";
    const title = titleInput || titleFromFilename(files[0].name);
    const created = await fetch("/api/deliveries", {
      method: "POST",
      headers: ownerHeaders(true),
      body: JSON.stringify({
        title,
        password: sharePassword || null,
      }),
    }).then(readJson);
    const deliveryId = created.id;
    if (!deliveryId) throw new Error("Delivery was not created.");

    if (statusEl) {
      statusEl.textContent = "Uploading " + files.length + " file" + (files.length === 1 ? "" : "s") + "…";
    }

    for (let i = 0; i < files.length; i++) {
      await uploadOne(deliveryId, files[i], (fileFrac) => {
        const overall = ((i + fileFrac) / files.length) * 100;
        setOverallProgress(Math.max(4, overall));
      });
      setOverallProgress(((i + 1) / files.length) * 100);
    }

    setOverallProgress(100);
    if (statusEl) statusEl.textContent = "Ready to share.";
    if (shareInput) shareInput.value = created.shareUrl || (location.origin + "/d/" + deliveryId);
    if (manageLink) {
      manageLink.href = created.ownerUrl || ("/o/" + deliveryId);
      manageLink.hidden = false;
    }
    if (doneBox) doneBox.hidden = false;
  } catch (error) {
    if (errEl) errEl.textContent = humanOwnerError(error.message) || "Upload failed.";
    if (statusEl) statusEl.textContent = "Paused — drop again to resume unfinished parts.";
  } finally {
    busy = false;
    if (fileInput) fileInput.value = "";
  }
}

drop?.addEventListener("dragenter", (e) => { e.preventDefault(); drop.classList.add("is-hot"); });
drop?.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("is-hot"); });
drop?.addEventListener("dragleave", () => drop.classList.remove("is-hot"));
drop?.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("is-hot");
  handleFiles(e.dataTransfer?.files || []);
});
drop?.addEventListener("click", () => fileInput?.click());
drop?.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput?.click();
  }
});
fileInput?.addEventListener("change", () => handleFiles(fileInput.files || []));

copyBtn?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(shareInput.value);
    copyBtn.textContent = "Copied";
    setTimeout(() => { copyBtn.textContent = "Copy share link"; }, 1200);
  } catch {
    shareInput.select();
    document.execCommand("copy");
  }
});

const saved = localStorage.getItem("srDeliverySecret");
const passwordInput = document.getElementById("owner-password");
if (saved && passwordInput) passwordInput.value = saved;
`;

  return shell({
    title: "ShowRunner Delivery",
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">Delivery</h1>
      <p class="lede">Drop full-resolution files here. Get one unguessable link. Recipients only see downloads — never review UI.</p>

      ${ownerPasswordBlock}

      <p class="section-label">Upload</p>
      <div class="stack">
        <div>
          <label class="field-label" for="title">Title (optional)</label>
          <input class="field" id="title" name="title" maxlength="160" placeholder="Defaults to the first filename">
        </div>
        <div>
          <label class="field-label" for="share-password">Share password (optional)</label>
          <input class="field" id="share-password" name="share-password" type="password" autocomplete="new-password" maxlength="200" placeholder="Recipients must enter this">
        </div>
        <div class="drop" id="home-drop" role="button" tabindex="0">
          <strong>Drop files here</strong>
          Tap to choose · multi-GB via multipart · resume on drop
        </div>
        <input type="file" id="home-file-input" multiple hidden>
        <div id="home-progress-wrap" hidden>
          <div class="progress" aria-hidden="true"><span id="home-progress-bar"></span></div>
        </div>
        <p class="hint" id="home-upload-status"></p>
        <p class="error" id="home-upload-error"></p>
        <ul class="file-list" id="home-upload-list"></ul>
        <div id="home-done" hidden class="stack">
          <p class="section-label">Share link</p>
          <div class="link-box">
            <input class="field" id="home-share-url" readonly>
            <div class="actions row">
              <button type="button" class="btn btn-primary" id="home-copy-share">Copy share link</button>
              <a class="btn btn-secondary" id="home-manage" href="#">Manage delivery</a>
            </div>
          </div>
        </div>
      </div>

      <hr class="rule">

      <p class="section-label">Recent</p>
      ${list}
    `,
    script,
  });
}

export function ownerDeliveryPage({ delivery, files = [], ownerSecretRequired = false } = {}) {
  const id = delivery.id;
  const shareUrl = delivery.shareUrl || "";
  const opened = delivery.openCount > 0
    ? `Opened · ${delivery.openCount}×`
    : "Not opened yet";
  const expires = delivery.expiresAt
    ? `Expires ${String(delivery.expiresAt).slice(0, 10)}`
    : "No expiry";

  const fileRows = files.map((f) => `
    <li class="file-row" data-file-id="${escapeHtml(f.id)}">
      <div class="file-meta">
        <div class="file-name">${escapeHtml(f.filename)}</div>
        <div class="file-sub">${escapeHtml(formatBytes(f.sizeBytes))}
          · ${f.ready ? "Ready" : "Uploading…"}
          · Downloads ${escapeHtml(f.downloadCount || 0)}</div>
      </div>
    </li>`).join("");

  const ownerPasswordBlock = ownerSecretRequired
    ? `<p class="section-label">Sign in</p>
      <div class="stack" style="margin-bottom:18px">
        <div>
          <label class="field-label" for="owner-password">Password</label>
          <input class="field" id="owner-password" type="password" autocomplete="current-password" placeholder="Password">
          <p class="hint">Saved in this browser only.</p>
        </div>
      </div>
      <hr class="rule">`
    : "";

  const script = `
const deliveryId = ${JSON.stringify(id)};
const PART_SIZE = ${PART_SIZE};
const secretRequired = ${ownerSecretRequired ? "true" : "false"};
const shareInput = document.getElementById("share-url");
const copyBtn = document.getElementById("copy-share");
const drop = document.getElementById("drop");
const fileInput = document.getElementById("file-input");
const fileList = document.getElementById("upload-list");
const statusEl = document.getElementById("upload-status");
const errEl = document.getElementById("upload-error");
const deleteBtn = document.getElementById("delete-delivery");

function humanOwnerError(message) {
  const raw = String(message || "");
  if (/^unauthorized$/i.test(raw) || /HTTP 401/.test(raw)) return "Wrong password.";
  return raw || "Something went wrong.";
}

function ownerHeaders(json = true) {
  const headers = {};
  if (json) headers["content-type"] = "application/json";
  if (!secretRequired) return headers;
  const secret = (document.getElementById("owner-password")?.value || localStorage.getItem("srDeliverySecret") || "").trim();
  if (secret) {
    headers.Authorization = "Bearer " + secret;
    localStorage.setItem("srDeliverySecret", secret);
  }
  return headers;
}

async function readJson(res) {
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text || "{}"); } catch { /* ignore */ }
  if (!res.ok) throw new Error(humanOwnerError(body.error || ("HTTP " + res.status)));
  return body;
}

const saved = localStorage.getItem("srDeliverySecret");
const passwordInput = document.getElementById("owner-password");
if (saved && passwordInput) passwordInput.value = saved;


function resumeKey(file) {
  return "srDeliveryMpu:" + deliveryId + ":" + file.name + ":" + file.size + ":" + (file.lastModified || 0);
}

function loadResume(file) {
  try { return JSON.parse(localStorage.getItem(resumeKey(file)) || "null"); } catch { return null; }
}
function saveResume(file, state) {
  localStorage.setItem(resumeKey(file), JSON.stringify(state));
}
function clearResume(file) {
  localStorage.removeItem(resumeKey(file));
}

function addUploadRow(file) {
  const li = document.createElement("li");
  li.className = "file-row";
  li.innerHTML = '<div class="file-meta"><div class="file-name"></div><div class="file-sub"></div></div><div class="progress" aria-hidden="true"><span></span></div>';
  li.querySelector(".file-name").textContent = file.name;
  li.querySelector(".file-sub").textContent = formatBytesClient(file.size) + " · Waiting";
  fileList.prepend(li);
  return {
    setProgress(pct) {
      const bar = li.querySelector(".progress > span");
      if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    },
    setSub(text) {
      const sub = li.querySelector(".file-sub");
      if (sub) sub.textContent = text;
    },
  };
}

function formatBytesClient(n) {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return v.toFixed(digits) + " " + units[i];
}

async function uploadOne(file) {
  const row = addUploadRow(file);
  row.setSub(formatBytesClient(file.size) + " · Starting");
  const created = await fetch("/api/deliveries/" + deliveryId + "/files", {
    method: "POST",
    headers: ownerHeaders(true),
    body: JSON.stringify({
      filename: file.name,
      fileBytes: file.size,
      contentType: file.type || "application/octet-stream",
    }),
  }).then(readJson);

  const uploadURL = created.uploadURL.startsWith("http")
    ? created.uploadURL
    : new URL(created.uploadURL, location.origin).toString();

  let resume = loadResume(file);
  let uploadId = resume?.uploadId || null;
  let parts = Array.isArray(resume?.parts) ? resume.parts.slice() : [];
  let nextPart = parts.length ? Math.max(...parts.map((p) => p.partNumber)) + 1 : 1;
  let offset = (nextPart - 1) * PART_SIZE;
  if (offset > file.size) {
    offset = 0;
    nextPart = 1;
    parts = [];
    uploadId = null;
  }

  if (!uploadId) {
    const mpu = await fetch(
      uploadURL + "?action=mpu-create&fileBytes=" + encodeURIComponent(String(file.size))
        + "&contentType=" + encodeURIComponent(file.type || "application/octet-stream"),
      { method: "POST", headers: ownerHeaders(false) },
    ).then(readJson);
    uploadId = mpu.uploadId;
    if (!uploadId) throw new Error("Multipart upload did not start.");
    parts = [];
    nextPart = 1;
    offset = 0;
    saveResume(file, { uploadId, fileId: created.fileId, parts });
  } else {
    row.setSub(formatBytesClient(file.size) + " · Resuming part " + nextPart);
  }

  try {
    while (offset < file.size) {
      const end = Math.min(offset + PART_SIZE, file.size);
      const slice = file.slice(offset, end);
      const partUrl = uploadURL
        + "?action=mpu-uploadpart&uploadId=" + encodeURIComponent(uploadId)
        + "&partNumber=" + String(nextPart);
      const uploaded = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", partUrl);
        xhr.setRequestHeader("content-type", "application/octet-stream");
        const auth = ownerHeaders(false).Authorization;
        if (auth) xhr.setRequestHeader("Authorization", auth);
        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const loaded = offset + e.loaded;
          const pct = (loaded / file.size) * 100;
          row.setProgress(pct);
          row.setSub(formatBytesClient(file.size) + " · " + Math.floor(pct) + "%");
        };
        xhr.onload = () => {
          let body = {};
          try { body = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else if (xhr.status === 401) reject(new Error("Wrong password."));
          else reject(new Error(humanOwnerError(body.error) || ("Part failed (" + xhr.status + ").")));
        };
        xhr.onerror = () => reject(new Error("Network error during upload."));
        xhr.send(slice);
      });
      parts.push({ partNumber: uploaded.partNumber || nextPart, etag: uploaded.etag });
      saveResume(file, { uploadId, fileId: created.fileId, parts });
      offset = end;
      nextPart += 1;
      row.setProgress((offset / file.size) * 100);
    }

    await fetch(
      uploadURL + "?action=mpu-complete&uploadId=" + encodeURIComponent(uploadId),
      {
        method: "POST",
        headers: ownerHeaders(true),
        body: JSON.stringify({ parts }),
      },
    ).then(readJson);
    clearResume(file);
    row.setProgress(100);
    row.setSub(formatBytesClient(file.size) + " · Ready");
  } catch (error) {
    try {
      await fetch(
        uploadURL + "?action=mpu-abort&uploadId=" + encodeURIComponent(uploadId),
        { method: "DELETE", headers: ownerHeaders(false) },
      );
    } catch { /* keep resume for retry */ }
    throw error;
  }
}

async function handleFiles(fileListLike) {
  const files = [...fileListLike];
  if (!files.length) return;
  if (errEl) errEl.textContent = "";
  if (statusEl) statusEl.textContent = "Uploading " + files.length + " file" + (files.length === 1 ? "" : "s") + "…";
  for (const file of files) {
    try {
      await uploadOne(file);
    } catch (error) {
      if (errEl) errEl.textContent = (file.name + ": " + (error.message || "Upload failed"));
      if (statusEl) statusEl.textContent = "Paused — drop again to resume unfinished parts.";
      return;
    }
  }
  if (statusEl) statusEl.textContent = "Upload complete. Refreshing…";
  location.reload();
}

drop?.addEventListener("dragenter", (e) => { e.preventDefault(); drop.classList.add("is-hot"); });
drop?.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("is-hot"); });
drop?.addEventListener("dragleave", () => drop.classList.remove("is-hot"));
drop?.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("is-hot");
  handleFiles(e.dataTransfer?.files || []);
});
drop?.addEventListener("click", () => fileInput?.click());
fileInput?.addEventListener("change", () => handleFiles(fileInput.files || []));

copyBtn?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(shareInput.value);
    copyBtn.textContent = "Copied";
    setTimeout(() => { copyBtn.textContent = "Copy share link"; }, 1200);
  } catch {
    shareInput.select();
    document.execCommand("copy");
  }
});

deleteBtn?.addEventListener("click", async () => {
  if (!confirm("Delete this delivery and all files? This cannot be undone.")) return;
  deleteBtn.disabled = true;
  try {
    await fetch("/o/" + deliveryId + "/delete", {
      method: "POST",
      headers: ownerHeaders(true),
      body: JSON.stringify({ confirmId: deliveryId }),
    }).then(readJson);
    location.href = "/";
  } catch (error) {
    if (errEl) errEl.textContent = humanOwnerError(error.message) || "Delete failed.";
    deleteBtn.disabled = false;
  }
});
`;

  return shell({
    title: `${delivery.title || "Delivery"} · Owner`,
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">${escapeHtml(delivery.title || "Delivery")}</h1>
      <p class="lede">${delivery.note ? escapeHtml(delivery.note) : "Upload files and copy the share link."}</p>
      <div class="stat">
        <span><strong>${escapeHtml(opened)}</strong></span>
        <span>${escapeHtml(expires)}</span>
        <span>${delivery.passwordProtected ? "Password protected" : "Open link"}</span>
        <span>${files.filter((f) => f.ready).length} ready file${files.filter((f) => f.ready).length === 1 ? "" : "s"}</span>
      </div>

      <hr class="rule">

      ${ownerPasswordBlock}

      <p class="section-label">Share link</p>
      <div class="link-box">
        <input class="field" id="share-url" readonly value="${escapeHtml(shareUrl)}">
        <div class="actions row">
          <button type="button" class="btn btn-primary" id="copy-share">Copy share link</button>
          <a class="btn btn-secondary" href="/d/${escapeHtml(id)}" target="_blank" rel="noopener">Open recipient page</a>
        </div>
      </div>

      <hr class="rule">

      <p class="section-label">Upload files</p>
      <div class="drop" id="drop" role="button" tabindex="0">
        <strong>Drop files here</strong>
        Tap to choose · multi-GB via multipart · resume on drop
      </div>
      <input type="file" id="file-input" multiple hidden>
      <p class="hint" id="upload-status"></p>
      <p class="error" id="upload-error"></p>
      <ul class="file-list" id="upload-list"></ul>

      <hr class="rule">

      <p class="section-label">Files</p>
      <ul class="file-list" id="ready-files">
        ${fileRows || `<li class="hint">No files yet.</li>`}
      </ul>

      <hr class="rule">

      <div class="actions">
        <a class="btn btn-secondary" href="/">All deliveries</a>
        <button type="button" class="btn btn-danger" id="delete-delivery">Delete delivery</button>
      </div>
    `,
    script,
  });
}

function downloadHref(deliveryId, file) {
  const base = `/d/${deliveryId}/files/${file.id}/download`;
  if (file.downloadToken) {
    return `${base}?token=${encodeURIComponent(file.downloadToken)}`;
  }
  return base;
}

export function recipientGatePage({ delivery } = {}) {
  const script = `
const form = document.getElementById("gate-form");
const errEl = document.getElementById("gate-error");
const go = document.getElementById("gate-go");
form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (errEl) errEl.textContent = "";
  go.disabled = true;
  try {
    const password = document.getElementById("gate-password").value;
    const res = await fetch("/d/" + ${JSON.stringify(delivery.id)} + "/unlock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ("HTTP " + res.status));
    location.reload();
  } catch (error) {
    if (errEl) errEl.textContent = error.message || "Could not unlock.";
    go.disabled = false;
  }
});
`;
  return shell({
    title: `${delivery.title || "Delivery"} · Password`,
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">${escapeHtml(delivery.title || "Delivery")}</h1>
      <p class="lede">This delivery is password protected. Enter the password to see files.</p>
      <form class="stack" id="gate-form">
        <div>
          <label class="field-label" for="gate-password">Password</label>
          <input class="field" id="gate-password" type="password" autocomplete="current-password" required>
        </div>
        <button type="submit" class="btn btn-primary" id="gate-go">Unlock</button>
        <p class="error" id="gate-error"></p>
      </form>
    `,
    script,
  });
}

export function recipientPage({ delivery, files = [], passwordProtected = false } = {}) {
  const ready = files.filter((f) => f.ready);
  const rows = ready.map((f) => `
    <li class="file-row">
      <div class="file-meta">
        <div class="file-name">${escapeHtml(f.filename)}</div>
        <div class="file-sub">${escapeHtml(formatBytes(f.sizeBytes))}</div>
      </div>
      <a class="btn btn-primary" href="${escapeHtml(downloadHref(delivery.id, f))}">Download</a>
    </li>`).join("");

  const script = ready.length > 1 ? `
document.getElementById("download-all")?.addEventListener("click", () => {
  const links = [...document.querySelectorAll("[data-dl]")];
  let i = 0;
  function next() {
    if (i >= links.length) return;
    const a = document.createElement("a");
    a.href = links[i].getAttribute("href");
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    i += 1;
    setTimeout(next, 700);
  }
  next();
});
` : "";

  const downloadAll = ready.length > 1
    ? `<button type="button" class="btn btn-secondary" id="download-all">Download all</button>
       <div hidden>
         ${ready.map((f) => `<a data-dl href="${escapeHtml(downloadHref(delivery.id, f))}"></a>`).join("")}
       </div>`
    : "";

  return shell({
    title: `${delivery.title || "Delivery"} · ShowRunner`,
    body: `
      <p class="kicker">Showrunner</p>
      <h1 class="page-title">${escapeHtml(delivery.title || "Delivery")}</h1>
      <p class="lede">${delivery.note ? escapeHtml(delivery.note) : "Files ready for download."}${passwordProtected ? " · Unlocked" : ""}</p>
      ${downloadAll}
      <ul class="file-list" style="margin-top:14px">
        ${rows || `<li class="hint">No files are ready yet.</li>`}
      </ul>
    `,
    script,
  });
}

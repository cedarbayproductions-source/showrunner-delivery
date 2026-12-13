/**
 * Browser multipart upload helpers (stringified into owner page scripts).
 * - Parts are PART_SIZE (8 MiB): above R2's 5 MiB non-final minimum, under Worker ~100 MB body cap.
 * - Never abort the R2 multipart on failure — abort invalidates uploadId and breaks resume.
 * - Retry transient part failures a few times before surfacing the real error.
 */
export function multipartBrowserHelpersSource() {
  return `
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isTransientUploadError(err) {
  const msg = String(err && err.message ? err.message : err || "");
  if (/wrong password|owner password rejected|unauthorized|not found|invalid part|missing uploadid|empty part/i.test(msg)) {
    return false;
  }
  return /network error|timeout|timed out|HTTP 5\\d\\d|failed \\(5\\d\\d\\)|failed \\(429\\)|failed \\(408\\)|429|408|fetch failed|connection|ECONNRESET|temporarily/i.test(msg);
}

function resumeKeyFor(deliveryId, file) {
  return "srDeliveryMpu:" + deliveryId + ":" + file.name + ":" + file.size + ":" + (file.lastModified || 0);
}
function loadResumeFor(deliveryId, file) {
  try { return JSON.parse(localStorage.getItem(resumeKeyFor(deliveryId, file)) || "null"); } catch { return null; }
}
function saveResumeFor(deliveryId, file, state) {
  localStorage.setItem(resumeKeyFor(deliveryId, file), JSON.stringify(state));
}
function clearResumeFor(deliveryId, file) {
  localStorage.removeItem(resumeKeyFor(deliveryId, file));
}

function putPartOnce(partUrl, slice, authHeader, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", partUrl);
    xhr.timeout = 10 * 60 * 1000;
    xhr.setRequestHeader("content-type", "application/octet-stream");
    if (authHeader) xhr.setRequestHeader("Authorization", authHeader);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable || !onProgress) return;
      onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText || "{}"); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else if (xhr.status === 401) {
        reject(new Error("Owner Password rejected. Use Sign in above — not the share password."));
      } else {
        const detail = body.error || body.message || "";
        reject(new Error(detail || ("Part failed (" + xhr.status + ").")));
      }
    };
    xhr.ontimeout = () => reject(new Error("Part upload timed out."));
    xhr.onerror = () => reject(new Error("Network error during upload."));
    xhr.onabort = () => reject(new Error("Part upload aborted."));
    xhr.send(slice);
  });
}

async function putPartWithRetry(partUrl, slice, authHeader, onProgress, onRetry) {
  const maxAttempts = 4;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await putPartOnce(partUrl, slice, authHeader, onProgress);
    } catch (error) {
      lastError = error;
      if (!isTransientUploadError(error) || attempt === maxAttempts) throw error;
      if (typeof onRetry === "function") {
        onRetry(attempt, maxAttempts, error);
      }
      await sleep(350 * attempt * attempt);
    }
  }
  throw lastError;
}

/**
 * Upload one File via Worker → R2 multipart. Does NOT abort on failure (resume stays valid).
 * getAuthHeader() should return Bearer string or "".
 */
async function uploadFileMultipart({
  deliveryId,
  file,
  partSize,
  getAuthHeader,
  readJson,
  onProgress,
  onStatus,
}) {
  const authHeaders = (json) => {
    const headers = {};
    if (json) headers["content-type"] = "application/json";
    const auth = typeof getAuthHeader === "function" ? getAuthHeader() : "";
    if (auth) headers.Authorization = auth;
    return headers;
  };

  let resume = loadResumeFor(deliveryId, file);
  let fileId = resume?.fileId || null;
  let uploadURL = null;

  // Reuse the same file row + multipart uploadId on resume — do not create a duplicate D1 row.
  if (fileId && resume?.uploadId) {
    uploadURL = new URL("/api/files/" + fileId + "/upload", location.origin).toString();
  } else {
    const created = await fetch("/api/deliveries/" + deliveryId + "/files", {
      method: "POST",
      credentials: "include",
      headers: authHeaders(true),
      body: JSON.stringify({
        filename: file.name,
        fileBytes: file.size,
        contentType: file.type || "application/octet-stream",
      }),
    }).then(readJson);
    fileId = created.fileId;
    if (!fileId) throw new Error("File upload did not start.");
    uploadURL = created.uploadURL.startsWith("http")
      ? created.uploadURL
      : new URL(created.uploadURL, location.origin).toString();
    resume = null;
  }

  let uploadId = resume?.uploadId || null;
  let parts = Array.isArray(resume?.parts) ? resume.parts.slice() : [];
  let nextPart = parts.length ? Math.max(...parts.map((p) => p.partNumber)) + 1 : 1;
  let offset = (nextPart - 1) * partSize;
  if (offset > file.size) {
    offset = 0;
    nextPart = 1;
    parts = [];
    uploadId = null;
  }

  if (!uploadId) {
    if (onStatus) onStatus("Starting multipart…");
    const mpu = await fetch(
      uploadURL + "?action=mpu-create&fileBytes=" + encodeURIComponent(String(file.size))
        + "&contentType=" + encodeURIComponent(file.type || "application/octet-stream"),
      { method: "POST", credentials: "include", headers: authHeaders(false) },
    ).then(readJson);
    uploadId = mpu.uploadId;
    if (!uploadId) throw new Error("Multipart upload did not start.");
    parts = [];
    nextPart = 1;
    offset = 0;
    saveResumeFor(deliveryId, file, { uploadId, fileId, parts });
  } else if (onStatus) {
    onStatus("Resuming part " + nextPart);
  }

  const authHeader = (() => {
    const h = authHeaders(false);
    return h.Authorization || "";
  })();

  while (offset < file.size) {
    const end = Math.min(offset + partSize, file.size);
    const slice = file.slice(offset, end);
    // R2 requires non-final parts >= 5 MiB; partSize must satisfy that (enforced in ids.js).
    const partUrl = uploadURL
      + "?action=mpu-uploadpart&uploadId=" + encodeURIComponent(uploadId)
      + "&partNumber=" + String(nextPart);
    if (onStatus) onStatus("Uploading part " + nextPart + "…");
    const uploaded = await putPartWithRetry(
      partUrl,
      slice,
      authHeader,
      (loaded) => {
        if (!onProgress) return;
        onProgress((offset + loaded) / file.size);
      },
      (attempt, maxAttempts, error) => {
        if (onStatus) {
          onStatus(
            "Part " + nextPart + " retry " + attempt + "/" + (maxAttempts - 1)
              + " (" + String(error && error.message ? error.message : "error") + ")",
          );
        }
      },
    );
    if (!uploaded.etag) throw new Error("Part " + nextPart + " missing etag.");
    parts.push({ partNumber: uploaded.partNumber || nextPart, etag: uploaded.etag });
    saveResumeFor(deliveryId, file, { uploadId, fileId, parts });
    offset = end;
    nextPart += 1;
    if (onProgress) onProgress(offset / file.size);
  }

  if (onStatus) onStatus("Finalizing…");
  await fetch(
    uploadURL + "?action=mpu-complete&uploadId=" + encodeURIComponent(uploadId),
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders(true),
      body: JSON.stringify({ parts }),
    },
  ).then(readJson);
  clearResumeFor(deliveryId, file);
  if (onProgress) onProgress(1);
  return { fileId, uploadURL };
}

`;
}

/** Node-testable twin of the browser transient-error predicate. */
export function isTransientUploadError(err) {
  const msg = String(err && err.message ? err.message : err || "");
  if (/wrong password|owner password rejected|unauthorized|not found|invalid part|missing uploadid|empty part/i.test(msg)) {
    return false;
  }
  return /network error|timeout|timed out|HTTP 5\d\d|failed \(5\d\d\)|failed \(429\)|failed \(408\)|429|408|fetch failed|connection|ECONNRESET|temporarily/i.test(msg);
}

/** Shared ID + sanitizer helpers for ShowRunner Delivery. */

export const ID_PATTERN = /^[0-9a-f]{32}$/;

/** Worker inbound body ~100 MB; keep parts under that. R2 min non-final part is 5 MiB. */
export const PART_SIZE = 8 * 1024 * 1024;
/** Soft demo/mock caution — production R2 multipart has no app-level GB cap. */
export const MOCK_SOFT_MAX_BYTES = 8 * 1024 * 1024 * 1024;

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function cleanTitle(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 160);
}

export function cleanNote(value) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 4000);
}

export function cleanFilename(value) {
  if (typeof value !== "string") return "";
  const base = value.split(/[/\\]/).pop().trim();
  if (!base || base.length > 220) return "";
  return base;
}

export function cleanContentType(value) {
  if (typeof value !== "string") return "application/octet-stream";
  const cleaned = value.trim().slice(0, 120);
  if (!cleaned || cleaned.includes("\n") || cleaned.includes("\r")) {
    return "application/octet-stream";
  }
  return cleaned;
}

export function cleanBytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.floor(number);
}

/** ISO date YYYY-MM-DD or full ISO; empty clears. */
export function cleanExpiresAt(value) {
  if (value == null || value === "") return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `${raw}T23:59:59.000Z`;
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function formatBytes(n) {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toFixed(digits)} ${units[i]}`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function fileObjectKey(deliveryId, fileId) {
  return `deliveries/${deliveryId}/${fileId}`;
}

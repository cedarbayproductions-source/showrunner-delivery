#!/usr/bin/env node
/**
 * Local demo server for ShowRunner Delivery (no Cloudflare login).
 * In-memory D1-like storage + filesystem/media Map for multipart uploads.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webcrypto } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const dataDir = path.join(root, ".demo-data");
fs.mkdirSync(dataDir, { recursive: true });

globalThis.crypto ??= webcrypto;

const { default: worker } = await import(pathToFileURL(path.join(root, "src/index.js")).href);

class LocalDB {
  constructor(file) {
    this.file = file;
    this.data = {
      deliveries: [],
      files: [],
      unlock_attempts: [],
      owner_passkeys: [],
      webauthn_challenges: [],
      owner_account: [],
      owner_setup_tokens: [],
    };
    if (fs.existsSync(file)) {
      try {
        this.data = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        /* reset */
      }
    }
    this.data.deliveries ??= [];
    this.data.files ??= [];
    this.data.unlock_attempts ??= [];
    this.data.owner_passkeys ??= [];
    this.data.webauthn_challenges ??= [];
    this.data.owner_account ??= [];
    this.data.owner_setup_tokens ??= [];
  }
  save() {
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
  prepare(sql) {
    return new LocalStatement(this, sql);
  }
}

class LocalStatement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.params = [];
  }
  bind(...params) {
    this.params = params;
    return this;
  }
  async first() {
    const rows = await this.all();
    return rows.results[0] || null;
  }
  async run() {
    await this._exec();
    return { success: true };
  }
  async all() {
    const result = await this._exec();
    return { results: result || [] };
  }
  async _exec() {
    const sql = this.sql.replace(/\s+/g, " ").trim();
    const p = this.params;

    if (/^CREATE TABLE IF NOT EXISTS/i.test(sql) || /^ALTER TABLE/i.test(sql)) {
      return [];
    }

    if (/^INSERT INTO deliveries/i.test(sql)) {
      this.db.data.deliveries.push({
        id: p[0],
        title: p[1],
        note: p[2],
        expires_at: p[3],
        created_at: p[4],
        open_count: 0,
        first_opened_at: null,
        last_opened_at: null,
        password_hash: p[5],
        password_salt: p[6],
        password_iters: p[7],
      });
      this.db.save();
      return [];
    }

    if (/^UPDATE deliveries\s+SET title/i.test(sql)) {
      const row = this.db.data.deliveries.find((d) => d.id === p[6]);
      if (row) {
        row.title = p[0];
        row.note = p[1];
        row.expires_at = p[2];
        row.password_hash = p[3];
        row.password_salt = p[4];
        row.password_iters = p[5];
        this.db.save();
      }
      return [];
    }

    if (/^UPDATE deliveries\s+SET first_opened_at/i.test(sql)) {
      const row = this.db.data.deliveries.find((d) => d.id === p[2]);
      if (row) {
        row.first_opened_at = row.first_opened_at || p[0];
        row.last_opened_at = p[1];
        row.open_count = (Number(row.open_count) || 0) + 1;
        this.db.save();
      }
      return [];
    }

    if (/^INSERT INTO files/i.test(sql)) {
      this.db.data.files.push({
        id: p[0],
        delivery_id: p[1],
        filename: p[2],
        content_type: p[3],
        size_bytes: p[4],
        r2_key: p[5],
        ready: 0,
        download_count: 0,
        created_at: p[6],
      });
      this.db.save();
      return [];
    }

    if (/^UPDATE files SET ready = 1, size_bytes/i.test(sql)) {
      const row = this.db.data.files.find((f) => f.id === p[1]);
      if (row) {
        row.ready = 1;
        row.size_bytes = p[0];
        this.db.save();
      }
      return [];
    }

    if (/^UPDATE files SET download_count/i.test(sql)) {
      const row = this.db.data.files.find((f) => f.id === p[0]);
      if (row) {
        row.download_count = (Number(row.download_count) || 0) + 1;
        this.db.save();
      }
      return [];
    }

    if (/^DELETE FROM files WHERE delivery_id/i.test(sql)) {
      this.db.data.files = this.db.data.files.filter((f) => f.delivery_id !== p[0]);
      this.db.save();
      return [];
    }

    if (/^DELETE FROM deliveries WHERE id/i.test(sql)) {
      this.db.data.deliveries = this.db.data.deliveries.filter((d) => d.id !== p[0]);
      this.db.save();
      return [];
    }

    if (/^DELETE FROM unlock_attempts WHERE key/i.test(sql)) {
      this.db.data.unlock_attempts = this.db.data.unlock_attempts.filter((r) => r.key !== p[0]);
      this.db.save();
      return [];
    }

    if (/^INSERT OR REPLACE INTO unlock_attempts/i.test(sql)) {
      // VALUES (?, 1, ?) → key, window_start
      const idx = this.db.data.unlock_attempts.findIndex((r) => r.key === p[0]);
      const row = { key: p[0], count: 1, window_start: p[1] };
      if (idx >= 0) this.db.data.unlock_attempts[idx] = row;
      else this.db.data.unlock_attempts.push(row);
      this.db.save();
      return [];
    }

    if (/^UPDATE unlock_attempts SET count/i.test(sql)) {
      const row = this.db.data.unlock_attempts.find((r) => r.key === p[0]);
      if (row) {
        row.count = (Number(row.count) || 0) + 1;
        this.db.save();
      }
      return [];
    }

    if (/^SELECT \* FROM deliveries WHERE id/i.test(sql)) {
      return this.db.data.deliveries.filter((d) => d.id === p[0]);
    }

    if (/^SELECT \* FROM files WHERE id/i.test(sql)) {
      return this.db.data.files.filter((f) => f.id === p[0]);
    }

    if (/^SELECT \* FROM files WHERE delivery_id/i.test(sql)) {
      return this.db.data.files
        .filter((f) => f.delivery_id === p[0])
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    }

    if (/^SELECT count, window_start FROM unlock_attempts/i.test(sql)) {
      return this.db.data.unlock_attempts.filter((r) => r.key === p[0]);
    }

    if (/SELECT d\.\*.*FROM deliveries d/i.test(sql) || /FROM deliveries d\s+ORDER/i.test(sql)) {
      return this.db.data.deliveries
        .slice()
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 50)
        .map((d) => ({
          ...d,
          file_count: this.db.data.files.filter((f) => f.delivery_id === d.id && f.ready).length,
        }));
    }

    if (/^INSERT INTO webauthn_challenges/i.test(sql)) {
      this.db.data.webauthn_challenges.push({
        id: p[0],
        challenge: p[1],
        purpose: p[2],
        expires_at: p[3],
        created_at: p[4],
      });
      this.db.save();
      return [];
    }

    if (/^SELECT \* FROM webauthn_challenges WHERE purpose/i.test(sql)) {
      return this.db.data.webauthn_challenges.filter((r) => r.purpose === p[0]);
    }

    if (/^SELECT \* FROM webauthn_challenges WHERE challenge/i.test(sql)) {
      return this.db.data.webauthn_challenges.filter(
        (r) => r.challenge === p[0] && r.purpose === p[1],
      );
    }

    if (/^DELETE FROM webauthn_challenges WHERE id/i.test(sql)) {
      this.db.data.webauthn_challenges = this.db.data.webauthn_challenges.filter((r) => r.id !== p[0]);
      this.db.save();
      return [];
    }

    if (/^DELETE FROM webauthn_challenges WHERE expires_at/i.test(sql)) {
      this.db.data.webauthn_challenges = this.db.data.webauthn_challenges.filter(
        (r) => String(r.expires_at) >= String(p[0]),
      );
      this.db.save();
      return [];
    }

    if (/^INSERT INTO owner_passkeys/i.test(sql)) {
      this.db.data.owner_passkeys.push({
        id: p[0],
        credential_id: p[1],
        public_key_spki: p[2],
        sign_count: p[3],
        transports: p[4],
        device_name: p[5],
        created_at: p[6],
        last_used_at: p[7],
      });
      this.db.save();
      return [];
    }

    if (/^SELECT \* FROM owner_passkeys ORDER BY created_at DESC/i.test(sql)) {
      return this.db.data.owner_passkeys
        .slice()
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }

    if (/^SELECT id FROM owner_passkeys WHERE credential_id/i.test(sql)
      || /^SELECT \* FROM owner_passkeys WHERE credential_id/i.test(sql)) {
      return this.db.data.owner_passkeys.filter((r) => r.credential_id === p[0]);
    }

    if (/^UPDATE owner_passkeys SET sign_count/i.test(sql)) {
      const row = this.db.data.owner_passkeys.find((r) => r.id === p[2]);
      if (row) {
        row.sign_count = p[0];
        row.last_used_at = p[1];
        this.db.save();
      }
      return [];
    }

    if (/^DELETE FROM owner_passkeys WHERE id/i.test(sql)) {
      this.db.data.owner_passkeys = this.db.data.owner_passkeys.filter((r) => r.id !== p[0]);
      this.db.save();
      return [];
    }

    if (/^SELECT COUNT\(\*\) AS c FROM owner_passkeys/i.test(sql)) {
      return [{ c: this.db.data.owner_passkeys.length }];
    }

    if (/^SELECT \* FROM owner_account WHERE id/i.test(sql)) {
      return this.db.data.owner_account.filter((r) => r.id === p[0]);
    }

    if (/^INSERT INTO owner_account/i.test(sql)) {
      this.db.data.owner_account.push({
        id: p[0],
        password_hash: p[1],
        password_salt: p[2],
        password_iters: p[3],
        created_at: p[4],
        updated_at: p[5],
      });
      this.db.save();
      return [];
    }

    if (/^UPDATE owner_account\s+SET password_hash/i.test(sql)) {
      const row = this.db.data.owner_account.find((r) => r.id === p[4]);
      if (row) {
        row.password_hash = p[0];
        row.password_salt = p[1];
        row.password_iters = p[2];
        row.updated_at = p[3];
        this.db.save();
      }
      return [];
    }

    if (/^DELETE FROM owner_setup_tokens WHERE used_at IS NULL/i.test(sql)) {
      this.db.data.owner_setup_tokens = this.db.data.owner_setup_tokens.filter((r) => r.used_at);
      this.db.save();
      return [];
    }

    if (/^INSERT INTO owner_setup_tokens/i.test(sql)) {
      this.db.data.owner_setup_tokens.push({
        id: p[0],
        token_hash: p[1],
        expires_at: p[2],
        used_at: null,
        created_at: p[3],
      });
      this.db.save();
      return [];
    }

    if (/^SELECT \* FROM owner_setup_tokens WHERE token_hash/i.test(sql)) {
      return this.db.data.owner_setup_tokens.filter((r) => r.token_hash === p[0]);
    }

    if (/^UPDATE owner_setup_tokens SET used_at/i.test(sql)) {
      const row = this.db.data.owner_setup_tokens.find((r) => r.id === p[1]);
      if (row) {
        row.used_at = p[0];
        this.db.save();
      }
      return [];
    }

    console.warn("Unhandled SQL in local demo:", sql.slice(0, 120));
    return [];
  }
}

const dbFile = path.join(dataDir, process.env.DEMO_DB_FILE || "db.json");
if (process.env.DEMO_RESET === "1" && fs.existsSync(dbFile)) {
  fs.unlinkSync(dbFile);
}
const db = new LocalDB(dbFile);
const env = {
  MOCK_MODE: "1",
  DB: db,
  __memoryMedia: new Map(),
  __mpu: new Map(),
};
if (process.env.OWNER_API_TOKEN) env.OWNER_API_TOKEN = process.env.OWNER_API_TOKEN;
if (process.env.UPLOAD_SECRET) env.UPLOAD_SECRET = process.env.UPLOAD_SECRET;
if (process.env.DOWNLOAD_TOKEN_SECRET) {
  env.DOWNLOAD_TOKEN_SECRET = process.env.DOWNLOAD_TOKEN_SECRET;
}

const port = Number(process.env.PORT) || 8788;
const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuf = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v == null) continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
    }
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyBuf,
    });
    const response = await worker.fetch(request, env);
    res.statusCode = response.status;
    const setCookies = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") return;
      res.setHeader(key, value);
    });
    if (setCookies.length) {
      res.setHeader("set-cookie", setCookies);
    } else {
      const single = response.headers.get("set-cookie");
      if (single) res.setHeader("set-cookie", single);
    }
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (error) {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Demo failed." }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`ShowRunner Delivery demo → http://127.0.0.1:${port}`);
});

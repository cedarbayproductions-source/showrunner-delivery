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
);

CREATE INDEX IF NOT EXISTS deliveries_by_created ON deliveries (created_at DESC);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (delivery_id) REFERENCES deliveries(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS files_by_delivery ON files (delivery_id, created_at);

-- In-memory rate limits are preferred in the Worker; this table backs durable counters
-- across isolates when needed (password unlock attempts).
CREATE TABLE IF NOT EXISTS unlock_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);

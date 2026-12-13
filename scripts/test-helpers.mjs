import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

export function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function readJson(res) {
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text || "{}");
  } catch {
    /* ignore */
  }
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}: ${text.slice(0, 200)}`);
  return body;
}

export async function findPort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

export async function startDemo() {
  const port = await findPort();
  const child = spawn(process.execPath, ["scripts/local-demo.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DEMO_RESET: "1",
      DEMO_DB_FILE: `db-test-${port}.json`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 40; i++) {
    if (child.exitCode != null) {
      throw new Error(`Demo exited early (${child.exitCode}): ${stderr}`);
    }
    try {
      const res = await fetch(base + "/");
      if (res.ok) return { base, child, stop: () => child.kill("SIGTERM") };
    } catch {
      /* retry */
    }
    await wait(150);
  }
  child.kill("SIGTERM");
  throw new Error("Demo server did not become ready.");
}

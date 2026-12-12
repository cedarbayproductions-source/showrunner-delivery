#!/usr/bin/env bash
# First-time Cloudflare deploy for ShowRunner Delivery.
# Safe to re-run. Does NOT touch showrunner-cut-review.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if [[ ! -x node_modules/.bin/wrangler ]]; then
  npm install
fi

WRANGLER=(npx wrangler)

if ! "${WRANGLER[@]}" whoami >/dev/null 2>&1; then
  echo "Cloudflare login required."
  "${WRANGLER[@]}" login
fi

# D1
if grep -q 'REPLACE_WITH_D1_DATABASE_ID\|# \[\[d1_databases\]\]' wrangler.toml; then
  echo "Creating D1 database showrunner-delivery…"
  CREATE_OUT="$("${WRANGLER[@]}" d1 create showrunner-delivery 2>&1 || true)"
  echo "$CREATE_OUT"
  DB_ID="$(printf '%s\n' "$CREATE_OUT" | sed -n 's/.*database_id = "\([^"]*\)".*/\1/p' | head -1)"
  if [[ -z "$DB_ID" ]]; then
    DB_ID="$(printf '%s\n' "$CREATE_OUT" | grep -oE '[0-9a-f-]{36}' | head -1 || true)"
  fi
  if [[ -n "$DB_ID" ]]; then
    python3 - "$DB_ID" <<'PY'
import pathlib, sys
db_id = sys.argv[1]
text = pathlib.Path("wrangler.toml").read_text()
block = f'''[[d1_databases]]
binding = "DB"
database_name = "showrunner-delivery"
database_id = "{db_id}"
migrations_dir = "migrations"
'''
if "[[d1_databases]]" in text and "REPLACE_WITH_D1_DATABASE_ID" in text:
    text = text.replace(
        '''# [[d1_databases]]
# binding = "DB"
# database_name = "showrunner-delivery"
# database_id = "REPLACE_WITH_D1_DATABASE_ID"
# migrations_dir = "migrations"''',
        block.strip(),
    )
elif "REPLACE_WITH_D1_DATABASE_ID" in text:
    text = text.replace("REPLACE_WITH_D1_DATABASE_ID", db_id)
elif "[[d1_databases]]" not in text:
    text = text.rstrip() + "\n\n" + block
pathlib.Path("wrangler.toml").write_text(text)
print(f"D1 id {db_id} written to wrangler.toml")
PY
  fi
fi

# R2
if ! grep -q '^\[\[r2_buckets\]\]' wrangler.toml; then
  echo "Creating R2 bucket showrunner-delivery-media…"
  "${WRANGLER[@]}" r2 bucket create showrunner-delivery-media 2>/dev/null || true
  python3 <<'PY'
import pathlib
text = pathlib.Path("wrangler.toml").read_text()
block = '''[[r2_buckets]]
binding = "MEDIA"
bucket_name = "showrunner-delivery-media"
'''
if "[[r2_buckets]]" not in text.replace("# [[r2_buckets]]", ""):
    text = text.replace(
        '''# [[r2_buckets]]
# binding = "MEDIA"
# bucket_name = "showrunner-delivery-media"''',
        block.strip(),
    )
    if "[[r2_buckets]]" not in text or text.count("[[r2_buckets]]") == text.count("# [[r2_buckets]]"):
        text = text.rstrip() + "\n\n" + block
    pathlib.Path("wrangler.toml").write_text(text)
print("R2 binding added")
PY
fi

"${WRANGLER[@]}" d1 migrations apply showrunner-delivery --remote || true

echo
echo "Secrets (set once — do not commit):"
echo "  npx wrangler secret put OWNER_API_TOKEN         # machine upload API + owner Bearer"
echo "  npx wrangler secret put UPLOAD_SECRET           # optional alias for owner Bearer (Cut Review style)"
echo "  npx wrangler secret put DOWNLOAD_TOKEN_SECRET   # HMAC for short-lived download tokens (recommended)"
echo
echo "Keep D1/R2 bindings in your local production wrangler.toml; repo template stays commented."
echo "After smoke tests set MOCK_MODE = \"0\" if you use that flag for anything else (R2 is always used for files)."
echo

"${WRANGLER[@]}" deploy | tee /tmp/showrunner-delivery-deploy.txt
grep -oE 'https://[a-z0-9.-]+\.workers\.dev' /tmp/showrunner-delivery-deploy.txt | head -1 || true

# ShowRunner Delivery

Upload **full-resolution files**, get one unguessable share link, recipients **download only**.

This is a **separate** Cloudflare Worker / R2 / D1 / URL from [ShowRunner Cut Review](https://github.com/cedarbayproductions-source/showrunner-cut-review). Recipients never see review UI.

UI matches the ShowRunner **Show Brief** look (dark charcoal canvas, gold kicker with brand in a `text-transform: none` span so it always displays **ShowRunner**, “Delivery” still uppercased by the kicker, all-caps titles, gold primary / bordered secondary buttons). Mobile-first. Recipient `/d/{id}` titles and link previews use `{title} · ShowRunner Delivery`. Brand spelling and on-screen casing are always **ShowRunner** (capital S and R) — never all-caps via CSS.

## Surfaces

| Route | Purpose |
| --- | --- |
| `/` | Owner home — **Password** and/or **passkey** (Face ID / Touch ID), **drop/pick files** (chunked upload + progress), optional title + share password, copy `/d/{id}` when done, recent list |
| `/o/{id}` | Owner page — Password / passkey, drop multi-GB files (multipart + resume), copy `/d/{id}`, open counts, delete |
| `/d/{id}` | Recipient — file list + Download (share-password gate when set) |
| `/d/{id}/unlock` | POST share password → HttpOnly unlock cookie + short-lived download tokens |
| `/d/{id}/files/{fileId}/download` | Stream from R2 (requires unlock cookie or `?token=` when password-protected) |
| `/api/v1/*` | Machine upload API (`OWNER_API_TOKEN`) for Cut Review / Mac helper |

Ids are 32 hex chars (unguessable). Owner UI uses a **human-chosen Password** (PBKDF2 in D1, min 8 chars) that sets an HttpOnly `sr_owner` session (~14 days). Optional **passkeys** (Face ID / Touch ID). Machine `/api/v1/*` stays **Bearer `OWNER_API_TOKEN`** for Cut Review / Mac helper — that token is **not** what editors type.

### First-time Password setup (James)

1. Deploy worker mints a one-time link (15 minutes, single use):  
   `POST /api/v1/owner/setup-link` with `Authorization: Bearer <OWNER_API_TOKEN>`  
   or `npm run mint-setup-link -- --base https://….workers.dev --token "$OWNER_API_TOKEN"`
2. Open the printed `/setup/…` URL on your phone or Mac.
3. Choose a Password you can remember → **Save Password** (you land signed in).
4. Later visits: type that **Password** → **Sign in** (or **Sign in with passkey** after you add one).  
   Use **Change password** when already signed in. Machine Bearer stays for Cut Review / helper.

## Quick local demo

```bash
npm install
npm test
npm run demo
# → http://127.0.0.1:8788
```

Mock/demo stores data under `.demo-data/` and multipart parts in memory.

## Deploy to Cloudflare (James / desktop deploy worker)

Do this once on a machine logged into the right Cloudflare account. Safe to re-run. **Do not** deploy into `showrunner-cut-review`.

### A. First deploy

```bash
cd ~/Desktop/showrunner-delivery   # or wherever you clone
npm install
./deploy.sh
```

`deploy.sh` will:

1. `wrangler login` if needed  
2. Create D1 `showrunner-delivery` + R2 `showrunner-delivery-media` and write IDs into **local** `wrangler.toml`  
3. Apply D1 migrations  
4. `wrangler deploy` → prints a `*.workers.dev` URL  

**Repo convention (same as Cut Review):** the committed `wrangler.toml` keeps `[[d1_databases]]` / `[[r2_buckets]]` **commented**. James keeps a local production file with real IDs (stash before `git pull`, restore after). Never commit production bindings.

### B. Secrets / bindings James must create

| Binding / secret | How | Required |
| --- | --- | --- |
| D1 `DB` → database `showrunner-delivery` | `deploy.sh` or Dashboard | Yes |
| R2 `MEDIA` → bucket `showrunner-delivery-media` | `deploy.sh` or Dashboard | Yes |
| `OWNER_API_TOKEN` | `npx wrangler secret put OWNER_API_TOKEN` | Yes for machine API + owner UI Password |
| `UPLOAD_SECRET` | `npx wrangler secret put UPLOAD_SECRET` | Optional alias if `OWNER_API_TOKEN` unset (same Password in the UI) |
| `DOWNLOAD_TOKEN_SECRET` | `npx wrangler secret put DOWNLOAD_TOKEN_SECRET` | Recommended (HMAC for download tokens; falls back to API token) |
| `MOCK_MODE` var | `wrangler.toml` `[vars]` | Demo default `"1"`; fine for R2-backed smoke — files always go to R2/multipart |

Redeploy after secrets:

```bash
git stash push -m "local wrangler" -- wrangler.toml   # if needed
git pull
git stash pop
npx wrangler d1 migrations apply showrunner-delivery --remote
npx wrangler deploy
```

Desktop deploy worker (`bc-0649df32`) can run the same steps once the clone + local wrangler bindings exist.

## Password-protected deliveries

- Owner sets an optional password at create (UI or API). Stored as **PBKDF2-SHA256** (100k iters; Workers Web Crypto max) + random salt — never plaintext.  
- Recipient `/d/{id}` shows a simple password gate before the file list.  
- Unlock is rate-limited (8 attempts / 15 minutes per IP + delivery).  
- After unlock: HttpOnly cookie for the page + **short-lived signed download tokens** (HMAC, ~15 min) on each Download URL.  
- Download endpoints enforce cookie **or** `?token=` server-side — guessing `/download` without unlock fails with 401.

## Machine upload API

Authenticate every `/api/v1/*` call:

```http
Authorization: Bearer <OWNER_API_TOKEN>
Content-Type: application/json
```

Base URL = your Worker (`https://showrunner-delivery.<account>.workers.dev`).

### Create delivery

`POST /api/v1/deliveries`

```json
{
  "title": "LAUNCHPAD MASTER 12 12 26",
  "note": "Full res for finishing",
  "expiresAt": "2026-12-31",
  "password": "optional-share-password"
}
```

Response `201`:

```json
{
  "id": "…32 hex…",
  "shareUrl": "https://…/d/…",
  "ownerUrl": "https://…/o/…",
  "passwordProtected": true,
  "title": "…",
  "expiresAt": "2026-12-31T23:59:59.000Z"
}
```

### Update title / password / expiry

`PATCH /api/v1/deliveries/{id}`

```json
{
  "title": "New title",
  "note": "…",
  "expiresAt": null,
  "password": "new-password"
}
```

Set `"password": ""` or `null` to clear protection.

### Init chunked file upload

`POST /api/v1/deliveries/{id}/files`

```json
{
  "filename": "show_master.mov",
  "fileBytes": 12884901888,
  "contentType": "video/quicktime"
}
```

Response `201`:

```json
{
  "fileId": "…",
  "uploadURL": "https://…/api/v1/files/{fileId}/upload",
  "multipart": true,
  "shareUrl": "https://…/d/…"
}
```

### Multipart parts (multi-GB)

Worker body limit is ~100 MB — use parts (≈8 MiB in the browser UI; 5 MiB–90 MiB is fine).

1. **Create**  
   `POST {uploadURL}?action=mpu-create&fileBytes=…&contentType=…`  
   → `{ "uploadId", "key" }`

2. **Upload part**  
   `PUT {uploadURL}?action=mpu-uploadpart&uploadId=…&partNumber=N`  
   Body = raw bytes · Response `{ "partNumber", "etag" }`

3. **Complete**  
   `POST {uploadURL}?action=mpu-complete&uploadId=…`  
   ```json
   { "parts": [ { "partNumber": 1, "etag": "…" }, … ] }
   ```  
   → `{ "ok": true, "shareUrl": "…" }`

4. **Abort** (optional)  
   `DELETE {uploadURL}?action=mpu-abort&uploadId=…`

### Get / delete

- `GET /api/v1/deliveries/{id}` — delivery + files + download counts  
- `DELETE /api/v1/deliveries/{id}` — removes D1 rows + R2 objects  

### Example (shell)

```bash
TOKEN=…
BASE=https://showrunner-delivery.example.workers.dev

curl -sS -X POST "$BASE/api/v1/deliveries" \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"title":"Test delivery","password":"x"}'
```

Cut Review / Mac helper can call this later to create a delivery, stream chunks, and paste `shareUrl` into Messages.

## Owner browser API (same auth)

Owner UI: enter **Password** (remembered in the browser). Machine clients still send `Authorization: Bearer …` with the same secret value on:

- `POST /api/deliveries` · `GET /api/deliveries`  
- `POST /api/deliveries/{id}/files` · multipart on `/api/files/{fileId}/upload`  
- `POST /o/{id}/delete` with `{ "confirmId": "{id}" }`  
- `GET /o/{id}/state`

## Tests

```bash
npm test                 # crypto + multipart + password gate + delete
npm run test:multipart
npm run test:recipient
```

## Product notes

- Separate Worker name: `showrunner-delivery`  
- Separate R2: `showrunner-delivery-media`  
- Separate D1: `showrunner-delivery`  
- Do not push changes into `showrunner-cut-review`  

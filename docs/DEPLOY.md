# Deploying Sunrise Repairs API

> **Live:** Not deployed · **Host:** None configured · **Auto-deploy:** None configured

This project is currently a local/demo API. There is no `vercel.json`, `render.yaml`, `Dockerfile`, or deployment workflow, and no host or subdomain has been chosen. This document records the requirements and runbooks for when a host is selected. For local development, see [SETUP.md](SETUP.md).

---

## 1. Production Topology & Resource Limits

The runtime is one Node.js process plus one SQLite file. It is **not** suitable for serverless platforms with ephemeral read-only filesystems (such as Vercel functions) or for multiple replicas without redesigning persistence (see ADR-01 and ADR-02 in [DECISIONS.md](DECISIONS.md)).

| Component | Requirement / Recommended | Region & Runtime | Configured Limits / Quotas |
|---|---|---|---|
| Application process | Long-running Node.js ≥ 22.13 host (e.g. Render web service, Railway, VPS with systemd); **none selected yet** | Single process, **one instance only** | `npm start` (`preflight` + `src/server.js`); no build step, zero npm dependencies; default `PORT=3000`, `HOST=127.0.0.1`; graceful shutdown fallback 5 s |
| SQLite database | Persistent writable disk/volume mounted into the host; set `DB_PATH` to a file on it | Same instance as the app | WAL mode + `busy_timeout = 5000` ms + foreign keys ON; creates/seed 126 slots (14 days × 9/day) on boot; creates `-wal` and `-shm` sidecars; not safe on object storage or unsupported network filesystems |
| TLS / reverse proxy | Platform edge proxy or operator-managed proxy (nginx/Caddy/etc.) | Operator responsibility | App serves plain HTTP only; no TLS, CORS, or security headers inside Node |
| DNS / custom domain | None configured; no subdomain chosen | — | Do not run DNS/subdomain scripts without explicit user confirmation |
| API docs CDN | Browser loads Scalar from `https://cdn.jsdelivr.net` for `/api-docs` | Client-side only | `/openapi.json` is self-contained; `/api-docs` needs CDN access or a relaxed CSP for jsDelivr |
| Automated maintenance | GitHub-hosted Actions runners for `.github/workflows/*` | Repository automation | CI, CodeQL, Gitleaks, dependency review, labeler, Renovate, release, maintenance report, repo traffic |

---

## 2. Production Environment Variables

The app requires **no secrets**. Configure variables in the host dashboard or process environment (the app does not read `.env` files). Full names are listed in [`.env.example`](../.env.example).

| Variable | Required | Production Guidance | Notes |
|---|---|---|---|
| `PORT` | No | Often injected by the host; otherwise set to a free port | Default `3000`; parsed with `Number()` and not validated with a friendly message |
| `HOST` | No | Set `0.0.0.0` only inside a container or behind a reverse proxy/platform router; otherwise keep `127.0.0.1` | Default `127.0.0.1`; binding publicly without TLS exposes plain HTTP |
| `DB_PATH` | No (strongly recommended to set) | Absolute path on the persistent disk, e.g. `/var/data/sunrise.db` | Default `./data/sunrise.db` resolves inside the repo checkout and may be lost on redeploy/ephemeral hosts; parent directories are created automatically if writable |

- Environment variables are read once at process start; restart/redeploy after changing them.
- Never commit `.env` files or host credentials. The app itself needs no API keys; repository automation secrets are configured separately in GitHub Actions by the setup toolkit script (never stored in the repo).
- If you use a proxy, make sure it forwards `Content-Type`, `Idempotency-Key`, `Allow`, `Idempotent-Replay`, and `Cache-Control` headers and does not cache `/health` (the app returns `Cache-Control: no-store`).

---

## 3. First-Time Deploy

No provider is configured, so these steps have **not** been executed. They are the checklist for a chosen host:

1. **Pick a host with a persistent disk and a long-running Node 22.13+ process.** Serverless platforms that freeze or discard local files are unsuitable because bookings and idempotency state live in the SQLite file. Keep the process to **one instance/replica**; two instances on separate disks would diverge, and sharing one SQLite file across machines is not supported by this design.
2. **Provision and mount the persistent volume**, owned/writable by the runtime user. Budget for the database file plus `-wal` and `-shm` sidecars and normal growth as bookings accumulate (rows are never deleted).
3. **Set environment variables:** `DB_PATH` to a file on the persistent disk (recommended absolute path), `PORT` if the host requires one, and `HOST=0.0.0.0` only if the platform needs the process bound beyond loopback behind its proxy.
4. **Start command:** `npm start`. No runtime install or build is needed (zero dependencies; hosts may still run `npm install` harmlessly). There is no migration command — `src/db.js` applies `CREATE TABLE/INDEX IF NOT EXISTS` and seeds the 14-day IST horizon on boot.
5. **Health check:** configure the host/proxy health check path to `GET /health` and expect HTTP `200` with `status: "ok"` and `checks.database: "ok"`. Avoid date-sensitive paths for liveness probes.
6. **Enable restart-on-failure** and give the process a graceful stop window of at least **5 seconds** for `SIGTERM` handling.
7. **Terminate TLS and add security headers at the proxy/edge** (see Section 5). Do not expose plain HTTP on the public internet. If browser clients from other origins will call the API, configure CORS at the proxy; the app sets no CORS headers.
8. **DNS/subdomain:** not configured. DNS changes through the toolkit scripts require explicit confirmation from the user before running.
9. **Container path (optional, not included):** if a container host is chosen, write a minimal Node 22.13+ image, mount the persistent volume at `DB_PATH`, run `npm start`, expose the port, and run a single replica. The release workflow only builds/pushes GHCR when a root `Dockerfile` exists, so it is dormant until one is added.

No deployment script has been run for this repository; verify any real deployment with Section 6 before announcing a URL.

---

## 4. Zero-Downtime Migrations & Backups

### Schema migrations
- **Current version (1.0.0):** no migration runner or schema version table. `src/db.js` runs idempotent DDL at every startup:
  - `CREATE TABLE IF NOT EXISTS slots (...)`, `CREATE TABLE IF NOT EXISTS bookings (...)`
  - `CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking_per_slot ...`
  - `CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_idempotency_key ...`
- **Deploying with one instance:** a normal restart applies the idempotent schema and seeds any missing slot dates via `INSERT OR IGNORE`; existing bookings are kept. Brief downtime during restart is expected on a single-instance host.
- **Future schema changes:** use expand-and-contract so old and new code can both run during a rollout — add nullable/new tables or columns first, backfill and switch reads/writes, then remove old columns in a later release. Never rename/drop columns in the same release that introduces the new code. For true zero-downtime multi-instance migrations, move to PostgreSQL first (ADR-01/02).
- **Backup before any destructive schema change.** The partial unique indexes are load-bearing; never drop `one_active_booking_per_slot` or `one_booking_per_idempotency_key` in production.

### Backups
- No automated backup is included. The operator/host must configure persistent-disk snapshots or scheduled backups.
- Safe manual backup: stop the process gracefully (`SIGTERM` closes the database), then copy the database file together with any `-wal` and `-shm` sidecars to off-host storage. If an online backup is required, use SQLite's backup mechanism/tooling available on the host; do not copy only the main `.db` file while writes are in flight.
- Restore procedure: stop the process, place the backed-up database file (and remove stale `-wal`/`-shm` files from the previous data directory) at `DB_PATH`, start the process, then run the Section 6 smoke checks. Verify `/health` sees `checks.database: "ok"` and `/slots` returns the expected dates.

---

## 5. Custom Domain & Security Headers

- **No custom domain or subdomain is wired.** No DNS records were changed. Any subdomain/CNAME change requires explicit user confirmation and is not automated here.
- **No security headers or TLS are set by the Node process.** Put them at the platform edge or reverse proxy:
  - `Strict-Transport-Security` (only on HTTPS, with adequate max-age)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy` (restrict unnecessary browser features)
  - Optional CSP for `/api-docs`: it loads the Scalar script from `https://cdn.jsdelivr.net`, so either allow jsDelivr in script-src or self-host the viewer. `/openapi.json` has no external dependencies.
- **CORS:** none configured. Cross-origin browser calls fail unless the proxy adds CORS headers; the public API is aimed at curl/server-to-server clients.
- **TLS:** terminate HTTPS at the proxy/edge and forward plain HTTP to the app over a private/loopback path. Do not set `HOST=0.0.0.0` on a host with a public network interface and no firewall.
- **Proxy header forwarding:** pass `Content-Type`, `Idempotency-Key`, and preserve response headers `Allow`, `Idempotent-Replay`, and `Cache-Control: no-store` on `/health`.

---

## 6. Post-Deploy Smoke Verification

Run these against the real deployment (replace `BASE_URL`); none have been run yet because no deployment exists. Use a real IST date within today…today+13 days for slot checks.

```bash
BASE_URL="https://your-host.example"

# 1. Health must return 200, status ok, database ok, Cache-Control: no-store
curl -fsS -D - "$BASE_URL/health"

# 2. Service index lists the endpoints
curl -fsS "$BASE_URL/"

# 3. Free slots for a valid date in the 14-day IST window (YYYY-MM-DD)
curl -fsS "$BASE_URL/slots?date=YYYY-MM-DD"

# 4. OpenAPI 3.1 spec contains every route
curl -fsS "$BASE_URL/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(j.openapi, Object.keys(j.paths).join(', '))})"

# 5. Interactive viewer HTML
curl -fsS -o /dev/null -w "%{http_code} %{content_type}\n" "$BASE_URL/api-docs"

# 6. Bad input returns structured 400 (missing phone)
curl -s -o - -w "\nHTTP %{http_code}\n" -X POST "$BASE_URL/bookings" \
  -H "Content-Type: application/json" \
  -d '{"slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil"}'

# 7. If a reverse proxy supplies security headers, confirm they are present
curl -sI "$BASE_URL/health" | grep -iE "strict-transport-security|x-frame-options|x-content-type-options|referrer-policy"
```

- [ ] `/health` returns `200` with `status: "ok"`, `checks.database: "ok"`, and `Cache-Control: no-store`
- [ ] `/` lists endpoints; `/openapi.json` reports `openapi 3.1.0` with all seven paths (`/`, `/health`, `/slots`, `/bookings`, `/bookings/{id}`, `/openapi.json`, `/api-docs`); `/api-docs` returns `200` HTML pointing at `/openapi.json`
- [ ] In-window date returns slots (up to 9 per day); out-of-window date (e.g. `2030-01-01`) returns `400 DATE_OUT_OF_RANGE`
- [ ] Invalid booking input returns structured JSON with the expected status (missing phone → `400 INVALID_PHONE`, `field: "phone"`)
- [ ] TLS certificate is valid and proxy security headers appear on responses (when a proxy is configured)
- [ ] Restart persistence check (staging/disposable database): create a booking, restart the service, confirm the booking's slot is still unavailable; cancel it and confirm the slot becomes free again
- [ ] Exactly one instance is running; persistent disk is mounted and writable; `/api-docs` CDN access is allowed by CSP if a CSP is enforced
- [ ] Optional write smoke (staging only): book a slot with an `Idempotency-Key`, replay the same request (`200` + `Idempotent-Replay: true`), cancel the booking, and rebook the freed slot

---

## 7. Rollback Procedure

| Layer | Rollback Action |
|---|---|
| **Application** | Redeploy the last known-good commit SHA through the host, or revert the bad commit on `main` with a normal revert commit and let CI run. Never force-push or `git reset --hard` on `main`. Record the rollback SHA and reason in a commit/PR. |
| **Database/schema** | v1.0.0 has no destructive migrations. If data corruption is suspected, stop the process and restore the latest backup at `DB_PATH` (removing stale `-wal`/`-shm` sidecars), then start and verify with Section 6. Future schema changes must follow expand-and-contract with a backup first. |
| **Proxy/DNS** | Restore the previous proxy config/deployment. DNS is not configured yet; if added later, rollback requires reverting the DNS record and respecting TTL propagation. |

---

## 8. Incident & Quota Runbooks

| Incident | Immediate Action |
|---|---|
| `/health` returns `503` with `checks.database: "error"` | Inspect the host process and persistent disk: verify `DB_PATH` exists and is writable, disk is not full, and file permissions are correct. Check server logs for the underlying error (details are not exposed in the health response), fix the cause, restart, and re-run smoke checks. |
| SQLite `database is locked` / `SQLITE_BUSY` / slow writes | Confirm only **one** app instance and no backup/VACUUM job is holding a long write transaction. Confirm `DB_PATH` is on a local persistent disk, not network storage. `busy_timeout` is 5000 ms; retry clients with the same `Idempotency-Key`. Repeated contention under load is the trigger to migrate to PostgreSQL (ADR-01). |
| Disk full or database cannot be opened | Free persistent-disk space (check `-wal` growth and snapshots), verify `DB_PATH` parent directory is writable, restart. If the file is corrupt, restore the newest backup and inspect logs. |
| Next day's slots missing after midnight IST | Slots are seeded only at startup; restart the process. Startup uses `INSERT OR IGNORE`, so existing slots and bookings are preserved while missing days are added. |
| Suspected double-booking or booking invariant breach | Inspect the indexes in SQLite: `SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='bookings';` — confirm `one_active_booking_per_slot` and `one_booking_per_idempotency_key` both exist. If an index is missing, stop writes, restore it (after resolving any duplicate active rows carefully; keep the winning row and cancel/adjust duplicates per shop policy), and run `npm test` before redeploying. Never remove the index as a "fix". |
| Suspected secret/token leak | The application requires no secrets. Rotate any affected host, GitHub, or automation credentials immediately, review GitHub secret scanning/Gitleaks results, and remove leaked values from configuration. Never commit replacement values. |
| `/api-docs` blank or blocked | The Scalar script comes from jsDelivr and may be blocked by CSP/network. Allow `https://cdn.jsdelivr.net` or point any OpenAPI viewer at `/openapi.json`, which is self-contained. |
| Traffic spike or abusive traffic | There is no application rate limiting. Add rate limits/WAF rules at the proxy and block offending sources; remember SQLite serializes writes and synchronous calls can block the event loop. |

**Quota/storage notes:** no paid API or LLM quota is used by the app. Watch persistent-disk usage from accumulated booking/slot rows and WAL files; bookings are never deleted. Repository automation runs in GitHub Actions on the public repo's workflows.

---

## 9. Monitoring & Automated Maintenance

- **Runtime logs:** stdout startup/shutdown messages from `src/server.js` and `console.error` output for unexpected errors. No structured logging, metrics, or tracing exists yet.
- **Uptime:** monitor `GET /health` and alert on non-`200` (degraded returns `503` with `status: "degraded"`). Do not cache it (`Cache-Control: no-store`).
- **Backups:** verify persistent-disk backup/snapshot jobs and test restores periodically.
- **Automated repository hygiene (`.github/workflows/`):**
  - **CI:** runs `npm test` on Node 22 for pushes/PRs to `main`.
  - **CodeQL:** static analysis on pushes/PRs and a weekly schedule.
  - **Secret Scan:** Gitleaks on pushes/PRs.
  - **Dependency Review:** PR gate; Renovate config and workflow plus dependency auto-merge handle updates. The app itself has zero dependencies.
  - **Labeler:** path-based PR labels.
  - **Release:** builds release notes on `v*` tags; pushes GHCR only if a root `Dockerfile` exists; Zenodo only if `.zenodo.json` + `ZENODO_TOKEN` exist (not applicable to this repo).
  - **SEO ping:** runs only when deployed/ping credentials (`INDEXNOW_KEY`) are configured; not active without a live URL.
  - **Maintenance report:** weekly repository status email (requires mail/alert secrets configured via the setup toolkit script).
  - **Repo traffic:** daily snapshot stored on the `repo-traffic` branch to feed the README live stats badges.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

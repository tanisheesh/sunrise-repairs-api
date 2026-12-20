# Local Setup — Sunrise Repairs API

Sunrise Repairs API is not currently deployed at a public URL. This guide covers running and verifying it locally. For API examples, see [USAGE.md](USAGE.md).

---

## Prerequisites

- **Node.js 22.13 or newer** (Node 24 LTS recommended). The project uses the built-in `node:sqlite` module, which needs Node 22.13+ without flags. CI runs Node 22.
- **Git** (to clone) and **curl** or any HTTP client (optional, for manual requests).
- Nothing else: no npm dependencies, no native build, no Docker, no database server, no API keys.

---

## 1. Clone & Install

```bash
git clone https://github.com/tanisheesh/sunrise-repairs-api.git
cd sunrise-repairs-api
```

There is **no install step** — `package.json` has no `dependencies` or `devDependencies`.

---

## 2. Environment Variables

All three variables are optional. The server reads `process.env` directly; there is **no dotenv loader**, so copying `.env.example` to `.env` does not load it automatically. Set variables in your shell or your hosting provider's environment.

| Variable | Type / Format | Required | Default | Meaning |
|---|---|---|---|---|
| `PORT` | numeric string | No | `3000` | HTTP port the server listens on |
| `HOST` | interface string | No | `127.0.0.1` | Interface to bind. Use `0.0.0.0` only in a container or behind a reverse proxy |
| `DB_PATH` | file path string | No | `./data/sunrise.db` (resolved from the repo root) | SQLite database file; parent directories are created automatically |

```bash
# Bash / zsh example
PORT=3000 DB_PATH=./data/local.db npm start
```

```powershell
# PowerShell example
$env:PORT = "3000"; $env:DB_PATH = "./data/local.db"; npm start
```

`.env.example` documents the same names with blank values and comments. Never commit `.env`, `.env.local`, or database files — `.gitignore` already excludes `.env*` (except `.env.example`), `data/`, `*.db*`, key files, and `brag-output/`. No secrets are required.

---

## 3. Local Infrastructure, Migrations & Seed Data

No backing services, Docker Compose, migration tool, or seed script are needed.

- **Schema:** On every start, `src/db.js` opens the SQLite file and applies `CREATE TABLE IF NOT EXISTS` for `slots` and `bookings`, then creates the partial unique indexes `one_active_booking_per_slot` and `one_booking_per_idempotency_key`. It also sets `PRAGMA busy_timeout = 5000`, `PRAGMA journal_mode = WAL`, and `PRAGMA foreign_keys = ON`.
- **Seed data:** `seedSlots` inserts the next 14 days (counting today in IST) × 9 one-hour slots = **126 slots** inside a transaction with `INSERT OR IGNORE`. Restarting is safe: existing slots and bookings are kept, and only missing dates are added.
- **Fresh local database:** Stop the server and delete `data/sunrise.db` together with any `data/sunrise.db-wal` / `data/sunrise.db-shm` sidecars (or point `DB_PATH` at a new file). The next start recreates and reseeds it. Never delete production databases.

---

## 4. Run Locally

```bash
npm start
```

This runs `node scripts/preflight.js && node src/server.js`. On success it logs:

```text
Sunrise Repairs API listening on http://127.0.0.1:3000
Database: <path to what DB_PATH resolved to>
```

Stop with `Ctrl+C` (`SIGINT` is handled gracefully: close server, close DB, exit; a 5-second fallback exits otherwise).

Quick health check:

```bash
curl -s http://127.0.0.1:3000/health
```

```json
{"status":"ok","service":"sunrise-repairs-api","uptimeSeconds":0,"timestamp":"2026-12-20T17:06:12.105Z","checks":{"app":"ok","database":"ok"}}
```

`/health` sends `Cache-Control: no-store`. While the server is running:

- Interactive API reference: `http://127.0.0.1:3000/api-docs` (Scalar viewer loaded from jsDelivr)
- OpenAPI 3.1 JSON: `http://127.0.0.1:3000/openapi.json`
- Service index: `http://127.0.0.1:3000/`

---

## 5. Run Verification & Full Test Suite

Run the exact check CI enforces:

```bash
npm test        # preflight + node --test --test-reporter=spec (42 tests)
```

There are **no lint, format, typecheck, or build scripts** by design (plain ESM JavaScript, zero dependencies). `npm test` uses Node's built-in test runner against real HTTP servers on random ports, with a fresh temporary SQLite database per test and a frozen clock (`FIXED_NOW` = 2026-12-20T06:00:00Z, 11:30 IST) so results are deterministic. Local runs take roughly 1.3–1.6 seconds.

Run a single file (useful when iterating on concurrency behavior):

```bash
node --test tests/concurrency.test.js
node --test tests/idempotency.test.js
node --test tests/multiprocess.test.js
```

CI workflow (`.github/workflows/ci.yml`) runs on Node 22 with `npm install` (no dependencies to fetch) and executes the available lifecycle scripts — here only `npm run test`.

*(Optional, if the `coderabbit` CLI is installed: `coderabbit review --agent --uncommitted`.)*

---

## 6. Known Local-Only Limitations

- The server binds `127.0.0.1` by default and speaks plain HTTP with **no TLS, CORS, or security headers** inside the Node process. Put TLS and headers at a reverse proxy if deployed.
- There is **no authentication/ownership**: anyone who knows a booking id can cancel it. Do not expose a local/demo instance with real customer data.
- The 14-day slot horizon is seeded only at startup. If the server runs past midnight IST, the new day's slots are missing until the next restart.
- `/api-docs` loads Scalar from jsDelivr, so the interactive page needs internet access in the browser; `/openapi.json` is self-contained.
- SQLite allows one writer at a time; `DatabaseSync` calls are synchronous and `busy_timeout` is 5000 ms. Keep the database on a local disk, not a network/synced folder, and do not run multiple processes against the same file for write-heavy traffic beyond what the two-process test covers.
- Manual requests use the real clock; tests use the frozen clock at 2026-12-20. A date that works in tests may be out of range for a live local server depending on the current IST date.

---

## 7. Troubleshooting

| Symptom / Error | Root Cause | Fix |
|---|---|---|
| `Node vX.Y.Z is too old. This project needs Node 22.13 or newer (Node 24 LTS recommended) because it uses the built-in node:sqlite module.` | Node older than 22.13 | Install/use Node 22.13+ (Node 24 LTS recommended) |
| `EADDRINUSE: address already in use 127.0.0.1:3000` | Port already in use | Stop the other process or start with another port: `PORT=3001 npm start` (PowerShell: `$env:PORT="3001"; npm start`) |
| Startup throws a port error after setting `PORT=abc` | `PORT` is parsed with `Number()` without a custom friendly message | Use a numeric port such as `3000` |
| SQLite error opening the database (e.g. `unable to open database file`) | `DB_PATH` points to an unwritable location or a directory the process cannot create | Point `DB_PATH` at a writable path on local disk; parent folders are auto-created when writable |
| SQLite busy/locked error (e.g. `database is locked`) | Another process holds a write longer than `busy_timeout` (5000 ms), or the file is on a network/synced drive | Stop the competing writer, keep the DB on a local disk, and retry bookings with the same `Idempotency-Key` |
| `415 {"error":{"code":"UNSUPPORTED_MEDIA_TYPE",...}}` | `POST /bookings` body sent without `Content-Type: application/json` | Add `-H "Content-Type: application/json"` (or client equivalent) |
| `400 {"error":{"code":"DATE_OUT_OF_RANGE",...}}` | `date` is outside today…today+13 days in IST (or the server/test date window differs) | Use a date within the shop's 14-day IST window; tests are frozen at 2026-12-20 |
| `400 {"error":{"code":"INVALID_IDEMPOTENCY_KEY",...}}` | Key outside 8–128 characters or not using `[A-Za-z0-9._:-]` | Send e.g. `Idempotency-Key: demo-key-0001`, or omit the key |
| `500 {"error":{"code":"INTERNAL",...}}` | Unexpected server/SQLite error; details are logged to the terminal only | Check server logs; retry a booking safely with the same `Idempotency-Key` |
| `curl` behaves like PowerShell's `Invoke-WebRequest` or errors on headers | Windows PowerShell aliases `curl` to `Invoke-WebRequest` | Use `curl.exe` in PowerShell |

---

## 8. Deploy to Production

Production deployment is **not configured yet** (no live URL, no host secrets needed by the app). SQLite requires a host with a persistent writable disk and a single application instance. See [DEPLOY.md](DEPLOY.md) for environment setup, smoke checks, backups, and incident runbooks.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

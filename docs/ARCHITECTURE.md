# Sunrise Repairs API — Architecture

Companion to [PRD.md](PRD.md). This document describes the system as implemented in `src/`, its database constraints, request flows, security posture, and scale ceilings.

---

## 1. Stack & Runtime

| Layer | Technology | Runtime / Region / Notes |
|---|---|---|
| HTTP server | Node.js ≥ 22.13, built-in `node:http`, ESM | Plain request handler built in `src/app.js`; no framework |
| Database | SQLite via built-in `node:sqlite` (`DatabaseSync`) | Single file at `DB_PATH` (default `./data/sunrise.db`), WAL mode, `busy_timeout = 5000`, `foreign_keys = ON` |
| Validation | Hand-written parsers (`src/validate.js`) | Field-level `ApiError(400, code, message, field)`; no schema library |
| Calendar rules | Pure IST helpers (`src/slots.js`) | UTC+05:30, 9 start times (09:00–17:00), 14-day horizon, 126 seeded slots per window |
| Health & API docs | `src/health.js`, `src/openapi.js`, `src/openapi-components.js`, `src/api-docs.js` | `GET /health`, self-contained `GET /openapi.json` (OpenAPI 3.1), Scalar viewer at `GET /api-docs` loaded from jsDelivr |
| Tests | Built-in `node:test` + `node:assert/strict` | 42 tests, real HTTP on random ports, fresh temp SQLite DB per server, frozen clock (`FIXED_NOW`) |
| CI / automation | GitHub Actions workflows in `.github/workflows/` | CI (`npm test` on Node 22), CodeQL, Gitleaks secret scan, dependency review, labeler, Renovate, release, maintenance report, repo traffic |
| Hosting | None configured (not deployed) | Local `npm start` binds `127.0.0.1:3000` by default; no Dockerfile, `vercel.json`, or `render.yaml` |
| AI / LLM | None in the application | No model calls, no API keys required by the server |

---

## 2. System Topology & Components

```mermaid
flowchart LR
  Client[HTTP client / curl / /api-docs browser] -->|JSON over HTTP| HTTP[server.js + app.js: node:http router]
  HTTP -->|parse fields| Validate[validate.js + slots.js calendar rules]
  HTTP -->|health snapshot + SELECT 1| Health[health.js]
  HTTP -->|spec and viewer HTML| Docs[openapi.js + openapi-components.js + api-docs.js]
  HTTP -->|list / book / cancel| Domain[bookings.js]
  Domain -->|atomic INSERT ... ON CONFLICT DO NOTHING RETURNING, UPDATE| DB[(SQLite file DB_PATH, WAL)]
  Health -->|SELECT 1 probe| DB
  Server[server.js env boot + graceful shutdown] --> HTTP
  Server -->|open, seed 14-day window| DB
  Browser[Browser on /api-docs] -.->|loads viewer script| CDN[jsDelivr CDN]
```

```text
package.json               start/test scripts, ESM type, Node >=22.13 engines
scripts/preflight.js       friendly Node version check run before start/test
src/
  server.js                env vars, open DB, listen, SIGINT/SIGTERM graceful shutdown
  app.js                   tiny router, JSON body reading with 64 KB cap, response + error mapping
  slots.js                 pure IST dates, 9 start times, 14-day horizon, past-slot check
  validate.js              slot/service/name/phone/date/idempotency-key field parsers
  db.js                    pragmas, schema, two partial unique indexes, idempotent slot seeding
  bookings.js              listFreeSlots, bookSlot, cancelBooking, request hash, conflict resolution
  errors.js                ApiError(status, code, message, field?)
  health.js                standard health snapshot + SELECT 1 database probe
  openapi.js               OpenAPI 3.1 paths for every route and response
  openapi-components.js    shared schemas, error-code enum, headers, examples
  api-docs.js              Scalar HTML viewer pointing at /openapi.json
tests/
  helpers.js               temp DB + real HTTP server per test, response wrapper, FIXED_NOW
  api.test.js              slot listing, booking, cancel, rebook, 18 bad-input cases, HTTP semantics, health
  concurrency.test.js      20-request race + index mutation proof
  idempotency.test.js      key replays, concurrent retries, key reuse, no-key retry, replay after cancel
  multiprocess.test.js     two server processes sharing one SQLite file
  docs.test.js             OpenAPI coverage, viewer HTML, degraded health probe
.github/                   workflows, issue/PR templates, CODEOWNERS, FUNDING.yml, labeler.yml, renovate.json
docs/                      PRD, architecture, decisions, setup, deploy, usage
```

### HTTP boundary (`src/app.js`)
Receives every request, normalises a trailing slash (except `/`), and dispatches to explicit path checks. `ensureMethod` returns `405 METHOD_NOT_ALLOWED` with an `Allow` header when the method does not match the route. `POST /bookings` calls `readJson`, which requires `Content-Type: application/json` (optional parameters allowed), rejects bodies over 64 KB (`413 BODY_TOO_LARGE`), rejects empty/invalid JSON and non-object JSON (`400 INVALID_JSON`), and returns only the parsed object for field parsing. Known `ApiError`s map to their status/code; any other error is logged with `console.error` and returned as a generic `500 INTERNAL`. It never writes SQL itself.

### Calendar and validation (`src/slots.js`, `src/validate.js`)
Pure functions with no I/O. `slots.js` converts instants to the shop's IST date (`UTC+05:30`), adds days, validates real `YYYY-MM-DD` dates, computes slot start timestamps from `YYYY-MM-DDTHH:MM+05:30`, and reports whether a slot has started (`start <= now`). `validate.js` normalises inputs (trim/lowercase service, trim/collapse name, normalise Indian mobile to `+91` + 10 digits starting 6–9, parse idempotency key character set/length) and throws `ApiError(400, ...)` with a stable `code` and `field`.

### Persistence (`src/db.js`)
Creates parent directories for the database path (unless `:memory:`), opens SQLite, sets WAL/busy_timeout/foreign keys, applies `CREATE TABLE IF NOT EXISTS` and the two partial unique indexes, then seeds the 14-day window in a transaction with `INSERT OR IGNORE`. Restarting keeps existing slots and bookings and only adds missing dates.

### Domain logic (`src/bookings.js`)
- `listFreeSlots` joins `slots` with active bookings (`LEFT JOIN ... AND b.status = 'active'`) for a date, excludes slots that have started, and maps public shape `{ slot, start, end }`.
- `bookSlot` checks slot existence (`404 SLOT_NOT_FOUND`) and whether it is in the past (`400 SLOT_IN_PAST`), hashes the normalised request fields, then loops up to 3 attempts around the single `INSERT ... ON CONFLICT DO NOTHING RETURNING *` statement. On conflict, `resolveConflict` checks key reuse/replay first, then the active booking for the slot (same phone + service without a key ⇒ replay; otherwise `409 SLOT_TAKEN`).
- `cancelBooking` reads the row (unknown → `404 BOOKING_NOT_FOUND`), returns early if already cancelled (`replayed: true`), otherwise runs `UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'active'` and returns the refreshed row. If a concurrent cancel made `changes === 0`, the booking is returned with `replayed: true`.
- `toBookingResponse` explicitly picks public fields so `idempotency_key` and `request_hash` never leave the server.

### Health and API documentation (`src/health.js`, `src/openapi*.js`, `src/api-docs.js`)
`checkHealth(db, { startedAt, now })` builds `{ status, service, uptimeSeconds, timestamp, checks: { app, database } }`; it runs `SELECT 1` and catches probe errors into `checks.database = 'error'` with HTTP `503`, never leaking driver details. `openapiSpec()` assembles a self-contained OpenAPI 3.1 document; `API_DOCS_HTML` is a single HTML page loading Scalar from jsDelivr with `data-url="/openapi.json"`.

### Process boot (`src/server.js`)
Reads `PORT` (default `3000`), `HOST` (default `127.0.0.1`), and `DB_PATH` (default `data/sunrise.db` relative to repo root), opens/seeds the DB, starts listening, logs the URL and DB path, and handles `SIGINT`/`SIGTERM` by closing the server and DB (with a 5-second fallback exit).

---

## 3. End-to-End Request Flow

```mermaid
sequenceDiagram
  autonumber
  actor Client as Client (curl / app)
  participant App as app.js (router + readJson)
  participant Val as validate.js
  participant Dom as bookings.js
  participant DB as SQLite (WAL)

  Client->>App: POST /bookings, JSON body, optional Idempotency-Key
  App->>App: ensure POST; parse Idempotency-Key; read JSON object <= 64 KB
  App->>Val: parse slot, service, name, phone
  Val-->>App: normalised fields or ApiError 400
  App->>Dom: bookSlot(db, input, key, now)
  Dom->>DB: SELECT id FROM slots WHERE id = ?
  alt unknown slot or slot already started
    Dom-->>App: ApiError 404 SLOT_NOT_FOUND / 400 SLOT_IN_PAST
  else sellable slot
    Dom->>Dom: SHA-256 hash of [slot, service, name, phone]
    Dom->>DB: INSERT ... ON CONFLICT DO NOTHING RETURNING *
    alt row returned (this request won)
      DB-->>Dom: inserted booking row
      Dom-->>App: booking, replayed=false
    else no row returned (unique index conflict)
      Dom->>DB: SELECT conflicting booking by idempotency_key / active slot
      alt same key + same hash, or no key + same phone and service
        DB-->>Dom: existing booking
        Dom-->>App: booking, replayed=true
      else key reused with different hash or slot owned by someone else
        Dom-->>App: ApiError 409 IDEMPOTENCY_KEY_REUSED / SLOT_TAKEN
      end
    end
  end
  App-->>Client: 201 / 200 + Idempotent-Replay: true / error JSON
  Note over DB: one_active_booking_per_slot and one_booking_per_idempotency_key are enforced inside SQLite, not in handler code
```

1. **Trigger:** Client sends a request; path and method are matched; unsupported methods get `405` with `Allow`.
2. **Validation:** `POST /bookings` parses `Idempotency-Key` (if present) and a 64 KB-capped JSON object, then runs field parsers; any failure returns a structured `400` (or `413`/`415`) before any DB write.
3. **Core execution:** `bookSlot` verifies the slot exists and has not started, computes the request hash, and attempts the single atomic insert.
4. **Persistence:** SQLite's partial unique indexes arbitrate races. A winner receives its row; a loser reads the relevant booking to decide between idempotent replay (`200`) and conflict (`409`).
5. **Response:** Public booking shape is returned with `201` (created) or `200` + `Idempotent-Replay: true` (replay); errors always use `{ error: { code, message, field? } }`.

Cancellation flow is shorter: `DELETE /bookings/{id}` looks up the row, returns `404` if absent, `200` with `Idempotent-Replay: true` if already cancelled, or updates the active row to cancelled and returns `200`.

---

## 4. Database Schema & Indexing

```mermaid
erDiagram
  slots ||--o{ bookings : "slot_id"
  slots {
    TEXT id PK
    TEXT slot_date
    TEXT start_time
    TEXT end_time
  }
  bookings {
    TEXT id PK
    TEXT slot_id FK
    TEXT service
    TEXT customer_name
    TEXT phone
    TEXT status
    TEXT idempotency_key
    TEXT request_hash
    TEXT created_at
    TEXT cancelled_at
  }
```

| Table | Key Columns & Types | Constraints / Relations | Purpose |
|---|---|---|---|
| `slots` | `id TEXT PRIMARY KEY` (`YYYY-MM-DDTHH:MM` IST), `slot_date TEXT NOT NULL`, `start_time TEXT NOT NULL`, `end_time TEXT NOT NULL` | No explicit index on `slot_date`; table holds seeded slots (9 per day per horizon, growing by 9/day as restarts add days) | Shop calendar entries the API can book |
| `bookings` | `id TEXT PRIMARY KEY` (`bk_` + 12 hex chars from 6 random bytes), `slot_id TEXT NOT NULL`, `service TEXT NOT NULL`, `customer_name TEXT NOT NULL`, `phone TEXT NOT NULL`, `status TEXT NOT NULL DEFAULT 'active'`, `idempotency_key TEXT`, `request_hash TEXT`, `created_at TEXT NOT NULL`, `cancelled_at TEXT` | `slot_id REFERENCES slots(id)` (foreign keys enabled); `CHECK (service IN ('ac', 'fridge', 'washing_machine', 'geyser'))`; `CHECK (status IN ('active', 'cancelled'))` | Active and cancelled booking history; rows are never deleted |

**Hot-path indexes:**
- `one_active_booking_per_slot` — `CREATE UNIQUE INDEX ... ON bookings (slot_id) WHERE status = 'active'`. Enforces at most one active booking per slot and makes cancelled rows drop out of the index, freeing the slot. This is the arbiter for concurrent booking attempts.
- `one_booking_per_idempotency_key` — `CREATE UNIQUE INDEX ... ON bookings (idempotency_key) WHERE idempotency_key IS NOT NULL`. Enforces unique supplied keys across concurrent retries; nullable so key-less bookings coexist.
- Primary-key indexes on `slots(id)` and `bookings(id)` serve slot existence checks and cancellation lookups.

---

## 5. Caching, State & Concurrency Control

- **Caching:** None in the application; every read hits SQLite directly. HTTP caching headers only: `/health` sends `Cache-Control: no-store`; `/openapi.json` and `/api-docs` send `Cache-Control: public, max-age=300`.
- **Idempotency state:** Stored on each booking row (`idempotency_key`, `request_hash` = SHA-256 of `[slot, service, name, phone]`). No Redis, memory map, or in-process lock; replays work across restarts and across processes sharing the database file. Keys are global and never expire currently.
- **Concurrency control:** SQLite in WAL mode with `busy_timeout = 5000` allows two processes to share the file; one writer commits at a time. The single `INSERT ... ON CONFLICT DO NOTHING RETURNING *` statement is the only claim path — there is no pre-insert availability `SELECT`. A bounded 3-attempt loop handles the narrow case where a conflicting booking is cancelled between the failed insert and the follow-up read.
- **Cancellation race safety:** The update is conditional on `status = 'active'`; if another request cancelled first, `changes === 0` is reported as a replay and the cancelled row is returned.
- **Seeding:** Startup wraps all `INSERT OR IGNORE` slot inserts in one transaction with rollback on error. A partially seeded window is not committed.

---

## 6. API Contracts

| Method | Route | Auth & Ownership | Rate Limit | Request / Query | Responses |
|---|---|---|---|---|---|
| `GET` | `/` | None (public) | None | — | `200 { name, endpoints[] }` · `405` |
| `GET` | `/health` | None | None | — | `200 { status: "ok", service, uptimeSeconds, timestamp, checks }` (`Cache-Control: no-store`) · `503` degraded health body · `405` |
| `GET` | `/slots?date=YYYY-MM-DD` | None | None | `date` required, real calendar date within 14-day IST window | `200 { date, slots: [{ slot, start, end }] }` · `400 DATE_REQUIRED / INVALID_DATE / DATE_OUT_OF_RANGE` · `405` |
| `POST` | `/bookings` | None | None | Optional `Idempotency-Key` header (8–128 chars `[A-Za-z0-9._:-]`); JSON object ≤ 64 KB with required `slot`, `service`, `name`, `phone` | `201 { booking }` · `200 { booking }` + `Idempotent-Replay: true` · `400 INVALID_JSON / INVALID_IDEMPOTENCY_KEY / INVALID_SLOT / INVALID_SERVICE / INVALID_NAME / INVALID_PHONE / SLOT_IN_PAST` · `404 SLOT_NOT_FOUND` · `405` + `Allow: POST` · `409 SLOT_TAKEN / IDEMPOTENCY_KEY_REUSED` · `413 BODY_TOO_LARGE` · `415 UNSUPPORTED_MEDIA_TYPE` |
| `DELETE` | `/bookings/{id}` | None (any known id can be cancelled) | None | Path `id` string looked up verbatim (unknown → 404) | `200 { booking }` (+ `Idempotent-Replay: true` on repeat) · `404 BOOKING_NOT_FOUND` · `405` + `Allow: DELETE` |
| `GET` | `/openapi.json` | None | None | — | `200` OpenAPI 3.1 JSON (`Cache-Control: public, max-age=300`) · `405` |
| `GET` | `/api-docs` | None | None | — | `200` HTML Scalar viewer (`Cache-Control: public, max-age=300`) · `405` |

Booking object: `{ id, slot, service, name, phone, status, created_at, cancelled_at }`. Error object: `{ error: { code, message, field? } }`. Unknown path: `404 ROUTE_NOT_FOUND`.

---

## 7. Security Controls

- **Secrets & configuration:** Server reads only optional `PORT`, `HOST`, `DB_PATH`; no secrets required and no `.env` loader. `.gitignore` excludes `.env` and `.env.*` except `.env.example`, plus databases, keys, and `brag-output/`; `.env.example` holds blank optional names only.
- **Input & mass-assignment safety:** Field parsers select explicit fields; raw JSON is never spread into SQL. Every query uses `?` placeholders via `db.prepare`. Limits: body ≤ 64 KB; name trimmed, internal whitespace collapsed to single spaces, 2–80 characters, with no remaining control characters (`U+0000`–`U+001F`, `U+007F`); phone normalised to `+91` plus 10 digits; slot regex-checked and date-validated; idempotency key 8–128 characters from `[A-Za-z0-9._:-]`.
- **Auth & IDOR:** Deliberately absent on this public demo API — no login, session, or ownership check on cancels; anyone with a booking id can cancel. Not safe for real customer data until ownership/auth is added.
- **Error hygiene:** Expected errors use `{ error: { code, message, field? } }`; unexpected errors are logged server-side and returned as `500 INTERNAL`; health never includes exception text; booking responses omit internal `idempotency_key` and `request_hash`; `409 SLOT_TAKEN` reveals no other booking details.
- **Transport & browser headers:** None set by the Node process (no TLS termination, CORS headers, CSP, HSTS, `X-Frame-Options`, etc.). Default bind is `127.0.0.1`; a deployment must put TLS and security headers at a reverse proxy/host edge. `/api-docs` loads the Scalar viewer script from `https://cdn.jsdelivr.net` (no SRI/CSP configured).
- **Supply chain & repository controls:** Zero runtime dependencies; no install step. GitHub workflows run CI, CodeQL, Gitleaks secret scan on pushes/PRs, dependency review, and labeler; Renovate/Renovate workflow and dependency auto-merge are included. Repository settings applied via the setup toolkit configure secret scanning, push protection, Dependabot alerts, and a `Protect main` ruleset requiring `ci` (plus CodeQL code-scanning rule) with admin bypass.

---

## 8. Error Handling, Reliability & Observability

| Failure Mode | System Behavior | Logged / Alerted |
|---|---|---|
| Invalid client input (bad field, malformed JSON, wrong media type, oversized body) | Structured `400`/`413`/`415` with code/message/`field`; no DB write | Not logged |
| Wrong method or unknown route | `405` with `Allow` / `404 ROUTE_NOT_FOUND` | Not logged |
| Slot conflict or idempotency key reuse | `409 SLOT_TAKEN` or `409 IDEMPOTENCY_KEY_REUSED`; no extra booking row | Not logged |
| Unexpected server/SQLite error (including `SQLITE_BUSY` after 5 s wait) | Caught at `createHandler`; generic `500 INTERNAL` JSON returned | `console.error(error)` server-side |
| Database health probe fails | `GET /health` returns `503` with `status: "degraded"` and `checks.database: "error"`, no internal detail | Not logged |
| Client disconnects mid-response | Response stream error listener prevents an unhandled `'error'` crash | Not logged |
| Shutdown signal (`SIGINT`/`SIGTERM`) | Stops accepting connections, closes SQLite, exits 0; fallback exit 1 after 5 s | Startup/shutdown messages on stdout |

**Observability is intentionally minimal:** startup/shutdown logs in `src/server.js` and unexpected-error logs via `console.error`. There are no structured logs, metrics, tracing, or runtime traffic dashboards; repository automation (maintenance report email workflow, repo traffic snapshots, CodeQL/Gitleaks) covers repository hygiene only. The test suite is the primary regression signal (42 tests).

---

## 9. Performance Budgets & Scale Ceilings

| Parameter / Limit | Current Configured Value | What Breaks at 10x / 100x Load | Next Scaling Step |
|---|---|---|---|
| SQLite write path | Single writer; WAL; `busy_timeout = 5000` ms; synchronous `DatabaseSync` calls | Sustained concurrent writes serialize; callers can wait up to 5 s before `SQLITE_BUSY`; blocking calls stall the Node event loop | Move to PostgreSQL (or async driver) with an equivalent partial unique index/constraint; async queries |
| Concurrent booking burst | 20 simultaneous requests across 1 process and 20 split across 2 processes (tested); 1 winner | Tested bound only; beyond it the index still guarantees one active row, but follow-up reads and write serialization add latency/contention | Load-test on target host; add rate limiting; switch to async DB if event-loop stalls appear |
| Request body | 64 KB cap on `POST /bookings` | Larger payloads are rejected by design (`413`) | Raise only with explicit contract change; re-check memory bounds |
| Calendar data | 14-day horizon seeded at startup (126 slots); old days accumulate as restarts seed forward (9/day) | One-shop schema; not multi-tenant. Larger slot history makes `slots` scans slower (no index on `slot_date`) | Add index on `slot_date` if history grows; redesign for multi-tenant/Postgres |
| Idempotency key / booking history | Rows kept forever; keys global and never expire | Unbounded table growth and replay windows over long periods | Retention policy, key expiry, archival/cleanup job |
| Process model | Single Node process/event loop; DB access synchronous | Multi-core CPUs unused; long DB waits block all HTTP handling | Async DB client, worker threads/cluster for read scaling, or managed Postgres |
| `/api-docs` viewer | HTML references Scalar from jsDelivr CDN | CDN outage/offline blocks the interactive viewer; `/openapi.json` remains available | Self-host the viewer bundle and add CSP if offline/strict security is needed |
| Graceful shutdown / DB wait | 5 s fallback exit; 5 s busy timeout | Deploys/restarts can take up to ~5 s while connections or writes drain | Drain readiness in load balancer/proxy; shorter timeouts if needed |

---

## 10. Explicit Scope Cuts

- No authentication, authorization, or cancel ownership checks.
- No rate limiting, abuse protection, structured logging, or metrics.
- No multi-technician scheduling, variable durations, lunch breaks, or holidays.
- No automatic horizon growth while the process runs past midnight IST (restart required).
- No idempotency key expiry, cleanup job, or booking deletion.
- No non-IST time zones or multi-shop/multi-tenant support.
- No admin endpoints (list bookings for a date, fetch by id).
- No payments, refunds, SMS, or email notifications.
- No TLS, CORS, or HTTP security headers inside the Node process; no deployment configuration or live URL yet.
- No distributed load testing beyond the 20-request in-process race and the 20-request two-process test.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

# Sunrise Repairs API — Product Requirements Document

| Field | Value |
|---|---|
| **Status** | Final (local/demo build; not deployed) |
| **Owner** | Tanish Poddar |
| **Live URL** | Not deployed yet — local server at `http://127.0.0.1:3000` |
| **One-liner** | Booking API for Sunrise Repairs that never sells one slot twice. |

---

## 1. Problem & Quantified Impact

Sunrise Repairs is a made-up one-technician appliance repair shop in Pune. Its booking flow needs three self-serve actions — list free visit slots, claim one slot, and cancel a booking — without ever selling the same slot to two customers. A naive API that checks availability with a `SELECT` before inserting has a race window: two requests can both pass the check and insert. This build instead puts the invariant in the database (a partial unique index plus one atomic `INSERT ... ON CONFLICT DO NOTHING RETURNING`), so concurrent requests compete for a slot without an application-level check-then-insert gap.

No real shop baseline was measured; the "before" column describes the failure mode demonstrated by the test suite's mutation check, and the "after" column is verified by tests in this repository.

| Dimension | Before (naive check-then-insert / manual booking) | After (this build) |
|---|---|---|
| Slot double-booking under contention | Dropping `one_active_booking_per_slot` lets 20 of 20 simultaneous inserts succeed | 20 simultaneous requests → exactly 1×`201`, 19×`409 SLOT_TAKEN`, 1 active row |
| Retry after a lost response | A retry can create a duplicate or be rejected as taken | Same `Idempotency-Key` + same body → `200` original booking + `Idempotent-Replay: true` |
| Concurrent retries with one key | Race between key lookup and insert | 5 simultaneous retries with one key → 1×`201` + 4×`200`, one booking id |
| Free-slot visibility | Manual phone/WhatsApp coordination | `GET /slots?date=YYYY-MM-DD` lists free IST slots (9 per day, 14-day window) |
| Bad-input feedback | Generic error or no detail | Structured `{ error: { code, message, field? } }`; 18 bad-input scenarios asserted in tests |
| Runtime dependencies | Framework/ORM/native SQLite driver to install | 0 runtime dependencies — Node built-ins only |

---

## 2. Goals (MVP)

1. Provide the three required actions as JSON HTTP endpoints: list free slots (`GET /slots?date=YYYY-MM-DD`), book a slot (`POST /bookings`), and cancel a booking (`DELETE /bookings/{id}`).
2. Enforce at most one active booking per slot in the database, proven by a 20-simultaneous-request test, an index-mutation check, and a two-process test sharing one SQLite file.
3. Make retries safe: same `Idempotency-Key` + same request returns the original booking (`200`), same key + different request returns `409 IDEMPOTENCY_KEY_REUSED`, and a no-key retry with the same phone, slot, and service returns the original booking while active.
4. Validate every input at the HTTP boundary with a stable error code, clear message, and correct status code (`400`, `404`, `405` with `Allow`, `409`, `413`, `415`, `500`).
5. Run locally with zero install and zero external services: `npm start` and `npm test` on Node 22.13+.
6. Ship a standard health contract (`GET /health` returning `200`/`503` with `Cache-Control: no-store`), a self-contained OpenAPI 3.1 spec at `/openapi.json`, and an interactive Scalar viewer at `/api-docs`.
7. Document the API, architecture, decisions, setup, deployment constraints, and honest scope gaps; automate repository checks with GitHub Actions (CI, CodeQL, Gitleaks secret scan, dependency review) and Renovate.

---

## 3. Non-Goals (Explicit Scope Cuts)

- **Authentication and booking ownership** — anyone who knows a booking id can cancel it; phone numbers are not OTP-verified. Revisit before storing real customer data on a public network.
- **Rate limiting, abuse protection, and request logging/metrics** — no throttling or observability pipeline exists yet. Revisit before public deployment.
- **Multi-technician scheduling, variable durations, lunch breaks, holidays** — the model is one technician, nine fixed one-hour slots per day (09:00–18:00 IST). Revisit if the shop adds staff or services with different durations.
- **Automatic horizon growth while running** — slots are seeded at startup for the next 14 days (counting today). If the process stays up past midnight, the new day's slots appear only after a restart.
- **Idempotency key expiry and booking cleanup** — keys are global and rows are never deleted. Revisit when retention or table growth needs a policy.
- **Non-IST time zones** — the calendar is hard-coded to UTC+05:30.
- **Admin endpoints** — no list-bookings-for-day or get-booking-by-id endpoint.
- **Payments, refunds, SMS, or email confirmations** — none implemented.
- **Public deployment, HTTPS/TLS, CORS, or HTTP security headers in the Node process** — currently a local/demo API; deployment requires an operator-supplied host and reverse proxy.
- **Distributed load testing** — concurrency is verified with 20 simultaneous HTTP requests in-process and across two processes, not a multi-host load generator.

---

## 4. Users & Personas

**Primary:** Customers of the fictional Sunrise Repairs shop in Pune who want to see free visit slots for a date and book a one-hour visit; and shop staff who need to cancel a booking so the slot becomes bookable again.

**Secondary:** Developers, reviewers, and evaluators testing the public demo API via `curl`, `/openapi.json`, or the Scalar viewer at `/api-docs`.

---

## 5. User Stories & Acceptance Criteria

### Story 1 — List free slots for a date
*As a customer, I want to see which one-hour visit slots are still free on a given shop date so that I can choose a time.*

- **Given** a valid date within the next 14 days (counting today in IST), **When** I call `GET /slots?date=2026-12-21`, **Then** I get `200` with `{ date, slots }` in start-time order, each slot `{ slot, start, end }`, max 9 slots (09:00 through 17:00 starts).
- **Given** a slot today that has already started, **When** I list today's slots, **Then** that slot is omitted; later slots today remain listed and bookable.
- **Given** a missing date or an invalid/out-of-range date, **When** I call `GET /slots`, **Then** I get `400` with `DATE_REQUIRED`, `INVALID_DATE`, or `DATE_OUT_OF_RANGE` and `field: "date"`.
- **Given** every slot for the date is booked, **When** I list the date, **Then** I get `200` with an empty `slots` array.

### Story 2 — Book a slot
*As a customer, I want to claim a free slot with my name and phone number so that the technician visits me at that time.*

- **Given** a free, future slot and valid booking fields, **When** I `POST /bookings`, **Then** I get `201` with the booking (id `bk_` + 12 hex chars, normalised phone `+91` + 10 digits, `status: "active"`, `created_at`, `cancelled_at: null`), and the slot disappears from `GET /slots`.
- **Given** a valid slot already held by another active booking, **When** I try to book it, **Then** I get `409 SLOT_TAKEN` with `field: "slot"` and no other customer's details.
- **Given** a well-formed slot the shop does not sell, **When** I book it, **Then** I get `404 SLOT_NOT_FOUND`; **given** a slot that has already started, **Then** I get `400 SLOT_IN_PAST`.
- **Given** a field fails validation, **When** I book, **Then** I get `400` with the field-specific code (`INVALID_SLOT`, `INVALID_SERVICE`, `INVALID_NAME`, `INVALID_PHONE`, `INVALID_IDEMPOTENCY_KEY`) or `INVALID_JSON`.

### Story 3 — Cancel a booking and rebook the freed slot
*As a customer or staff member, I want to cancel a booking so that the slot becomes available to someone else.*

- **Given** an active booking, **When** I `DELETE /bookings/{id}`, **Then** I get `200` with `status: "cancelled"` and a non-null `cancelled_at`, the row remains in the database, and the slot is listed as free again.
- **Given** a cancelled booking, **When** I cancel it again, **Then** I get `200`, the same cancelled booking, and `Idempotent-Replay: true`.
- **Given** an active cancelled slot, **When** another customer books it, **Then** they get `201` with a new booking id.
- **Given** an unknown booking id, **When** I cancel it, **Then** I get `404 BOOKING_NOT_FOUND`.

### Story 4 — Safe retries and concurrent competition
*As a client with an unreliable network, I want retries to return my original booking; as the shop, I want simultaneous requests to sell the slot only once.*

- **Given** a booking created with `Idempotency-Key`, **When** the same key and identical fields are sent again, **Then** I get `200` with the original booking and `Idempotent-Replay: true`; with 5 simultaneous retries using one key, exactly one is `201` and four are `200` replays for one booking id.
- **Given** a key already used for one request, **When** it is reused with different fields, **Then** I get `409 IDEMPOTENCY_KEY_REUSED` with `field: "idempotency_key"`.
- **Given** no key, **When** the same phone retries the same slot and service while the booking is active, **Then** I get `200` with the original booking; a different service is `409 SLOT_TAKEN`.
- **Given** 20 simultaneous `POST /bookings` from 20 distinct phones/names with distinct idempotency keys for one slot, **When** all complete, **Then** exactly 1 is `201`, 19 are `409 SLOT_TAKEN`, and the database has 1 active row for that slot.
- **Given** two separate server processes sharing one SQLite file and 20 concurrent requests split 10/10 across them, **Then** still exactly one wins and one active row exists.

### Story 5 — Health and API documentation
*As an operator or integrator, I want health status and machine/human-readable API docs that match the running routes.*

- **Given** the server is up and SQLite responds to `SELECT 1`, **When** I call `GET /health`, **Then** I get `200` with `{ status: "ok", service: "sunrise-repairs-api", uptimeSeconds, timestamp, checks: { app: "ok", database: "ok" } }` and `Cache-Control: no-store`.
- **Given** the database probe fails, **Then** `GET /health` returns `503` with `status: "degraded"` and `checks.database: "error"`, without leaking driver messages or stack traces.
- **Given** the process is running, **Then** `GET /openapi.json` serves an OpenAPI 3.1 document covering every route and error code, and `GET /api-docs` serves an interactive Scalar viewer pointing at `/openapi.json`.

---

## 6. Functional Requirements

### 6.1 Slots & Calendar
- All shop dates use India Standard Time (UTC+05:30), with no daylight saving.
- The shop sells 9 one-hour slots per day with start times `09:00` through `17:00` (`09:00–10:00` … `17:00–18:00`).
- The booking horizon is 14 days counting today: from `shopToday(now)` through `today + 13 days`.
- Slot ids are `YYYY-MM-DDTHH:MM` in IST.
- On startup, slots for the 14-day horizon are inserted with `INSERT OR IGNORE`, so restarting keeps existing rows and adds new days.
- `GET /slots?date=YYYY-MM-DD` requires a real calendar date in `YYYY-MM-DD`; it returns slots with no active booking whose start time is still in the future, ordered by start time.

### 6.2 Booking & Idempotency
- `POST /bookings` requires `Content-Type: application/json` (optional parameters such as charset allowed) and a JSON object body of at most 64 KB (64 × 1024 bytes).
- Required fields: `slot`, `service`, `name`, `phone`.
  - `service`: one of `ac`, `fridge`, `washing_machine`, `geyser` (trimmed and lowercased).
  - `name`: trimmed, internal runs of whitespace collapsed to one space, length 2–80, no control characters `\u0000`–`\u001F` or `\u007F`.
  - `phone`: optional spaces, dashes, dots, parentheses, `+`, `91` or leading `0`; normalised to `+91` followed by 10 digits starting with 6–9.
  - `slot`: `YYYY-MM-DDTHH:MM` with a real calendar date; must exist in `slots` and must not have started yet (`slot start > now`).
- Optional `Idempotency-Key` header: trimmed, 8–128 characters from `[A-Za-z0-9._:-]`.
- Request hash: SHA-256 over the JSON array `[slot, service, name, phone]` in normalised form.
- Slot claiming is one SQL statement: `INSERT ... ON CONFLICT DO NOTHING RETURNING *`, backed by partial unique indexes `one_active_booking_per_slot` (`slot_id` where `status = 'active'`) and `one_booking_per_idempotency_key` (`idempotency_key` where not null).
- Conflict resolution:
  - If the insert returns a row → `201`, `replayed: false`.
  - If the insert returns nothing and the `Idempotency-Key` matches an existing row with the same request hash → `200` with that booking and `Idempotent-Replay: true`; different hash → `409 IDEMPOTENCY_KEY_REUSED`.
  - Else if an active booking exists for the slot with the same phone and service → `200` with that booking and `Idempotent-Replay: true` (no-key retry).
  - Else → `409 SLOT_TAKEN`.
  - The handler retries the insert at most 3 times if the conflict disappears mid-request (e.g. it was cancelled between the failed insert and the follow-up read); after 3 attempts it returns `409 SLOT_TAKEN`.
- Public booking shape: `id`, `slot`, `service`, `name`, `phone`, `status`, `created_at`, `cancelled_at` (`null` when active). `idempotency_key` and `request_hash` are never exposed.
- Replaying a key after that booking was cancelled returns `200` with the original cancelled booking; booking the freed slot again requires a new key.

### 6.3 Cancellation
- `DELETE /bookings/{id}` looks up the row by id; unknown id → `404 BOOKING_NOT_FOUND` with `field: "id"`.
- An active booking is updated in place to `status = 'cancelled'` with `cancelled_at` set to the current ISO timestamp; no rows are deleted.
- Because the slot index is partial on `status = 'active'`, the cancellation removes the row from the index and frees the slot immediately.
- Cancelling an already-cancelled booking returns `200`, the same booking, and `Idempotent-Replay: true`.

### 6.4 Errors & HTTP Semantics
- Error shape is always `{ "error": { "code": string, "message": string, "field"?: string } }`.
- Unknown routes → `404 ROUTE_NOT_FOUND`; wrong method for a known route → `405 METHOD_NOT_ALLOWED` with an `Allow` header naming the one allowed method.
- Non-JSON body content type on `POST /bookings` → `415 UNSUPPORTED_MEDIA_TYPE`; body over 64 KB → `413 BODY_TOO_LARGE`.
- Unexpected errors are logged server-side and returned as `500 INTERNAL` with a generic message; SQL errors and stack traces are never sent to clients.
- Trailing slash on a path is ignored when routing (`/slots/` matches `/slots`).

### 6.5 Health & API Documentation
- `GET /health` returns `{ status, service, uptimeSeconds, timestamp, checks: { app, database } }`; `200` when the `SELECT 1` probe succeeds, `503` with `status: "degraded"` and `checks.database: "error"` when it fails; always `Cache-Control: no-store`.
- `GET /openapi.json` returns the OpenAPI 3.1 spec for all routes (with `Cache-Control: public, max-age=300`); it is self-contained (no external references).
- `GET /api-docs` returns HTML with `Cache-Control: public, max-age=300` that loads the Scalar API reference from jsDelivr and points at `/openapi.json`.
- `GET /` returns the service name and endpoint list.

### 6.6 Runtime, Persistence & Configuration
- Runtime: Node.js 22.13 or newer, ESM, only built-in modules (`node:http`, `node:sqlite`, `node:crypto`, `node:test`).
- SQLite pragmas on open: `busy_timeout = 5000`, `journal_mode = WAL`, `foreign_keys = ON`.
- Schema is created idempotently at startup (`CREATE TABLE IF NOT EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`); environment variables: `PORT` (default `3000`), `HOST` (default `127.0.0.1`), `DB_PATH` (default `./data/sunrise.db`, resolved relative to the repo root); all optional, no secrets.
- SIGINT/SIGTERM trigger graceful shutdown: stop accepting connections, close the database, exit; a 5-second fallback timer exits with code 1 if close hangs.

---

## 7. Edge-Case & Failure Behavior Matrix

| Scenario | Expected System Behavior | Response |
|---|---|---|
| All slots on a date booked | Empty slot list, not an error | `200 { date, slots: [] }` |
| Missing / malformed / impossible / out-of-range date | Reject before querying slots | `400 DATE_REQUIRED` / `INVALID_DATE` / `DATE_OUT_OF_RANGE`, `field: "date"` |
| Booking a slot that already started | Reject before insert; past slots omitted from listing | `400 SLOT_IN_PAST`, `field: "slot"` |
| Well-formed slot the shop does not sell (e.g. `09:30`) | Reject as unknown slot | `404 SLOT_NOT_FOUND`, `field: "slot"` |
| Unknown booking id on cancel | Reject as missing booking | `404 BOOKING_NOT_FOUND`, `field: "id"` |
| Unknown route / wrong method | Structured error; `Allow` header on `405` | `404 ROUTE_NOT_FOUND` / `405 METHOD_NOT_ALLOWED` + `Allow` |
| Request body over 64 KB | Stop buffering beyond the cap; reject without allocating unbounded memory | `413 BODY_TOO_LARGE` |
| Non-JSON `Content-Type` | Reject before reading/parsing body | `415 UNSUPPORTED_MEDIA_TYPE` |
| Malformed JSON, empty body, JSON array | Reject as invalid JSON object | `400 INVALID_JSON` |
| 18 bad-input cases (JSON body, slot, name, phone, service) | Field-specific code and `field` returned | `400` / `404 SLOT_NOT_FOUND` (18 scenarios covered in `tests/api.test.js`) |
| 20 simultaneous bookings for one slot | Database lets one insert own the slot; losers get conflict | 1×`201`, 19×`409 SLOT_TAKEN`, 1 active row |
| Same key + same request retried | Return original booking without inserting | `200` + `Idempotent-Replay: true` |
| Same key + different fields | Reject key reuse | `409 IDEMPOTENCY_KEY_REUSED`, `field: "idempotency_key"` |
| Same phone retries without a key (same slot/service, still active) | Return original booking | `200` + `Idempotent-Replay: true` |
| Same phone, same slot, different service | Treated as conflict, not replay | `409 SLOT_TAKEN` |
| Repeat cancel | Idempotent replay of cancelled booking | `200` + `Idempotent-Replay: true` |
| Replay original key after cancel | Return original (cancelled) booking; freed slot bookable with new key | `200` + `Idempotent-Replay: true` |
| Unexpected server error | Logged server-side; generic error to caller | `500 INTERNAL` |
| Database probe failure on health | Degraded health without leaking diagnostics | `503` with `status: "degraded"`, `checks.database: "error"` |
| Server stays up past midnight IST | New day's slots are not seeded until restart | Known gap (restart seeds) |

---

## 8. Non-Functional Requirements & Budgets

- **Test rigor:** 42 automated tests via `npm test` (Node's built-in test runner, real HTTP on random ports, fresh temporary SQLite database per server, frozen clock at 2026-12-20T06:00:00Z). Includes the 20-request race, the index-mutation proof (20/20 winners when `one_active_booking_per_slot` is dropped), five concurrent retries with one key, the 18-case bad-input matrix, and a two-process test. Local runs complete in about 1.3–1.6 seconds.
- **Zero-dependency runtime:** No `npm install` step; no lint, format, typecheck, or build scripts by design. `scripts/preflight.js` fails fast below Node 22.13.
- **Payload and timing bounds:** Request bodies cap at 64 KB; SQLite `busy_timeout` is 5000 ms; health probe uses `SELECT 1` with no lock-taking work; graceful-shutdown fallback is 5 seconds.
- **Security controls:** Boundary validation on every input, parameterized SQL only, explicit field selection, database-enforced uniqueness, generic 500 responses, no secrets or `.env` files committed. GitHub automation includes CodeQL, Gitleaks secret scan, dependency review, and Renovate config (Dependabot alerts/secret scanning/push protection are configured at the repository level by the setup script).
- **Known security gaps:** No authentication/ownership on cancels, no rate limiting, no TLS/CORS/security headers inside the Node process (default bind `127.0.0.1`), unencrypted phone numbers in the SQLite file, no OTP verification.
- **Reliability:** Partial unique indexes enforce slot/key invariants across processes; WAL allows two processes to share the file; graceful shutdown closes the DB; health reports degraded state honestly.
- **Compatibility:** API is JSON-only, date/time fixed to IST; browser viewer `/api-docs` requires access to jsDelivr, while `/openapi.json` stays self-contained. No UI means WCAG checks are not applicable to the app itself.

---

## 9. Unit Economics & Quota Budget

| Resource | Limit / Plan | Usage | Notes |
|---|---|---|---|
| Runtime compute | Local Node process; no host currently chosen | 1 process, synchronous SQLite access | `npm start` serves HTTP on `PORT` (default 3000) |
| Database | Local SQLite file at `DB_PATH` | Auto-creates 126 slot rows per 14-day window (9/day × 14) plus bookings rows | No managed database bill; `busy_timeout` 5000 ms; single-writer |
| External APIs | None called by the server | 0 requests | No LLM, payment, SMS, or email integration; app needs no secrets |
| API docs viewer | Scalar loaded from jsDelivr in the browser | 1 script request when `/api-docs` is opened | `/openapi.json` is self-contained and works without the CDN |
| CI / automation | GitHub-hosted workflow runners on a public repo | `.github/workflows/`: CI, CodeQL, secret scan, dependency review, labeler, release, seo-ping, ai-review (disabled unless `ENABLE_AI_REVIEW`), Renovate, dependency auto-merge, maintenance report, repo traffic | No self-hosted runners or paid app services required |
| Secrets | None required by the app | `.env.example` documents three optional settings | Never commit `.env` files |

---

## 10. Success Metrics & Instrumentation

| Metric | Target | How Measured |
|---|---|---|
| Automated regression suite | 42/42 passing | `npm test` (`node --test --test-reporter=spec`), also run by CI workflow |
| Slot invariant under concurrency | Exactly 1 winner for 20 simultaneous requests; 1 active row | `tests/concurrency.test.js` (20-request test and mutation check) |
| Invariant is enforced by the index | Dropping the index changes the result to 20/20 winners | `tests/concurrency.test.js` mutation check |
| Cross-process invariant | One winner across two OS processes sharing one DB file | `tests/multiprocess.test.js` |
| Idempotent retry behavior | Same key/body returns same booking; different body is `409`; 5 concurrent retries → 1 created + 4 replays | `tests/idempotency.test.js` |
| API docs stay in sync | Spec covers all routes, health contract, and response codes; viewer points at `/openapi.json` | `tests/docs.test.js` |
| Health contract | `200 ok` / `503 degraded`; `Cache-Control: no-store`; no leaked internals | `tests/api.test.js`, `tests/docs.test.js` |
| Runtime observability | None beyond startup/shutdown logs and unexpected-error server logs | Honest gap; no metrics endpoint or structured logging yet |

---

## 11. Risks, Assumptions & Open Questions

| Item | Impact | Mitigation / Status |
|---|---|---|
| **No auth or booking ownership** — any known booking id can be cancelled | High if deployed publicly with real data | Known scope cut documented in README/SECURITY; add ownership (e.g. phone OTP or signed cancel token) before real use |
| **SQLite single-writer contention** — one writer at a time; `busy_timeout` 5000 ms | Medium under heavy concurrent writes | Fine for one shop demo; run one instance on a local/persistent disk; monitor failures; move to Postgres if wait timeouts appear |
| **Horizon only seeded at startup** — new day missing until restart | Medium for a long-running server near midnight IST | Restart seeds missing days via `INSERT OR IGNORE`; scheduled seeding is a future improvement |
| **Idempotency keys and bookings never expire/clean up** | Low now; grows with usage | Documented gap; add expiry/retention when needed |
| **Fixed business rules** — one technician, 9 hourly slots 09:00–17:00 starts, IST only, 14-day horizon | Low for this task; limits real-world fit | Assumption: one Pune shop with fixed hourly visits; revisit for real scheduling needs |
| **Undeployed / no live URL** | Medium if reviewers expect a URL | Run locally with `npm start`; deployment guidance is in `docs/DEPLOY.md`; host choice is an open question |
| **Video walkthrough link pending** | Required for assignment submission | Placeholder link in README awaits the user's recorded 2–3 minute walkthrough with voice |

---

## 12. Future Roadmap

- **Authentication & ownership** — phone OTP or signed cancel token so only the booking owner (or authenticated staff) can cancel.
- **Rate limiting & observability** — per-IP limits, structured logs, and basic metrics for health/conflict rates.
- **Deployment** — single-instance Node host with a persistent disk for SQLite, termination/TLS and security headers at a reverse proxy; document and execute only after host values are confirmed.
- **Automatic horizon extension** — scheduled seeding so new IST days appear without a restart.
- **Idempotency key lifecycle** — expiry/retention policy and cleanup job once volume requires it.
- **Admin/query endpoints** — list bookings for a date and fetch a booking by id for shop staff, behind auth.
- **Scheduling flexibility** — configurable hours, durations, holidays, multiple technicians; migrate to Postgres if write concurrency or multi-instance deployments outgrow SQLite.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

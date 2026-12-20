# Engineering Decisions — Sunrise Repairs API

Architecture Decision Records (ADRs) for this repository. Every entry reflects a real decision in the codebase, with alternatives compared and triggers that would justify revisiting it.

---

## ADR-01 — Enforce slot uniqueness in SQLite, not in request-handler code

**Context:** Sunrise Repairs has one technician and one visit per one-hour slot. Two customers requesting the same slot at the same instant must never both get a booking — not even when handled by separate OS processes sharing one database file. A `SELECT` to check availability before `INSERT` leaves a race window between the check and the write.

### Options Considered

| Option | Concurrent safety | Ops complexity | Verdict |
|---|---|---|---|
| **Atomic `INSERT ... ON CONFLICT DO NOTHING RETURNING *` + partial unique index `one_active_booking_per_slot`** | Database arbitrates: 20 simultaneous requests → exactly 1×`201`, 19×`409`, 1 active row; same across 2 processes | Low (constraint lives in schema) | ✅ **Chosen** |
| Application-level `SELECT` availability, then `INSERT` | Unsafe: the mutation test (same request flow with the index dropped) shows all 20/20 inserts succeed | Low code, high race risk | ❌ Rejected |
| In-process JS mutex / serialized queue | Only protects one process; the two-process test would fail without a DB constraint | Medium | ❌ Rejected |
| External distributed lock (Redis) | Atomic if implemented correctly, but adds a paid service, dependency, and lock-expiry failure modes | High | ❌ Rejected |

**Decision & Reason:** The invariant lives in the database. `src/db.js` creates the partial unique index:

```sql
CREATE UNIQUE INDEX one_active_booking_per_slot
  ON bookings (slot_id) WHERE status = 'active';
```

`tryInsert` in `src/bookings.js` is the only claim path: one parameterised `INSERT ... ON CONFLICT DO NOTHING RETURNING *` statement with no availability check before it. A returned row means this request won (`201`); an empty result means a unique constraint fired and `resolveConflict` decides between an idempotent replay and `409`. `tests/concurrency.test.js` asserts 20 distinct customers (distinct phones, names, and idempotency keys) produce exactly one winner and one active row; its mutation test drops the index and proves all 20 then succeed. `tests/multiprocess.test.js` runs the same race split across two OS processes sharing the WAL database.

**Tradeoff Accepted:** SQLite has one writer at a time, `DatabaseSync` calls block the Node event loop, and the conflict path needs follow-up reads to classify the loser. A cancelled-between-insert-and-read race is handled by a bounded 3-attempt loop (`bookSlot`) before returning `409 SLOT_TAKEN`. The service cannot be horizontally scaled by simply adding app instances on different machines.

**Reversal Trigger:** Revisit and move the same partial-unique-index guarantee to PostgreSQL if any of these occur: (a) a second machine must share the database (SQLite WAL over network filesystems is not an option), (b) `SQLITE_BUSY` or waits reaching the 5000 ms `busy_timeout` appear under real traffic, or (c) synchronous SQLite queries visibly stall the HTTP event loop (proposed trigger: p95 booking request above 250 ms). The database constraint must remain the arbiter after any move.

---

## ADR-02 — Zero runtime dependencies on Node.js built-ins

**Context:** The API has seven paths and one core invariant. It should run on a fresh clone with no install step or native build, and stay easy for a reviewer to run and audit.

### Options Considered

| Option | Install / build | Monthly cost | Ops complexity | Verdict |
|---|---|---|---|---|
| **Node.js ≥ 22.13 built-ins: `node:http`, `node:sqlite`, `node:crypto`, `node:test`** | None (`npm start`, `npm test` directly) | $0 software cost | Low: one runtime, one SQLite file | ✅ **Chosen** |
| Express/Fastify + `better-sqlite3` + Zod | `npm install`, native compile for SQLite driver | $0 for OSS libs | Medium: dependency tree, lockfile, rebuilds | ❌ Rejected |
| Next.js API routes + hosted Postgres (Vercel/Neon) | `npm install`, build step, external DB & secrets | Free tiers may work; paid when outgrown | High: remote DB, env/secrets, deployment coupling | ❌ Rejected |
| Python FastAPI + stdlib `sqlite3` | `pip install fastapi/uvicorn` | $0 | Medium: second language/toolchain | ❌ Rejected (Node.js chosen stack) |

**Decision & Reason:** `package.json` declares no `dependencies` or `devDependencies`. `src/server.js` uses `node:http`; `src/db.js` uses `node:sqlite` and opens the file with WAL, `busy_timeout = 5000`, and foreign keys ON; tests use `node:test` with real HTTP requests and a fresh temporary SQLite file per test server. `scripts/preflight.js` fails with a friendly message before `start`/`test` if Node is older than 22.13, the floor for built-in `node:sqlite` without flags. CI installs with npm (no lockfile/deps) and runs `npm test` on Node 22.

**Tradeoff Accepted:** `DatabaseSync` is synchronous, so a slow query or lock wait blocks the event loop. There is no framework-provided routing, body parsing, or schema validation — those are hand-written in `src/app.js` and `src/validate.js`. No migration framework: schema changes rely on idempotent `CREATE ... IF NOT EXISTS` and would need an expand-and-contract process once deployed. Minimum runtime is Node 22.13+.

**Reversal Trigger:** Adopt a database driver/server (and likely a framework) when the app needs asynchronous queries, multiple app instances, or managed Postgres (see ADR-01), or when the hand-written surface cost outweighs zero dependencies (proposed threshold: more than ~10 routes or two or more contributors hitting missing middleware such as auth, rate limiting, or uploads). Otherwise keep the dependency count at zero.

---

## ADR-03 — Cancelling is a status change, not a row delete

**Context:** When a customer cancels, the slot must become bookable again, the API must answer repeat cancels safely, and the shop benefits from keeping a record of what happened.

### Options Considered

| Option | History preserved | Repeat-cancel behavior | Schema impact | Verdict |
|---|---|---|---|---|
| **Status change `active` → `cancelled` + `cancelled_at`, with the slot index partial on `WHERE status = 'active'`** | Yes, row stays | `200` + `Idempotent-Replay: true` | None beyond columns already present | ✅ **Chosen** |
| Hard `DELETE` of the booking row | No | Second call returns `404` unless a tombstone is kept | Needs tombstone/audit table for history | ❌ Rejected |
| Separate `active_bookings` and booking-history tables | Yes (if moved transactionally) | Requires extra lookup/transaction | Two tables, move logic, more ways to drift | ❌ Rejected |

**Decision & Reason:** `cancelBooking` in `src/bookings.js` selects the row, returns `404 BOOKING_NOT_FOUND` if absent, returns immediately with `replayed: true` if already cancelled, otherwise runs `UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'active'`. Because `one_active_booking_per_slot` only indexes active rows, the cancelled row leaves the index and another customer's `INSERT` for the same slot succeeds immediately. The conditional update makes concurrent cancels safe: a zero row-change count is reported as a replay of the already-cancelled booking, and `tests/api.test.js` covers cancel → slot free → rebook with a new id and repeat cancel returning `200` with the same `cancelled_at`.

**Tradeoff Accepted:** Rows are never deleted, so the `bookings` table and its idempotency keys grow without a cleanup job. Every "is this slot free?" query must filter `status = 'active'` (the `LEFT JOIN` in `listFreeSlots` does). Cancellation has no ownership check — anyone with a booking id can cancel — which is documented as a scope cut, not an oversight.

**Reversal Trigger:** Add an archival/anonymisation or retention job when storage or privacy policy requires deleting old customer data (proposed trigger: a retention requirement exists, or the `bookings` table exceeds ~1,000,000 rows). Add ownership/auth to cancellation before storing real customer data on a public network, and extend the status model (`refunded`, `no_show`) only if the shop's operating flow needs states beyond active/cancelled.

---

## ADR-04 — Retry safety with an optional `Idempotency-Key`, request hash, and no-key phone/slot/service replay

**Context:** If a client loses the network after sending `POST /bookings`, retrying must return the original booking instead of creating a second one or failing as taken. Clients may or may not send an idempotency key; retries and concurrent retries can arrive together; replay state must survive process restarts and work across processes sharing the SQLite file.

### Options Considered

| Option | Works without client changes | Survives restart / 2 processes | Detects key reuse with different body | Extra infrastructure | Verdict |
|---|---|---|---|---|---|
| **Optional `Idempotency-Key` + SHA-256 request hash stored on row + partial unique key index + no-key phone/slot/service replay** | Yes (key optional) | Yes (SQLite rows/index) | Yes (`409 IDEMPOTENCY_KEY_REUSED`) | None | ✅ **Chosen** |
| Mandatory `Idempotency-Key` only | No — key-less retries would be rejected or duplicate | Yes | Yes | None | ❌ Rejected |
| In-memory `Map` or Redis TTL cache of keys | Yes for Redis | No for memory; Redis adds service | Yes | Memory/Redis | ❌ Rejected |
| Deduplicate only by phone + slot + service | Yes | Yes | No — cannot distinguish key reuse with changed fields | None | ❌ Rejected |

**Decision & Reason:** `bookSlot` computes `request_hash = SHA-256(JSON.stringify([slot, service, name, phone]))` over normalised fields and stores it with the optional key on the booking row. The partial unique index `one_booking_per_idempotency_key ON bookings (idempotency_key) WHERE idempotency_key IS NOT NULL` makes concurrent retries with one key race safely: exactly one insert wins, the others re-read the key's row. `resolveConflict` checks the key first — same hash returns `200` + `Idempotent-Replay: true`, different hash throws `409 IDEMPOTENCY_KEY_REUSED` with `field: "idempotency_key"`. Without a key, an active booking for the same slot with the same phone and service is treated as a retry (`200`); any other holder yields `409 SLOT_TAKEN`. Covered in `tests/idempotency.test.js`: same key twice, 5 concurrent retries with one key (1 created + 4 replays, one booking id), key reuse with different slot, no-key retry, same phone different service → `409`, and replay after cancel returns the original cancelled booking.

**Tradeoff Accepted:** Keys are global (one key identifies one booking attempt), never expire, and have no cleanup job. The no-key fallback matches only an active booking's phone, slot, and service — it deliberately does not compare the name, and once that booking is cancelled a key-less retry can create a new active booking on the freed slot. A key replay after cancellation returns the original cancelled booking rather than booking the slot again; a new booking needs a new key.

**Reversal Trigger:** Introduce key expiry/cleanup (proposed replay window: 24 hours) when clients need keys reusable after a retention window, or when key/booking volume makes unbounded growth a concern. If consumers require stronger no-key deduplication (e.g. compare name too) or scoped keys per customer, change the contract in a versioned way. If idempotency needs to span multiple services/databases, move replay state to a shared store (Postgres row/table).

---

## ADR-05 — Hand-written validation with in-code OpenAPI 3.1 and a CDN Scalar viewer

**Context:** The toolkit requires a standard health contract and interactive API documentation; the project also needs clear bad-input errors with stable codes and must stay zero-dependency.

### Options Considered

| Option | Validation clarity | Docs accuracy | Dependencies | Verdict |
|---|---|---|---|---|
| **Hand-written field parsers + in-code OpenAPI 3.1 document + Scalar viewer HTML loaded from jsDelivr** | Explicit `ApiError(400, code, message, field)` | Spec is served from the same process at `/openapi.json`; `tests/docs.test.js` asserts route/schema coverage | None at runtime; browser loads Scalar from CDN | ✅ **Chosen** |
| Framework + schema library (Zod/TypeBox) generating OpenAPI automatically | Strong typed schemas | Single source of truth | Adds packages, build/config | ❌ Rejected |
| No OpenAPI/health contract | Weak | None | None | ❌ Rejected |
| FastAPI automatic `/docs` | Strong (Pydantic) | Built-in | Python stack + deps | ❌ Rejected (Node.js stack) |

**Decision & Reason:** `src/validate.js` parses each field with explicit rules and throws `ApiError(400, code, message, field)` — 19 stable error codes are documented in `src/openapi-components.js`. `src/app.js` enforces JSON-only bodies, the 64 KB cap, JSON object shape, and `405` + `Allow` responses. `src/health.js` implements the standard health contract (`200`/`503`, uptime, timestamp, `checks`, `Cache-Control: no-store`, `SELECT 1` probe without leaking internals). `src/openapi.js` and `src/openapi-components.js` describe all seven paths, response codes, replay headers, and schemas; `src/api-docs.js` serves a single HTML page loading Scalar from `https://cdn.jsdelivr.net/npm/@scalar/api-reference` with `data-url="/openapi.json"`. `tests/docs.test.js` verifies the spec lists every route, the required booking fields/service enum, key responses, the viewer's `data-url`, and that a failing DB probe returns `503` degraded without leaking the error message.

**Tradeoff Accepted:** Validation rules and OpenAPI constraints are maintained separately by hand and can drift; tests and review catch route-level drift but not every wording difference. The interactive viewer needs network access to jsDelivr (the JSON spec itself is self-contained and works offline). Hand-written JSON body buffering and routing means fewer built-in protections than a mature framework provides.

**Reversal Trigger:** Adopt schema-driven validation/OpenAPI generation if the API grows past a proposed ~10 routes or two schema-drift issues reach `main`/review. If a strict CSP or offline viewer becomes a requirement, self-host the Scalar bundle (with SRI/CSP) or switch to a bundled Swagger UI instead of the CDN script.

---

## What I'd improve next

- **Add authentication/ownership for cancels and rate limiting** — currently anyone with a booking id can cancel and nothing throttles requests; a phone OTP or signed cancel token plus per-IP limits is the prerequisite for exposing this on a public network with real data.
- **Deploy on a single-instance Node host with a persistent disk and reverse proxy** — terminate TLS and add security headers at the proxy; run one instance so SQLite's file has a single writer. See [DEPLOY.md](DEPLOY.md).
- **Extend the slot horizon without restarts** — seed missing days on a schedule (or lazily on request) so a long-running server past IST midnight still offers the full 14-day window.
- **Add key expiry, booking retention, and observability** — TTL cleanup for idempotency keys, structured request/error logs, and basic metrics for health/conflict rates.
- **Add an index on `slots(slot_date)` if slot history grows** — the current fixed 14-day table is tiny, but old days accumulate as restarts seed forward.

---

## Explicit Non-Decisions (Deferred)

| Feature | Why Deferred | Trigger to Build |
|---|---|---|
| User accounts, OAuth, sessions, roles | Public demo has no real customer accounts and the three required actions do not need login | First real customer data or public deployment; before exposing cancel to untrusted users |
| OTP phone verification / cancel ownership tokens | Explicit assignment scope cut; documented in README and SECURITY | Before public deployment with real bookings; or any real customer data |
| Rate limiting / WAF / CORS policy | Bound to `127.0.0.1` by default; not publicly exposed; no browser frontend calling cross-origin | Public deployment or observed abuse; add limits at reverse proxy/app before launch |
| Multi-technician scheduling, variable durations, lunch/holidays | Shop model is one technician, nine fixed one-hour slots 09:00–17:00 starts | Shop adds staff, service durations differ, or holidays/breaks must be blocked |
| Non-IST time zones | Single Pune shop; IST is fixed UTC+05:30 | Shop operates outside India or multiple regions need local calendars |
| Payments, refunds, SMS/email confirmations | Out of scope for the booking API task; no payment/SMS/email credentials required | Customers need prepayment or visit confirmations as a product requirement |
| Redis / external cache or queue | No cache needed; SQLite file plus partial unique indexes carry all state, including idempotency | After moving to Postgres/multiple instances when shared locks/sessions/rate-limit counters are needed |
| Deployment (Vercel/Render/Railway), custom subdomain, DNS | Not deployed yet; SQLite needs a persistent local disk (serverless filesystems are ephemeral); no host or subdomain confirmed by the user (DNS changes require explicit confirmation) | User selects and confirms a host and domain; follow [DEPLOY.md](DEPLOY.md) |
| Docker image / GHCR package | No container hosting chosen; `release.yml` only builds/pushes GHCR when a root `Dockerfile` exists | Container-based host chosen; add a minimal Node 22 Dockerfile with a persistent volume for `DB_PATH` |
| Research artifacts (`CITATION.cff`, `.zenodo.json`, Zenodo DOI) | Not a research/academic project | Never for this repo unless it becomes a citable research artifact |
| Accessibility docs / UI checks | Backend HTTP API only; no frontend UI (only the CDN Scalar developer viewer) | A frontend UI is added; then add `ACCESSIBILITY.md` and browser tests |

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

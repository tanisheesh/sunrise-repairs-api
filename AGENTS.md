# Sunrise Repairs API — Agent Development Guidelines

Follow these rules strictly on every file you create or modify in **Sunrise Repairs API**.

---

## 1. File Organization & Architecture

- **File naming:** use `kebab-case` for JavaScript files (`openapi-components.js`, `api-docs.js`), except short single-word module names that already exist (`app.js`, `db.js`, `health.js`). Test files end in `.test.js`.
- **File size limit:** Keep files focused and **under 300 lines**. Split growing files into cohesive modules under `src/`.
- **Layered separation (backend only, no frontend):**
  - `src/server.js` — process boot: env vars, open DB, listen, graceful shutdown.
  - `src/app.js` — HTTP layer: tiny router, JSON body reading with the 64 KB cap, response helpers, error mapping. Route handlers stay thin: validate input → call `bookings.js` → return JSON.
  - `src/validate.js` — field-level parsers that throw `ApiError(400, ...)` with a stable `code` and `field`.
  - `src/slots.js` — pure IST date/slot calendar rules (9 hourly slots, 14-day horizon).
  - `src/db.js` — SQLite pragmas, schema, the two partial unique indexes, and idempotent slot seeding.
  - `src/bookings.js` — list / book / cancel domain logic and conflict resolution.
  - `src/health.js`, `src/openapi.js`, `src/openapi-components.js`, `src/api-docs.js` — health contract and API documentation served by the app.
- **Zero runtime dependencies:** Only Node built-ins (`node:http`, `node:sqlite`, `node:crypto`, `node:test`). Do not add npm packages, frameworks, ORMs, query builders, or build steps without an explicit decision recorded in `docs/DECISIONS.md`.

---

## 2. Code Style & Strictness

- **No dead code or debug clutter:** Never leave unused imports, commented-out blocks, or stray `console.log` statements. Startup and shutdown logs in `src/server.js` are the only expected console output.
- **Named exports at definition:** Prefer `export function foo()` at definition point. No `export default`.
- **Control flow & async:** Use `async/await` (no raw `.then()` chains or nested callbacks). Prefer early returns and lookup objects over sprawling `switch` blocks.
- **Strict equality:** Always use `===` and `!==` (never `==` / `!=`).
- **JSDoc on exported modules:** Keep concise docstrings on exported functions and contracts.
- **Error handling:** Let pure helpers throw descriptive errors. Catch at the HTTP boundary (`createHandler`) and map known `ApiError`s to their status/code; turn everything else into a logged, generic `500 INTERNAL` response. Never leave empty `catch {}` blocks, and never leak stack traces or SQL errors to callers.

---

## 3. Service, API & Security Rules

- **Boundary validation first:** Every request body, query parameter, path id, and header is validated in `src/validate.js` or by explicit checks before any database write. Pick fields explicitly; never spread raw request JSON into SQL.
- **Parameterized SQL only:** Use `?` placeholders with `db.prepare(...)`. Never interpolate user input into SQL.
- **Never replace the booking invariant with check-then-insert:** Slot ownership must stay enforced by the partial unique index `one_active_booking_per_slot` (`ON bookings (slot_id) WHERE status = 'active'`) inside the single `INSERT ... ON CONFLICT DO NOTHING RETURNING *` statement in `bookings.js`. A pre-insert `SELECT` for availability is a regression, even as an "optimisation".
- **Idempotency contract:** Keep the partial unique index on `bookings(idempotency_key)`; a retry with the same key and identical request hash returns `200` + `Idempotent-Replay: true`; same key with a different request is `409 IDEMPOTENCY_KEY_REUSED`; no-key retry with same phone+slot+service while active returns the original booking. Request hash covers slot, service, name, and phone.
- **Cancel semantics:** Cancelling is a status change (`active` → `cancelled`) plus `cancelled_at`; repeat cancels are `200` with `Idempotent-Replay: true`; unknown ids are `404 BOOKING_NOT_FOUND`. Nothing deletes booking rows.
- **Error shape:** Always `{ "error": { "code", "message", "field"? } }`. Keep codes stable and documented in `docs/USAGE.md`, `src/openapi.js`, and `src/openapi-components.js` when routes change.
- **Health & API docs:** Keep `GET /health` on the standard contract (`200`/`503`, `Cache-Control: no-store`, a `SELECT 1` database probe, no leaked internals). Keep `/openapi.json` and `/api-docs` in sync with every route, status code, and header. The interactive viewer loads Scalar from jsDelivr; the JSON spec itself must stay self-contained.
- **Request limits:** Keep the 64 KB body cap, JSON-only `Content-Type` check for bodies, and `405` responses with an `Allow` header.
- **No secrets required:** The app reads only `PORT`, `HOST`, and `DB_PATH`. Never commit `.env*` files (`.env.example` holds names/comments only). Do not log names, phone numbers, or full request bodies.
- **No auth is a known scope cut:** This is a public demo API — anyone with a booking id can cancel. Do not expose it on a public network with real customer data until authentication/ownership is added (see `SECURITY.md` and `docs/DECISIONS.md`).

---

## 4. Testing & Verification

- **No work is complete without tests** in the same change:
  - New pure helpers/validators → unit tests covering happy path plus null/empty/boundary cases.
  - New or changed API routes → integration tests against a real HTTP server (`tests/helpers.js`) covering success and failure status codes.
  - Bugfixes → regression test that fails before the fix.
  - Anything touching booking concurrency → the 20-request test, the index-mutation check, and the two-process test must all keep passing.
- **The 20-request test must stay honest:** 20 distinct phones (`9876543200`…`9876543219`), distinct names, and distinct idempotency keys (`spot-race-key-0`…`19`) so idempotency cannot mask a double booking. The mutation test must drop `one_active_booking_per_slot` and prove all 20 requests then succeed; never skip or weaken it.
- **Deterministic tests:** Use the frozen clock (`FIXED_NOW` in `tests/helpers.js`) and a fresh temporary SQLite database per server. Tests must never share state or depend on execution order.
- **Never bypass checks:** Never delete tests, add `.skip`, or weaken assertions to force green CI.

### Verification Commands (Run Before Finishing)

```bash
npm test      # 42 tests via Node's built-in test runner (needs Node 22.13+)
```

There are no lint, format, typecheck, or build scripts by design: plain ESM JavaScript, zero dependencies. CI runs the same `npm test`.

If `coderabbit` CLI is installed locally, optionally run a pre-PR review on your changes:

```bash
coderabbit review --agent --uncommitted   # or --base main --gate major
```

---

## 5. Git & Commit Rules

- **Atomic commits:** `<emoji> [#issue] [scope:] <present tense lowercase message>` (see `CONTRIBUTING.md`).
- **PRs:** PR titles follow the commit format (`<emoji> [scope:] <present tense lowercase message>`) because squash merges use the PR title as the commit on `main`; fill the PR template, and include docs / `.env.example` / tests / OpenAPI updates in the same PR.
- **Safety:** Never force-push or run `git reset --hard` on `main`. Record any production rollback SHA and reason in a commit or PR.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

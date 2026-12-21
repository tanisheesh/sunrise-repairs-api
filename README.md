<p align="center">
  <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#F97316" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3v6" /><path d="M16 17a4 4 0 0 0-8 0" /><path d="m19.07 9.93-1.41 1.41" /><path d="M2 17h2" /><path d="M20 17h2" /><path d="M22 21H2" /><path d="m4.93 9.93 1.41 1.41" /><path d="m9 6 3-3 3 3" />
  </svg>
</p>

<h1 align="center">Sunrise Repairs API</h1>

<p align="center">
  <strong>Booking API for Sunrise Repairs that never sells one slot twice.</strong>
</p>

<p align="center">
  <a href="docs/USAGE.md"><strong>API Reference</strong></a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/SETUP.md">Setup</a> ·
  <a href="docs/DECISIONS.md">Decisions</a> ·
  <a href="docs/DEPLOY.md">Deploy</a>
</p>

<p align="center">
  <a href="https://github.com/tanisheesh/sunrise-repairs-api/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tanisheesh/sunrise-repairs-api/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI"></a>
  <a href="https://github.com/tanisheesh/sunrise-repairs-api/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/tanisheesh/sunrise-repairs-api/codeql.yml?branch=main&style=flat-square&logo=github&logoColor=white&label=CodeQL" alt="CodeQL"></a>
  <img src="https://img.shields.io/badge/License-GPL--3.0-F97316?style=flat-square" alt="License">
  <a href="https://github.com/sponsors/tanisheesh"><img src="https://img.shields.io/badge/Sponsor-GitHub_Sponsors-EA4AAA?style=flat-square&logo=githubsponsors&logoColor=white" alt="Sponsor"></a>
  <a href="https://buymeacoffee.com/tanisheesh"><img src="https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>
  <br>
  <img src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite">
</p>

---

## What is Sunrise Repairs API?

Sunrise Repairs is a made-up one-technician appliance repair shop in Pune. This backend lets customers list free visit slots for a date, claim one with their name and phone, and cancel a booking so the slot becomes bookable again. Instead of a check-then-insert handler with a race window, SQLite partial unique indexes inside one atomic `INSERT` enforce that a slot holds at most one active booking — so 20 simultaneous requests still produce exactly one winner, even across two server processes sharing the database. No framework, no ORM, no runtime dependencies: Node.js 22.13+ built-ins only. Built for the Inner Circle backend task (Round 2).

Needs **Node.js 22.13 or newer** (Node 24 LTS recommended); there is nothing to install.

```bash
npm start     # http://127.0.0.1:3000, SQLite at ./data/sunrise.db
npm test      # 42 tests, about 1.5 seconds
```

Configuration, seeded calendar, and troubleshooting live in [docs/SETUP.md](docs/SETUP.md).

---

## Launch film

A 22-second launch film, no voiceover — the API itself: one 09:00 slot, twenty simultaneous `POST /bookings` requests, one `201`, nineteen `409 SLOT_TAKEN`, then cancel and rebook.

https://github.com/user-attachments/assets/02bad8ec-59eb-49a4-9947-7ec3f9895fcb

---

## What you get

- **Free-slot calendar** — `GET /slots?date=YYYY-MM-DD` lists unbooked one-hour IST slots (9 per day, 09:00–18:00, 14-day window).
- **Conflict-proof booking** — `POST /bookings` validates every field and claims the slot through one atomic SQLite insert; 20 simultaneous requests yield one `201` and nineteen `409 SLOT_TAKEN`.
- **Idempotent retries** — optional `Idempotency-Key`: same key and fields replays `200` with `Idempotent-Replay: true`; same key with changed fields is `409 IDEMPOTENCY_KEY_REUSED`; a no-key retry with the same phone, slot, and service also returns the original booking.
- **Reversible cancellations** — `DELETE /bookings/{id}` marks the booking cancelled and frees the slot immediately; repeat cancels replay `200`; rows stay as history.
- **Health and API docs** — `GET /health` (`200`/`503`, `Cache-Control: no-store`), a self-contained OpenAPI 3.1 spec at `/openapi.json`, and a Scalar viewer at `/api-docs`.

### Example — list, book, retry, conflict, cancel

```bash
curl "http://127.0.0.1:3000/slots?date=2026-12-21"
curl -i -X POST "http://127.0.0.1:3000/bookings" -H "Content-Type: application/json" -H "Idempotency-Key: demo-key-0001" --data-raw '{"slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"98765 43210"}'
curl -i -X DELETE "http://127.0.0.1:3000/bookings/bk_8d04f0b48f82"
```

Real captured `201 Created` from the booking:

```json
{"booking":{"id":"bk_8d04f0b48f82","slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"+919876543210","status":"active","created_at":"2026-12-20T17:06:12.112Z","cancelled_at":null}}
```

Repeating the same key and body returns `200 OK` with `Idempotent-Replay: true` and the same booking id. Another customer asking for that slot gets `409 Conflict` with no details of the existing booking:

```json
{"error":{"code":"SLOT_TAKEN","message":"Slot 2026-12-21T09:00 is already booked.","field":"slot"}}
```

The `DELETE` response marks the booking `"status":"cancelled"` with a non-null `cancelled_at`; cancelling again replays `200`, and another customer can then book the freed slot (`201`, new booking id). Every error uses `{ "error": { "code", "message", "field"? } }`. Full endpoint reference, all 19 error codes, and more real captures: [docs/USAGE.md](docs/USAGE.md).

---

## By the numbers

| Metric | Value | Source |
|---|---|---|
| Automated tests | 42 tests across 5 files | `npm test`, `tests/` |
| Runtime dependencies | 0 — Node.js built-ins only | `package.json` |
| Concurrent booking winners | 1×`201` + 19×`409`, 1 active row for 20 simultaneous requests | `tests/concurrency.test.js` |
| Index mutation proof | Dropping `one_active_booking_per_slot` lets all 20 requests win | `tests/concurrency.test.js` |
| Cross-process winner | 1 for 20 requests split 10/10 across 2 server processes | `tests/multiprocess.test.js` |
| Seeded calendar | 14 days × 9 one-hour slots = 126 slots in IST | `src/db.js`, `src/slots.js` |
| Request body cap / SQLite busy wait | 64 KB / 5000 ms | `src/app.js`, `src/db.js` |

---

## Live stats

<p align="center">
  <a href="https://github.com/tanisheesh/sunrise-repairs-api/blob/repo-traffic/history.json"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftanisheesh%2Fsunrise-repairs-api%2Frepo-traffic%2Fbadges%2Fviews.json&style=flat-square" alt="Views"></a>
  <a href="https://github.com/tanisheesh/sunrise-repairs-api/blob/repo-traffic/history.json"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftanisheesh%2Fsunrise-repairs-api%2Frepo-traffic%2Fbadges%2Fvisitors.json&style=flat-square" alt="Unique visitors (14 days)"></a>
  <a href="https://github.com/tanisheesh/sunrise-repairs-api/graphs/commit-activity"><img src="https://img.shields.io/github/commit-activity/m/tanisheesh/sunrise-repairs-api?style=flat-square&label=commits&color=2563EB" alt="Commits per month"></a>
</p>

<p align="center"><sub>Views counted from GitHub Traffic since tracking started, refreshed daily. Visitors = unique visitors in the last 14 days.</sub></p>

---

## Stack

| Layer | Tech |
|---|---|
| Backend | Node.js · ESM · `node:http` · `node:sqlite` · `node:crypto` |
| Database | SQLite · WAL mode · partial unique indexes |
| API docs | OpenAPI 3.1 (`/openapi.json`) · Scalar viewer (`/api-docs`, jsDelivr) |
| Tests | Node.js built-in test runner (`node:test`) · real HTTP + temporary SQLite per test |
| CI / automation | GitHub Actions (CI, CodeQL, Gitleaks, dependency review, labeler, Renovate, maintenance and traffic reports) |
| Hosting | None yet — local `npm start`; requirements in [docs/DEPLOY.md](docs/DEPLOY.md) |

---

## Engineering Decisions

**Why enforce slot uniqueness in SQLite instead of request-handler code?** A `SELECT`-then-`INSERT` check leaves a race window, and an in-process lock only protects one process. The invariant is a partial unique index plus one atomic insert:

```sql
CREATE UNIQUE INDEX one_active_booking_per_slot ON bookings (slot_id) WHERE status = 'active';
INSERT INTO bookings (...) VALUES (...) ON CONFLICT DO NOTHING RETURNING *;
```

A returned row means this request won (`201`); an empty result means SQLite refused the insert and the handler classifies it as an idempotent replay or `409`. The mutation check proves the 20-request test is sensitive to the index: drop the index and all 20 requests win.

**Why zero runtime dependencies?** Node 22.13+ ships `node:sqlite`, so a fresh clone runs `npm start` and `npm test` with no install step, native module, framework, or ORM. Tradeoff: `DatabaseSync` is synchronous and SQLite has one writer, so heavy contention blocks the event loop; move to an async driver/PostgreSQL if multi-instance or load appears (ADR-01/02).

**Why is cancellation a status change, not a row delete?** It keeps booking history and, because the slot index only covers active rows, cancelling removes the row from the index and reopens the slot immediately. A conditional `UPDATE ... WHERE status = 'active'` makes concurrent cancels safe; a repeat cancel replays `200`.

**Why an optional idempotency key plus a request hash?** The key and SHA-256 hash of `[slot, service, name, phone]` live on the booking row, so replay state survives restarts without Redis. Concurrent retries with one key race through the partial key index: one `201`, the rest replay the winner's booking; reusing a key with changed fields is rejected instead of returning a different booking.

**Why hand-written validation and in-code OpenAPI?** Each field parser throws a stable `ApiError(400, code, message, field)`, and `/openapi.json` is served by the same process; `tests/docs.test.js` asserts all seven routes, required fields, response codes, and the Scalar viewer target. Tradeoff: rules and spec are maintained by hand and can drift, which tests and review catch at the route level. Full ADRs, alternatives, and reversal triggers: [docs/DECISIONS.md](docs/DECISIONS.md).

**What would you improve next?** Add authentication/ownership (phone OTP or signed cancel token) and rate limiting before real customer data or public exposure; grow the slot horizon automatically instead of only at startup; add idempotency-key expiry/retention; deploy one instance with a persistent disk behind a TLS reverse proxy.

---

## What is missing

- **No authentication or authorisation.** Anyone who knows a booking id can cancel it, and phone numbers are not OTP-verified.
- **No rate limiting, abuse protection, structured logging, metrics, or tracing** — only startup/shutdown logs and logged unexpected errors.
- **Fixed schedule, one technician, IST only.** Nine one-hour slots per day (09:00–17:00 starts), 14-day horizon; no variable durations, lunch breaks, holidays, multiple technicians, or other time zones.
- **The 14-day window only grows on restart.** A server running past midnight IST does not seed the new day until restarted.
- **Idempotency keys never expire and bookings are never deleted.** No retention or cleanup job exists; there are no admin endpoints to list a day's bookings or fetch a booking by id.
- **SQLite single writer.** WAL plus `busy_timeout = 5000` ms works for one shop's traffic; heavy write contention makes requests wait, and synchronous calls block the event loop. Concurrency is tested up to 20 simultaneous requests in one process and 20 across two processes — not distributed load.
- **Not deployed; plain HTTP inside Node.** No HTTPS/TLS, CORS, or security headers in the process (it binds `127.0.0.1` by default), and no Dockerfile.
- **No payments, refunds, SMS, or email confirmations.**

---

## Time spent

About **4 hours** in one sitting: schema and concurrency design (~45 min), implementation (~45 min), tests including the 20-request, mutation, and two-process proofs (~45 min), docs and README with real captured responses (~45 min), repository setup-toolkit configuration and workflows (~30 min), verification and recording script (~30 min). The 22-second launch film and the 2:47 narrated walkthrough (script, AI voice, composition, render, checks) added roughly **1.5 hours** on top.

---

## AI use

Declared in full, as required:

- **OpenCode** (AI coding agent) running **DeepSeek V4.1 Flash** was used to design and draft the SQLite schema and concurrency approach, write the Node.js source and test suite, generate the `docs/` set and this README, apply the `setup-toolkit` repository templates/workflows/policies, and run verification commands (tests and `curl.exe` captures).
- The 22-second **launch film** and the 2:47 **narrated walkthrough** were both generated by AI (OpenCode + Hyperframes): the visuals are an HTML/GSAP composition over the real captured API responses and real `npm test` output, and the narration is a synthetic **Kokoro-82M** voice (`af_heart`) — it is not my own voice.
- Music in both videos: "Happy Beats Business Moves Vol. 12" by Sascha Ende ([filmmusic.io](https://filmmusic.io)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- No other AI tools or assistants were used.

---

## Video walkthrough

https://github.com/user-attachments/assets/1c3a69aa-8e3d-426c-a569-09e9eb4734a2

A 2:47 narrated walkthrough works through the real captured API responses (list slots, book, retry, conflict, cancel, re-book, the 20-request race), the real `npm test` output (42 passing), then opens `src/db.js` and `src/bookings.js` to explain where double booking is stopped and why the 20-request test passes for the right reason.

---

## Docs

| Document | Description |
|---|---|
| [Usage](docs/USAGE.md) | Endpoint reference, real curl examples, all 19 error codes, retry rules, and configuration |
| [Architecture](docs/ARCHITECTURE.md) | Topology and sequence diagrams, request flow, schema/indexes, security, scale ceilings |
| [Decisions](docs/DECISIONS.md) | ADRs with options compared, tradeoffs, and reversal triggers |
| [Setup](docs/SETUP.md) | Local run, environment variables, seed data, tests, troubleshooting |
| [Deploy](docs/DEPLOY.md) | Hosting requirements, migrations/backups, smoke checks, incident runbooks |
| [PRD](docs/PRD.md) | Problem, before/after, user stories, edge cases, unit economics |
| [Contributing](CONTRIBUTING.md) | Branching, PR gates, emoji commit style, AI contribution rules |
| [Changelog](CHANGELOG.md) | Release history (v1.0.0) |
| [Security](SECURITY.md) | Vulnerability reporting, automated controls, Safe Harbor |
| [Code of Conduct](CODE_OF_CONDUCT.md) | Community standards and reporting |

---

## Repository layout

```text
src/       server.js, app.js, db.js, bookings.js, slots.js, validate.js, errors.js
           health.js, openapi.js, openapi-components.js, api-docs.js
scripts/   preflight.js (Node >= 22.13 check)
tests/     helpers + api, concurrency, idempotency, multiprocess, docs (42 tests)
docs/      PRD, ARCHITECTURE, DECISIONS, SETUP, DEPLOY, USAGE
.github/   workflows (CI, CodeQL, secret scan, dependency review, release, reports),
           issue/PR templates, CODEOWNERS, FUNDING, labeler, renovate config
```

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

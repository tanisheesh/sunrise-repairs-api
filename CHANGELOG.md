# Changelog

All notable changes to **Sunrise Repairs API** are documented here.

This format is based on [Keep a Changelog](https://keepachangelog.com), and releases follow [Semantic Versioning](https://semver.org).

---

## [1.0.0] — 2026-12-20

### ✨ Added

- Free-slot listing (`GET /slots?date=YYYY-MM-DD`) for the next 14 days in India Standard Time, with 9 one-hour slots per day (09:00–18:00).
- Slot booking (`POST /bookings`) backed by a single atomic `INSERT ... ON CONFLICT DO NOTHING RETURNING` statement and the partial unique index `one_active_booking_per_slot`, so simultaneous requests for one slot produce exactly one winner.
- Idempotent retries: optional `Idempotency-Key` header plus request hashing and the partial unique index `one_booking_per_idempotency_key`; same key and body returns the original booking (`200`, `Idempotent-Replay: true`), same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`, and a no-key retry with the same phone, slot, and service returns the original booking.
- Booking cancellation (`DELETE /bookings/{id}`): marks the booking cancelled, keeps the row as history, frees the slot for rebooking, and treats repeated cancels as an idempotent replay.
- Field-level input validation with structured `{ error: { code, message, field? } }` responses, correct status codes (`400`, `404`, `405` with `Allow`, `409`, `413`, `415`), JSON-only bodies, and a 64 KB body cap.
- Standard health endpoint (`GET /health`) with uptime, timestamp, and a `SELECT 1` database probe.
- OpenAPI 3.1 specification at `GET /openapi.json` and an interactive Scalar viewer at `GET /api-docs`.
- Zero-dependency test suite (42 tests) using Node's built-in `node:test`: API flows, 18 bad-input cases, 20-request race, index-mutation proof, idempotency semantics, and a two-process test sharing one SQLite file.
- Repository automation and docs: GitHub Actions workflows (CI, CodeQL, secret scan, dependency review, labeler, release, Renovate, maintenance report, repo traffic), issue/PR templates, contributor and security policies, `AGENTS.md`, and the `docs/` set (PRD, architecture, decisions, usage, setup, deploy).

### 🐛 Fixed

- Two-process test no longer waits 5 seconds when a child server process has already been killed by a signal.

---

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

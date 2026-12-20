# Using Sunrise Repairs API

Complete reference for calling **Sunrise Repairs API**: endpoints, request constraints, real request/response examples, error codes, retry rules, and configuration.

The project ships an HTTP API only — no CLI, SDK, or npm package. It is not currently deployed at a public URL; run it locally with `npm start` (see [SETUP.md](SETUP.md)).

---

## 1. Entrypoint

```bash
npm start   # serves http://127.0.0.1:3000 by default (PORT/HOST configurable)
```

- **Base URL:** `http://127.0.0.1:3000`
- **Format:** JSON request/response on all endpoints except `GET /api-docs` (HTML). Responses use `Content-Type: application/json; charset=utf-8`.
- **Time zone:** all dates and slots are India Standard Time (UTC+05:30). Slot ids look like `2026-12-21T09:00`.
- **Interactive docs:** `GET /api-docs` renders the Scalar viewer from `/openapi.json`. The JSON spec at `GET /openapi.json` is self-contained.
- **Windows tip:** in PowerShell use `curl.exe` rather than the `curl` alias.

---

## 2. Authentication

**None.** Every endpoint is public and unauthenticated — there is no API key, session, cookie, or OAuth flow. Anyone who knows a booking id can cancel that booking. Do not use this demo API with real customer data until authentication and ownership checks are added (see [SECURITY.md](../SECURITY.md)).

`Idempotency-Key` is an optional retry-safety header for `POST /bookings`, not an authentication credential.

---

## 3. Endpoints

| Method & Path | Inputs | Defaults & Constraints | Success / Notes |
|---|---|---|---|
| `GET /` | none | — | `200 { name, endpoints[] }` — service index |
| `GET /health` | none | `Cache-Control: no-store` | `200` healthy or `503` degraded health object (see below) |
| `GET /openapi.json` | none | `Cache-Control: public, max-age=300` | `200` OpenAPI 3.1 JSON describing every route |
| `GET /api-docs` | none | `Cache-Control: public, max-age=300`; loads Scalar from jsDelivr in the browser | `200` HTML viewer pointing at `/openapi.json` |
| `GET /slots?date=YYYY-MM-DD` | Query `date` (required) | Real calendar date within the 14-day IST window `today…today+13`; returns only slots with no active booking that have not started yet, ordered by start time; max 9 slots per day | `200 { date, slots: [{ slot, start, end }] }` |
| `POST /bookings` | `Content-Type: application/json`; JSON object ≤ 64 KB with required `slot`, `service`, `name`, `phone`; optional `Idempotency-Key` header | `slot` must exist in `slots` and start in the future; `service` one of `ac`, `fridge`, `washing_machine`, `geyser`; `name` 2–80 chars after trim/collapse; `phone` Indian mobile normalised to `+91` + 10 digits starting 6–9; key 8–128 chars `[A-Za-z0-9._:-]` | `201 { booking }` created · `200 { booking }` + `Idempotent-Replay: true` idempotent replay |
| `DELETE /bookings/{id}` | Path `id` (e.g. `bk_8d04f0b48f82`) | Exact id lookup; repeat cancel returns the same cancelled booking | `200 { booking }` with `status: "cancelled"` (+ `Idempotent-Replay: true` on repeat) |

### Health response (`GET /health`)

```json
{
  "status": "ok",
  "service": "sunrise-repairs-api",
  "uptimeSeconds": 0,
  "timestamp": "2026-12-20T17:06:12.105Z",
  "checks": { "app": "ok", "database": "ok" }
}
```

- `status`: `"ok"` → HTTP `200`; `"degraded"` → HTTP `503` with `checks.database: "error"` when the `SELECT 1` probe fails. Error details are never included.
- `uptimeSeconds`: whole seconds since the handler was created; `timestamp`: current UTC time in ISO 8601.
- Header `Cache-Control: no-store`.

### Booking object

```json
{
  "booking": {
    "id": "bk_8d04f0b48f82",
    "slot": "2026-12-21T09:00",
    "service": "ac",
    "name": "Asha Patil",
    "phone": "+919876543210",
    "status": "active",
    "created_at": "2026-12-20T17:06:12.112Z",
    "cancelled_at": null
  }
}
```

| Field | Type | Notes |
|---|---|---|
| `id` | string | `bk_` + 12 hex characters |
| `slot` | string | `YYYY-MM-DDTHH:MM` in IST |
| `service` | string | `ac` \| `fridge` \| `washing_machine` \| `geyser` |
| `name` | string | Trimmed, whitespace collapsed, 2–80 characters |
| `phone` | string | Normalised `+91` followed by 10 digits (starts 6–9) |
| `status` | string | `active` \| `cancelled` |
| `created_at` | string | ISO 8601 UTC timestamp |
| `cancelled_at` | string \| null | `null` while active; ISO 8601 UTC when cancelled |

Internal `idempotency_key` and `request_hash` columns are never returned.

### Slot shape

`GET /slots` returns `{ date, slots: [{ slot, start, end }] }`, where `slot` is the full id (`2026-12-21T09:00`), and `start` / `end` are `HH:MM` in IST. The shop sells 9 hourly slots per day: starts 09:00 through 17:00 (ending 18:00).

---

## 4. End-to-End Examples

All outputs below are real responses captured from a local run on 20 Dec 2026. A live server uses the current IST date for its 14-day window.

### Example 1 — Health check and list free slots

```bash
curl -s http://127.0.0.1:3000/health

curl -s "http://127.0.0.1:3000/slots?date=2026-12-21"
```

Health output:

```json
{"status":"ok","service":"sunrise-repairs-api","uptimeSeconds":0,"timestamp":"2026-12-20T17:06:12.105Z","checks":{"app":"ok","database":"ok"}}
```

Free slots output:

```json
{"date":"2026-12-21","slots":[{"slot":"2026-12-21T09:00","start":"09:00","end":"10:00"},{"slot":"2026-12-21T10:00","start":"10:00","end":"11:00"},{"slot":"2026-12-21T11:00","start":"11:00","end":"12:00"},{"slot":"2026-12-21T12:00","start":"12:00","end":"13:00"},{"slot":"2026-12-21T13:00","start":"13:00","end":"14:00"},{"slot":"2026-12-21T14:00","start":"14:00","end":"15:00"},{"slot":"2026-12-21T15:00","start":"15:00","end":"16:00"},{"slot":"2026-12-21T16:00","start":"16:00","end":"17:00"},{"slot":"2026-12-21T17:00","start":"17:00","end":"18:00"}]}
```

### Example 2 — Book a slot with an idempotency key

```bash
curl -i -X POST "http://127.0.0.1:3000/bookings" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-key-0001" \
  --data-raw '{"slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"98765 43210"}'
```

`HTTP 201` response body:

```json
{"booking":{"id":"bk_8d04f0b48f82","slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"+919876543210","status":"active","created_at":"2026-12-20T17:06:12.112Z","cancelled_at":null}}
```

The slot disappears from `GET /slots?date=2026-12-21` while the booking is active.

### Example 3 — Retry, conflicts, and key reuse

**Same key + same body** returns `200` with the original booking and header `Idempotent-Replay: true`:

```bash
curl -i -X POST "http://127.0.0.1:3000/bookings" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-key-0001" \
  --data-raw '{"slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"98765 43210"}'
```

```text
HTTP/1.1 200 OK
idempotent-replay: true
content-type: application/json; charset=utf-8

{"booking":{"id":"bk_8d04f0b48f82","slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"+919876543210","status":"active","created_at":"2026-12-20T17:06:12.112Z","cancelled_at":null}}
```

**Another customer** trying the same slot gets `409 SLOT_TAKEN` with no details of the existing booking:

```json
{"error":{"code":"SLOT_TAKEN","message":"Slot 2026-12-21T09:00 is already booked.","field":"slot"}}
```

**Reusing `demo-key-0001` for a different request** (different service/name/phone) gets `409 IDEMPOTENCY_KEY_REUSED`:

```json
{"error":{"code":"IDEMPOTENCY_KEY_REUSED","message":"This Idempotency-Key was already used for a different booking request.","field":"idempotency_key"}}
```

**Without a key:** retrying the same phone, slot, and service while that booking is active returns `200` with the original booking and `Idempotent-Replay: true`. The same phone booking the slot for a different service returns `409 SLOT_TAKEN`. Replaying a key after its booking was cancelled returns the original cancelled booking (`200`); a new booking on the freed slot needs a new key.

### Example 4 — Cancel a booking and rebook the freed slot

```bash
curl -s -X DELETE "http://127.0.0.1:3000/bookings/bk_8d04f0b48f82"
```

`HTTP 200`:

```json
{"booking":{"id":"bk_8d04f0b48f82","slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"+919876543210","status":"cancelled","created_at":"2026-12-20T17:06:12.112Z","cancelled_at":"2026-12-20T17:06:12.128Z"}}
```

Cancelling again returns `200`, the same cancelled booking, and `Idempotent-Replay: true`.

Now another customer books the freed slot:

```bash
curl -s -X POST "http://127.0.0.1:3000/bookings" \
  -H "Content-Type: application/json" \
  --data-raw '{"slot":"2026-12-21T09:00","service":"fridge","name":"Rahul Deshmukh","phone":"9123456789"}'
```

`HTTP 201`:

```json
{"booking":{"id":"bk_cb23ed5a9a94","slot":"2026-12-21T09:00","service":"fridge","name":"Rahul Deshmukh","phone":"+919123456789","status":"active","created_at":"2026-12-20T17:06:12.134Z","cancelled_at":null}}
```

### Example 5 — Representative bad-input responses

Real captures (with `HTTP <status>` shown above each body):

```text
POST /bookings with phone "12345"
HTTP 400
{"error":{"code":"INVALID_PHONE","message":"Phone must be a 10-digit Indian mobile number starting with 6, 7, 8 or 9.","field":"phone"}}

POST /bookings with service "television"
HTTP 400
{"error":{"code":"INVALID_SERVICE","message":"Service must be one of: ac, fridge, washing_machine, geyser.","field":"service"}}

POST /bookings without name
HTTP 400
{"error":{"code":"INVALID_NAME","message":"Name is required and must be 2-80 characters.","field":"name"}}

POST /bookings with slot "tomorrow 9am"
HTTP 400
{"error":{"code":"INVALID_SLOT","message":"Slot must look like YYYY-MM-DDTHH:MM.","field":"slot"}}

POST /bookings with malformed JSON "{nope"
HTTP 400
{"error":{"code":"INVALID_JSON","message":"Request body is not valid JSON."}}

POST /bookings with Content-Type: text/plain
HTTP 415
{"error":{"code":"UNSUPPORTED_MEDIA_TYPE","message":"Content-Type must be application/json."}}

PUT /bookings
HTTP 405  (Allow: POST)
{"error":{"code":"METHOD_NOT_ALLOWED","message":"Use POST for this route."}}

GET /nope
HTTP 404
{"error":{"code":"ROUTE_NOT_FOUND","message":"No route for GET /nope."}}

DELETE /bookings/bk_000000000000
HTTP 404
{"error":{"code":"BOOKING_NOT_FOUND","message":"There is no booking with id bk_000000000000.","field":"id"}}

GET /slots
HTTP 400
{"error":{"code":"DATE_REQUIRED","message":"Query parameter date is required, as YYYY-MM-DD.","field":"date"}}

GET /slots?date=2026-02-30
HTTP 400
{"error":{"code":"INVALID_DATE","message":"Date must be a real calendar date in YYYY-MM-DD format.","field":"date"}}

GET /slots?date=2030-01-01   (captured on 20 Dec 2026; range shifts with current IST date)
HTTP 400
{"error":{"code":"DATE_OUT_OF_RANGE","message":"Date must be between 2026-12-20 and 2027-01-02.","field":"date"}}
```

An unrecognised JSON body type (e.g. `[]`) or empty body returns `400 INVALID_JSON`. A body over 64 KB returns `413 BODY_TOO_LARGE` (`"Request body must be 64 KB or smaller."`).

---

## 5. Rate Limits, Pagination & Quotas

- **Rate limit:** None implemented — there is no `429` response or `Retry-After` header. Do not expose publicly without adding rate limiting/abuse protection at the app or proxy.
- **Pagination:** None needed. `GET /slots` returns every free slot for one requested date (at most 9). The seeded calendar covers 14 days (up to 126 slots total across dates).
- **Payload limits:** `POST /bookings` accepts JSON objects up to 64 KB (64 × 1024 bytes), rejects other content types with `415`, and rejects oversized bodies with `413`. Name is capped at 80 characters; idempotency keys at 128 characters.
- **Retry semantics:** Retry `POST /bookings` with the **same** `Idempotency-Key` and identical body — replays return `200` + `Idempotent-Replay: true` with the original booking. Reusing that key with any changed field is `409 IDEMPOTENCY_KEY_REUSED`. Without a key, an active booking for the same phone, slot, and service is returned (`200` replay). `DELETE` is idempotent (`200` + replay header on repeat). Because `POST /bookings` can return `500 INTERNAL` if SQLite waits past 5 seconds, retrying with the same key is safe.
- **State retention:** Idempotency keys are global and never expire; booking rows (including cancelled ones) are never deleted. No quotas, billing, or paid tiers exist.

---

## 6. Error Reference

Every API error uses the envelope `{ "error": { "code", "message", "field"? } }`. `field` appears when a specific request field caused the error. `code` is stable; `message` is human-readable.

| HTTP Status | Code | Meaning / When | How to Fix |
|---|---|---|---|
| `400` | `INVALID_JSON` | Body is malformed JSON, empty, or not a JSON object (array/primitive) | Send a valid JSON object |
| `400` | `INVALID_SLOT` | `slot` missing, not shaped `YYYY-MM-DDTHH:MM`, or contains an impossible date | Use a real date/time in that format |
| `400` | `SLOT_IN_PAST` | Well-formed slot has already started | Choose a future slot from `GET /slots` |
| `400` | `INVALID_SERVICE` | `service` missing or not one of the four offerings | Use `ac`, `fridge`, `washing_machine`, or `geyser` |
| `400` | `INVALID_NAME` | `name` missing, not a string, outside 2–80 chars after trimming/collapsing whitespace, or contains control characters | Send a 2–80 character name |
| `400` | `INVALID_PHONE` | `phone` missing/not a string or not a valid 10-digit Indian mobile (6–9 start) | Send a 10-digit mobile; spaces, dashes, `+91`, `91`, leading `0` accepted |
| `400` | `INVALID_IDEMPOTENCY_KEY` | Header outside 8–128 characters or disallowed characters | Use `[A-Za-z0-9._:-]`, length 8–128, or omit the header |
| `400` | `DATE_REQUIRED` | `GET /slots` called without `date` | Add `?date=YYYY-MM-DD` |
| `400` | `INVALID_DATE` | `date` is not a real calendar date in `YYYY-MM-DD` | Use a real date string |
| `400` | `DATE_OUT_OF_RANGE` | `date` outside `today…today+13 days` in IST | Pick a date inside the 14-day window |
| `404` | `SLOT_NOT_FOUND` | Slot format is valid but the shop does not sell that time/date in stored slots | List free slots and choose one returned |
| `404` | `BOOKING_NOT_FOUND` | No booking exists for that id | Check the booking id |
| `404` | `ROUTE_NOT_FOUND` | Path is not a known route | Use a documented endpoint |
| `405` | `METHOD_NOT_ALLOWED` | Wrong HTTP method for a known path; response includes `Allow` header | Use the method named in `Allow` |
| `409` | `SLOT_TAKEN` | Slot already has an active booking (another customer, or same phone booking a different service) | Choose another slot; existing booking details are never returned |
| `409` | `IDEMPOTENCY_KEY_REUSED` | Key was already used for a different request (request hash differs) | Use a new key for the new request, or resend the exact original body/key |
| `413` | `BODY_TOO_LARGE` | Request body exceeds 64 KB | Reduce the payload |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` is not `application/json` (optional parameters allowed) | Set `Content-Type: application/json` |
| `500` | `INTERNAL` | Unexpected server or SQLite error; details are logged server-side only | Check server logs; retrying a booking with the same key is safe |

`GET /health` is the one endpoint that returns `503` without an error envelope: a degraded health object with `status: "degraded"` and `checks.database: "error"`. `405` responses always carry an `Allow` header naming the single allowed method. `200` responses for replayed bookings/cancels carry `Idempotent-Replay: true`.

---

## 7. Configuration Reference

| Option / Env Var | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port the server listens on (numeric string) |
| `HOST` | `127.0.0.1` | Interface to bind; use `0.0.0.0` only behind a proxy/container |
| `DB_PATH` | `./data/sunrise.db` (resolved from the repo root) | SQLite database file; parent directories auto-created; WAL creates `-wal`/`-shm` sidecars alongside it |

The server reads `process.env` directly — there is no `.env` loader, so export variables in the shell/host or run e.g. `PORT=3000 DB_PATH=./data/local.db npm start`. No API keys or secrets exist. Fixed product rules (not environment-configurable): 9 hourly slots starting 09:00–17:00 IST, 14-day booking horizon, services `ac`/`fridge`/`washing_machine`/`geyser`, 64 KB body cap, 5000 ms SQLite busy timeout. See [SETUP.md](SETUP.md) for local setup and [DEPLOY.md](DEPLOY.md) for deployment requirements.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>

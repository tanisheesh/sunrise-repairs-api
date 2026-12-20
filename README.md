# Sunrise Repairs booking API

A small HTTP API for a made-up appliance repair shop in Pune. It lists free
visit slots for a date, books a slot, and cancels a booking — and it never
sells the same slot to two customers, even when requests for it arrive at the
same moment.

Built for the Inner Circle backend task (Round 2).

- [Run it](#run-it)
- [The API](#the-api)
- [Errors](#errors)
- [Where double booking is stopped, and why it holds](#where-double-booking-is-stopped-and-why-it-holds)
- [Idempotency (safe retries)](#idempotency-safe-retries)
- [Tests](#tests)
- [What is missing](#what-is-missing)
- [Time spent](#time-spent)
- [AI use](#ai-use)
- [Video walkthrough](#video-walkthrough)

## Run it

Needs **Node 22.13 or newer** (Node 24 LTS recommended). No dependencies, no
`npm install`, no build step — the project uses Node's built-in `node:sqlite`
and `node:test`.

```bash
npm start     # http://127.0.0.1:3000, SQLite file at ./data/sunrise.db
npm test      # 39 tests, about 1.5 seconds
```

Environment variables (all optional):

| Variable  | Default             | Meaning                         |
| --------- | ------------------- | ------------------------------- |
| `PORT`    | `3000`              | HTTP port                       |
| `HOST`    | `127.0.0.1`         | Interface to bind               |
| `DB_PATH` | `./data/sunrise.db` | SQLite database file            |

On first start the shop's next 14 days of slots are created automatically
(9 slots per day, 09:00–18:00, one hour each). Starting again is safe; existing
slots and bookings are kept.

## The API

Three actions, all JSON. Dates and times are India Standard Time (the shop is
in Pune). Slot ids look like `2026-12-21T09:00`.

| Action          | Request                               |
| --------------- | ------------------------------------- |
| List free slots | `GET /slots?date=YYYY-MM-DD`          |
| Book a slot     | `POST /bookings`                      |
| Cancel a booking| `DELETE /bookings/{id}`               |

`GET /health` returns `{"status":"ok"}`.

### 1. List free slots

```bash
curl "http://127.0.0.1:3000/slots?date=2026-12-21"
```

`200 OK` — only slots with no active booking and that have not started yet:

```json
{
  "date": "2026-12-21",
  "slots": [
    { "slot": "2026-12-21T09:00", "start": "09:00", "end": "10:00" },
    { "slot": "2026-12-21T10:00", "start": "10:00", "end": "11:00" },
    "... eight more, up to ...",
    { "slot": "2026-12-21T17:00", "start": "17:00", "end": "18:00" }
  ]
}
```

(Abbreviated here; the API returns all nine slots. The date must be one of the
shop's 14 bookable days, otherwise you get a `400` — see [Errors](#errors).)

### 2. Book a slot

```bash
curl -X POST "http://127.0.0.1:3000/bookings" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-key-0001" \
  -d '{"slot":"2026-12-21T09:00","service":"ac","name":"Asha Patil","phone":"98765 43210"}'
```

`201 Created`:

```json
{
  "booking": {
    "id": "bk_34bcd45737be",
    "slot": "2026-12-21T09:00",
    "service": "ac",
    "name": "Asha Patil",
    "phone": "+919876543210",
    "status": "active",
    "created_at": "2026-12-20T16:49:45.347Z",
    "cancelled_at": null
  }
}
```

- `service` must be one of `ac`, `fridge`, `washing_machine`, `geyser`.
- `phone` accepts spaces, dashes, an optional `+91` / `91` / leading `0`, and
  is stored and returned in one normalised form: `+91` followed by 10 digits
  starting with 6–9.
- `Idempotency-Key` is optional but recommended. Send the same key when
  retrying a booking whose response you never saw.

**Same request again with the same key** — `200 OK`, the same booking, header
`Idempotent-Replay: true` (not a second booking, not an error):

```json
{
  "booking": {
    "id": "bk_34bcd45737be",
    "slot": "2026-12-21T09:00",
    "service": "ac",
    "name": "Asha Patil",
    "phone": "+919876543210",
    "status": "active",
    "created_at": "2026-12-20T16:49:45.347Z",
    "cancelled_at": null
  }
}
```

**Somebody else wants the same slot** — `409 Conflict`:

```json
{
  "error": {
    "code": "SLOT_TAKEN",
    "message": "Slot 2026-12-21T09:00 is already booked.",
    "field": "slot"
  }
}
```

The other customer's details are never included in this response.

### 3. Cancel a booking

```bash
curl -X DELETE "http://127.0.0.1:3000/bookings/bk_f30157a07f8c"
```

`200 OK` — the booking is marked cancelled and the slot becomes free for
anyone to book again:

```json
{
  "booking": {
    "id": "bk_f30157a07f8c",
    "slot": "2026-12-21T10:00",
    "service": "washing_machine",
    "name": "Meera Joshi",
    "phone": "+919822011223",
    "status": "cancelled",
    "created_at": "2026-12-20T16:49:53.247Z",
    "cancelled_at": "2026-12-20T16:49:53.297Z"
  }
}
```

Cancelling the same booking again is safe: `200 OK`, the same cancelled
booking, `Idempotent-Replay: true`. Cancelling an id that does not exist is
`404 BOOKING_NOT_FOUND`.

Real proof that the slot is free again (from a run of this exact API): after
the cancel above, a different customer booked `2026-12-21T10:00` and got
`201 Created` with a new booking id.

## Errors

Every error has the same shape:

```json
{ "error": { "code": "INVALID_PHONE", "message": "Phone is required and must be a 10-digit Indian mobile number.", "field": "phone" } }
```

`field` is present when a specific input field caused the problem. `message`
is meant for a human; `code` is stable for programs.

| Status | Code                     | When                                                        |
| ------ | ------------------------ | ----------------------------------------------------------- |
| 400    | `INVALID_JSON`           | Body is not valid JSON, is empty, or is not a JSON object   |
| 400    | `INVALID_SLOT`           | `slot` missing or not shaped like `YYYY-MM-DDTHH:MM`         |
| 400    | `SLOT_IN_PAST`           | Slot is real but has already started                         |
| 400    | `INVALID_SERVICE`        | `service` missing or not one of the four accepted values    |
| 400    | `INVALID_NAME`           | `name` missing, not a string, or not 2–80 characters         |
| 400    | `INVALID_PHONE`          | `phone` missing or not a 10-digit Indian mobile number       |
| 400    | `INVALID_IDEMPOTENCY_KEY`| `Idempotency-Key` is outside 8–128 allowed characters        |
| 400    | `DATE_REQUIRED`          | `/slots` called without `date`                               |
| 400    | `INVALID_DATE`           | `date` not a real calendar date in `YYYY-MM-DD` (e.g. `2026-02-30`) |
| 400    | `DATE_OUT_OF_RANGE`      | `date` outside the shop's 14 bookable days                    |
| 404    | `SLOT_NOT_FOUND`         | Slot id is well-formed but the shop does not sell that time  |
| 404    | `BOOKING_NOT_FOUND`      | No booking has that id                                       |
| 404    | `ROUTE_NOT_FOUND`        | Unknown path                                                 |
| 405    | `METHOD_NOT_ALLOWED`     | Wrong method for the path; response has an `Allow` header    |
| 409    | `SLOT_TAKEN`             | Slot already has an active booking                           |
| 409    | `IDEMPOTENCY_KEY_REUSED` | Key was already used for a different booking request         |
| 413    | `BODY_TOO_LARGE`         | Request body over 64 KB                                      |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` is not `application/json`                     |
| 500    | `INTERNAL`               | Unexpected server error; details are logged, not returned    |

Some real examples:

```text
POST /bookings without a phone
400 {"error":{"code":"INVALID_PHONE","message":"Phone is required and must be a 10-digit Indian mobile number.","field":"phone"}}

POST /bookings with Content-Type: text/plain
415 {"error":{"code":"UNSUPPORTED_MEDIA_TYPE","message":"Content-Type must be application/json."}}

PUT /bookings
405 {"error":{"code":"METHOD_NOT_ALLOWED","message":"Use POST for this route."}}   (Allow: POST)

DELETE /bookings/bk_000000000000
404 {"error":{"code":"BOOKING_NOT_FOUND","message":"There is no booking with id bk_000000000000.","field":"id"}}

GET /slots   (no date)
400 {"error":{"code":"DATE_REQUIRED","message":"Query parameter date is required, as YYYY-MM-DD.","field":"date"}}
```

## Where double booking is stopped, and why it holds

**The check lives in the database, not in the request handler.**

The `bookings` table has a partial unique index:

```sql
CREATE UNIQUE INDEX one_active_booking_per_slot
  ON bookings (slot_id) WHERE status = 'active';
```

Booking a slot is **one SQL statement** — there is no "is this slot free?"
`SELECT` before it:

```sql
INSERT INTO bookings (id, slot_id, service, customer_name, phone, status, ...)
VALUES (?, ?, ?, ?, ?, 'active', ...)
ON CONFLICT DO NOTHING
RETURNING *;
```

- If the insert returns a row, this request won the slot → `201`.
- If it returns nothing, the database refused the insert and the handler works
  out why: it is either a retry of the same request (return the booking) or
  somebody else owns the slot (`409 SLOT_TAKEN`).

Why this holds when requests arrive together:

1. **SQLite allows one writer at a time, and each `INSERT` is atomic.** The
   unique index is checked inside that write. Of two inserts for the same
   `slot_id`, exactly one can commit; the other conflicts, no matter how close
   together they arrive.
2. **No application-level "check then insert".** A `SELECT` followed by an
   `INSERT` has a gap where another request can sneak in. There is no such gap
   here.
3. **`ON CONFLICT DO NOTHING` turns the loser into an empty result instead of
   a thrown error**, so the handler can cleanly decide between an idempotent
   replay and `409`.
4. **It does not depend on Node's single event loop.** The database enforces
   it: two separate server processes sharing the same SQLite file get the same
   result (WAL mode plus `busy_timeout = 5000` lets them share the file). The
   test suite proves this with two real processes.

Cancelling frees the slot for the same reason the index is defined with
`WHERE status = 'active'`: changing a booking's status to `cancelled` takes
that row out of the index, so the next insert for the slot succeeds. The row
is kept as history; nothing is deleted.

Note the two constraints around `bookings` behave differently on purpose:

- same slot + different customer → `409 SLOT_TAKEN` (the slot index)
- same `Idempotency-Key` + identical request → the original booking, `200`
  (the key index, see below)

### Evidence that the tests prove this, not just pass

- **The 20-request test** (`tests/concurrency.test.js`) sends 20 real HTTP
  requests at the same moment for the same slot, from **20 different
  customers** with different phones and different idempotency keys — so
  idempotency cannot hide a double booking. It asserts exactly **one `201`**,
  **nineteen `409 SLOT_TAKEN`**, that only the winning response carries a
  booking id, and that the database has **exactly one active row** for the
  slot.
- **The mutation check** is in the same file. It drops
  `one_active_booking_per_slot` from a test database and fires the same 20
  requests: all 20 now succeed. That test asserts that they do — which proves
  the 20-request test is sensitive to the index. If the index is ever removed
  from the real schema, the suite fails.
- **The two-process test** (`tests/multiprocess.test.js`) starts two separate
  server processes against one database file and sends 10 requests to each
  for one slot: still one winner and one active row.

## Idempotency (safe retries)

If a customer's phone loses the network after sending a booking, retrying
must give the same booking back — not a second booking, not an error.

- **With `Idempotency-Key`** (recommended): the key and a SHA-256 of the
  request fields are stored on the booking row, and a second partial unique
  index (`one_booking_per_idempotency_key`) keeps keys unique. A retry with
  the same key and the same fields returns the original booking with `200` and
  `Idempotent-Replay: true`. The same key with *different* fields is
  `409 IDEMPOTENCY_KEY_REUSED` (a key identifies exactly one request).
- **Without a key**: a retry with the same phone, slot and service while that
  booking is active also returns the original booking with `200`. A different
  phone (or a different service) for the same slot is `409 SLOT_TAKEN`.
- **Concurrent retries** with one key are safe too: the unique index on the
  key lets exactly one insert through; the others read the winner's row and
  return it. (Tested with five simultaneous requests.)
- **After a cancel**, replaying the original key returns the original (now
  cancelled) booking with `200` — that is the result of the request that
  actually happened. A new booking on the freed slot needs a new key.
- Keys are global (one key = one booking attempt) and do not expire yet; see
  [What is missing](#what-is-missing).

## Tests

```bash
npm test                    # everything
node --test tests/concurrency.test.js    # just the 20-request + mutation tests
```

No dependencies: Node's built-in test runner, real HTTP against a real server
on a random port, with a fresh temporary SQLite database per test. The clock
is frozen in tests (11:30 IST on 20 Dec 2026) so "today", "past slots" and the
14-day window are deterministic at any time of day.

| File | What it covers |
| ---- | -------------- |
| `tests/api.test.js` | Listing free slots, booking, cancelling, re-booking a freed slot, idempotent cancel, 18 bad-input cases with exact status/code/field, 415, 404, 405 + `Allow`, health |
| `tests/concurrency.test.js` | **20 simultaneous requests for one slot → exactly 1×201 + 19×409 + 1 row**, and the mutation check that shows the index is what enforces it |
| `tests/idempotency.test.js` | Same key twice, 5 concurrent retries with one key, key reused with a different body → 409, retry without a key, different service → 409, replay after cancel |
| `tests/multiprocess.test.js` | **Two server processes, one SQLite file, 20 concurrent requests → one winner** |

Total: 39 tests.

## Design decisions

- **Node 24+, zero dependencies.** `node:sqlite` is built in, so there is no
  native module to compile and nothing to install. Fewer moving parts means
  the README commands work on a fresh clone.
- **Plain `node:http` with a tiny router.** Three routes do not need a
  framework; the whole HTTP layer is about 150 lines and easy to read.
- **Slot ids are `YYYY-MM-DDTHH:MM` in IST**, generated deterministically for
  the next 14 days and stored in a `slots` table. One hour per visit, nine
  visits a day, one technician — so one booking per slot is the right model.
- **Cancelling is a status change, not a delete.** The row stays as history,
  and the partial unique index makes the slot available again automatically.
- **`now` is injectable** in the database and HTTP handler so tests can freeze
  time; production always uses the real clock.
- **Request hash covers slot, service, name and phone.** A key replay with any
  of those changed is rejected instead of silently returning a different
  booking.

## What is missing

Honest list of what this does **not** do:

- **No authentication or authorisation.** Anyone who knows a booking id can
  cancel it, and phone numbers are not verified (no OTP). A real shop API
  would tie cancels to the phone or a token.
- **No rate limiting**, abuse protection, or request logging/metrics.
- **One technician, fixed hours.** Every slot is one hour, 09:00–17:00, and
  capacity is exactly 1. No per-service durations, lunch breaks, holidays, or
  multiple technicians.
- **The 14-day window only grows on restart.** Slots are seeded when the
  server starts. If the server stays up past midnight, the new day's slots
  appear on the next restart, not automatically. Near the end of the window
  that means the last day is missing until a restart.
- **Idempotency keys never expire** and there is no cleanup job for old
  bookings. Replay detection works for as long as the rows exist.
- **IST only**, hard-coded as UTC+05:30. Fine for one Pune shop, wrong for
  anything else.
- **No admin view.** There is no endpoint to list bookings for a day or fetch
  a booking by id (only list free slots, book, cancel).
- **SQLite is a single-writer database.** With WAL and `busy_timeout` it is
  perfectly fine for one shop's traffic, but it is not a horizontally scaled
  service; heavy write contention makes requests wait up to 5 seconds.
- **No HTTPS/TLS, CORS headers, Docker, CI, or deployment config.** It binds
  to `127.0.0.1` by default.
- **No payments, refunds, SMS or email confirmations.**
- The concurrency tests use real HTTP against local processes, not a real
  network or distributed load. Twenty simultaneous requests is the tested
  bound; the database constraint does not have a known upper limit, but it has
  not been load-tested beyond that.

## Time spent

About **4 hours** in one sitting: design and schema (~45 min), implementation
(~45 min), tests including the 20-request, mutation and two-process proofs
(~45 min), this README with real captured responses (~30 min), recording the
walkthrough (~15 min), final review and fresh-clone check (~15 min).

## AI use

Declared in full, as required:

- **OpenCode** (AI coding agent) running **DeepSeek V4.1 Flash** was used to:
  design and draft the SQLite schema and concurrency approach, write the
  Node.js source and the test suite, draft this README, and run the
  verification commands (tests, `curl` captures).
- AI was **not** used for: the screen recording or voice explanation. That is
  my own words in the video linked below.
- No other AI tools were used.

## Video walkthrough

**Link:** _TODO — paste the unlisted YouTube or Google Drive link here before
submitting._

The recording (2–3 minutes, with voice) shows the API working — list slots,
book, conflict, cancel, re-book, retry — runs `npm test`, then opens
`src/bookings.js` and `src/db.js` to explain where the double booking is
stopped and why it holds, and why the 20-request test passes for the right
reason.

## Repository layout

```text
package.json            start / test scripts, Node version requirement
scripts/preflight.js    friendly Node version check
src/
  server.js             boot: env vars, open DB, listen, graceful shutdown
  app.js                tiny router, JSON body reading, error responses
  db.js                 pragmas, schema, the two unique indexes, slot seeding
  slots.js              IST dates, slot generation, 14-day window
  validate.js           input parsing and field-level 400 errors
  bookings.js           list / book / cancel + conflict resolution
  errors.js             ApiError (status + code + message + field)
tests/
  helpers.js            temp DB + real HTTP server per test
  api.test.js           happy paths, cancel, re-book, bad input matrix
  concurrency.test.js   20-request race + index mutation check
  idempotency.test.js   retries, key reuse, replay after cancel
  multiprocess.test.js  two OS processes, one database
```

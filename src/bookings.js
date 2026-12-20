import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from './errors.js';
import { isPastSlot } from './slots.js';

/**
 * Free slots for one date, in start-time order. A slot is free when it has no
 * active booking and has not started yet.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} date YYYY-MM-DD
 * @param {number} nowMs
 */
export function listFreeSlots(db, date, nowMs) {
  const rows = db
    .prepare(
      `SELECT s.id, s.start_time, s.end_time
         FROM slots s
         LEFT JOIN bookings b ON b.slot_id = s.id AND b.status = 'active'
        WHERE s.slot_date = ? AND b.id IS NULL
        ORDER BY s.start_time`
    )
    .all(date);

  return rows
    .filter(row => !isPastSlot(row.id, nowMs))
    .map(row => ({ slot: row.id, start: row.start_time, end: row.end_time }));
}

/**
 * Book a slot. The insert is the only place where the slot is claimed: if two
 * requests reach it together, SQLite's unique index lets exactly one through
 * and the other is resolved into either an idempotent replay or a 409.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ slot: string, service: string, name: string, phone: string }} input
 * @param {string | null} idempotencyKey
 * @param {number} nowMs
 * @returns {{ booking: any, replayed: boolean }}
 */
export function bookSlot(db, input, idempotencyKey, nowMs) {
  const { slot, service, name, phone } = input;

  const slotRow = db.prepare('SELECT id FROM slots WHERE id = ?').get(slot);
  if (!slotRow) {
    throw new ApiError(404, 'SLOT_NOT_FOUND', `There is no slot ${slot}.`, 'slot');
  }
  if (isPastSlot(slot, nowMs)) {
    throw new ApiError(400, 'SLOT_IN_PAST', `Slot ${slot} has already started.`, 'slot');
  }

  const requestHash = hashRequest(input);
  const createdAt = new Date(nowMs).toISOString();

  // The loop only repeats if the conflicting booking was cancelled between our
  // insert attempt and the follow-up read. In every other case the first pass
  // returns or throws.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const inserted = tryInsert(db, {
      id: `bk_${randomBytes(6).toString('hex')}`,
      slot,
      service,
      name,
      phone,
      idempotencyKey,
      requestHash,
      createdAt,
    });
    if (inserted) return { booking: inserted, replayed: false };

    const replay = resolveConflict(db, { slot, service, phone, idempotencyKey, requestHash });
    if (replay) return { booking: replay, replayed: true };
  }

  throw new ApiError(409, 'SLOT_TAKEN', `Slot ${slot} is already booked.`, 'slot');
}

/**
 * Cancel a booking. The row is kept (status changes to 'cancelled'), which
 * takes it out of the partial unique index and makes the slot bookable again.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} bookingId
 * @param {number} nowMs
 * @returns {{ booking: any, replayed: boolean }}
 */
export function cancelBooking(db, bookingId, nowMs) {
  const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!existing) {
    throw new ApiError(404, 'BOOKING_NOT_FOUND', `There is no booking with id ${bookingId}.`, 'id');
  }

  if (existing.status === 'cancelled') {
    return { booking: existing, replayed: true };
  }

  const result = db
    .prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'active'")
    .run(new Date(nowMs).toISOString(), bookingId);

  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  return { booking, replayed: result.changes === 0 };
}

/**
 * The public shape of a booking. Internal columns (request hash, idempotency
 * key) stay in the database.
 */
export function toBookingResponse(row) {
  return {
    id: row.id,
    slot: row.slot_id,
    service: row.service,
    name: row.customer_name,
    phone: row.phone,
    status: row.status,
    created_at: row.created_at,
    cancelled_at: row.cancelled_at ?? null,
  };
}

/**
 * The single statement that decides who wins a contested slot. No SELECT
 * before it: ON CONFLICT DO NOTHING turns a lost race into "no row returned"
 * instead of an exception, and RETURNING gives us the winner's row.
 */
function tryInsert(db, booking) {
  const row = db
    .prepare(
      `INSERT INTO bookings
         (id, slot_id, service, customer_name, phone, status, idempotency_key, request_hash, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
       ON CONFLICT DO NOTHING
       RETURNING *`
    )
    .get(
      booking.id,
      booking.slot,
      booking.service,
      booking.name,
      booking.phone,
      booking.idempotencyKey,
      booking.requestHash,
      booking.createdAt
    );

  return row ?? null;
}

/**
 * Work out why the insert did not happen. Returns a booking when the caller is
 * retrying their own request, throws when someone else owns the slot, and
 * returns null in the rare case where the slot was freed mid-request.
 */
function resolveConflict(db, { slot, service, phone, idempotencyKey, requestHash }) {
  if (idempotencyKey) {
    const byKey = db.prepare('SELECT * FROM bookings WHERE idempotency_key = ?').get(idempotencyKey);
    if (byKey) {
      if (byKey.request_hash !== requestHash) {
        throw new ApiError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was already used for a different booking request.',
          'idempotency_key'
        );
      }
      return byKey;
    }
  }

  const active = db
    .prepare("SELECT * FROM bookings WHERE slot_id = ? AND status = 'active'")
    .get(slot);

  if (!active) return null;

  // Same customer, same request, no key supplied: this is the phone retrying
  // after a dropped connection, so hand back the original booking.
  if (active.phone === phone && active.service === service) return active;

  throw new ApiError(409, 'SLOT_TAKEN', `Slot ${slot} is already booked.`, 'slot');
}

function hashRequest({ slot, service, name, phone }) {
  return createHash('sha256').update(JSON.stringify([slot, service, name, phone])).digest('hex');
}

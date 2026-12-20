import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addDays, BOOKING_HORIZON_DAYS, shopToday, slotsForDate } from './slots.js';

// Two constraints carry the whole project:
//
// 1. one_active_booking_per_slot makes it impossible for SQLite to hold two
//    active bookings for the same slot. The booking handler never checks
//    "is this slot free?" before inserting; it inserts and lets the index
//    decide, so simultaneous requests cannot slip between a check and a write.
//
// 2. one_booking_per_idempotency_key does the same job for retried requests.
//    Both are partial indexes, so a cancelled booking drops out of them and
//    frees the slot (and the key) again.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS slots (
  id         TEXT PRIMARY KEY,
  slot_date  TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id              TEXT PRIMARY KEY,
  slot_id         TEXT NOT NULL REFERENCES slots (id),
  service         TEXT NOT NULL CHECK (service IN ('ac', 'fridge', 'washing_machine', 'geyser')),
  customer_name   TEXT NOT NULL,
  phone           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  idempotency_key TEXT,
  request_hash    TEXT,
  created_at      TEXT NOT NULL,
  cancelled_at    TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking_per_slot
  ON bookings (slot_id) WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_idempotency_key
  ON bookings (idempotency_key) WHERE idempotency_key IS NOT NULL;
`;

/**
 * Open (and if needed create) the database, then make sure the booking window
 * is populated with slots.
 *
 * @param {string} dbPath
 * @param {{ now?: () => number }} [options]
 */
export function openDatabase(dbPath, { now = Date.now } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  seedSlots(db, now());

  return db;
}

/**
 * Insert the next two weeks of slots. Running this on every start is safe:
 * INSERT OR IGNORE keeps existing rows and only fills in new days.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} nowMs
 */
export function seedSlots(db, nowMs) {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO slots (id, slot_date, start_time, end_time) VALUES (?, ?, ?, ?)'
  );
  const today = shopToday(nowMs);

  db.exec('BEGIN');
  try {
    for (let day = 0; day < BOOKING_HORIZON_DAYS; day += 1) {
      for (const slot of slotsForDate(addDays(today, day))) {
        insert.run(slot.slot, slot.date, slot.start, slot.end);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Slot rules for the shop. Sunrise Repairs is in Pune, so every date and time
// in this project is India Standard Time (UTC+05:30). India has no daylight
// saving, which keeps the conversions below simple and exact.

/** First hour of every visit window. One technician, one visit per slot. */
export const SLOT_START_TIMES = [
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
];

/** How many days ahead the shop takes bookings, counting today. */
export const BOOKING_HORIZON_DAYS = 14;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The shop's calendar date for a given instant, as YYYY-MM-DD.
 * @param {number} [nowMs]
 */
export function shopToday(nowMs = Date.now()) {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * @param {string} date YYYY-MM-DD
 * @param {number} days
 */
export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * True only for a real calendar date written as YYYY-MM-DD.
 * @param {unknown} value
 */
export function isDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

/**
 * Start of a slot as a UTC timestamp. Slot ids look like "2026-12-21T09:00".
 * @param {string} slotId
 */
export function slotStartMs(slotId) {
  return Date.parse(`${slotId}:00+05:30`);
}

/**
 * @param {string} slotId
 * @param {number} [nowMs]
 */
export function isPastSlot(slotId, nowMs = Date.now()) {
  return slotStartMs(slotId) <= nowMs;
}

/** @param {string} startTime HH:MM */
export function endTime(startTime) {
  const [hours, minutes] = startTime.split(':').map(Number);
  return `${String(hours + 1).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * @param {string} date YYYY-MM-DD
 * @returns {Array<{ slot: string, date: string, start: string, end: string }>}
 */
export function slotsForDate(date) {
  return SLOT_START_TIMES.map(start => ({
    slot: `${date}T${start}`,
    date,
    start,
    end: endTime(start),
  }));
}

/** Last date the shop accepts bookings for. @param {string} today */
export function horizonEnd(today) {
  return addDays(today, BOOKING_HORIZON_DAYS - 1);
}

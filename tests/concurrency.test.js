import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingPayload, call, SLOT, withServer } from './helpers.js';

// Every caller is a different customer with a different idempotency key, so
// idempotency cannot mask a double booking: these are 20 genuinely competing
// attempts to own the same slot.
function concurrentBookings(baseUrl, count) {
  return Promise.all(
    Array.from({ length: count }, (_, index) =>
      call(baseUrl, 'POST', '/bookings', {
        body: bookingPayload({
          name: `Customer ${index}`,
          phone: `98765432${String(index).padStart(2, '0')}`,
        }),
        headers: { 'idempotency-key': `spot-race-key-${index}` },
      })
    )
  );
}

function activeBookingsFor(db, slot) {
  return db
    .prepare("SELECT COUNT(*) AS count FROM bookings WHERE slot_id = ? AND status = 'active'")
    .get(slot).count;
}

test('20 simultaneous requests for one slot: exactly one wins, nineteen get 409', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const responses = await concurrentBookings(baseUrl, 20);

    const winners = responses.filter(response => response.status === 201);
    const losers = responses.filter(response => response.status === 409);

    assert.equal(
      winners.length,
      1,
      `expected exactly one 201 for the slot, got ${winners.length}`
    );
    assert.equal(
      losers.length,
      19,
      `expected nineteen 409 responses, got ${losers.length}`
    );
    assert.ok(
      losers.every(response => response.body.error.code === 'SLOT_TAKEN'),
      'every losing request must be rejected as SLOT_TAKEN'
    );

    const winnerId = winners[0].body.booking.id;
    const carryingWinner = responses.filter(response => response.body?.booking?.id === winnerId);
    assert.equal(carryingWinner.length, 1, 'only the winning response may contain the booking');
    assert.equal(activeBookingsFor(db, SLOT), 1, 'the database must hold exactly one active booking');
  });
});

// This test deliberately checks the opposite outcome after removing the
// unique index. It proves the test above passes because of the database
// constraint, not because requests happened to be handled one at a time.
// If this test ever reports fewer than 20 winners, the index is missing in
// production and the 20-request test is no longer testing the real guarantee.
test('mutation check: drop the unique index and all 20 requests would win', async () => {
  await withServer(async ({ baseUrl, db }) => {
    db.exec('DROP INDEX one_active_booking_per_slot');

    const responses = await concurrentBookings(baseUrl, 20);
    const winners = responses.filter(response => response.status === 201);

    assert.equal(
      winners.length,
      20,
      'without the unique index every insert must succeed, so the race is unprotected'
    );
    assert.equal(activeBookingsFor(db, SLOT), 20);
  });
});

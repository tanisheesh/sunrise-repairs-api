import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingPayload, call, SLOT, withServer } from './helpers.js';

const KEY = 'checkout-retry-0001';

function bookingCount(db, slot = SLOT) {
  return db.prepare('SELECT COUNT(*) AS count FROM bookings WHERE slot_id = ?').get(slot).count;
}

test('the same Idempotency-Key and body twice returns the same booking', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const payload = bookingPayload();
    const headers = { 'idempotency-key': KEY };

    const first = await call(baseUrl, 'POST', '/bookings', { body: payload, headers });
    const second = await call(baseUrl, 'POST', '/bookings', { body: payload, headers });

    assert.equal(first.status, 201);
    assert.equal(second.status, 200, 'a retry must not be an error');
    assert.equal(second.body.booking.id, first.body.booking.id);
    assert.equal(second.body.booking.created_at, first.body.booking.created_at);
    assert.equal(second.headers.get('idempotent-replay'), 'true');
    assert.equal(bookingCount(db), 1);
  });
});

test('five simultaneous retries with one key produce one booking and five successes', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const payload = bookingPayload();
    const headers = { 'idempotency-key': KEY };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => call(baseUrl, 'POST', '/bookings', { body: payload, headers }))
    );

    const created = responses.filter(response => response.status === 201);
    const replays = responses.filter(response => response.status === 200);

    assert.equal(created.length, 1);
    assert.equal(replays.length, 4);

    const ids = new Set(responses.map(response => response.body.booking.id));
    assert.equal(ids.size, 1, 'all five responses must describe the same booking');
    assert.equal(bookingCount(db), 1);
  });
});

test('reusing a key with a different request is rejected with 409', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const headers = { 'idempotency-key': KEY };
    const first = await call(baseUrl, 'POST', '/bookings', { body: bookingPayload(), headers });
    assert.equal(first.status, 201);

    const reused = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ slot: '2026-12-21T10:00' }),
      headers,
    });

    assert.equal(reused.status, 409);
    assert.equal(reused.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal(reused.body.error.field, 'idempotency_key');
    assert.equal(bookingCount(db), 1);
  });
});

test('a phone retrying without a key gets the same booking back, not a second one', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const payload = bookingPayload({ phone: '98765 43210' });

    const first = await call(baseUrl, 'POST', '/bookings', { body: payload });
    const retry = await call(baseUrl, 'POST', '/bookings', { body: payload });

    assert.equal(first.status, 201);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.booking.id, first.body.booking.id);
    assert.equal(retry.headers.get('idempotent-replay'), 'true');
    assert.equal(bookingCount(db), 1);
  });
});

test('same phone booking the same slot for a different service is a 409, not a replay', async () => {
  await withServer(async ({ baseUrl }) => {
    const first = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ service: 'ac' }),
    });
    assert.equal(first.status, 201);

    const different = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ service: 'fridge' }),
    });

    assert.equal(different.status, 409);
    assert.equal(different.body.error.code, 'SLOT_TAKEN');
  });
});

test('replaying a key after the booking was cancelled returns the cancelled booking', async () => {
  await withServer(async ({ baseUrl, db }) => {
    const payload = bookingPayload();
    const headers = { 'idempotency-key': KEY };

    const first = await call(baseUrl, 'POST', '/bookings', { body: payload, headers });
    const cancelled = await call(baseUrl, 'DELETE', `/bookings/${first.body.booking.id}`);
    assert.equal(cancelled.status, 200);

    const replay = await call(baseUrl, 'POST', '/bookings', { body: payload, headers });

    assert.equal(replay.status, 200);
    assert.equal(replay.body.booking.id, first.body.booking.id);
    assert.equal(replay.body.booking.status, 'cancelled');
    assert.equal(bookingCount(db), 1);
  });
});

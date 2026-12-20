import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, horizonEnd, shopToday } from '../src/slots.js';
import { bookingPayload, call, FIXED_NOW, SLOT, withServer } from './helpers.js';

const TODAY = shopToday(FIXED_NOW);
const TOMORROW = addDays(TODAY, 1);

test('GET /slots lists the nine free slots of an empty day', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'GET', `/slots?date=${TOMORROW}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.date, TOMORROW);
    assert.equal(response.body.slots.length, 9);
    assert.deepEqual(response.body.slots[0], {
      slot: `${TOMORROW}T09:00`,
      start: '09:00',
      end: '10:00',
    });
    assert.deepEqual(response.body.slots.at(-1), {
      slot: `${TOMORROW}T17:00`,
      start: '17:00',
      end: '18:00',
    });
  });
});

test('GET /slots rejects a missing, malformed or out-of-range date', async () => {
  await withServer(async ({ baseUrl }) => {
    const missing = await call(baseUrl, 'GET', '/slots');
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, 'DATE_REQUIRED');
    assert.equal(missing.body.error.field, 'date');

    const malformed = await call(baseUrl, 'GET', '/slots?date=21-12-2026');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'INVALID_DATE');

    const impossible = await call(baseUrl, 'GET', '/slots?date=2026-02-30');
    assert.equal(impossible.status, 400);
    assert.equal(impossible.body.error.code, 'INVALID_DATE');

    const yesterday = await call(baseUrl, 'GET', `/slots?date=${addDays(TODAY, -1)}`);
    assert.equal(yesterday.status, 400);
    assert.equal(yesterday.body.error.code, 'DATE_OUT_OF_RANGE');

    const tooFar = await call(baseUrl, 'GET', `/slots?date=${addDays(horizonEnd(TODAY), 1)}`);
    assert.equal(tooFar.status, 400);
    assert.equal(tooFar.body.error.code, 'DATE_OUT_OF_RANGE');
  });
});

test('POST /bookings creates a booking and removes the slot from the free list', async () => {
  await withServer(async ({ baseUrl }) => {
    const created = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ phone: '+91 98765-43210' }),
    });

    assert.equal(created.status, 201);
    const booking = created.body.booking;
    assert.match(booking.id, /^bk_[0-9a-f]{12}$/);
    assert.equal(booking.slot, SLOT);
    assert.equal(booking.service, 'ac');
    assert.equal(booking.name, 'Asha Patil');
    assert.equal(booking.phone, '+919876543210');
    assert.equal(booking.status, 'active');
    assert.equal(booking.cancelled_at, null);

    const list = await call(baseUrl, 'GET', `/slots?date=${TOMORROW}`);
    assert.equal(list.body.slots.length, 8);
    assert.ok(!list.body.slots.some(slot => slot.slot === SLOT));
  });
});

test('a second customer cannot book the same slot', async () => {
  await withServer(async ({ baseUrl }) => {
    const first = await call(baseUrl, 'POST', '/bookings', { body: bookingPayload() });
    assert.equal(first.status, 201);

    const second = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ name: 'Rahul Deshmukh', phone: '9123456789' }),
    });

    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'SLOT_TAKEN');
    assert.equal(second.body.error.field, 'slot');
    assert.equal(second.body.booking, undefined, 'the other customer must not be exposed');
  });
});

test('cancelling frees the slot and somebody else can book it', async () => {
  await withServer(async ({ baseUrl }) => {
    const created = await call(baseUrl, 'POST', '/bookings', { body: bookingPayload() });
    const bookingId = created.body.booking.id;

    const cancelled = await call(baseUrl, 'DELETE', `/bookings/${bookingId}`);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.booking.id, bookingId);
    assert.equal(cancelled.body.booking.status, 'cancelled');
    assert.ok(cancelled.body.booking.cancelled_at);

    const list = await call(baseUrl, 'GET', `/slots?date=${TOMORROW}`);
    assert.equal(list.body.slots.length, 9);
    assert.ok(list.body.slots.some(slot => slot.slot === SLOT));

    const rebooked = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ name: 'Rahul Deshmukh', phone: '9123456789' }),
    });
    assert.equal(rebooked.status, 201);
    assert.notEqual(rebooked.body.booking.id, bookingId);
    assert.equal(rebooked.body.booking.status, 'active');
  });
});

test('cancelling twice is safe and returns the same cancelled booking', async () => {
  await withServer(async ({ baseUrl }) => {
    const created = await call(baseUrl, 'POST', '/bookings', { body: bookingPayload() });
    const bookingId = created.body.booking.id;

    const first = await call(baseUrl, 'DELETE', `/bookings/${bookingId}`);
    const second = await call(baseUrl, 'DELETE', `/bookings/${bookingId}`);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.body.booking.id, bookingId);
    assert.equal(second.body.booking.status, 'cancelled');
    assert.equal(second.body.booking.cancelled_at, first.body.booking.cancelled_at);
    assert.equal(second.headers.get('idempotent-replay'), 'true');
  });
});

test('cancelling an unknown booking returns 404', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'DELETE', '/bookings/bk_doesnotexist');

    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'BOOKING_NOT_FOUND');
    assert.equal(response.body.error.field, 'id');
  });
});

test('a slot later today can still be booked', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'POST', '/bookings', {
      body: bookingPayload({ slot: `${TODAY}T15:00` }),
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.booking.slot, `${TODAY}T15:00`);
  });
});

const badBookings = [
  { name: 'malformed JSON', body: '{', status: 400, code: 'INVALID_JSON' },
  { name: 'empty body', body: '', status: 400, code: 'INVALID_JSON' },
  { name: 'a JSON array instead of an object', body: '[]', status: 400, code: 'INVALID_JSON' },
  {
    name: 'a missing slot',
    body: bookingPayload({ slot: undefined }),
    status: 400,
    code: 'INVALID_SLOT',
    field: 'slot',
  },
  {
    name: 'a malformed slot',
    body: bookingPayload({ slot: 'tomorrow morning' }),
    status: 400,
    code: 'INVALID_SLOT',
    field: 'slot',
  },
  {
    name: 'an impossible calendar date in the slot',
    body: bookingPayload({ slot: '2026-02-30T09:00' }),
    status: 400,
    code: 'INVALID_SLOT',
    field: 'slot',
  },
  {
    name: 'a time the shop does not sell',
    body: bookingPayload({ slot: `${TOMORROW}T09:30` }),
    status: 404,
    code: 'SLOT_NOT_FOUND',
    field: 'slot',
  },
  {
    name: 'a slot that has already started',
    body: bookingPayload({ slot: `${TODAY}T09:00` }),
    status: 400,
    code: 'SLOT_IN_PAST',
    field: 'slot',
  },
  {
    name: 'a missing name',
    body: bookingPayload({ name: undefined }),
    status: 400,
    code: 'INVALID_NAME',
    field: 'name',
  },
  {
    name: 'a one-character name',
    body: bookingPayload({ name: 'A' }),
    status: 400,
    code: 'INVALID_NAME',
    field: 'name',
  },
  {
    name: 'a name with a control character',
    body: bookingPayload({ name: 'Asha\u0000Patil' }),
    status: 400,
    code: 'INVALID_NAME',
    field: 'name',
  },
  {
    name: 'a missing phone',
    body: bookingPayload({ phone: undefined }),
    status: 400,
    code: 'INVALID_PHONE',
    field: 'phone',
  },
  {
    name: 'a phone that is too short',
    body: bookingPayload({ phone: '12345' }),
    status: 400,
    code: 'INVALID_PHONE',
    field: 'phone',
  },
  {
    name: 'a phone starting with 5',
    body: bookingPayload({ phone: '5876543210' }),
    status: 400,
    code: 'INVALID_PHONE',
    field: 'phone',
  },
  {
    name: 'a phone with letters',
    body: bookingPayload({ phone: '98765abcde' }),
    status: 400,
    code: 'INVALID_PHONE',
    field: 'phone',
  },
  {
    name: 'a phone sent as a number',
    body: bookingPayload({ phone: 9876543210 }),
    status: 400,
    code: 'INVALID_PHONE',
    field: 'phone',
  },
  {
    name: 'a missing service',
    body: bookingPayload({ service: undefined }),
    status: 400,
    code: 'INVALID_SERVICE',
    field: 'service',
  },
  {
    name: 'a service the shop does not offer',
    body: bookingPayload({ service: 'television' }),
    status: 400,
    code: 'INVALID_SERVICE',
    field: 'service',
  },
];

test('bad booking input gets a clear error and the right status code', async t => {
  await withServer(async ({ baseUrl }) => {
    for (const scenario of badBookings) {
      await t.test(scenario.name, async () => {
        const response = await call(baseUrl, 'POST', '/bookings', { body: scenario.body });

        assert.equal(response.status, scenario.status, `${scenario.name}: wrong status`);
        assert.equal(response.body.error.code, scenario.code, `${scenario.name}: wrong code`);
        assert.equal(typeof response.body.error.message, 'string');
        if (scenario.field) {
          assert.equal(response.body.error.field, scenario.field, `${scenario.name}: wrong field`);
        }
      });
    }
  });
});

test('a non-JSON content type is rejected with 415', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'POST', '/bookings', {
      body: JSON.stringify(bookingPayload()),
      headers: { 'content-type': 'text/plain' },
    });

    assert.equal(response.status, 415);
    assert.equal(response.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });
});

test('an unknown route is 404 and a wrong method is 405 with Allow', async () => {
  await withServer(async ({ baseUrl }) => {
    const unknown = await call(baseUrl, 'GET', '/nope');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'ROUTE_NOT_FOUND');

    const wrongMethod = await call(baseUrl, 'PUT', '/bookings');
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.body.error.code, 'METHOD_NOT_ALLOWED');
    assert.equal(wrongMethod.headers.get('allow'), 'POST');
  });
});

test('GET / and GET /health describe the service', async () => {
  await withServer(async ({ baseUrl }) => {
    const health = await call(baseUrl, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(health.body, {
      status: 'ok',
      service: 'sunrise-repairs-api',
      uptimeSeconds: 0,
      timestamp: '2026-12-20T06:00:00.000Z',
      checks: { app: 'ok', database: 'ok' },
    });

    const root = await call(baseUrl, 'GET', '/');
    assert.equal(root.status, 200);
    assert.ok(root.body.endpoints.includes('POST /bookings'));
    assert.ok(root.body.endpoints.includes('GET /openapi.json'));
    assert.ok(root.body.endpoints.includes('GET /api-docs'));
  });
});

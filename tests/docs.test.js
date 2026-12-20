import assert from 'node:assert/strict';
import test from 'node:test';
import { checkHealth } from '../src/health.js';
import { call, FIXED_NOW, withServer } from './helpers.js';

test('GET /openapi.json serves an OpenAPI 3.1 spec for every route', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'GET', '/openapi.json');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(response.body.openapi, '3.1.0');
    assert.equal(response.body.info.title, 'Sunrise Repairs API');

    const routes = Object.keys(response.body.paths).sort();
    assert.deepEqual(routes, ['/', '/api-docs', '/bookings', '/bookings/{id}', '/health', '/openapi.json', '/slots']);

    const slots = response.body.paths['/slots'].get;
    assert.equal(slots.parameters[0].name, 'date');
    assert.equal(slots.parameters[0].required, true);

    const booking = response.body.paths['/bookings'].post;
    assert.deepEqual(booking.requestBody.content['application/json'].schema.required, [
      'slot',
      'service',
      'name',
      'phone',
    ]);
    assert.deepEqual(
      booking.requestBody.content['application/json'].schema.properties.service.enum,
      ['ac', 'fridge', 'washing_machine', 'geyser']
    );
    assert.ok(booking.responses['201']);
    assert.ok(booking.responses['200']);
    assert.ok(booking.responses['409']);

    const cancel = response.body.paths['/bookings/{id}'].delete;
    assert.equal(cancel.parameters[0].name, 'id');
    assert.ok(cancel.responses['200']);
    assert.ok(cancel.responses['404']);

    const wrongMethod = await call(baseUrl, 'POST', '/openapi.json');
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'GET');
  });
});

test('GET /api-docs serves an interactive HTML viewer pointing at the spec', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await call(baseUrl, 'GET', '/api-docs');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
    assert.match(response.text, /data-url="\/openapi\.json"/);
    assert.match(response.text, /@scalar\/api-reference/);

    const wrongMethod = await call(baseUrl, 'DELETE', '/api-docs');
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'GET');
  });
});

test('health reports 503 degraded without leaking details when the database probe fails', () => {
  const brokenDb = {
    prepare() {
      throw new Error('database connection is closed');
    },
  };

  const health = checkHealth(brokenDb, { startedAt: FIXED_NOW - 5000, now: () => FIXED_NOW });

  assert.equal(health.statusCode, 503);
  assert.deepEqual(health.body, {
    status: 'degraded',
    service: 'sunrise-repairs-api',
    uptimeSeconds: 5,
    timestamp: '2026-12-20T06:00:00.000Z',
    checks: { app: 'ok', database: 'error' },
  });
  assert.ok(!JSON.stringify(health.body).includes('closed'));
});

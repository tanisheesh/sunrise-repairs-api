import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHandler } from '../src/app.js';
import { openDatabase } from '../src/db.js';

// 11:30 on 20 Dec 2026 in Pune. Freezing the clock keeps every test
// deterministic regardless of when the suite runs.
export const FIXED_NOW = Date.parse('2026-12-20T06:00:00Z');
export const SLOT = '2026-12-21T09:00';

export function bookingPayload(overrides = {}) {
  return {
    slot: SLOT,
    service: 'ac',
    name: 'Asha Patil',
    phone: '9876543210',
    ...overrides,
  };
}

/**
 * Start a real HTTP server on a random port with a fresh temporary database.
 * Everything is torn down by close(), so tests never share state.
 */
export async function startTestServer({ now = () => FIXED_NOW, setup } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'sunrise-test-'));
  const db = openDatabase(path.join(dir, 'test.db'), { now });
  if (setup) setup(db);

  const server = http.createServer(createHandler(db, { now }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    db,
    async close() {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
      db.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

export async function withServer(fn, options) {
  const server = await startTestServer(options);
  try {
    return await fn(server);
  } finally {
    await server.close();
  }
}

/** Small fetch wrapper that always returns status, headers and parsed JSON. */
export async function call(baseUrl, method, pathname, { body, headers } = {}) {
  const init = { method, headers: { ...headers } };

  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    if (!('content-type' in init.headers)) {
      init.headers['content-type'] = 'application/json';
    }
  }

  const response = await fetch(baseUrl + pathname, init);
  const text = await response.text();

  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON; tests that need this inspect text instead.
  }

  return { status: response.status, headers: response.headers, body: json, text };
}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addDays, shopToday } from '../src/slots.js';
import { bookingPayload, call } from './helpers.js';

const SERVER_ENTRY = fileURLToPath(new URL('../src/server.js', import.meta.url));

function spawnServer(env) {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`server did not start within 10s:\n${output}`));
    }, 10000);

    const onOutput = chunk => {
      output += chunk;
      const match = /listening on http:\/\/[^:\s]+:(\d+)/.exec(output);
      if (!match) return;
      clearTimeout(timer);
      resolve({ child, baseUrl: `http://127.0.0.1:${match[1]}` });
    };

    child.stdout.on('data', onOutput);
    child.stderr.on('data', chunk => {
      output += chunk;
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server exited early (code ${code}):\n${output}`));
    });
  });
}

function waitForExit(child) {
  return new Promise(resolve => {
    // A process killed by a signal has exitCode === null and signalCode set,
    // so both have to be checked before waiting for another 'exit' event.
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', resolve);
    setTimeout(resolve, 5000).unref();
  });
}

// The in-process test could in theory be passing because one Node event loop
// handles requests one at a time. This test removes that doubt: two separate
// server processes, one SQLite file, one slot.
test('two processes sharing one database still sell a slot only once', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sunrise-multi-'));
  const dbPath = path.join(dir, 'shared.db');
  let first;
  let second;

  try {
    // Start them one after the other so they do not race on the initial
    // "switch the file to WAL mode" step. The requests below still race.
    first = await spawnServer({ PORT: '0', HOST: '127.0.0.1', DB_PATH: dbPath });
    second = await spawnServer({ PORT: '0', HOST: '127.0.0.1', DB_PATH: dbPath });

    const date = addDays(shopToday(), 1);
    const list = await call(first.baseUrl, 'GET', `/slots?date=${date}`);
    assert.equal(list.status, 200);
    assert.ok(list.body.slots.length > 0, 'the shared database should have free slots');
    const slot = list.body.slots[0].slot;

    const requests = [];
    for (let index = 0; index < 10; index += 1) {
      requests.push(
        call(first.baseUrl, 'POST', '/bookings', {
          body: bookingPayload({
            slot,
            name: `Process A ${index}`,
            phone: `987650${String(index).padStart(4, '0')}`,
          }),
          headers: { 'idempotency-key': `multi-process-a-${index}` },
        })
      );
      requests.push(
        call(second.baseUrl, 'POST', '/bookings', {
          body: bookingPayload({
            slot,
            name: `Process B ${index}`,
            phone: `987651${String(index).padStart(4, '0')}`,
          }),
          headers: { 'idempotency-key': `multi-process-b-${index}` },
        })
      );
    }

    const responses = await Promise.all(requests);
    const winners = responses.filter(response => response.status === 201);
    const losers = responses.filter(response => response.status === 409);

    assert.equal(winners.length, 1, `expected one winner across both processes, got ${winners.length}`);
    assert.equal(losers.length, 19);
    assert.ok(losers.every(response => response.body.error.code === 'SLOT_TAKEN'));

    // Both processes are stopped before the file is inspected, so this is the
    // durable state that survived the race.
    first.child.kill();
    second.child.kill();
    await Promise.all([waitForExit(first.child), waitForExit(second.child)]);

    const db = new DatabaseSync(dbPath);
    const { count } = db
      .prepare("SELECT COUNT(*) AS count FROM bookings WHERE slot_id = ? AND status = 'active'")
      .get(slot);
    db.close();

    assert.equal(count, 1, 'one row in one database, written by two processes');
  } finally {
    first?.child.kill();
    second?.child.kill();
    await Promise.all([
      first ? waitForExit(first.child) : null,
      second ? waitForExit(second.child) : null,
    ]);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

/**
 * Health snapshot in the repo's standard contract:
 *   { status, service, uptimeSeconds, timestamp, checks }
 *
 * The database probe is `SELECT 1`, which cannot block on table locks, so it
 * stays well inside the 2 second probe budget. Failures are reported as
 * "error" without leaking driver details or stack traces.
 */
export const SERVICE_NAME = 'sunrise-repairs-api';

export function checkHealth(db, { startedAt, now }) {
  const checks = { app: 'ok', database: 'ok' };
  let healthy = true;

  try {
    const row = db.prepare('SELECT 1 AS ok').get();
    if (!row || row.ok !== 1) throw new Error('unexpected result from database probe');
  } catch {
    checks.database = 'error';
    healthy = false;
  }

  return {
    statusCode: healthy ? 200 : 503,
    body: {
      status: healthy ? 'ok' : 'degraded',
      service: SERVICE_NAME,
      uptimeSeconds: Math.max(0, Math.floor((now() - startedAt) / 1000)),
      timestamp: new Date(now()).toISOString(),
      checks,
    },
  };
}

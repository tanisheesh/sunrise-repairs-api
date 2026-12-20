import { ApiError } from './errors.js';
import { API_DOCS_HTML } from './api-docs.js';
import { bookSlot, cancelBooking, listFreeSlots, toBookingResponse } from './bookings.js';
import { checkHealth } from './health.js';
import { openApiSpec } from './openapi.js';
import { horizonEnd, shopToday } from './slots.js';
import {
  parseDateQuery,
  parseIdempotencyKey,
  parseName,
  parsePhone,
  parseService,
  parseSlot,
} from './validate.js';

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Build the HTTP handler. `now` is injectable so tests can freeze the clock;
 * production always uses the real time.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ now?: () => number }} [options]
 */
export function createHandler(db, { now = Date.now } = {}) {
  const startedAt = now();

  return async function handler(req, res) {
    // A client that disconnects mid-response must not crash the process with
    // an unhandled 'error' event on the response stream.
    res.on('error', () => {});
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname =
        url.pathname.length > 1 && url.pathname.endsWith('/')
          ? url.pathname.slice(0, -1)
          : url.pathname;

      await route({ req, res, url, pathname, db, now, startedAt });
    } catch (error) {
      if (error instanceof ApiError) return sendError(res, error);
      console.error(error);
      return sendError(res, new ApiError(500, 'INTERNAL', 'Unexpected server error.'));
    }
  };
}

async function route({ req, res, url, pathname, db, now, startedAt }) {
  if (pathname === '/') {
    if (!ensureMethod(req, res, 'GET')) return;
    return sendJson(res, 200, {
      name: 'Sunrise Repairs API',
      endpoints: [
        'GET /slots?date=YYYY-MM-DD',
        'POST /bookings',
        'DELETE /bookings/{id}',
        'GET /health',
        'GET /openapi.json',
        'GET /api-docs',
      ],
    });
  }

  if (pathname === '/health') {
    if (!ensureMethod(req, res, 'GET')) return;
    const { statusCode, body } = checkHealth(db, { startedAt, now });
    return sendJson(res, statusCode, body, { 'cache-control': 'no-store' });
  }

  if (pathname === '/openapi.json') {
    if (!ensureMethod(req, res, 'GET')) return;
    return sendJson(res, 200, openApiSpec(), { 'cache-control': 'public, max-age=300' });
  }

  if (pathname === '/api-docs') {
    if (!ensureMethod(req, res, 'GET')) return;
    return sendHtml(res, 200, API_DOCS_HTML, { 'cache-control': 'public, max-age=300' });
  }

  if (pathname === '/slots') {
    if (!ensureMethod(req, res, 'GET')) return;

    const date = parseDateQuery(url.searchParams.get('date'));
    const today = shopToday(now());
    const last = horizonEnd(today);
    if (date < today || date > last) {
      throw new ApiError(400, 'DATE_OUT_OF_RANGE', `Date must be between ${today} and ${last}.`, 'date');
    }

    return sendJson(res, 200, { date, slots: listFreeSlots(db, date, now()) });
  }

  if (pathname === '/bookings') {
    if (!ensureMethod(req, res, 'POST')) return;

    const idempotencyKey = parseIdempotencyKey(req.headers['idempotency-key']);
    const body = await readJson(req);
    const input = {
      slot: parseSlot(body.slot),
      service: parseService(body.service),
      name: parseName(body.name),
      phone: parsePhone(body.phone),
    };

    const { booking, replayed } = bookSlot(db, input, idempotencyKey, now());
    const headers = replayed ? { 'idempotent-replay': 'true' } : {};
    return sendJson(res, replayed ? 200 : 201, { booking: toBookingResponse(booking) }, headers);
  }

  const bookingMatch = /^\/bookings\/([^/]+)$/.exec(pathname);
  if (bookingMatch) {
    if (!ensureMethod(req, res, 'DELETE')) return;

    const { booking, replayed } = cancelBooking(db, bookingMatch[1], now());
    const headers = replayed ? { 'idempotent-replay': 'true' } : {};
    return sendJson(res, 200, { booking: toBookingResponse(booking) }, headers);
  }

  throw new ApiError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${pathname}.`);
}

/** @returns {boolean} true when the request may continue. */
function ensureMethod(req, res, allowed) {
  if (req.method === allowed) return true;
  sendJson(
    res,
    405,
    { error: { code: 'METHOD_NOT_ALLOWED', message: `Use ${allowed} for this route.` } },
    { allow: allowed }
  );
  return false;
}

/** Read and parse a JSON object body, with a size limit and a clear 415. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!/^application\/json\s*(;.*)?$/.test(contentType)) {
      req.resume();
      return reject(
        new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.')
      );
    }

    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        return reject(
          new ApiError(413, 'BODY_TOO_LARGE', 'Request body must be 64 KB or smaller.')
        );
      }

      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        return reject(new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object.'));
      }

      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return reject(new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.'));
      }

      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return reject(new ApiError(400, 'INVALID_JSON', 'Request body must be a JSON object.'));
      }

      resolve(body);
    });

    req.on('error', reject);
  });
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    ...headers,
  });
  res.end(html);
}

function sendError(res, error) {
  if (res.headersSent) {
    res.end();
    return;
  }

  const body = { error: { code: error.code, message: error.message } };
  if (error.field) body.error.field = error.field;
  sendJson(res, error.status, body);
}

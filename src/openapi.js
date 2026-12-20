// OpenAPI 3.1 description of the running API. Kept in code next to the routes
// so /openapi.json and /api-docs can never drift from the deployed server.
// This API is public and unauthenticated, so no security scheme is declared.
import {
  bookingResponseExample,
  components,
  errorResponse,
  healthSchema,
  replayHeader,
} from './openapi-components.js';

const bookingEnvelopeRef = { $ref: '#/components/schemas/BookingEnvelope' };
const json = 'application/json';

export function openApiSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Sunrise Repairs API',
      version: '1.0.0',
      description:
        'Appointment booking API for a one-technician repair shop in Pune. ' +
        'Lists free slots, books a slot and cancels a booking; a partial unique ' +
        'index in SQLite guarantees a slot is never sold twice. Public demo API ' +
        'with no authentication: anyone who knows a booking id can cancel it.',
      contact: { name: 'Tanish Poddar', url: 'https://tanisheesh.in' },
    },
    servers: [{ url: '/', description: 'This server' }],
    tags: [
      { name: 'Service', description: 'Index and health' },
      { name: 'Slots', description: 'Free visit slots' },
      { name: 'Bookings', description: 'Book and cancel' },
      { name: 'Docs', description: 'API description' },
    ],
    paths: {
      '/': {
        get: {
          tags: ['Service'],
          summary: 'Service index',
          description: 'Lists the available endpoints.',
          responses: {
            200: {
              description: 'Endpoint index',
              content: {
                [json]: {
                  schema: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      endpoints: { type: 'array', items: { type: 'string' } },
                    },
                  },
                },
              },
            },
            405: errorResponse('METHOD_NOT_ALLOWED'),
          },
        },
      },
      '/health': {
        get: {
          tags: ['Service'],
          summary: 'Health check',
          description: 'Liveness plus a database probe. Never includes secrets or stack traces.',
          responses: {
            200: {
              description: 'All checks passed',
              headers: { 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } },
              content: { [json]: { schema: healthSchema } },
            },
            503: {
              description: 'Database probe failed (status "degraded")',
              content: { [json]: { schema: healthSchema } },
            },
            405: errorResponse('METHOD_NOT_ALLOWED'),
          },
        },
      },
      '/slots': {
        get: {
          tags: ['Slots'],
          summary: 'List free slots for a date',
          description:
            'Returns slots in start-time order that have no active booking and have ' +
            'not started yet. The shop sells 9 one-hour slots per day (09:00-18:00 IST) ' +
            'for the next 14 days including today.',
          parameters: [
            {
              name: 'date',
              in: 'query',
              required: true,
              description: 'Shop calendar date in India Standard Time, YYYY-MM-DD.',
              schema: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', example: '2026-12-21' },
            },
          ],
          responses: {
            200: {
              description: 'Free slots for the date (empty array when all are booked)',
              content: {
                [json]: {
                  schema: {
                    type: 'object',
                    required: ['date', 'slots'],
                    properties: {
                      date: { type: 'string' },
                      slots: {
                        type: 'array',
                        items: {
                          type: 'object',
                          required: ['slot', 'start', 'end'],
                          properties: {
                            slot: { type: 'string', example: '2026-12-21T09:00' },
                            start: { type: 'string', example: '09:00' },
                            end: { type: 'string', example: '10:00' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            400: errorResponse('DATE_REQUIRED, INVALID_DATE or DATE_OUT_OF_RANGE'),
            405: errorResponse('METHOD_NOT_ALLOWED'),
          },
        },
      },
      '/bookings': {
        post: {
          tags: ['Bookings'],
          summary: 'Book a slot',
          description:
            'Atomically claims the slot: one SQL statement inserts only if no active ' +
            'booking owns the slot. A retry with the same Idempotency-Key and the same ' +
            'request fields returns the original booking with 200 instead of creating a ' +
            'second one. Without a key, a retry with the same phone, slot and service ' +
            'while the booking is active also returns the original booking.',
          parameters: [
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: false,
              description:
                'Optional key (8-128 characters: letters, digits, dot, dash, underscore, colon). ' +
                'Send the same key when retrying a request whose response you never saw.',
              schema: { type: 'string', pattern: '^[A-Za-z0-9._:-]{8,128}$' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              [json]: {
                schema: {
                  type: 'object',
                  required: ['slot', 'service', 'name', 'phone'],
                  properties: {
                    slot: {
                      type: 'string',
                      pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$',
                      example: '2026-12-21T09:00',
                    },
                    service: { type: 'string', enum: ['ac', 'fridge', 'washing_machine', 'geyser'] },
                    name: { type: 'string', minLength: 2, maxLength: 80, example: 'Asha Patil' },
                    phone: {
                      type: 'string',
                      description:
                        '10-digit Indian mobile number; spaces, dashes, optional +91 / 91 / leading 0 accepted.',
                      example: '98765 43210',
                    },
                  },
                },
                example: {
                  slot: '2026-12-21T09:00',
                  service: 'ac',
                  name: 'Asha Patil',
                  phone: '98765 43210',
                },
              },
            },
          },
          responses: {
            201: {
              description: 'Booking created',
              content: { [json]: { schema: bookingEnvelopeRef, example: bookingResponseExample } },
            },
            200: {
              description: 'Idempotent replay of an earlier booking',
              headers: { 'Idempotent-Replay': replayHeader },
              content: { [json]: { schema: bookingEnvelopeRef, example: bookingResponseExample } },
            },
            400: errorResponse(
              'INVALID_JSON, INVALID_IDEMPOTENCY_KEY, INVALID_SLOT, INVALID_SERVICE, INVALID_NAME or INVALID_PHONE'
            ),
            404: errorResponse('SLOT_NOT_FOUND'),
            405: errorResponse('METHOD_NOT_ALLOWED (Allow: POST)'),
            409: errorResponse('SLOT_TAKEN or IDEMPOTENCY_KEY_REUSED'),
            413: errorResponse('BODY_TOO_LARGE (over 64 KB)'),
            415: errorResponse('UNSUPPORTED_MEDIA_TYPE (Content-Type must be application/json)'),
          },
        },
      },
      '/bookings/{id}': {
        delete: {
          tags: ['Bookings'],
          summary: 'Cancel a booking',
          description:
            'Marks the booking cancelled and frees its slot for anyone to book again. ' +
            'Cancelling an already cancelled booking is safe and returns the same booking.',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Booking id, e.g. bk_34bcd45737be.',
              schema: { type: 'string', pattern: '^bk_[0-9a-f]{12}$' },
            },
          ],
          responses: {
            200: {
              description: 'Booking cancelled (or already cancelled: replay)',
              headers: { 'Idempotent-Replay': replayHeader },
              content: {
                [json]: {
                  schema: bookingEnvelopeRef,
                  example: {
                    booking: {
                      ...bookingResponseExample.booking,
                      status: 'cancelled',
                      cancelled_at: '2026-12-20T16:49:53.297Z',
                    },
                  },
                },
              },
            },
            404: errorResponse('BOOKING_NOT_FOUND'),
            405: errorResponse('METHOD_NOT_ALLOWED (Allow: DELETE)'),
          },
        },
      },
      '/openapi.json': {
        get: {
          tags: ['Docs'],
          summary: 'OpenAPI 3.1 specification',
          responses: {
            200: {
              description: 'This document as JSON',
              content: { [json]: { schema: { type: 'object' } } },
            },
            405: errorResponse('METHOD_NOT_ALLOWED'),
          },
        },
      },
      '/api-docs': {
        get: {
          tags: ['Docs'],
          summary: 'Interactive API reference',
          description: 'Scalar viewer for /openapi.json. The viewer script loads from jsDelivr.',
          responses: {
            200: {
              description: 'HTML page',
              content: { 'text/html': { schema: { type: 'string' } } },
            },
            405: errorResponse('METHOD_NOT_ALLOWED'),
          },
        },
      },
    },
    components,
  };
}

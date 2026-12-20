// Shared OpenAPI 3.1 pieces for the Sunrise Repairs API spec (see openapi.js).
// Kept separate so both files stay small and easy to scan.

export const errorCodes = {
  INVALID_JSON: 'Request body is not valid JSON, is empty, or is not a JSON object.',
  INVALID_SLOT: 'slot is missing or not shaped like YYYY-MM-DDTHH:MM.',
  SLOT_IN_PAST: 'Slot is real but has already started.',
  INVALID_SERVICE: 'service is missing or not one of the four accepted values.',
  INVALID_NAME: 'name is missing, not a string, or not 2-80 characters.',
  INVALID_PHONE: 'phone is missing or not a 10-digit Indian mobile number.',
  INVALID_IDEMPOTENCY_KEY: 'Idempotency-Key is outside 8-128 allowed characters.',
  DATE_REQUIRED: 'date query parameter is missing.',
  INVALID_DATE: 'date is not a real calendar date in YYYY-MM-DD.',
  DATE_OUT_OF_RANGE: 'date is outside the 14 bookable days.',
  SLOT_NOT_FOUND: 'Slot id is well-formed but the shop does not sell that time.',
  BOOKING_NOT_FOUND: 'No booking has that id.',
  ROUTE_NOT_FOUND: 'Unknown path.',
  METHOD_NOT_ALLOWED: 'Wrong method for the path; the response has an Allow header.',
  SLOT_TAKEN: 'Slot already has an active booking.',
  IDEMPOTENCY_KEY_REUSED: 'Key was already used for a different booking request.',
  BODY_TOO_LARGE: 'Request body is over 64 KB.',
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type is not application/json.',
  INTERNAL: 'Unexpected server error; details are logged, not returned.',
};

export const bookingResponseExample = {
  booking: {
    id: 'bk_34bcd45737be',
    slot: '2026-12-21T09:00',
    service: 'ac',
    name: 'Asha Patil',
    phone: '+919876543210',
    status: 'active',
    created_at: '2026-12-20T16:49:45.347Z',
    cancelled_at: null,
  },
};

export const replayHeader = {
  description: 'Present with value "true" when this response replays an earlier booking or cancel.',
  schema: { type: 'string', const: 'true' },
};

export function errorResponse(description) {
  return {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  };
}

export const healthSchema = {
  type: 'object',
  required: ['status', 'service', 'uptimeSeconds', 'timestamp', 'checks'],
  properties: {
    status: { type: 'string', enum: ['ok', 'degraded'] },
    service: { type: 'string', const: 'sunrise-repairs-api' },
    uptimeSeconds: { type: 'integer', minimum: 0 },
    timestamp: { type: 'string', format: 'date-time' },
    checks: {
      type: 'object',
      properties: {
        app: { type: 'string', enum: ['ok', 'error'] },
        database: { type: 'string', enum: ['ok', 'error'] },
      },
    },
  },
};

export const bookingSchema = {
  type: 'object',
  required: ['id', 'slot', 'service', 'name', 'phone', 'status', 'created_at', 'cancelled_at'],
  properties: {
    id: {
      type: 'string',
      pattern: '^bk_[0-9a-f]{12}$',
      description: 'Opaque booking id.',
      example: 'bk_34bcd45737be',
    },
    slot: {
      type: 'string',
      pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$',
      description: 'Slot id in India Standard Time, e.g. 2026-12-21T09:00.',
      example: '2026-12-21T09:00',
    },
    service: { type: 'string', enum: ['ac', 'fridge', 'washing_machine', 'geyser'] },
    name: { type: 'string', minLength: 2, maxLength: 80, example: 'Asha Patil' },
    phone: {
      type: 'string',
      pattern: '^\\+91[6-9]\\d{9}$',
      description: 'Normalised Indian mobile number.',
      example: '+919876543210',
    },
    status: { type: 'string', enum: ['active', 'cancelled'] },
    created_at: { type: 'string', format: 'date-time' },
    cancelled_at: { type: ['string', 'null'], format: 'date-time' },
  },
};

export const components = {
  schemas: {
    Booking: bookingSchema,
    BookingEnvelope: {
      type: 'object',
      required: ['booking'],
      properties: { booking: { $ref: '#/components/schemas/Booking' } },
    },
    Error: {
      type: 'object',
      required: ['error'],
      properties: {
        error: {
          type: 'object',
          required: ['code', 'message'],
          properties: {
            code: { type: 'string', enum: Object.keys(errorCodes) },
            message: { type: 'string' },
            field: {
              type: 'string',
              description: 'Present when a specific input field caused the problem.',
            },
          },
        },
      },
    },
  },
};

import { ApiError } from './errors.js';
import { isDateString } from './slots.js';

export const SERVICES = ['ac', 'fridge', 'washing_machine', 'geyser'];
const SERVICE_SET = new Set(SERVICES);

function invalid(field, code, message) {
  throw new ApiError(400, code, message, field);
}

/** @param {unknown} value */
export function parseService(value) {
  if (typeof value !== 'string') {
    invalid('service', 'INVALID_SERVICE', `Service is required and must be one of: ${SERVICES.join(', ')}.`);
  }
  const service = value.trim().toLowerCase();
  if (!SERVICE_SET.has(service)) {
    invalid('service', 'INVALID_SERVICE', `Service must be one of: ${SERVICES.join(', ')}.`);
  }
  return service;
}

/** @param {unknown} value */
export function parseName(value) {
  if (typeof value !== 'string') {
    invalid('name', 'INVALID_NAME', 'Name is required and must be 2-80 characters.');
  }
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) {
    invalid('name', 'INVALID_NAME', 'Name must be 2-80 characters.');
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    invalid('name', 'INVALID_NAME', 'Name must not contain control characters.');
  }
  return name;
}

/** @param {unknown} value */
export function parsePhone(value) {
  if (typeof value !== 'string') {
    invalid('phone', 'INVALID_PHONE', 'Phone is required and must be a 10-digit Indian mobile number.');
  }

  let digits = value.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) {
    invalid('phone', 'INVALID_PHONE', 'Phone must be a 10-digit Indian mobile number.');
  }

  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    invalid('phone', 'INVALID_PHONE', 'Phone must be a 10-digit Indian mobile number starting with 6, 7, 8 or 9.');
  }
  return `+91${digits}`;
}

/** @param {unknown} value */
export function parseSlot(value) {
  if (typeof value !== 'string') {
    invalid('slot', 'INVALID_SLOT', 'Slot is required in the form YYYY-MM-DDTHH:MM.');
  }
  const slot = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot) || !isDateString(slot.slice(0, 10))) {
    invalid('slot', 'INVALID_SLOT', 'Slot must look like YYYY-MM-DDTHH:MM.');
  }
  return slot;
}

/** @param {string | null} value */
export function parseDateQuery(value) {
  if (value === null) {
    invalid('date', 'DATE_REQUIRED', 'Query parameter date is required, as YYYY-MM-DD.');
  }
  if (!isDateString(value)) {
    invalid('date', 'INVALID_DATE', 'Date must be a real calendar date in YYYY-MM-DD format.');
  }
  return value;
}

/** @param {string | undefined} value */
export function parseIdempotencyKey(value) {
  if (value === undefined) return null;
  const key = value.trim();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
    invalid(
      'idempotency_key',
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key must be 8-128 characters using letters, digits, dot, dash, underscore or colon.'
    );
  }
  return key;
}

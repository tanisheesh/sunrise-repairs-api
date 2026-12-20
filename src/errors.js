/**
 * An error that is safe to show to an API caller.
 *
 * Anything that is not an ApiError is treated as a bug and turned into a
 * generic 500 response, so internal details never leak over HTTP.
 */
export class ApiError extends Error {
  /**
   * @param {number} status HTTP status code.
   * @param {string} code Machine-readable error code.
   * @param {string} message Human-readable message.
   * @param {string} [field] Request field that caused the error, when relevant.
   */
  constructor(status, code, message, field) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

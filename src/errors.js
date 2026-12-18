/**
 * The one error type a tool may throw on purpose.
 *
 * `code` is one of the four codes the assignment allows; the HTTP layer
 * turns it into the `{ ok: false, error: { code, message } }` envelope.
 * Any other thrown error is a bug and becomes a generic 500 response, so
 * internal details never reach the model.
 */
export class ToolError extends Error {
  /**
   * @param {'forbidden'|'not_found'|'invalid_request'|'needs_clarification'} code
   * @param {string} message - Free text written for the model to read.
   */
  constructor(code, message) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

// HTTP status codes are a convenience for humans using curl; the
// envelope's `error.code` is the contract.
export const HTTP_STATUS_BY_CODE = {
  invalid_request: 400,
  forbidden: 403,
  not_found: 404,
  needs_clarification: 422,
};

export const forbidden = (message) => new ToolError('forbidden', message);
export const notFound = (message) => new ToolError('not_found', message);
export const invalidRequest = (message) => new ToolError('invalid_request', message);
export const needsClarification = (message) => new ToolError('needs_clarification', message);

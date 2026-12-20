/**
 * The one error type the API throws on purpose. Its status and message go
 * back to the caller; anything else is a 500 with a generic message, and is
 * logged. It survives a Lambda-to-Lambda call (see data-port.ts) because it
 * serialises to plain JSON.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }

  toJSON() {
    return { status: this.status, message: this.message, extra: this.extra };
  }

  static from(o: { status: number; message: string; extra?: Record<string, unknown> }) {
    return new ApiError(o.status, o.message, o.extra ?? {});
  }
}

export const badRequest = (message: string, extra: Record<string, unknown> = {}) => new ApiError(400, message, extra);
export const conflict = (message: string, extra: Record<string, unknown> = {}) => new ApiError(409, message, extra);
export const notFound = (message = "Not found") => new ApiError(404, message);

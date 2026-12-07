/** Application error codes. */
export const ErrorCode = {
  Success: "SUCCESS",
  ValidationError: "VALIDATION_ERROR",
  NotFound: "NOT_FOUND",
  Conflict: "CONFLICT",
  Unauthorized: "UNAUTHORIZED",
  ExternalServiceError: "EXTERNAL_SERVICE_ERROR",
  InternalError: "INTERNAL_ERROR",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Error carrying an application `ErrorCode`. */
export class AppError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message?: string, options?: ErrorOptions) {
    super(message ?? code, options);
    this.name = "AppError";
    this.code = code;
  }
}

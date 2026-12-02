export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "احراز هویت لازم است", code = "UNAUTHORIZED") => new ApiError(401, code, message);
export const forbidden = (message = "دسترسی مجاز نیست", code = "FORBIDDEN") => new ApiError(403, code, message);
export const notFound = (message = "موردی یافت نشد") => new ApiError(404, "NOT_FOUND", message);
export const conflict = (message: string, code = "CONFLICT") => new ApiError(409, code, message);
export const tooMany = (message = "درخواست‌های بیش از حد", code = "RATE_LIMITED") => new ApiError(429, code, message);
export const serviceUnavailable = (message: string, code = "UNAVAILABLE") => new ApiError(503, code, message);

export function parseBody<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown } } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequest("داده‌ی ارسالی معتبر نیست", (result as { error: { issues: unknown } }).error.issues);
  return (result as { data: T }).data;
}

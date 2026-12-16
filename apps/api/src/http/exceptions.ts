/**
 * HTTP errors a handler can throw. The error handler (http/errors.ts) turns them into
 * { code, message, details, traceId } with the right status. Pass an object ({ code, message, details? })
 * for a coded error, or a plain message.
 */
export class HttpException extends Error {
  constructor(private readonly response: string | object, private readonly status: number) {
    super(typeof response === 'string' ? response : String((response as { message?: unknown }).message ?? `HTTP ${status}`));
    this.name = new.target.name;
  }
  getStatus() { return this.status; }
  getResponse(): string | object { return this.response; }
}

function named(status: number, title: string) {
  return class extends HttpException {
    constructor(body?: string | object) {
      super(body === undefined ? { message: title, statusCode: status } : typeof body === 'string' ? { message: body, error: title, statusCode: status } : body, status);
    }
  };
}

export class BadRequestException extends named(400, 'Bad Request') {}
export class UnauthorizedException extends named(401, 'Unauthorized') {}
export class ForbiddenException extends named(403, 'Forbidden') {}
export class NotFoundException extends named(404, 'Not Found') {}
export class ConflictException extends named(409, 'Conflict') {}
export class BadGatewayException extends named(502, 'Bad Gateway') {}

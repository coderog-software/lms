import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Problem } from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isUnavailable } from '../database/connections.js';

/** An expected failure. `code` is stable, so clients can translate it. */
export class ProblemException extends HttpException {
  readonly statusCode: number;

  constructor(
    status: number,
    readonly code: string,
    title: string,
    /** Extra public details, such as which fields are wrong. */
    readonly extra: Pick<Problem, 'fields' | 'retryAfterSeconds'> = {},
  ) {
    super(title, status);
    this.statusCode = status;
  }
}

export function toProblem(error: unknown, requestId: string): Problem {
  if (error instanceof ProblemException) {
    return { ...problem(error.getStatus(), error.code, error.message, requestId), ...error.extra };
  }
  if (isUnavailable(error)) {
    return problem(503, 'database_unavailable', 'The database is unavailable', requestId);
  }
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : ((error as { statusCode?: number } | null)?.statusCode ?? 500);
  if (status === 404) return problem(404, 'not_found', 'Not found', requestId);
  if (status >= 400 && status < 500) {
    return problem(status, 'invalid_request', 'The request is not valid', requestId);
  }
  // Details of unexpected errors stay in the log.
  return problem(500, 'internal_error', 'Something went wrong', requestId);
}

const problem = (status: number, code: string, title: string, requestId: string): Problem => ({
  type: 'about:blank',
  title,
  status,
  code,
  requestId,
});

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<FastifyRequest>();
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    sendProblem(error, request, reply);
  }
}

export function sendProblem(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const body = toProblem(error, request.id);
  if (body.code === 'database_unavailable') {
    // Every request fails the same way then, so the log keeps to the reason.
    request.log.error({ reason: reasonOf(error) }, 'The database is unavailable');
  } else if (body.status >= 500) request.log.error({ err: error }, 'Request failed');
  if (body.retryAfterSeconds) reply.header('retry-after', body.retryAfterSeconds);
  void reply
    .status(body.status)
    .header('content-type', 'application/problem+json; charset=utf-8')
    .send(JSON.stringify(body));
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? (error.cause ? reasonOf(error.cause) : error.message) : String(error);

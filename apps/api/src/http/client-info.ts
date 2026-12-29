import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

/** Where a request came from, for sessions, limits and the activity log. */
export interface ClientInfo {
  readonly ipAddress: string;
  readonly userAgent: string;
  readonly requestId: string;
  readonly host: string | undefined;
  /** The name of the API key, when another system called. */
  readonly apiKey?: string | undefined;
}

export const Client = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  clientInfo(context.switchToHttp().getRequest<FastifyRequest>()),
);

export const clientInfo = (request: FastifyRequest): ClientInfo => ({
  ipAddress: request.ip,
  userAgent: (request.headers['user-agent'] ?? '').slice(0, 300),
  requestId: request.id,
  host: request.headers.host,
  apiKey: request.auth?.apiKey?.name,
});

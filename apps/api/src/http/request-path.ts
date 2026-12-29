import type { FastifyRequest } from 'fastify';

/**
 * The path to base decisions on. The router also matches addresses with escaped letters, such as
 * `/%61pi/v1/users`, so the address as it was sent must not decide what a request may reach.
 */
export function requestPath(request: FastifyRequest): string {
  const route = request.routeOptions.url;
  return route && route !== '/*' ? route : request.url;
}

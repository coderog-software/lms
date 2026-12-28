import type { FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_MAX_AGE_MS } from './sessions.service.js';

/**
 * The __Host- prefix makes browsers refuse the cookie from other subdomains, so one tenant's site
 * cannot plant a session on another's. Browsers only allow it over HTTPS.
 */
const cookieName = (secure: boolean) => (secure ? '__Host-coderog' : 'coderog');
const isSecure = (request: FastifyRequest) => request.protocol === 'https';

export const readSessionCookie = (request: FastifyRequest): string | undefined =>
  request.cookies[cookieName(isSecure(request))];

export function setSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  token: string,
): void {
  const secure = isSecure(request);
  void reply.setCookie(cookieName(secure), token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_MS / 1000,
  });
}

export function clearSessionCookie(request: FastifyRequest, reply: FastifyReply): void {
  const secure = isSecure(request);
  void reply.clearCookie(cookieName(secure), {
    path: '/',
    secure,
    httpOnly: true,
    sameSite: 'lax',
  });
}

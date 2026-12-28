import type { FastifyInstance } from 'fastify';
import { ProblemException } from './problem.js';

/**
 * Stops other websites from sending changes with a visitor's cookie. SameSite cookies are not
 * enough here: tenants on sibling subdomains count as the same site.
 */
export function registerSameOriginCheck(app: FastifyInstance): void {
  app.addHook('onRequest', (request, _reply, done) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      done();
      return;
    }
    const site = request.headers['sec-fetch-site'];
    const { origin, host } = request.headers;
    const foreign =
      (site !== undefined && site !== 'same-origin' && site !== 'none') ||
      (origin !== undefined && hostOf(origin) !== host?.toLowerCase());
    done(
      foreign
        ? new ProblemException(403, 'foreign_origin', 'This request came from another website')
        : undefined,
    );
  });
}

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

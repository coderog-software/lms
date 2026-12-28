import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import {
  type Bootstrap,
  chooseLocale,
  DEFAULT_LOCALE,
  type Locale,
  LOCALES,
  type PlatformSite,
  type Site,
} from '@coderog/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { runAsTenant } from '../modules/tenancy/index.js';
import { sendProblem } from './problem.js';

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** JSON that is safe inside a script element. */
const embedJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

type Subject =
  | { kind: 'site'; site: Site }
  | { kind: 'platform'; platform: PlatformSite }
  | { kind: 'unavailable'; reason: 'tenant_not_found' | 'tenant_suspended' };

/** Fills in the page shell, so the first paint has the right language, direction and brand. */
export function renderShell(
  template: string,
  subject: Subject,
  request: Pick<FastifyRequest, 'headers'>,
): string {
  const chosen = /(?:^|;\s*)lang=([a-z]{2,3})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
  const locale = chooseLocale({
    chosen,
    acceptLanguage: request.headers['accept-language'],
    enabled:
      subject.kind === 'site' ? subject.site.enabledLocales : (Object.keys(LOCALES) as Locale[]),
    fallback: subject.kind === 'site' ? subject.site.defaultLocale : DEFAULT_LOCALE,
  });
  const title =
    subject.kind === 'site'
      ? subject.site.name
      : subject.kind === 'platform'
        ? subject.platform.name
        : 'CodeROG LMS';
  const color = subject.kind === 'site' ? subject.site.branding.primaryColor : '#1d4ed8';
  const values: Record<string, string> = {
    lang: locale,
    dir: LOCALES[locale].direction,
    title: escapeHtml(title),
    color: escapeHtml(color),
    bootstrap: embedJson({ ...subject, locale } satisfies Bootstrap),
  };
  return template.replace(
    /%(lang|dir|title|color|bootstrap)%/g,
    (_match, key: string) => values[key] ?? '',
  );
}

/** Serves the built web interface. Every unknown page address gets the shell. */
export async function registerWeb(
  app: FastifyInstance,
  webRoot: string,
  load: { site: () => Promise<Site>; platform: () => Promise<PlatformSite> },
): Promise<void> {
  // Static files need an absolute folder.
  const root = path.resolve(webRoot);
  const template = await readFile(path.join(root, 'index.html'), 'utf8');

  await app.register(fastifyStatic, {
    root: path.join(root, 'assets'),
    prefix: '/assets/',
    // File names contain a content hash, so browsers can keep them for good.
    immutable: true,
    maxAge: '365d',
    preCompressed: true,
    index: false,
  });

  app.route({
    method: 'GET',
    url: '/*',
    handler: async (request: FastifyRequest, reply: FastifyReply) => {
      const { pathname } = new URL(request.url, 'http://site.invalid');
      if (/^\/(api|assets|internal|health)(\/|$)/.test(pathname)) {
        return sendProblem({ statusCode: 404 }, request, reply);
      }
      let subject: Subject;
      if (request.unavailable) {
        void reply.status(request.unavailable === 'tenant_not_found' ? 404 : 403);
        subject = { kind: 'unavailable', reason: request.unavailable };
      } else if (request.isPlatform) {
        subject = { kind: 'platform', platform: await load.platform() };
      } else if (request.tenant) {
        const stats = request.queryStats ?? undefined;
        subject = { kind: 'site', site: await runAsTenant(request.tenant, load.site, stats) };
      } else {
        return sendProblem({ statusCode: 404 }, request, reply);
      }
      return reply
        .header('content-type', 'text/html; charset=utf-8')
        .header('cache-control', 'private, no-cache')
        .header('vary', 'Accept-Language, Cookie')
        .send(renderShell(template, subject, request));
    },
  });
}

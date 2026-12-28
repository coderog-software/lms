import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import { chooseLocale, LOCALES, type Site } from '@coderog/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { runAsTenant } from '../modules/tenancy/index.js';
import { sendProblem } from './problem.js';

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** JSON that is safe inside a script element. */
const embedJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Fills in the page shell, so the first paint has the right language, direction and brand. */
export function renderShell(
  template: string,
  site: Site,
  request: Pick<FastifyRequest, 'headers'>,
): string {
  const chosen = /(?:^|;\s*)lang=([a-z]{2,3})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
  const locale = chooseLocale({
    chosen,
    acceptLanguage: request.headers['accept-language'],
    enabled: site.enabledLocales,
    fallback: site.defaultLocale,
  });
  const values: Record<string, string> = {
    lang: locale,
    dir: LOCALES[locale].direction,
    title: escapeHtml(site.name),
    color: escapeHtml(site.branding.primaryColor),
    bootstrap: embedJson({ site, locale }),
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
  getSite: () => Promise<Site>,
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
      if (!request.tenant || /^\/(api|assets|internal|health)(\/|$)/.test(pathname)) {
        return sendProblem({ statusCode: 404 }, request, reply);
      }
      const site = await runAsTenant(request.tenant, getSite, request.queryStats ?? undefined);
      return reply
        .header('content-type', 'text/html; charset=utf-8')
        .header('cache-control', 'private, no-cache')
        .header('vary', 'Accept-Language, Cookie')
        .send(renderShell(template, site, request));
    },
  });
}

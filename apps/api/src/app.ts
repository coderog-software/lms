import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { LOGO_MAX_BYTES, LOGO_TYPES, VIDEO_ORIGINS } from '@coderog/contracts';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { type FastifyInstance, LogController } from 'fastify';
import { AppModule } from './app.module.js';
import type { Plugin } from '@coderog/plugin-sdk';
import type { AppConfig } from './config/config.js';
import { ProblemFilter } from './http/problem.js';
import { requestPath } from './http/request-path.js';
import { registerSameOriginCheck } from './http/same-origin.js';
import { registerWeb } from './http/web.js';
import { SiteService } from './modules/organization/index.js';
import { SignupService } from './modules/platform/index.js';
import { PAYMENT_ORIGINS } from './modules/finance/index.js';
import { loadPlugins, PluginRegistry } from './modules/integrations/index.js';
import { registerTenantHooks, TenantResolver } from './modules/tenancy/index.js';

/** Builds the application without opening a port. Tests and the server share this. */
export async function createApp(
  config: AppConfig,
  /** For tests. Otherwise the ones that the configuration lists. */
  plugins?: Plugin[],
): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
    // Finish requests that arrive while this server is stopping.
    return503OnClosing: false,
    genReqId: () => randomUUID(),
    logger: { level: config.LOG_LEVEL },
    // One line per request is written in the onResponse hook below.
    logController: new LogController({ disableRequestLogging: true }),
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, plugins ?? (await loadPlugins(config))),
    adapter,
    // Payment services sign the exact text of their messages.
    { bufferLogs: true, rawBody: true },
  );
  app.useLogger(app.get(Logger));
  app.useGlobalFilters(new ProblemFilter());
  app.enableShutdownHooks();

  const fastify = adapter.getInstance<FastifyInstance>();

  // With S3, browsers send and fetch files there directly.
  const storage = config.S3_ENDPOINT ? [new URL(config.S3_ENDPOINT).origin] : [];
  await fastify.register(helmet, {
    // A tenant's custom domain may have other subdomains that do not use HTTPS.
    strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: false },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // React sets the tenant's brand colour through a style attribute.
        styleSrc: ["'self'", "'unsafe-inline'"],
        frameSrc: VIDEO_ORIGINS,
        connectSrc: ["'self'", ...storage],
        mediaSrc: ["'self'", ...storage],
        imgSrc: ["'self'", 'data:', 'https:', ...storage],
        frameAncestors: ["'self'"],
        // The payment page of a gateway opens through a form.
        formAction: ["'self'", ...PAYMENT_ORIGINS, ...app.get(PluginRegistry).paymentOrigins()],
        // Plain http is normal on a local network or while developing.
        upgradeInsecureRequests: null,
      },
    },
  });
  fastify.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    // Answers depend on who is signed in, so nothing in between may keep a copy.
    if (requestPath(request).startsWith('/api/')) reply.header('cache-control', 'no-store');
  });
  // Logos arrive as the file itself. Everything else is JSON.
  fastify.addContentTypeParser(
    [...LOGO_TYPES],
    { parseAs: 'buffer', bodyLimit: LOGO_MAX_BYTES },
    (_request, body, done) => done(null, body),
  );
  // Uploads can be large, so they pass through as a stream and never fill the memory.
  fastify.addContentTypeParser('application/octet-stream', (_request, payload, done) =>
    done(null, payload),
  );
  fastify.decorateRequest('auth', null);
  await fastify.register(cookie);
  registerSameOriginCheck(fastify);
  registerTenantHooks(fastify, app.get(TenantResolver), config.CELL_ID);
  fastify.addHook('onResponse', async (request, reply) => {
    if (requestPath(request).startsWith('/health/')) return;
    request.log.info(
      {
        method: request.method,
        path: request.url.split('?')[0],
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
        tenant: request.tenant?.slug,
        queries: request.queryStats?.queries,
      },
      'request',
    );
  });

  SwaggerModule.setup('api/docs', app, () => createOpenApiDocument(app), {
    jsonDocumentUrl: 'api/openapi.json',
  });

  if (config.WEB_ROOT) {
    const sites = app.get(SiteService);
    const platform = config.TENANCY_MODE === 'multi' ? app.get(SignupService) : null;
    await registerWeb(fastify, config.WEB_ROOT, {
      site: () => sites.getSite(),
      platform: () => platform!.site(),
    });
  }
  return app;
}

export function createOpenApiDocument(app: NestFastifyApplication) {
  return SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('CodeROG LMS API')
      .setDescription(
        "Every request acts on the organization that owns the request's web address. Other systems " +
          'use an API key. `x-permission` shows what a key needs, and operations without it are ' +
          'only for people.',
      )
      .setVersion('1')
      .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'apiKey')
      .setLicense('AGPL-3.0-or-later', 'https://www.gnu.org/licenses/agpl-3.0.html')
      .build(),
  );
}

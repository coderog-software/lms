import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { problemSchema, siteSchema, type BranchList } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeHost } from '../src/modules/tenancy/host.js';
import { startApp } from './support.js';

let app: NestFastifyApplication;
let single: NestFastifyApplication;

beforeAll(async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'coderog-web-'));
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, 'assets/app.js'), 'ok');
  await writeFile(
    path.join(root, 'index.html'),
    '<html lang="%lang%" dir="%dir%"><title>%title%</title><script type="application/json">%bootstrap%</script>',
  );
  app = await startApp({ WEB_ROOT: root });
  single = await startApp({
    TENANCY_MODE: 'single',
    BASE_DOMAIN: 'lms.test',
    SINGLE_TENANT_SLUG: 'nimali',
  });
});
afterAll(() => Promise.all([app.close(), single.close()]));

const get = (host: string, url: string, headers: Record<string, string> = {}) =>
  app.inject({ url, headers: { host, ...headers } });

describe('finding the tenant', () => {
  it.each([
    ['nimali.lms.test', 'Nimali Maths Classes'],
    ['NIMALI.lms.test:8080', 'Nimali Maths Classes'],
    ['brightpath.lms.test', 'BrightPath International'],
  ])('%s', async (host, name) => {
    const response = await get(host, '/api/v1/site');
    expect(siteSchema.parse(response.json()).name).toBe(name);
  });

  it.each([
    ['nobody.lms.test', 404, 'tenant_not_found'],
    ['lms.test', 404, 'not_found'],
    ['unverified.example.org', 404, 'tenant_not_found'],
    ["x' OR '1'='1", 404, 'tenant_not_found'],
    ['suspended.lms.test', 403, 'tenant_suspended'],
    ['elsewhere.lms.test', 421, 'wrong_cell'],
  ])('refuses %s', async (host, status, code) => {
    const response = await get(host, '/api/v1/site');
    expect(response.statusCode).toBe(status);
    expect(problemSchema.parse(response.json()).code).toBe(code);
    expect(response.headers['content-type']).toContain('application/problem+json');
  });

  it('treats an address with escaped letters like the plain one', async () => {
    const { headers } = await get('nimali.lms.test', '/%61pi/v1/site');
    expect(headers['cache-control']).toBe('no-store');
    for (const [host, path, status] of [
      ['suspended.lms.test', '/%61pi/v1/site', 403],
      ['nobody.lms.test', '/%61pi/v1/site', 404],
      ['lms.test', '/api/%761/site', 404],
      ['nimali.lms.test', '/api/v1/%70latform/overview', 404],
    ] as const) {
      expect((await get(host, path)).statusCode).toBe(status);
    }
  });

  it('ignores a forwarded host from the client', async () => {
    const response = await get('nimali.lms.test', '/api/v1/site', {
      'x-forwarded-host': 'brightpath.lms.test',
    });
    expect(response.json().name).toBe('Nimali Maths Classes');
  });

  it('serves the one organization on any address in single mode', async () => {
    for (const host of ['localhost:3000', '192.168.1.20', 'brightpath.lms.test']) {
      const response = await single.inject({ url: '/api/v1/site', headers: { host } });
      expect(response.json().name).toBe('Nimali Maths Classes');
    }
  });

  it.each([
    ['a.b:80', 'a.b'],
    ['A.B.', 'a.b'],
    ['a_b', null],
    ['', null],
    ['a..b', null],
  ])('normalizes host %j', (input, expected) => expect(normalizeHost(input)).toBe(expected));
});

describe('branches', () => {
  it('inherit country, currency and time zone', async () => {
    const { items } = (
      await get('brightpath.lms.test', '/api/v1/site/branches')
    ).json<BranchList>();
    expect(items).toMatchObject([
      { name: 'Colombo', countryCode: 'LK', currency: 'LKR', timeZone: 'Asia/Colombo' },
      { name: 'Kandy', countryCode: 'LK', currency: 'LKR', timeZone: 'Asia/Colombo' },
      { name: 'London', countryCode: 'GB', currency: 'GBP', timeZone: 'Europe/London' },
      { name: 'Melbourne', countryCode: 'AU', currency: 'AUD', timeZone: 'Australia/Melbourne' },
    ]);
  });

  it('rejects an id that is not a UUID', async () => {
    expect((await get('nimali.lms.test', '/api/v1/site/branches/1')).statusCode).toBe(400);
  });
});

describe('HTTPS certificate check', () => {
  it.each([
    ['learn.example.org', 204],
    ['nimali.lms.test', 204],
    ['suspended.lms.test', 404],
    ['unverified.example.org', 404],
    ['attacker.example', 404],
  ])('%s gives %i', async (domain, status) => {
    expect((await get('app', `/internal/tls-check?domain=${domain}`)).statusCode).toBe(status);
  });

  it('allows only the configured address in single mode', async () => {
    const check = (domain: string) =>
      single.inject({ url: `/internal/tls-check?domain=${domain}` });
    expect((await check('lms.test')).statusCode).toBe(204);
    expect((await check('attacker.example')).statusCode).toBe(404);
  });
});

describe('web page', () => {
  it.each([
    ['nimali.lms.test', 200, '"kind":"site"'],
    ['lms.test', 200, '"kind":"platform"'],
    ['nobody.lms.test', 404, '"reason":"tenant_not_found"'],
    ['suspended.lms.test', 403, '"reason":"tenant_suspended"'],
  ])('%s has a page for people', async (host, status, content) => {
    const response = await get(host, '/some/page');
    expect(response.statusCode).toBe(status);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain(content);
    expect((await get(host, '/assets/app.js')).statusCode).toBe(200);
  });

  it('uses the visitor language and direction', async () => {
    const arabic = await get('brightpath.lms.test', '/', { 'accept-language': 'ar-EG,en;q=0.5' });
    expect(arabic.body).toContain('<html lang="ar" dir="rtl">');
    const chosen = await get('brightpath.lms.test', '/any/page', {
      'accept-language': 'ar',
      cookie: 'x=1; lang=si',
    });
    expect(chosen.body).toContain('<html lang="si" dir="ltr">');
    const notEnabled = await get('nimali.lms.test', '/', { 'accept-language': 'ar' });
    expect(notEnabled.body).toContain('<html lang="en" dir="ltr">');
  });

  it('escapes the organization name', async () => {
    const { body } = await get('hostile.lms.test', '/');
    expect(body).not.toContain('<script>alert');
    expect(body).toContain('\\u003cscript>alert(1)');
  });

  it('keeps unknown API and asset paths as 404', async () => {
    for (const url of ['/api/v1/nope', '/assets/nope.js', '/api']) {
      expect((await get('nimali.lms.test', url)).statusCode, url).toBe(404);
    }
    const asset = await get('nimali.lms.test', '/assets/app.js');
    expect(asset.headers['cache-control']).toContain('immutable');
  });
});

describe('operations', () => {
  it('reports health without a tenant', async () => {
    expect((await get('10.0.0.1', '/health/live')).statusCode).toBe(200);
    expect((await get('10.0.0.1', '/health/ready')).statusCode).toBe(200);
  });

  it('publishes the API description', async () => {
    const document = (await get('nimali.lms.test', '/api/openapi.json')).json();
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/api/v1/site', '/api/v1/auth/login', '/api/v1/users/{id}']),
    );
  });

  it('sends security headers', async () => {
    const { headers } = await get('nimali.lms.test', '/');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['strict-transport-security']).toBe('max-age=31536000');
  });
});

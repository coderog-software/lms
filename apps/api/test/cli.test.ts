import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { User } from '@coderog/contracts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { inviteOwner } from '../src/cli/people.js';
import { addPerson, caller, freshTenant, OWNER_URL, startApp, withClient } from './support.js';

let app: NestFastifyApplication;
beforeAll(async () => {
  app = await startApp();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

it('invites the first owner, and again when they are locked out', async () => {
  const tenant = await freshTenant();
  vi.stubEnv('TENANCY_MODE', 'multi');
  vi.stubEnv('BASE_DOMAIN', 'lms.test');
  vi.stubEnv('PUBLIC_URL', 'https://lms.test');
  const invite = (username: string) =>
    withClient(OWNER_URL, (client) =>
      inviteOwner(client, { slug: tenant.slug, name: 'First Owner', username }),
    );
  for (const password of ['a much better one', 'an even better one']) {
    const { url } = await invite('first');
    const link = new URL(url);
    expect(link.origin).toBe(`https://${tenant.host}`);
    const call = caller(app, tenant.host);
    await call('POST', '/auth/password', { token: link.hash.slice(1), password });
    const login = await call('POST', '/auth/login', { identifier: 'first', password });
    expect(login.statusCode).toBe(200);
    const session = await caller(app, tenant.host, login.cookies[0]!.value)('GET', '/users');
    expect(session.json<{ items: User[] }>().items).toHaveLength(1);
  }
  const teacher = await addPerson(app, tenant, [{ preset: 'teacher' }]);
  await expect(invite(teacher.username)).rejects.toThrow(/not an owner/);
});

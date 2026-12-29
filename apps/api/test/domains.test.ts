import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Domain, DomainCheck, DomainList } from '@coderog/contracts';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Dns } from '../src/modules/domains/dns.js';
import { PublicAddress, runAsTenant, TenantResolver } from '../src/modules/tenancy/index.js';
import { addPerson, freshTenant, type Person, startApp, type TestTenant } from './support.js';

let app: NestFastifyApplication;
let texts: Record<string, string[]>;
let addresses: Record<string, string[]>;
let count = 0;

beforeAll(async () => {
  app = await startApp();
  const dns = app.get(Dns);
  vi.spyOn(dns, 'texts').mockImplementation((name) => Promise.resolve(texts[name] ?? []));
  vi.spyOn(dns, 'addresses').mockImplementation((name) => Promise.resolve(addresses[name] ?? []));
});
beforeEach(() => {
  texts = {};
  addresses = {};
});
afterAll(() => app.close());

async function organization(): Promise<{ tenant: TestTenant; owner: Person }> {
  const tenant = await freshTenant();
  return { tenant, owner: await addPerson(app, tenant, [{ preset: 'owner' }]) };
}
const newName = () => `learn-${Date.now()}-${(count += 1)}.example.net`;
async function add(owner: Person, hostname: string): Promise<Domain> {
  const reply = await owner.call('POST', '/domains', { hostname });
  expect(reply.statusCode, reply.body).toBe(201);
  return reply.json<Domain>();
}
const check = async (owner: Person, hostname: string) =>
  (await owner.call('POST', `/domains/${hostname}/check`)).json<DomainCheck>();
async function prove(owner: Person, hostname: string): Promise<DomainCheck> {
  const { proof } = await add(owner, hostname);
  texts[proof.name] = ['v=spf1 -all', proof.value];
  return check(owner, hostname);
}
const siteAt = async (host: string) => {
  const reply = await app.inject({ url: '/api/v1/site', headers: { host } });
  return reply.statusCode === 200 ? reply.json<{ name: string }>().name : reply.statusCode;
};
const code = async (reply: ReturnType<Person['call']>) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};

it('works after a proof in the DNS', async () => {
  const { tenant, owner } = await organization();
  const name = newName();
  const { proof, verified } = await add(owner, name.toUpperCase());
  expect([proof.name, verified]).toEqual([`_coderog.${name}`, false]);
  expect(await check(owner, name)).toMatchObject({ proofFound: false, pointsHere: false });
  expect(await siteAt(name)).toBe(404);
  const own = await app.inject({ url: '/api/v1/site', headers: { host: tenant.host } });
  expect(own.json()).toMatchObject({ ownDomains: true });

  texts[proof.name] = [proof.value];
  addresses[name] = addresses[tenant.host] = ['203.0.113.5'];
  expect(await check(owner, name)).toMatchObject({
    domain: { verified: true, primary: false },
    proofFound: true,
    pointsHere: true,
  });
  expect(await siteAt(name)).toBe(`Tenant ${tenant.slug}`);
  const certificate = (domain: string) =>
    app.inject({ url: `/internal/tls-check?domain=${domain}` });
  expect((await certificate(name)).statusCode).toBe(204);

  expect((await owner.call('DELETE', `/domains/${name}`)).statusCode).toBe(204);
  expect(await siteAt(name)).toBe(404);
  expect((await certificate(name)).statusCode).toBe(404);
});

it('belongs to whoever controls the DNS now', async () => {
  const [first, second] = [await organization(), await organization()];
  const name = newName();
  await prove(first.owner, name);
  expect(await siteAt(name)).toBe(`Tenant ${first.tenant.slug}`);

  // Asking for it changes nothing, and tells nothing.
  const { proof } = await add(second.owner, name);
  expect(await check(second.owner, name)).toMatchObject({ proofFound: false });
  // Nor does the proof of the other organization.
  expect(proof.value).not.toBe(texts[proof.name]![1]);
  expect(await siteAt(name)).toBe(`Tenant ${first.tenant.slug}`);

  texts[proof.name] = [proof.value];
  expect(await check(second.owner, name)).toMatchObject({ domain: { verified: true } });
  expect(await siteAt(name)).toBe(`Tenant ${second.tenant.slug}`);
  const { items } = (await first.owner.call('GET', '/domains')).json<DomainList>();
  expect(items).toMatchObject([{ hostname: name, verified: false }]);

  // The first one removes it from its list. That must not hurt the new one.
  await first.owner.call('DELETE', `/domains/${name}`);
  expect(await siteAt(name)).toBe(`Tenant ${second.tenant.slug}`);
});

it('is used in messages when it is preferred', async () => {
  const { tenant, owner } = await organization();
  const name = newName();
  await add(owner, name);
  expect(await code(owner.call('PUT', '/domains/preferred', { hostname: name }))).toEqual([
    404,
    'domain_not_found',
  ]);
  const { proof } = (await owner.call('GET', '/domains')).json<DomainList>().items[0]!;
  texts[proof.name] = [proof.value];
  await check(owner, name);
  await owner.call('PUT', '/domains/preferred', { hostname: name });
  const link = async () => {
    const found = (await app.get(TenantResolver).resolve(tenant.host))!;
    return runAsTenant(found, () => Promise.resolve(app.get(PublicAddress).url('/x', null)));
  };
  expect(new URL(await link()).hostname).toBe(name);
  await owner.call('PUT', '/domains/preferred', { hostname: null });
  expect(new URL(await link()).hostname).toBe(tenant.host);
});

it('cannot be a name of the platform, or no name', async () => {
  const { owner } = await organization();
  for (const hostname of ['lms.test', 'nimali.lms.test', 'x.y.lms.test']) {
    expect(await code(owner.call('POST', '/domains', { hostname }))).toEqual([
      422,
      'domain_of_platform',
    ]);
  }
  for (const hostname of [
    'localhost',
    '10.0.0.1',
    'a b.com',
    'https://a.com',
    'a.com/x',
    '*.a.com',
  ]) {
    expect(await code(owner.call('POST', '/domains', { hostname })), hostname).toEqual([
      400,
      'invalid_input',
    ]);
  }
});

it('is limited to five', async () => {
  const { owner } = await organization();
  for (let i = 0; i < 5; i += 1) await add(owner, newName());
  expect(await code(owner.call('POST', '/domains', { hostname: newName() }))).toEqual([
    409,
    'too_many_domains',
  ]);
});

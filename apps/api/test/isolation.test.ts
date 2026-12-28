import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BranchList, Site } from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { orgUnits } from '../src/database/schema.js';
import {
  runAsTenant,
  type Tenant,
  TenantDb,
  TenantResolver,
} from '../src/modules/tenancy/index.js';
import { APP_URL, startApp, tenantId, withClient } from './support.js';

let servers: [NestFastifyApplication, NestFastifyApplication];
let tutor: Tenant;
let network: Tenant;

beforeAll(async () => {
  servers = [await startApp(), await startApp()];
  const resolver = servers[0].get(TenantResolver);
  tutor = (await resolver.resolve('nimali.lms.test'))!;
  network = (await resolver.resolve('brightpath.lms.test'))!;
});
afterAll(() => Promise.all(servers.map((server) => server.close())));

const get = (host: string, url: string, server = 0) =>
  servers[server]!.inject({ url, headers: { host } });

describe('through the API', () => {
  it('returns each tenant only its own branches', async () => {
    const own = (await get('nimali.lms.test', '/api/v1/site/branches')).json<BranchList>();
    const other = (await get('brightpath.lms.test', '/api/v1/site/branches')).json<BranchList>();
    expect(own.items.map((b) => b.name)).toEqual(['Nimali Maths Classes']);
    expect(other.items.map((b) => b.name)).toEqual(['Colombo', 'Kandy', 'London', 'Melbourne']);
  });

  it("answers 404 for another tenant's record, exactly as for one that does not exist", async () => {
    const { items } = (
      await get('brightpath.lms.test', '/api/v1/site/branches')
    ).json<BranchList>();
    const path = `/api/v1/site/branches/${items[0]!.id}`;
    expect((await get('brightpath.lms.test', path)).statusCode).toBe(200);

    const stolen = await get('nimali.lms.test', path);
    const missing = await get(
      'nimali.lms.test',
      '/api/v1/site/branches/00000000-0000-7000-8000-000000000000',
    );
    expect(stolen.statusCode).toBe(404);
    expect({ ...stolen.json(), requestId: '' }).toEqual({ ...missing.json(), requestId: '' });
  });

  it('never mixes tenants when two servers share a few pooled connections', async () => {
    const sites = [
      { host: 'nimali.lms.test', name: 'Nimali Maths Classes', branches: 1 },
      { host: 'brightpath.lms.test', name: 'BrightPath International', branches: 4 },
      { host: 'learn.example.org', name: '</script><script>alert(1)</script>', branches: 1 },
    ];
    let checked = 0;
    const worker = async (seed: number) => {
      for (let i = 0; i < 40; i += 1) {
        const site = sites[(seed + i) % sites.length]!;
        const server = (seed + i) % 2;
        const [details, branches] = await Promise.all([
          get(site.host, '/api/v1/site', server),
          get(site.host, '/api/v1/site/branches', server),
        ]);
        expect(details.json<Site>().name).toBe(site.name);
        expect(branches.json<BranchList>().items).toHaveLength(site.branches);
        checked += 2;
      }
    };
    await Promise.all(Array.from({ length: 30 }, (_, seed) => worker(seed)));
    expect(checked).toBe(2400);
  });
});

describe('inside the application', () => {
  const names = (db: TenantDb) => db.run((tx) => tx.select({ name: orgUnits.name }).from(orgUnits));

  it('fails when no tenant is set', async () => {
    await expect(names(servers[0].get(TenantDb))).rejects.toThrow(/No tenant is set/);
  });

  it('keeps nested work in one transaction and refuses to switch tenant inside it', async () => {
    const db = servers[0].get(TenantDb);
    await runAsTenant(tutor, () =>
      db.run(async (outer) => {
        await db.run((inner) => Promise.resolve(expect(inner).toBe(outer)));
        await expect(runAsTenant(network, () => names(db))).rejects.toThrow(/another/);
      }),
    );
  });

  it('forgets the tenant after a transaction fails', async () => {
    const db = servers[0].get(TenantDb);
    await expect(
      runAsTenant(tutor, () => db.run((tx) => tx.execute(sql`SELECT 1/0`))),
    ).rejects.toThrow();
    const rows = await runAsTenant(network, () => names(db));
    expect(rows.map((row) => row.name)).not.toContain('Nimali Maths Classes');
  });
});

describe('directly in the database, as if the application forgot every check', () => {
  it('shows no rows when no tenant is set', async () => {
    await withClient(APP_URL, async (client) => {
      expect((await client.query('SELECT * FROM org_units')).rowCount).toBe(0);
      expect((await client.query('SELECT * FROM tenant_settings')).rowCount).toBe(0);
    });
  });

  it('blocks reading, changing, deleting and inserting for another tenant', async () => {
    const [mine, theirs] = [await tenantId('nimali'), await tenantId('brightpath')];
    await withClient(APP_URL, async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [mine]);
      const all = await client.query('SELECT DISTINCT tenant_id FROM org_units');
      expect(all.rows).toEqual([{ tenant_id: mine }]);
      const update = await client.query(`UPDATE org_units SET name = 'x' WHERE tenant_id = $1`, [
        theirs,
      ]);
      expect(update.rowCount).toBe(0);
      const remove = await client.query('DELETE FROM org_units WHERE tenant_id = $1', [theirs]);
      expect(remove.rowCount).toBe(0);
      await expect(
        client.query(`INSERT INTO org_units (tenant_id, kind, name) VALUES ($1, 'branch', 'x')`, [
          theirs,
        ]),
      ).rejects.toThrow(/row-level security/);
      await expect(client.query('UPDATE org_units SET tenant_id = $1', [theirs])).rejects.toThrow(
        /row-level security/,
      );
    });
  });

  it("cannot attach a row to another tenant's parent", async () => {
    const [mine, theirs] = [await tenantId('nimali'), await tenantId('brightpath')];
    await withClient(APP_URL, async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [theirs]);
      const parent = (await client.query<{ id: string }>('SELECT id FROM org_units LIMIT 1'))
        .rows[0]!.id;
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [mine]);
      await expect(
        client.query(
          `INSERT INTO org_units (tenant_id, parent_id, kind, name) VALUES ($1, $2, 'branch', 'x')`,
          [mine, parent],
        ),
      ).rejects.toThrow(/foreign key/);
    });
  });
});

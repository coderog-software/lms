import { createTenant, seedDemo } from '../src/cli/tenants.js';
import { migrate } from '../src/database/migrate.js';
import { OWNER_URL, withClient } from './support.js';

export default async function setup(): Promise<void> {
  await withClient(OWNER_URL, async (client) => {
    await migrate(client);
    await seedDemo(client);
    const base = {
      type: 'tuition_center' as const,
      defaultLocale: 'en' as const,
      enabledLocales: ['en' as const],
      timeZone: 'UTC',
      currency: 'USD',
      primaryColor: '#1d4ed8',
    };
    await createTenant(client, { ...base, slug: 'suspended', name: 'Suspended Ltd' }, true);
    await client.query(`UPDATE tenants SET status = 'suspended' WHERE slug = 'suspended'`);
    await createTenant(
      client,
      {
        ...base,
        slug: 'hostile',
        name: '</script><script>alert(1)</script>',
        domain: 'learn.example.org',
      },
      true,
    );
    await client.query(
      `INSERT INTO cells (id, region) VALUES ('other', 'eu') ON CONFLICT DO NOTHING`,
    );
    await createTenant(client, { ...base, slug: 'elsewhere', name: 'Elsewhere' }, true);
    await client.query(`UPDATE tenants SET cell_id = 'other' WHERE slug = 'elsewhere'`);
    await client.query(
      `INSERT INTO tenant_domains (hostname, tenant_id) SELECT 'unverified.example.org', id
       FROM tenants WHERE slug = 'hostile' ON CONFLICT DO NOTHING`,
    );
  });
}

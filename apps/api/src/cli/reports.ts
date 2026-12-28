import { DEFAULT_GRADES } from '@coderog/contracts';
import type pg from 'pg';
import { asTenant } from './people.js';

const SIGNERS: Record<string, [name: string, role: string]> = {
  nimali: ['Nimali Perera', 'Teacher'],
  brightpath: ['Amara Jayasinghe', 'Director'],
};

/** An open term for the first report cards, and who signs the certificates. */
export async function seedDemoReports(client: pg.Client): Promise<void> {
  for (const [slug, signer] of Object.entries(SIGNERS)) {
    await asTenant(client, slug, async (tenantId) => {
      if ((await client.query('SELECT 1 FROM terms LIMIT 1')).rows.length > 0) return;
      await client.query(
        `INSERT INTO terms (tenant_id, title, starts_on, ends_on)
         VALUES ($1, 'First term', date_trunc('month', now())::date,
           (date_trunc('month', now()) + interval '4 months - 1 day')::date)`,
        [tenantId],
      );
      await client.query(
        `INSERT INTO report_settings (tenant_id, grades, signer_name, signer_role)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [tenantId, JSON.stringify(DEFAULT_GRADES), ...signer],
      );
    });
  }
}

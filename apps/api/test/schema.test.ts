import { describe, expect, it } from 'vitest';
import { APP_URL, OWNER_URL, withClient } from './support.js';

/** Tables that belong to the platform. Adding one here is a security decision. */
const PLATFORM_TABLES = ['cells', 'jobs', 'schema_migrations', 'tenant_domains', 'tenants'];

interface TableRow {
  name: string;
  has_tenant_id: boolean;
  rls: boolean;
  forced: boolean;
  policies: { using: string | null; check: string | null; permissive: boolean }[];
}

const tables = await withClient(OWNER_URL, async (client) => {
  const { rows } = await client.query<TableRow>(`
    SELECT c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id'
              AND a.attnotnull) AS has_tenant_id,
      COALESCE((SELECT json_agg(json_build_object(
          'using', pg_get_expr(p.polqual, p.polrelid),
          'check', pg_get_expr(p.polwithcheck, p.polrelid),
          'permissive', p.polpermissive))
        FROM pg_policy p WHERE p.polrelid = c.oid), '[]') AS policies
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
    ORDER BY 1`);
  return rows;
});
const tenantTables = tables.filter((table) => !PLATFORM_TABLES.includes(table.name));

describe('database rules', () => {
  it('finds tenant tables to check', () => {
    expect(tenantTables.map((table) => table.name)).toContain('org_units');
  });

  it.each(tenantTables)('$name is tenant-owned and isolated', (table) => {
    const tenantOnly = '(tenant_id = current_tenant_id())';
    expect(table).toMatchObject({ has_tenant_id: true, rls: true, forced: true });
    expect(table.policies).toEqual([{ using: tenantOnly, check: tenantOnly, permissive: true }]);
  });

  it('foreign keys between tenant tables include tenant_id', async () => {
    const { rows } = await withClient(OWNER_URL, (client) =>
      client.query<{ name: string; source: string; target: string; columns: string[] }>(`
        SELECT conname AS name, conrelid::regclass::text AS source, confrelid::regclass::text AS target,
          ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid = conrelid AND attnum = ANY (conkey)) AS columns
        FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`),
    );
    const names = tenantTables.map((table) => table.name);
    const unsafe = rows.filter(
      (key) => names.includes(key.target) && !key.columns.includes('tenant_id'),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(unsafe).toEqual([]);
  });

  it.each(PLATFORM_TABLES)('the application cannot touch %s', async (table) => {
    await withClient(APP_URL, async (client) => {
      await expect(client.query(`SELECT * FROM ${table}`)).rejects.toThrow(/permission denied/);
      await expect(client.query(`DELETE FROM ${table}`)).rejects.toThrow(/permission denied/);
    });
  });

  it('the application role cannot get around row-level security', async () => {
    const { rows } = await withClient(OWNER_URL, (client) =>
      client.query(`
        SELECT rolsuper, rolbypassrls, rolcreaterole,
          (SELECT count(*)::int FROM pg_class WHERE relowner = r.oid) AS owned,
          (SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS memberships
        FROM pg_roles r WHERE rolname = 'coderog_app'`),
    );
    expect(rows).toEqual([
      { rolsuper: false, rolbypassrls: false, rolcreaterole: false, owned: 0, memberships: 0 },
    ]);
  });
});

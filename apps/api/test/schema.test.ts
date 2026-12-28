import { describe, expect, it } from 'vitest';
import { APP_URL, OWNER_URL, PLATFORM_URL, tenantId, withClient } from './support.js';

/** Tables that belong to the platform. Adding one here is a security decision. */
const PLATFORM_TABLES = [
  'cells',
  'jobs',
  'plan_payments',
  'plans',
  'platform_admins',
  'platform_audit_logs',
  'platform_rate_limits',
  'platform_recovery_codes',
  'platform_sessions',
  'platform_settings',
  'platform_signups',
  'platform_tokens',
  'schema_migrations',
  'tenant_domains',
  'tenants',
];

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

  it('the platform role can count people but not read them', async () => {
    const id = await tenantId('brightpath');
    await withClient(PLATFORM_URL, async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [id]);
      for (const query of [
        'SELECT display_name FROM users',
        'SELECT password_hash FROM users',
        'SELECT * FROM sessions',
        'SELECT * FROM user_tokens',
        'SELECT * FROM audit_logs',
        'SELECT * FROM jobs',
        `UPDATE users SET status = 'disabled'`,
        'DELETE FROM users',
        'DELETE FROM tenants',
        'DELETE FROM platform_audit_logs',
      ]) {
        await expect(client.query(query), query).rejects.toThrow(/permission denied/);
      }
      const { rows } = await client.query('SELECT * FROM tenant_usage($1)', [id]);
      expect(Object.keys(rows[0] as object)).toEqual([
        'active_people',
        'invited_people',
        'branches',
        'last_login_at',
        'storage_bytes',
      ]);
      // The count puts the previous tenant back.
      const other = await tenantId('nimali');
      await client.query('BEGIN');
      await client.query('SELECT * FROM tenant_usage($1)', [other]);
      const after = await client.query('SELECT current_tenant_id() AS id');
      expect(after.rows).toEqual([{ id }]);
      await client.query('ROLLBACK');
    });
  });

  it('only the platform role may count people or queue platform work', async () => {
    await withClient(APP_URL, async (client) => {
      const id = await tenantId('nimali');
      await expect(client.query('SELECT * FROM tenant_usage($1)', [id])).rejects.toThrow(/denied/);
      await expect(client.query(`SELECT enqueue_platform_job('x', '{}')`)).rejects.toThrow(
        /denied/,
      );
    });
  });

  it.each(['coderog_app', 'coderog_platform'])(
    '%s cannot get around row-level security',
    async (role) => {
      const { rows } = await withClient(OWNER_URL, (client) =>
        client.query(
          `
        SELECT rolsuper, rolbypassrls, rolcreaterole,
          (SELECT count(*)::int FROM pg_class WHERE relowner = r.oid) AS owned,
          (SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS memberships
        FROM pg_roles r WHERE rolname = $1`,
          [role],
        ),
      );
      expect(rows).toEqual([
        { rolsuper: false, rolbypassrls: false, rolcreaterole: false, owned: 0, memberships: 0 },
      ]);
    },
  );
});

import { randomInt } from 'node:crypto';
import {
  newPlatformAdminSchema,
  newUserSchema,
  type AccessLink,
  type PresetRoleKey,
} from '@coderog/contracts';
import type pg from 'pg';
import { loadAddress } from '../config/config.js';
import { hashPassword, hashToken, newToken } from '../modules/identity/index.js';
import { siteUrl } from '../modules/tenancy/index.js';

const LINK_HOURS = 72;

/** Runs work for one tenant. Row-level security applies to the owner's connection too. */
export async function asTenant<T>(
  client: pg.Client,
  slug: string,
  work: (tenantId: string) => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  try {
    const { rows } = await client.query<{ id: string }>('SELECT id FROM tenants WHERE slug = $1', [
      slug,
    ]);
    const id = rows[0]?.id;
    if (!id) throw new Error(`There is no organization called ${slug}`);
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [id]);
    const result = await work(id);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

interface OwnerFlags {
  slug?: string | undefined;
  name?: string | undefined;
  email?: string | undefined;
  username?: string | undefined;
}

/** The first way into a new organization, and the way back in when every owner is locked out. */
export async function inviteOwner(client: pg.Client, flags: OwnerFlags): Promise<AccessLink> {
  const slug = flags.slug ?? 'main';
  const person = newUserSchema.parse({
    displayName: flags.name,
    email: flags.email,
    username: flags.username,
    assignments: [{ role: { preset: 'owner' }, orgUnitId: null }],
  });
  return asTenant(client, slug, async (tenantId) => {
    const found = await client.query<{ id: string; owner: boolean }>(
      `SELECT u.id, EXISTS (SELECT 1 FROM role_assignments a
                            WHERE a.user_id = u.id AND a.preset = 'owner') AS owner
       FROM users u WHERE u.email = $1 OR u.username = $2`,
      [person.email, person.username],
    );
    if (found.rows.some((row) => !row.owner)) {
      throw new Error('This account exists and is not an owner. An owner can change its roles.');
    }
    let userId = found.rows[0]?.id;
    if (!userId) {
      const created = await client.query<{ id: string }>(
        `INSERT INTO users (tenant_id, display_name, email, username) VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [tenantId, person.displayName, person.email, person.username],
      );
      userId = created.rows[0]!.id;
      await client.query(
        `INSERT INTO role_assignments (tenant_id, user_id, preset) VALUES ($1, $2, 'owner')`,
        [tenantId, userId],
      );
    }
    const token = newToken();
    const expiresAt = new Date(Date.now() + LINK_HOURS * 3_600_000);
    await client.query(
      `INSERT INTO user_tokens (tenant_id, user_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, 'set_password', $3, $4)`,
      [tenantId, userId, hashToken(token), expiresAt],
    );
    return {
      url: siteUrl(loadAddress(), slug, null, `/set-password#${token}`),
      expiresAt: expiresAt.toISOString(),
    };
  });
}

/** The first way into platform administration, and the way back in when every super admin is locked out. */
export async function invitePlatformAdmin(
  client: pg.Client,
  flags: Pick<OwnerFlags, 'name' | 'email'>,
): Promise<AccessLink> {
  const person = newPlatformAdminSchema.parse({
    displayName: flags.name,
    email: flags.email,
    role: 'super_admin',
  });
  const address = loadAddress();
  if (address.TENANCY_MODE !== 'multi') {
    throw new Error('Platform administration needs TENANCY_MODE=multi.');
  }
  await client.query('BEGIN');
  try {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO platform_admins AS a (display_name, email, role) VALUES ($1, $2, 'super_admin')
       ON CONFLICT (email) DO UPDATE SET updated_at = now()
         WHERE a.role = 'super_admin' AND a.status <> 'disabled'
       RETURNING id`,
      [person.displayName, person.email],
    );
    if (!rows[0]) throw new Error('This account exists and is not an active super admin.');
    const token = newToken();
    const expiresAt = new Date(Date.now() + 24 * 3_600_000);
    await client.query(
      `INSERT INTO platform_tokens (admin_id, purpose, token_hash, expires_at)
       VALUES ($1, 'set_password', $2, $3)`,
      [rows[0].id, hashToken(token), expiresAt],
    );
    await client.query('COMMIT');
    return {
      url: new URL(`/set-password#${token}`, address.PUBLIC_URL).href,
      expiresAt: expiresAt.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export function newPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 16 }, () => letters[randomInt(letters.length)]).join('');
}

/** One person for each role. `place` limits the role to a branch. */
const DEMO_PEOPLE: Record<string, [preset: PresetRoleKey, name: string, place?: string][]> = {
  nimali: [
    ['owner', 'Nimali Perera'],
    ['assistant_teacher', 'Kasun Silva'],
    ['student', 'Tharushi Fernando'],
    ['parent', 'Ruwan Fernando'],
  ],
  brightpath: [
    ['owner', 'Amara Jayasinghe'],
    ['admin', 'Dinesh Kumar'],
    ['branch_manager', 'Sajith Bandara', 'Colombo'],
    ['academic_coordinator', 'Priya Raman', 'Sri Lanka'],
    ['teacher', 'Fathima Nazeer', 'Colombo'],
    ['assistant_teacher', 'Ishara Gunawardena', 'Kandy'],
    ['accountant', 'Mei Tan'],
    ['support_staff', 'Lakmal Dias', 'Kandy'],
    ['student', 'Oliver Brown', 'London'],
    ['parent', 'Grace Brown', 'London'],
  ],
};

export async function seedDemoPeople(client: pg.Client, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  for (const [slug, people] of Object.entries(DEMO_PEOPLE)) {
    await asTenant(client, slug, async (tenantId) => {
      for (const [preset, name, place] of people) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO users (tenant_id, display_name, username, status, password_hash)
           VALUES ($1, $2, $3, 'active', $4)
           ON CONFLICT (tenant_id, username) DO UPDATE SET password_hash = excluded.password_hash
           RETURNING id`,
          [tenantId, name, preset, passwordHash],
        );
        await client.query(
          `INSERT INTO role_assignments (tenant_id, user_id, preset, org_unit_id)
           VALUES ($1, $2, $3, (SELECT id FROM org_units WHERE name = $4)) ON CONFLICT DO NOTHING`,
          [tenantId, rows[0]!.id, preset, place ?? null],
        );
      }
    });
  }
}

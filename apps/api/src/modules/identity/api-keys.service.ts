import { Inject, Injectable } from '@nestjs/common';
import {
  type ApiKey,
  type ApiKeyList,
  type CreatedApiKey,
  MAX_API_KEYS,
  type NewApiKey,
} from '@coderog/contracts';
import { and, count, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { apiKeys, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { OrganizationReader } from '../organization/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';
import { forbidden } from './delegation.js';
import { People } from './people.js';
import { toAuth } from './sessions.service.js';
import { hashToken, newToken } from './tokens.js';

const PREFIX = 'crog_';
const DAY_MS = 86_400_000;
const TOUCH_INTERVAL_MS = 5 * 60_000;
/** For one key on one server. Enough for large imports, and one key cannot slow everyone down. */
export const REQUESTS_PER_MINUTE = 600;

type KeyRow = typeof apiKeys.$inferSelect;

/**
 * Keys for other systems. A key acts for the person who made it. What it may do is worked out for
 * each request: what that person may do at this moment, and of that only what the key was given.
 */
@Injectable()
export class ApiKeysService {
  private readonly used = new LRUCache<string, { count: number }>({ max: 20_000, ttl: 60_000 });

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(People) private readonly people: People,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async authenticate(token: string): Promise<{ auth: Auth; readOnly: boolean } | null> {
    if (!token.startsWith(PREFIX)) return null;
    return this.db.run(async (tx) => {
      const [row] = await tx
        .select({
          key: apiKeys,
          user: users,
          staffTwoFactorRequired: this.organization.staffTwoFactorRequired,
        })
        .from(apiKeys)
        .innerJoin(users, eq(users.id, apiKeys.userId))
        .where(
          and(
            eq(apiKeys.tokenHash, hashToken(token)),
            or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
            eq(users.status, 'active'),
          ),
        );
      if (!row) return null;
      const { key, user, staffTwoFactorRequired } = row;
      this.countRequest(key.id);
      if (Date.now() - (key.lastUsedAt?.getTime() ?? 0) > TOUCH_INTERVAL_MS) {
        await tx.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id));
      }
      const { access, assignments } = await this.people.access(tx, user.id);
      return {
        auth: toAuth(
          user,
          access.limitedTo(key.permissions),
          assignments,
          staffTwoFactorRequired,
          '',
          { id: key.id, name: key.name },
        ),
        readOnly: key.readOnly,
      };
    });
  }

  private countRequest(id: string): void {
    const entry = this.used.get(id);
    if (!entry) {
      this.used.set(id, { count: 1 });
      return;
    }
    entry.count += 1;
    if (entry.count > REQUESTS_PER_MINUTE) {
      throw new ProblemException(429, 'too_many_requests', 'This API key asks too often', {
        retryAfterSeconds: Math.max(1, Math.ceil(this.used.getRemainingTTL(id) / 1000)),
      });
    }
  }

  async list(): Promise<ApiKeyList> {
    const rows = await this.db.run((tx) =>
      tx
        .select({ key: apiKeys, personName: users.displayName })
        .from(apiKeys)
        .innerJoin(users, eq(users.id, apiKeys.userId))
        .orderBy(desc(apiKeys.id)),
    );
    return { items: rows.map(({ key, personName }) => toKey(key, personName)) };
  }

  async create(auth: Auth, input: NewApiKey, client: ClientInfo): Promise<CreatedApiKey> {
    const { name, readOnly, expiresInDays } = input;
    const permissions = [...new Set(input.permissions)];
    if (permissions.some((permission) => !auth.access.hasAnywhere(permission))) throw forbidden();
    const token = PREFIX + newToken();
    return this.db.run(async (tx) => {
      await this.plans.requireFeature(tx, 'integrations');
      const [total] = await tx.select({ keys: count() }).from(apiKeys);
      if (total!.keys >= MAX_API_KEYS) {
        throw new ProblemException(409, 'too_many_keys', 'Delete an old key first');
      }
      const [row] = await tx
        .insert(apiKeys)
        .values({
          tenantId: currentTenant().id,
          userId: auth.userId,
          name,
          permissions,
          readOnly,
          tokenHash: hashToken(token),
          prefix: token.slice(0, PREFIX.length + 4),
          expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * DAY_MS) : null,
        })
        .returning();
      await this.audit.record(tx, client, {
        action: 'api_key.created',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id: row!.id, name },
        details: { permissions, readOnly, expiresInDays },
      });
      return { key: toKey(row!, auth.displayName), token };
    });
  }

  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const [row] = await tx.delete(apiKeys).where(eq(apiKeys.id, id)).returning();
      if (!row) throw new ProblemException(404, 'api_key_not_found', 'This key does not exist');
      await this.audit.record(tx, client, {
        action: 'api_key.deleted',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id, name: row.name },
      });
    });
  }
}

const toKey = (row: KeyRow, personName: string): ApiKey => ({
  id: row.id,
  name: row.name,
  prefix: row.prefix,
  permissions: row.permissions,
  readOnly: row.readOnly,
  personName,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

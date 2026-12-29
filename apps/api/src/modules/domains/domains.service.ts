import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Domain, type DomainCheck, type DomainList, MAX_DOMAINS } from '@coderog/contracts';
import { asc, eq, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { domainClaims } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { type AuditEvent, AuditService } from '../audit/index.js';
import { PlanReader } from '../plans/index.js';
import {
  currentTenant,
  TenantDb,
  TenantResolver,
  type TenantTransaction,
} from '../tenancy/index.js';
import { Dns } from './dns.js';

const PROOF_NAME = '_coderog';
const PROOF_VALUE = 'coderog-verify=';

/**
 * An organization's own web addresses. A name counts only after a proof in its DNS, so nobody can
 * take a name that belongs to someone else, or receive its visitors.
 */
@Injectable()
export class DomainsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(TenantResolver) private readonly resolver: TenantResolver,
    @Inject(Dns) private readonly dns: Dns,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  list(): Promise<DomainList> {
    return this.db.run(async (tx) => ({
      ownAddress: this.ownAddress(),
      items: await this.read(tx),
    }));
  }

  async add(auth: Auth, hostname: string, client: ClientInfo): Promise<Domain> {
    const { BASE_DOMAIN } = this.config;
    if (hostname === BASE_DOMAIN || hostname.endsWith(`.${BASE_DOMAIN}`)) {
      throw new ProblemException(422, 'domain_of_platform', 'This name belongs to the platform');
    }
    return this.db.run(async (tx) => {
      await this.plans.requireFeature(tx, 'custom_domain');
      const items = await this.read(tx);
      const known = items.find((item) => item.hostname === hostname);
      if (known) return known;
      if (items.length >= MAX_DOMAINS) {
        throw new ProblemException(409, 'too_many_domains', 'Remove another domain first');
      }
      await tx.insert(domainClaims).values({
        tenantId: currentTenant().id,
        hostname,
        token: randomBytes(20).toString('hex'),
      });
      await this.record(tx, auth, client, 'domain.added', hostname);
      return this.one(tx, hostname);
    });
  }

  /** Looks for the proof. Whoever controls the name now gets it. */
  async check(auth: Auth, hostname: string, client: ClientInfo): Promise<DomainCheck> {
    const domain = await this.db.run((tx) => this.one(tx, hostname));
    const [texts, theirs, ours] = await Promise.all([
      this.dns.texts(domain.proof.name),
      this.dns.addresses(hostname),
      this.dns.addresses(this.ownAddress()),
    ]);
    const proofFound = texts.some((text) => text.trim() === domain.proof.value);
    const pointsHere = theirs.some((address) => ours.includes(address));
    if (!proofFound || domain.verified) return { domain, proofFound, pointsHere };

    const { now, before } = await this.db.run(async (tx) => {
      await this.plans.requireFeature(tx, 'custom_domain');
      const { rows } = await tx.execute<{ before: string | null }>(
        sql`SELECT take_domain(${hostname}) AS before`,
      );
      await this.record(tx, auth, client, 'domain.verified', hostname);
      return { now: await this.one(tx, hostname), before: rows[0]?.before };
    });
    if (before) this.resolver.forget(before);
    this.resolver.forgetHost(hostname);
    return { domain: now, proofFound, pointsHere };
  }

  async remove(auth: Auth, hostname: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await this.one(tx, hostname);
      await tx.execute(sql`SELECT release_domain(${hostname})`);
      await tx.delete(domainClaims).where(eq(domainClaims.hostname, hostname));
      await this.record(tx, auth, client, 'domain.removed', hostname);
    });
    this.resolver.forget(currentTenant().id);
  }

  /** The address in emails and messages from now on. */
  async prefer(auth: Auth, hostname: string | null, client: ClientInfo): Promise<DomainList> {
    await this.db.run(async (tx) => {
      const { rows } = await tx.execute<{ done: boolean }>(
        sql`SELECT prefer_domain(${hostname}) AS done`,
      );
      if (!rows[0]?.done) throw notFound();
      await this.record(tx, auth, client, 'domain.preferred', hostname ?? this.ownAddress());
    });
    this.resolver.forget(currentTenant().id);
    return this.list();
  }

  private ownAddress(): string {
    return `${currentTenant().slug}.${this.config.BASE_DOMAIN}`;
  }

  private async one(tx: TenantTransaction, hostname: string): Promise<Domain> {
    const found = (await this.read(tx)).find((item) => item.hostname === hostname);
    if (!found) throw notFound();
    return found;
  }

  private async read(tx: TenantTransaction): Promise<Domain[]> {
    const claims = await tx.select().from(domainClaims).orderBy(asc(domainClaims.hostname));
    const { rows: active } = await tx.execute<{ hostname: string; is_primary: boolean }>(
      sql`SELECT hostname, is_primary FROM current_tenant_domains()`,
    );
    // The operator can add a domain too. Then there is no claim.
    const names = [...new Set([...claims, ...active].map(({ hostname }) => hostname))].sort();
    return names.map((hostname) => {
      const token = claims.find((claim) => claim.hostname === hostname)?.token;
      const used = active.find((domain) => domain.hostname === hostname);
      return {
        hostname,
        verified: used !== undefined,
        primary: used?.is_primary ?? false,
        proof: {
          name: `${PROOF_NAME}.${hostname}`,
          value: token ? PROOF_VALUE + token : '',
        },
      };
    });
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: Extract<AuditEvent['action'], `domain.${string}`>,
    hostname: string,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: currentTenant().id, name: hostname },
    });
  }
}

const notFound = () =>
  new ProblemException(404, 'domain_not_found', 'This domain is not on your list');

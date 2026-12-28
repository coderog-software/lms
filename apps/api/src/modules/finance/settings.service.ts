import { Inject, Injectable } from '@nestjs/common';
import type { FinanceSettings, PayhereInput, PayhereSettings } from '@coderog/contracts';
import { eq } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { financeSettings, gatewayAccounts } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { open, seal } from '../identity/index.js';
import { PlanReader } from '../plans/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { actor } from './finance-access.js';
import { type GatewayAccount, payhere, type PayhereAccountSettings } from './gateways/index.js';

/** What an invoice shows, where money goes, and the account at the payment service. */
@Injectable()
export class FinanceSettingsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  get(): Promise<FinanceSettings> {
    return this.db.run((tx) => this.read(tx));
  }

  async read(tx: TenantTransaction): Promise<FinanceSettings> {
    const [row] = await tx.select().from(financeSettings);
    return {
      invoicePrefix: row?.invoicePrefix ?? 'INV-',
      invoiceDetails: row?.invoiceDetails ?? '',
      bankDetails: row?.bankDetails ?? '',
      taxName: row?.taxName ?? '',
      taxRate: row?.taxRate ?? 0,
    };
  }

  async update(auth: Auth, input: FinanceSettings, client: ClientInfo): Promise<FinanceSettings> {
    return this.db.run(async (tx) => {
      const before = await this.read(tx);
      await tx
        .insert(financeSettings)
        .values({ tenantId: currentTenant().id, ...input })
        .onConflictDoUpdate({ target: financeSettings.tenantId, set: input });
      const fields = (Object.keys(input) as (keyof FinanceSettings)[]).filter(
        (key) => input[key] !== before[key],
      );
      if (fields.length > 0) {
        await this.audit.record(tx, client, {
          action: 'finance.settings_updated',
          actor: actor(auth),
          details: { fields },
        });
      }
      return this.read(tx);
    });
  }

  async payhere(client: ClientInfo): Promise<PayhereSettings> {
    const row = await this.db.run((tx) => this.row(tx, payhere.key));
    const settings = row?.settings as unknown as PayhereAccountSettings | undefined;
    return {
      enabled: row?.enabled ?? false,
      sandbox: settings?.sandbox ?? true,
      merchantId: settings?.merchantId ?? '',
      hasSecret: Boolean(row?.secret),
      domain: new URL(this.address.url('/', this.address.trustedHost(client.host))).hostname,
    };
  }

  async updatePayhere(
    auth: Auth,
    { enabled, merchantSecret, ...settings }: PayhereInput,
    client: ClientInfo,
  ): Promise<PayhereSettings> {
    await this.db.run(async (tx) => {
      const before = await this.row(tx, payhere.key);
      if (enabled) await this.plans.requireFeature(tx, 'online_payments');
      if (!merchantSecret && !before?.secret && enabled) {
        throw new ProblemException(422, 'secret_required', 'Enter the merchant secret first');
      }
      const tenantId = currentTenant().id;
      const values = {
        enabled,
        settings,
        ...(merchantSecret && {
          secret: seal(Buffer.from(merchantSecret), this.config.APP_KEY, context(payhere.key)),
        }),
      };
      await tx
        .insert(gatewayAccounts)
        .values({ tenantId, gateway: payhere.key, ...values })
        .onConflictDoUpdate({
          target: [gatewayAccounts.tenantId, gatewayAccounts.gateway],
          set: values,
        });
      await this.audit.record(tx, client, {
        action: 'finance.gateway_updated',
        actor: actor(auth),
        // Never the secret, only that there is a new one.
        details: { enabled, sandbox: settings.sandbox, newSecret: Boolean(merchantSecret) },
      });
    });
    return this.payhere(client);
  }

  /** Also when it is turned off: messages about payments that have begun still count. */
  async account(
    tx: TenantTransaction,
    gateway: string,
  ): Promise<(GatewayAccount & { enabled: boolean }) | null> {
    const row = await this.row(tx, gateway);
    if (!row?.secret) return null;
    return {
      enabled: row.enabled,
      settings: row.settings,
      secret: open(row.secret, this.config.APP_KEY, context(gateway)).toString(),
    };
  }

  private async row(tx: TenantTransaction, gateway: string) {
    const [row] = await tx
      .select()
      .from(gatewayAccounts)
      .where(eq(gatewayAccounts.gateway, gateway));
    return row;
  }
}

const context = (gateway: string) => `gateway:${currentTenant().id}:${gateway}`;

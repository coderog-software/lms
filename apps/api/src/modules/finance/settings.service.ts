import { Inject, Injectable } from '@nestjs/common';
import type {
  FinanceSettings,
  GatewayCheck,
  PayhereInput,
  PayhereSettings,
} from '@coderog/contracts';
import { and, eq, ne } from 'drizzle-orm';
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
      appId: settings?.appId ?? '',
      hasAppSecret: Boolean(row?.apiSecret),
      problem: row?.problem ?? '',
      domain: new URL(this.address.url('/', this.address.trustedHost(client.host))).hostname,
    };
  }

  async updatePayhere(
    auth: Auth,
    { enabled, merchantSecret, appSecret, appId, ...rest }: PayhereInput,
    client: ClientInfo,
  ): Promise<PayhereSettings> {
    await this.db.run(async (tx) => {
      const before = await this.row(tx, payhere.key);
      if (enabled) await this.plans.requireFeature(tx, 'online_payments');
      if (!merchantSecret && !before?.secret && enabled) {
        throw new ProblemException(422, 'secret_required', 'Enter the merchant secret first');
      }
      const old = before?.settings as unknown as PayhereAccountSettings | undefined;
      const settings = { ...rest, appId: appId ?? old?.appId ?? '' };
      if (settings.appId && !appSecret && (!before?.apiSecret || settings.appId !== old?.appId)) {
        throw new ProblemException(422, 'app_secret_required', 'Enter the App Secret too');
      }
      const tenantId = currentTenant().id;
      const values = {
        enabled,
        settings,
        problem: '',
        ...(!settings.appId
          ? { apiSecret: null }
          : appSecret && {
              apiSecret: seal(Buffer.from(appSecret), this.config.APP_KEY, apiContext(payhere.key)),
            }),
        ...(merchantSecret && {
          secret: seal(Buffer.from(merchantSecret), this.config.APP_KEY, context(payhere.key)),
        }),
      };
      await tx
        .insert(gatewayAccounts)
        // PostgreSQL also checks the row it does not insert: enabled needs a secret there too.
        .values({ tenantId, gateway: payhere.key, secret: before?.secret, ...values })
        .onConflictDoUpdate({
          target: [gatewayAccounts.tenantId, gatewayAccounts.gateway],
          set: values,
        });
      await this.audit.record(tx, client, {
        action: 'finance.gateway_updated',
        actor: actor(auth),
        // Never the secret, only that there is a new one.
        details: {
          enabled,
          sandbox: settings.sandbox,
          newSecret: Boolean(merchantSecret ?? appSecret),
        },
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
      ...(row.apiSecret && {
        apiSecret: open(row.apiSecret, this.config.APP_KEY, apiContext(gateway)).toString(),
      }),
    };
  }

  /** Asks PayHere whether the API key works from this server. */
  async checkPayhere(): Promise<GatewayCheck> {
    const account = await this.db.run((tx) => this.account(tx, payhere.key));
    const automatic = account && payhere.automatic(account);
    if (!automatic) {
      throw new ProblemException(
        422,
        'app_secret_required',
        'Save the App ID and App Secret first',
      );
    }
    const problem = (await automatic.check()).slice(0, 300);
    await this.db.run((tx) => this.setProblem(tx, payhere.key, problem));
    return { problem };
  }

  async setProblem(tx: TenantTransaction, gateway: string, problem: string): Promise<void> {
    await tx
      .update(gatewayAccounts)
      .set({ problem: problem.slice(0, 300) })
      .where(and(eq(gatewayAccounts.gateway, gateway), ne(gatewayAccounts.problem, problem)));
  }

  async hasProblem(tx: TenantTransaction): Promise<boolean> {
    const rows = await tx
      .select({ gateway: gatewayAccounts.gateway })
      .from(gatewayAccounts)
      .where(and(eq(gatewayAccounts.enabled, true), ne(gatewayAccounts.problem, '')));
    return rows.length > 0;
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
const apiContext = (gateway: string) => `${context(gateway)}:api`;

import { Inject, Injectable } from '@nestjs/common';
import type { Account, Plugin } from '@coderog/plugin-sdk';
import { Integrations, PluginRegistry } from '../integrations/index.js';
import { PlanReader } from '../plans/index.js';
import type { TenantTransaction } from '../tenancy/index.js';
import {
  type AutomaticGateway,
  type CheckoutRequest,
  type GatewayAccount,
  type GatewayMessage,
  type GatewayNotice,
  payhere,
  type PayhereAccountSettings,
} from './gateways/index.js';
import { FinanceSettingsService } from './settings.service.js';

/** A payment service together with the account of this organization. */
export interface OpenGateway {
  key: string;
  name: string;
  currencies: readonly string[];
  sandbox: boolean;
  checkout(
    request: CheckoutRequest,
  ): Promise<{ url: string; fields: Record<string, string> | null }>;
  /** Null when the message does not come from the service, or makes no sense. */
  read(notice: GatewayNotice): Promise<GatewayMessage | null>;
  /** Saved cards and refunds. Null when the service cannot do it, or nobody has set it up. */
  automatic: AutomaticGateway | null;
}

/** PayHere and the payment services of plugins, which all work the same way from here on. */
@Injectable()
export class GatewayDirectory {
  constructor(
    @Inject(FinanceSettingsService) private readonly settings: FinanceSettingsService,
    @Inject(Integrations) private readonly integrations: Integrations,
    @Inject(PluginRegistry) private readonly registry: PluginRegistry,
    @Inject(PlanReader) private readonly plans: PlanReader,
  ) {}

  /** What can be used at the moment, also according to the plan of the organization. */
  async available(tx: TenantTransaction): Promise<OpenGateway[]> {
    const { missingFeatures } = await this.plans.read(tx);
    return missingFeatures.includes('online_payments') ? [] : this.enabled(tx);
  }

  private async enabled(tx: TenantTransaction): Promise<OpenGateway[]> {
    const own = await this.settings.account(tx, payhere.key);
    const plugins = await this.integrations.enabledWith(tx, 'payments');
    return [
      ...(own?.enabled ? [openPayhere(own)] : []),
      ...plugins.map((found) => this.openPlugin(found)),
    ];
  }

  knows(key: string): boolean {
    return key === payhere.key || Boolean(this.registry.get(key)?.payments);
  }

  async find(tx: TenantTransaction, key: string): Promise<OpenGateway | null> {
    if (key === payhere.key) {
      const own = await this.settings.account(tx, key);
      return own && openPayhere(own);
    }
    const found = await this.integrations.account(tx, key);
    return found?.plugin.payments ? this.openPlugin(found) : null;
  }

  /** Keeps why the service refused our account, for the office. Empty: it works. */
  report(tx: TenantTransaction, key: string, problem: string): Promise<void> {
    return this.settings.setProblem(tx, key, problem);
  }

  private openPlugin({ plugin, account }: { plugin: Plugin; account: Account }): OpenGateway {
    const { key, name } = plugin;
    const payments = plugin.payments!;
    return {
      key,
      name,
      currencies: payments.currencies,
      sandbox: payments.sandbox?.(account) ?? false,
      automatic: null,
      checkout: (request) =>
        this.integrations.call(key, async () => {
          const { url, fields } = await payments.checkout(account, request);
          if (!payments.origins.includes(new URL(url).origin)) {
            throw new Error('The payment page is not on the list of the plugin');
          }
          return { url, fields: fields ?? null };
        }),
      read: (notice) =>
        this.integrations.call(key, async () => {
          const message = await payments.read(account, notice);
          return message && makesSense(message) ? message : null;
        }),
    };
  }
}

const openPayhere = (account: GatewayAccount): OpenGateway => ({
  key: payhere.key,
  name: 'PayHere',
  currencies: payhere.currencies,
  sandbox: (account.settings as unknown as PayhereAccountSettings).sandbox,
  automatic: payhere.automatic(account),
  checkout: (request) => Promise.resolve(payhere.checkout(request, account)),
  read: ({ body }) => Promise.resolve(payhere.read(body, account)),
});

/** Plugins can be plain JavaScript, so nothing checked what they return. */
const makesSense = ({ orderId, reference, outcome, currency, amount }: GatewayMessage): boolean =>
  typeof orderId === 'string' &&
  typeof reference === 'string' &&
  reference !== '' &&
  ['pending', 'succeeded', 'failed', 'chargeback'].includes(outcome) &&
  /^[A-Z]{3}$/.test(currency) &&
  Number.isSafeInteger(amount) &&
  amount > 0;

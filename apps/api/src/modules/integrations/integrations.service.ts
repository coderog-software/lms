import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type {
  Integration,
  IntegrationInput,
  IntegrationList,
  LocalTexts,
} from '@coderog/contracts';
import { type Account, type LocalText, partsOf, type Plugin } from '@coderog/plugin-sdk';
import { eq } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { integrations } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { open, seal } from '../identity/index.js';
import { Worker } from '../jobs/index.js';
import { PlanReader } from '../plans/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { PluginRegistry } from './plugin-registry.js';

type Row = typeof integrations.$inferSelect;
interface Secrets {
  /** What someone typed into the form. */
  fields: Record<string, string>;
  /** What the other service gave after signing in there. */
  connection: Record<string, string>;
}
const NONE: Secrets = { fields: {}, connection: {} };
const STATE_MINUTES = 15;

const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });
const secretContext = (key: string) => `integration:${currentTenant().id}:${key}`;
const stateContext = (key: string) => `integration-state:${currentTenant().id}:${key}`;

/** The accounts of an organization at Zoom, Google and the services of plugins. */
@Injectable()
export class Integrations implements OnModuleInit {
  private readonly logger = new Logger(Integrations.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PluginRegistry) private readonly registry: PluginRegistry,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('plugins.event', async ({ key, ...event }) => {
      const found = await this.db.run((tx) => this.enabled(tx, key));
      await found?.plugin.events?.handle(found.account, event);
    });
  }

  // --- For the other modules --------------------------------------------------------------

  /** A plugin with the account of this organization, if it is turned on. */
  async enabled(
    tx: TenantTransaction,
    key: string,
  ): Promise<{ plugin: Plugin; account: Account } | null> {
    const found = await this.account(tx, key);
    return found?.enabled ? found : null;
  }

  /** Also when it is turned off, for what began before that. */
  async account(
    tx: TenantTransaction,
    key: string,
  ): Promise<{ plugin: Plugin; account: Account; enabled: boolean } | null> {
    const plugin = this.registry.get(key);
    const row = plugin && (await this.row(tx, key));
    if (!row) return null;
    return { plugin, account: this.toAccount(row), enabled: row.enabled };
  }

  /** Everything of one kind that is turned on. */
  async enabledWith(
    tx: TenantTransaction,
    part: 'meetings' | 'payments' | 'sms' | 'questions',
  ): Promise<{ plugin: Plugin; account: Account }[]> {
    if (!this.registry.all().some((plugin) => plugin[part])) return [];
    const rows = await tx.select().from(integrations).where(eq(integrations.enabled, true));
    return rows.flatMap((row) => {
      const plugin = this.registry.get(row.key);
      return plugin?.[part] ? [{ plugin, account: this.toAccount(row) }] : [];
    });
  }

  /** Runs code of a plugin. Its errors become an answer that a person can use. */
  async call<T>(key: string, work: () => Promise<T> | T): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProblemException) throw error;
      this.logger.warn({ plugin: key, err: error }, 'A service failed');
      throw new ProblemException(502, 'service_failed', messageOf(error));
    }
  }

  // --- Settings ---------------------------------------------------------------------------

  async list(client: ClientInfo): Promise<IntegrationList> {
    const rows = await this.db.run((tx) => tx.select().from(integrations));
    return {
      items: this.registry.all().map((plugin) =>
        this.toIntegration(
          plugin,
          rows.find(({ key }) => key === plugin.key),
          client,
        ),
      ),
    };
  }

  async update(
    auth: Auth,
    key: string,
    { enabled, settings: given }: IntegrationInput,
    client: ClientInfo,
  ): Promise<Integration> {
    const plugin = this.require(key);
    const before = await this.db.run(async (tx) => {
      if (enabled) await this.plans.requireFeature(tx, 'integrations');
      return this.row(tx, key);
    });
    const old = this.secrets(before);
    const settings: Record<string, string | boolean> = {};
    const fields: Record<string, string> = {};
    const invalid: string[] = [];
    for (const field of plugin.settings ?? []) {
      const value = given[field.key];
      if (field.type === 'toggle') {
        settings[field.key] = value === true;
        continue;
      }
      const text =
        (typeof value === 'string' ? value : '') ||
        (field.type === 'secret' ? (old.fields[field.key] ?? '') : '');
      const fits =
        text === ''
          ? !(field.required && enabled)
          : (!field.pattern || new RegExp(`^(?:${field.pattern})$`, 'u').test(text)) &&
            (field.type !== 'choice' || field.options!.some((one) => one.value === text));
      if (!fits) invalid.push(`settings.${field.key}`);
      if (field.type === 'secret') {
        if (text) fields[field.key] = text;
      } else {
        settings[field.key] = text;
      }
    }
    if (invalid.length > 0) {
      throw new ProblemException(400, 'invalid_input', 'Some values are not valid', {
        fields: invalid,
      });
    }

    // Another account at the service: whoever signed in there did it for the old one.
    const changed = (plugin.settings ?? []).some(({ key: name, type }) =>
      type === 'secret'
        ? fields[name] !== old.fields[name]
        : type === 'text' && settings[name] !== before?.settings[name],
    );
    const connection = changed ? {} : old.connection;
    const connected = changed ? null : (before?.connected ?? null);
    if (enabled && plugin.connection && connected === null) {
      throw new ProblemException(409, 'connect_first', 'Connect the account first');
    }
    if (enabled && plugin.check) {
      const account = { tenantId: currentTenant().id, settings: { ...settings, ...fields } };
      await this.call(key, () => plugin.check!(account));
    }

    return this.db.run(async (tx) => {
      const row = await this.save(tx, key, {
        enabled,
        settings,
        connected,
        secrets: this.sealed(key, { fields, connection }),
      });
      await this.audit.record(tx, client, {
        action: 'integration.updated',
        actor: actor(auth),
        target: { id: currentTenant().id, name: plugin.name },
        details: { enabled, changed },
      });
      return this.toIntegration(plugin, row, client);
    });
  }

  // --- Signing in at the other service ----------------------------------------------------

  async startConnection(auth: Auth, key: string, client: ClientInfo): Promise<string> {
    const plugin = this.require(key);
    const row = await this.db.run(async (tx) => {
      await this.plans.requireFeature(tx, 'integrations');
      return this.row(tx, key);
    });
    const { connection } = plugin;
    const saved = { ...row?.settings, ...this.secrets(row).fields };
    if (!connection || (plugin.settings ?? []).some((one) => one.required && !saved[one.key])) {
      throw new ProblemException(409, 'settings_first', 'Save the settings first');
    }
    const state = seal(
      Buffer.from(
        JSON.stringify({ user: auth.userId, until: Date.now() + STATE_MINUTES * 60_000 }),
      ),
      this.config.APP_KEY,
      stateContext(key),
    ).toString('base64url');
    return this.call(key, () =>
      connection.start(this.toAccount(row!), {
        redirectUrl: this.redirectUrl(key, client),
        state,
      }),
    );
  }

  /** The service sent the person back. The state proves that this same person began it here. */
  async finishConnection(
    auth: Auth,
    key: string,
    { code, state }: { code: string; state: string },
    client: ClientInfo,
  ): Promise<void> {
    const plugin = this.require(key);
    if (!plugin.connection || !this.isMine(auth, key, state)) {
      throw new ProblemException(400, 'connection_expired', 'Start again. This took too long');
    }
    const row = await this.db.run((tx) => this.row(tx, key));
    if (!row) throw notFound();
    const result = await this.call(key, () =>
      plugin.connection!.finish(this.toAccount(row), {
        code,
        redirectUrl: this.redirectUrl(key, client),
      }),
    );
    await this.db.run(async (tx) => {
      await this.save(tx, key, {
        enabled: true,
        settings: row.settings,
        connected: result.accountName.slice(0, 254),
        secrets: this.sealed(key, {
          fields: this.secrets(row).fields,
          connection: result.secrets,
        }),
      });
      await this.audit.record(tx, client, {
        action: 'integration.connected',
        actor: actor(auth),
        target: { id: currentTenant().id, name: plugin.name },
        details: { account: result.accountName },
      });
    });
  }

  async disconnect(auth: Auth, key: string, client: ClientInfo): Promise<void> {
    const plugin = this.require(key);
    await this.db.run(async (tx) => {
      const row = await this.row(tx, key);
      if (!row) return;
      await this.save(tx, key, {
        enabled: false,
        settings: row.settings,
        connected: null,
        secrets: this.sealed(key, { ...this.secrets(row), connection: {} }),
      });
      await this.audit.record(tx, client, {
        action: 'integration.disconnected',
        actor: actor(auth),
        target: { id: currentTenant().id, name: plugin.name },
      });
    });
  }

  private isMine(auth: Auth, key: string, state: string): boolean {
    try {
      const content = open(
        Buffer.from(state, 'base64url'),
        this.config.APP_KEY,
        stateContext(key),
      ).toString();
      const { user, until } = JSON.parse(content) as { user: string; until: number };
      return user === auth.userId && until > Date.now();
    } catch {
      return false;
    }
  }

  /** On the address that the person uses, because their session is only there. */
  private redirectUrl(key: string, client: ClientInfo): string {
    return this.address.url(
      `/api/v1/integrations/${key}/callback`,
      this.address.trustedHost(client.host),
    );
  }

  // --- Rows -------------------------------------------------------------------------------

  private require(key: string): Plugin {
    const plugin = this.registry.get(key);
    if (!plugin) throw notFound();
    return plugin;
  }

  private async row(tx: TenantTransaction, key: string): Promise<Row | undefined> {
    const [row] = await tx.select().from(integrations).where(eq(integrations.key, key));
    return row;
  }

  private async save(
    tx: TenantTransaction,
    key: string,
    values: Pick<Row, 'enabled' | 'settings' | 'connected' | 'secrets'>,
  ): Promise<Row> {
    const all = { ...values, updatedAt: new Date() };
    const [row] = await tx
      .insert(integrations)
      .values({ tenantId: currentTenant().id, key, ...all })
      .onConflictDoUpdate({ target: [integrations.tenantId, integrations.key], set: all })
      .returning();
    return row!;
  }

  private sealed(key: string, secrets: Secrets): Buffer {
    return seal(Buffer.from(JSON.stringify(secrets)), this.config.APP_KEY, secretContext(key));
  }

  private secrets(row: Row | undefined): Secrets {
    if (!row?.secrets) return NONE;
    return JSON.parse(
      open(row.secrets, this.config.APP_KEY, secretContext(row.key)).toString(),
    ) as Secrets;
  }

  private toAccount(row: Row): Account {
    const { fields, connection } = this.secrets(row);
    return { tenantId: row.tenantId, settings: { ...row.settings, ...fields, ...connection } };
  }

  private toIntegration(plugin: Plugin, row: Row | undefined, client: ClientInfo): Integration {
    return {
      key: plugin.key,
      name: plugin.name,
      description: texts(plugin.description),
      provides: partsOf(plugin),
      dataNotice: texts(plugin.dataNotice),
      helpUrl: plugin.helpUrl ?? null,
      plugin: !this.registry.isBuiltIn(plugin.key),
      fields: (plugin.settings ?? []).map((field) => ({
        key: field.key,
        label: texts(field.label),
        hint: texts(field.hint),
        type: field.type,
        required: field.required ?? false,
        options: (field.options ?? []).map(({ value, label }) => ({ value, label: texts(label) })),
      })),
      enabled: row?.enabled ?? false,
      settings: row?.settings ?? {},
      savedSecrets: Object.keys(this.secrets(row).fields),
      connection: plugin.connection
        ? {
            connected: typeof row?.connected === 'string',
            account: row?.connected ?? '',
            redirectUrl: this.redirectUrl(plugin.key, client),
          }
        : null,
    };
  }
}

const notFound = () =>
  new ProblemException(404, 'integration_not_found', 'This server does not have this service');

const texts = (text: LocalText | undefined): LocalTexts =>
  typeof text === 'object' ? (text as LocalTexts) : { en: text ?? '' };

const messageOf = (error: unknown): string =>
  (error instanceof Error && error.message ? error.message : 'The service failed').slice(0, 300);

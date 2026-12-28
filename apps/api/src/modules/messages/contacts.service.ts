import { Inject, Injectable } from '@nestjs/common';
import type { Contact, ContactInput } from '@coderog/contracts';
import { eq } from 'drizzle-orm';
import { contactSettings } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { ProfilesService } from '../identity/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { Messages } from './messages.service.js';

/** How people want to hear from the organization. */
@Injectable()
export class Contacts {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(ProfilesService) private readonly profiles: ProfilesService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  mine(auth: Auth): Promise<Contact> {
    return this.db.run((tx) => this.read(tx, auth.userId));
  }

  updateMine(auth: Auth, input: ContactInput): Promise<Contact> {
    return this.db.run((tx) => this.write(tx, auth.userId, input));
  }

  /** For the office, for example when a parent gives their number on paper. */
  ofPerson(auth: Auth, userId: string): Promise<Contact> {
    return this.db.run(async (tx) => {
      await this.profiles.manageable(tx, auth, userId);
      return this.read(tx, userId);
    });
  }

  updatePerson(
    auth: Auth,
    userId: string,
    input: ContactInput,
    client: ClientInfo,
  ): Promise<Contact> {
    return this.db.run(async (tx) => {
      const { row } = await this.profiles.manageable(tx, auth, userId);
      const contact = await this.write(tx, userId, input);
      const { email, sms, whatsapp } = input;
      await this.audit.record(tx, client, {
        action: 'user.contact_updated',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id: userId, name: row.displayName },
        details: { email, sms, whatsapp },
      });
      return contact;
    });
  }

  private async read(tx: TenantTransaction, userId: string): Promise<Contact> {
    const [row] = await tx.select().from(contactSettings).where(eq(contactSettings.userId, userId));
    return {
      phone: row?.phone ?? null,
      email: row?.email ?? true,
      sms: row?.sms ?? false,
      whatsapp: row?.whatsapp ?? false,
      available: await this.messages.available(tx),
    };
  }

  private async write(
    tx: TenantTransaction,
    userId: string,
    input: ContactInput,
  ): Promise<Contact> {
    await tx
      .insert(contactSettings)
      .values({ tenantId: currentTenant().id, userId, ...input })
      .onConflictDoUpdate({
        target: [contactSettings.tenantId, contactSettings.userId],
        set: { ...input, updatedAt: new Date() },
      });
    return this.read(tx, userId);
  }
}

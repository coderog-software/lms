import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { OrganizationModule } from '../organization/index.js';
import { Contacts } from './contacts.service.js';
import { ContactsController, MessagesController } from './messages.controller.js';
import { Messages } from './messages.service.js';
import { Sender } from './sender.js';
import { MessageSettingsService } from './settings.service.js';

@Module({
  imports: [AuditModule, IdentityModule, OrganizationModule],
  controllers: [ContactsController, MessagesController],
  providers: [Contacts, Messages, MessageSettingsService, Sender],
  exports: [Messages],
})
export class MessagesModule {}

export { type Composer, Messages, type Note } from './messages.service.js';

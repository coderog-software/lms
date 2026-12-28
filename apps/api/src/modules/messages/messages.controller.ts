import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  contactInputSchema,
  contactSchema,
  type Locale,
  LOCALES,
  MESSAGE_KINDS,
  messageListQuerySchema,
  messageListSchema,
  messageRulesSchema,
  messageSettingsSchema,
  messageTemplateInputSchema,
  messageTemplateListSchema,
  messageTemplateQuerySchema,
  messageTemplateSchema,
  smsInputSchema,
  testMessageSchema,
  whatsappInputSchema,
  type Contact,
  type ContactInput,
  type MessageKind,
  type MessageList,
  type MessageListQuery,
  type MessageRules,
  type MessageSettings,
  type MessageTemplate,
  type MessageTemplateInput,
  type MessageTemplateList,
  type MessageTemplateQuery,
  type SmsInput,
  type TestMessage,
  type WhatsappInput,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission, SignedIn } from '../access/index.js';
import { Contacts } from './contacts.service.js';
import { MessageSettingsService } from './settings.service.js';

const kinds = new ParseEnumPipe(
  Object.fromEntries(MESSAGE_KINDS.filter((kind) => kind !== 'test').map((kind) => [kind, kind])),
);
const locales = new ParseEnumPipe(
  Object.fromEntries(Object.keys(LOCALES).map((locale) => [locale, locale])),
);

@ApiTags('Messages')
@Controller('api/v1')
export class ContactsController {
  constructor(@Inject(Contacts) private readonly contacts: Contacts) {}

  @Get('me/contact')
  @SignedIn()
  @ApiOperation({ summary: 'How I hear from the organization' })
  @ApiResult(contactSchema)
  @ApiProblems(401)
  mine(@CurrentAuth() auth: Auth): Promise<Contact> {
    return this.contacts.mine(auth);
  }

  @Put('me/contact')
  @SignedIn()
  @ApiOperation({ summary: 'Choose email, SMS and WhatsApp for myself' })
  @ApiInput(contactInputSchema)
  @ApiResult(contactSchema)
  @ApiProblems(400, 401)
  updateMine(
    @CurrentAuth() auth: Auth,
    @ValidBody(contactInputSchema) input: ContactInput,
  ): Promise<Contact> {
    return this.contacts.updateMine(auth, input);
  }

  @Get('users/:id/contact')
  @RequirePermission('users.manage')
  @ApiOperation({ summary: 'How a person hears from the organization' })
  @ApiResult(contactSchema)
  @ApiProblems(401, 403, 404)
  ofPerson(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Contact> {
    return this.contacts.ofPerson(auth, id);
  }

  @Put('users/:id/contact')
  @RequirePermission('users.manage')
  @ApiOperation({ summary: 'Choose for a person who asked for it' })
  @ApiInput(contactInputSchema)
  @ApiResult(contactSchema)
  @ApiProblems(400, 401, 403, 404)
  updatePerson(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(contactInputSchema) input: ContactInput,
    @Client() client: ClientInfo,
  ): Promise<Contact> {
    return this.contacts.updatePerson(auth, id, input, client);
  }
}

@ApiTags('Messages')
@RequirePermission('messages.manage')
@Controller('api/v1')
export class MessagesController {
  constructor(@Inject(MessageSettingsService) private readonly settings: MessageSettingsService) {}

  @Get('messages')
  @ApiOperation({ summary: 'What went out, newest first' })
  @ApiInput(messageListQuerySchema, 'query')
  @ApiResult(messageListSchema)
  @ApiProblems(401, 403)
  list(@ValidQuery(messageListQuerySchema) query: MessageListQuery): Promise<MessageList> {
    return this.settings.list(query);
  }

  @Post('messages/test')
  @HttpCode(202)
  @ApiOperation({ summary: 'Send a test message to myself' })
  @ApiInput(testMessageSchema)
  @ApiProblems(400, 401, 403, 409)
  async test(
    @CurrentAuth() auth: Auth,
    @ValidBody(testMessageSchema) { channel }: TestMessage,
  ): Promise<void> {
    await this.settings.test(auth, channel);
  }

  @Post('messages/:id/retry')
  @HttpCode(202)
  @ApiOperation({ summary: 'Send a failed message again' })
  @ApiProblems(401, 403, 404)
  async retry(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.settings.sendAgain(id);
  }

  @Get('message-settings')
  @ApiOperation({ summary: 'Which news goes out how' })
  @ApiResult(messageSettingsSchema)
  @ApiProblems(401, 403)
  get(): Promise<MessageSettings> {
    return this.settings.get();
  }

  @Put('message-settings/rules')
  @ApiOperation({ summary: 'Choose the channels for each kind of news' })
  @ApiInput(messageRulesSchema)
  @ApiResult(messageSettingsSchema)
  @ApiProblems(400, 401, 403)
  updateRules(
    @CurrentAuth() auth: Auth,
    @ValidBody(messageRulesSchema) input: MessageRules,
    @Client() client: ClientInfo,
  ): Promise<MessageSettings> {
    return this.settings.updateRules(auth, input, client);
  }

  @Put('message-settings/sms')
  @ApiOperation({ summary: 'Set up the account for SMS' })
  @ApiInput(smsInputSchema)
  @ApiResult(messageSettingsSchema)
  @ApiProblems(400, 401, 403, 422)
  updateSms(
    @CurrentAuth() auth: Auth,
    @ValidBody(smsInputSchema) input: SmsInput,
    @Client() client: ClientInfo,
  ): Promise<MessageSettings> {
    return this.settings.updateSms(auth, input, client);
  }

  @Put('message-settings/whatsapp')
  @ApiOperation({ summary: 'Set up the account for WhatsApp' })
  @ApiInput(whatsappInputSchema)
  @ApiResult(messageSettingsSchema)
  @ApiProblems(400, 401, 403, 422)
  updateWhatsapp(
    @CurrentAuth() auth: Auth,
    @ValidBody(whatsappInputSchema) input: WhatsappInput,
    @Client() client: ClientInfo,
  ): Promise<MessageSettings> {
    return this.settings.updateWhatsapp(auth, input, client);
  }

  @Get('message-templates')
  @ApiOperation({ summary: 'The words of every message in one language' })
  @ApiInput(messageTemplateQuerySchema, 'query')
  @ApiResult(messageTemplateListSchema)
  @ApiProblems(400, 401, 403)
  templates(
    @ValidQuery(messageTemplateQuerySchema) { locale }: MessageTemplateQuery,
  ): Promise<MessageTemplateList> {
    return this.settings.templates(locale);
  }

  @Put('message-templates/:kind/:locale')
  @ApiOperation({ summary: 'Use my own words' })
  @ApiInput(messageTemplateInputSchema)
  @ApiResult(messageTemplateSchema)
  @ApiProblems(400, 401, 403, 422)
  updateTemplate(
    @CurrentAuth() auth: Auth,
    @Param('kind', kinds) kind: MessageKind,
    @Param('locale', locales) locale: Locale,
    @ValidBody(messageTemplateInputSchema) input: MessageTemplateInput,
    @Client() client: ClientInfo,
  ): Promise<MessageTemplate> {
    return this.settings.updateTemplate(auth, kind, locale, input, client);
  }

  @Delete('message-templates/:kind/:locale')
  @HttpCode(204)
  @ApiOperation({ summary: 'Go back to the words that come with the system' })
  @ApiProblems(400, 401, 403)
  async resetTemplate(
    @CurrentAuth() auth: Auth,
    @Param('kind', kinds) kind: MessageKind,
    @Param('locale', locales) locale: Locale,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.settings.resetTemplate(auth, kind, locale, client);
  }
}

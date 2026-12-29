import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ApiKeyList,
  apiKeyListSchema,
  type CreatedApiKey,
  createdApiKeySchema,
  type NewApiKey,
  newApiKeySchema,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { ApiKeysService } from './api-keys.service.js';

/** Only for people. A key cannot make another key. */
@ApiTags('API keys')
@RequirePermission('integrations.manage', { apiKeys: false })
@Controller('api/v1/api-keys')
export class ApiKeysController {
  constructor(@Inject(ApiKeysService) private readonly keys: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'Keys that other systems use' })
  @ApiResult(apiKeyListSchema)
  @ApiProblems(401, 403)
  list(): Promise<ApiKeyList> {
    return this.keys.list();
  }

  @Post()
  @ApiOperation({ summary: 'Make a key. Only this answer contains it' })
  @ApiInput(newApiKeySchema)
  @ApiResult(createdApiKeySchema, 201)
  @ApiProblems(400, 401, 403, 409)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newApiKeySchema) input: NewApiKey,
    @Client() client: ClientInfo,
  ): Promise<CreatedApiKey> {
    return this.keys.create(auth, input, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a key. It stops at once' })
  @ApiProblems(401, 403, 404)
  async remove(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.keys.delete(auth, id, client);
  }
}

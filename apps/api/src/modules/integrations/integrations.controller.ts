import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ConnectStart,
  connectStartSchema,
  type Integration,
  type IntegrationInput,
  integrationInputSchema,
  type IntegrationList,
  integrationListSchema,
  integrationSchema,
} from '@coderog/contracts';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ProblemException } from '../../http/problem.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { Integrations } from './integrations.service.js';

@ApiTags('Integrations')
@RequirePermission('integrations.manage', { apiKeys: false })
@Controller('api/v1/integrations')
export class IntegrationsController {
  constructor(@Inject(Integrations) private readonly integrations: Integrations) {}

  @Get()
  @ApiOperation({ summary: 'Zoom, Google Meet and plugins, with my settings but no secrets' })
  @ApiResult(integrationListSchema)
  @ApiProblems(401, 403)
  list(@Client() client: ClientInfo): Promise<IntegrationList> {
    return this.integrations.list(client);
  }

  @Put(':key')
  @ApiOperation({ summary: 'Change the settings, or turn it on or off' })
  @ApiInput(integrationInputSchema)
  @ApiResult(integrationSchema)
  @ApiProblems(400, 401, 403, 404, 409, 502)
  update(
    @CurrentAuth() auth: Auth,
    @Param('key') key: string,
    @ValidBody(integrationInputSchema) input: IntegrationInput,
    @Client() client: ClientInfo,
  ): Promise<Integration> {
    return this.integrations.update(auth, key, input, client);
  }

  @Post(':key/connection')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get the page where I sign in at the service' })
  @ApiResult(connectStartSchema)
  @ApiProblems(401, 403, 404, 409)
  async connect(
    @CurrentAuth() auth: Auth,
    @Param('key') key: string,
    @Client() client: ClientInfo,
  ): Promise<ConnectStart> {
    return { url: await this.integrations.startConnection(auth, key, client) };
  }

  @Get(':key/callback')
  @ApiOperation({ summary: 'The service sends the browser back to this address' })
  @ApiProblems(401, 403)
  async callback(
    @CurrentAuth() auth: Auth,
    @Param('key') key: string,
    @Query('code') code: unknown,
    @Query('state') state: unknown,
    @Client() client: ClientInfo,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    // A person looks at this, so the answer is the page they came from.
    let outcome = 'connected';
    if (typeof code !== 'string' || typeof state !== 'string') {
      outcome = 'refused';
    } else {
      try {
        await this.integrations.finishConnection(auth, key, { code, state }, client);
      } catch (error) {
        if (!(error instanceof ProblemException)) throw error;
        outcome = error.code;
      }
    }
    void reply.redirect(`/integrations?connection=${outcome}`, 302);
  }

  @Delete(':key/connection')
  @HttpCode(204)
  @ApiOperation({ summary: 'Forget the account at the service' })
  @ApiProblems(401, 403, 404)
  async disconnect(
    @CurrentAuth() auth: Auth,
    @Param('key') key: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.integrations.disconnect(auth, key, client);
  }
}

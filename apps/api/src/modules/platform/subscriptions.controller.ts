import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Plan,
  type PlanInput,
  planInputSchema,
  type PlanList,
  planListSchema,
  planSchema,
  type Subscription,
  subscriptionInputSchema,
  subscriptionSchema,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { PlatformOnly } from '../access/index.js';
import { CurrentAdmin, type PlatformAuth } from './platform-auth.js';
import { SubscriptionsService } from './subscriptions.service.js';

@ApiTags('Platform: plans')
@Controller('api/v1/platform')
export class SubscriptionsController {
  constructor(@Inject(SubscriptionsService) private readonly subscriptions: SubscriptionsService) {}

  @Get('plans')
  @PlatformOnly()
  @ApiOperation({ summary: 'Plans, the cheapest first' })
  @ApiResult(planListSchema)
  @ApiProblems(401, 403)
  list(): Promise<PlanList> {
    return this.subscriptions.list();
  }

  @Post('plans')
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Add a plan' })
  @ApiInput(planInputSchema)
  @ApiResult(planSchema, 201)
  @ApiProblems(400, 401, 403, 409)
  create(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(planInputSchema) input: PlanInput,
    @Client() client: ClientInfo,
  ): Promise<Plan> {
    return this.subscriptions.create(auth, input, client);
  }

  @Put('plans/:id')
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Change a plan for every organization that has it' })
  @ApiInput(planInputSchema)
  @ApiResult(planSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  update(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(planInputSchema) input: PlanInput,
    @Client() client: ClientInfo,
  ): Promise<Plan> {
    return this.subscriptions.update(auth, id, input, client);
  }

  @Delete('plans/:id')
  @HttpCode(204)
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Delete a plan that no organization has' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.subscriptions.delete(auth, id, client);
  }

  @Get('organizations/:id/subscription')
  @PlatformOnly()
  @ApiOperation({ summary: 'The plan of an organization and what it has paid' })
  @ApiResult(subscriptionSchema)
  @ApiProblems(401, 403, 404)
  subscription(@Param('id', ParseUUIDPipe) id: string): Promise<Subscription> {
    return this.subscriptions.subscription(id);
  }

  @Put('organizations/:id/subscription')
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Give an organization a plan, or renew it' })
  @ApiInput(subscriptionInputSchema)
  @ApiResult(subscriptionSchema)
  @ApiProblems(400, 401, 403, 404)
  change(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(subscriptionInputSchema) input: z.output<typeof subscriptionInputSchema>,
    @Client() client: ClientInfo,
  ): Promise<Subscription> {
    return this.subscriptions.change(auth, id, input, client);
  }
}

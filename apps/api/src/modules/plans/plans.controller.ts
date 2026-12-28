import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type PlanUsage, planUsageSchema } from '@coderog/contracts';
import { ApiProblems, ApiResult } from '../../http/openapi.js';
import { RequirePermission } from '../access/index.js';
import { TenantDb } from '../tenancy/index.js';
import { PlanReader } from './plan-reader.js';

@ApiTags('Organization')
@Controller('api/v1/organization/plan')
export class PlansController {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PlanReader) private readonly plans: PlanReader,
  ) {}

  @Get()
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'The plan of this organization and how much of it is used' })
  @ApiResult(planUsageSchema)
  @ApiProblems(401, 403)
  usage(): Promise<PlanUsage> {
    return this.db.run((tx) => this.plans.usage(tx));
  }
}

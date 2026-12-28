import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  auditListQuerySchema,
  auditListSchema,
  type AuditList,
  type AuditListQuery,
} from '@coderog/contracts';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidQuery } from '../../http/validation.js';
import { RequirePermission } from '../access/index.js';
import { AuditService } from './audit.service.js';

@ApiTags('Activity log')
@Controller('api/v1/audit-logs')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @RequirePermission('audit.read')
  @ApiOperation({ summary: 'Sign-ins and changes, newest first' })
  @ApiInput(auditListQuerySchema, 'query')
  @ApiResult(auditListSchema)
  @ApiProblems(401, 403)
  list(@ValidQuery(auditListQuerySchema) query: AuditListQuery): Promise<AuditList> {
    return this.audit.list(query);
  }
}

import { Inject, Injectable } from '@nestjs/common';
import type { PaymentExtension } from '@coderog/contracts';
import { eq } from 'drizzle-orm';
import { paymentExtensions } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';
import { actor, FinanceAccess } from './finance-access.js';

/** More time to pay for single students. CourseAccess keeps their lessons open until then. */
@Injectable()
export class ExtensionsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async give(
    auth: Auth,
    studentId: string,
    input: PaymentExtension,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId, 'finance.manage');
      if (input.endsOn < (await this.access.today(tx))) {
        throw new ProblemException(422, 'date_in_past', 'The last day is in the past');
      }
      await tx
        .insert(paymentExtensions)
        .values({ tenantId: currentTenant().id, studentId, ...input })
        .onConflictDoUpdate({
          target: [paymentExtensions.tenantId, paymentExtensions.studentId],
          set: input,
        });
      await this.audit.record(tx, client, {
        action: 'extension.given',
        actor: actor(auth),
        target: { id: studentId, name: student.displayName },
        details: { ...input },
      });
    });
  }

  async end(auth: Auth, studentId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId, 'finance.manage');
      const ended = await tx
        .delete(paymentExtensions)
        .where(eq(paymentExtensions.studentId, studentId))
        .returning({ id: paymentExtensions.studentId });
      if (ended.length === 0) return;
      await this.audit.record(tx, client, {
        action: 'extension.ended',
        actor: actor(auth),
        target: { id: studentId, name: student.displayName },
      });
    });
  }
}

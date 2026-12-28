import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_GRADES, type ReportSettings } from '@coderog/contracts';
import { reportSettings } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { forbidden, reaches } from '../courses/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';

/** The grades of the organization, and the words on its certificates. */
@Injectable()
export class ReportSettingsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  get(): Promise<ReportSettings> {
    return this.db.run((tx) => this.read(tx));
  }

  async read(tx: TenantTransaction): Promise<ReportSettings> {
    const [row] = await tx.select().from(reportSettings);
    return {
      grades: row?.grades ?? DEFAULT_GRADES,
      certificateTitle: row?.certificateTitle ?? '',
      certificateText: row?.certificateText ?? '',
      signerName: row?.signerName ?? '',
      signerRole: row?.signerRole ?? '',
    };
  }

  /** They count for every branch, so a branch cannot change them. */
  async update(auth: Auth, input: ReportSettings, client: ClientInfo): Promise<ReportSettings> {
    if (!reaches(auth, 'reports.manage', null)) throw forbidden();
    return this.db.run(async (tx) => {
      await tx
        .insert(reportSettings)
        .values({ tenantId: currentTenant().id, ...input })
        .onConflictDoUpdate({ target: reportSettings.tenantId, set: input });
      await this.audit.record(tx, client, {
        action: 'reports.settings_updated',
        actor: { id: auth.userId, name: auth.displayName },
      });
      return input;
    });
  }
}

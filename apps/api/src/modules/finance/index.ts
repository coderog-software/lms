import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { ClassesModule } from '../classes/index.js';
import { CoursesModule } from '../courses/index.js';
import { MessagesModule } from '../messages/index.js';
import { OrganizationModule } from '../organization/index.js';
import { Autopay } from './autopay.service.js';
import { Billing } from './billing.service.js';
import { Cards } from './cards.service.js';
import { FinanceMessages } from './finance-messages.js';
import { ExtensionsService } from './extensions.service.js';
import { DiscountsService } from './discounts.service.js';
import { FinanceExports, FinanceExportsController } from './exports.controller.js';
import { FeesController } from './fees.controller.js';
import { FeesService } from './fees.service.js';
import { FinanceAccess } from './finance-access.js';
import { GatewayDirectory } from './gateway-directory.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { LearningFinanceController } from './learning-finance.controller.js';
import { Ledger } from './ledger.js';
import { PaymentNotificationsController } from './notifications.controller.js';
import { OnlinePayments } from './online.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { FinanceSettingsService } from './settings.service.js';

@Module({
  imports: [AuditModule, ClassesModule, CoursesModule, MessagesModule, OrganizationModule],
  controllers: [
    PaymentNotificationsController,
    FeesController,
    FinanceExportsController,
    InvoicesController,
    PaymentsController,
    LearningFinanceController,
  ],
  providers: [
    Autopay,
    Billing,
    Cards,
    DiscountsService,
    ExtensionsService,
    FeesService,
    FinanceAccess,
    FinanceExports,
    FinanceMessages,
    FinanceSettingsService,
    GatewayDirectory,
    InvoicesService,
    Ledger,
    OnlinePayments,
    PaymentsService,
  ],
})
export class FinanceModule {}

export { Billing } from './billing.service.js';
export { PAYMENT_ORIGINS } from './gateways/index.js';
